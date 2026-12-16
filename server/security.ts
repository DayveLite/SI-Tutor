import type { CorsOptions } from 'cors';
import type { BoardOperation, ClassroomRoom, WhiteboardElement } from '../src/shared/types';

export function resolveAllowedOrigins(): string[] {
  const candidates = [
    process.env.FRONTEND_URL,
    process.env.APP_URL,
    ...(process.env.ALLOWED_ORIGINS || '').split(','),
  ]
    .map((v) => (v || '').trim().replace(/\/+$/, ''))
    .filter(Boolean);

  if (process.env.NODE_ENV !== 'production') {
    candidates.push('http://localhost:3000', 'http://localhost:5173', 'http://127.0.0.1:3000');
  }

  return Array.from(new Set(candidates));
}

export function createCorsOptions(): CorsOptions {
  const allowed = resolveAllowedOrigins();
  return {
    origin(origin, callback) {
      // Allow same-origin / server-to-server requests (e.g. Paystack webhook, curl health check)
      if (!origin) return callback(null, true);
      const cleanOrigin = origin.replace(/\/+$/, '');
      if (allowed.includes(cleanOrigin)) {
        return callback(null, true);
      }
      // In non-production AI Studio preview, allow *.run.app preview origins
      if (
        process.env.NODE_ENV !== 'production' &&
        /^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.run\.app$/i.test(cleanOrigin)
      ) {
        return callback(null, true);
      }
      return callback(new Error('Origin not allowed by SI-Tutor CORS policy.'));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Paystack-Signature'],
  };
}

export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly maxRequests: number;
  private readonly windowMs: number;

  constructor(maxRequests: number, windowMs: number) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  check(key: string, nowMs: number = Date.now()): { allowed: boolean; retryAfterSec: number } {
    const cutoff = nowMs - this.windowMs;
    const recent = (this.hits.get(key) || []).filter((ts) => ts > cutoff);
    if (recent.length >= this.maxRequests) {
      const oldest = recent[0] || nowMs;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - nowMs) / 1000));
      this.hits.set(key, recent);
      return { allowed: false, retryAfterSec };
    }
    recent.push(nowMs);
    this.hits.set(key, recent);
    return { allowed: true, retryAfterSec: 0 };
  }
}

export function canUserReadRoom(room: ClassroomRoom, uid: string): boolean {
  if (!uid) return false;
  if (room.hostId === uid) return true;
  return room.participants.some((p) => p.id === uid && p.role !== 'ai_teacher');
}

export function canUserHostRoom(room: ClassroomRoom, uid: string): boolean {
  return Boolean(uid && room.hostId === uid);
}

export function sanitizePublicRoomSummary(room: ClassroomRoom) {
  return {
    id: room.id,
    title: room.title,
    topic: room.topic,
    mode: room.mode,
    isPublic: Boolean(room.isPublic),
    maxParticipants: room.maxParticipants,
    hostName: room.hostName,
    onlineCount: room.participants.filter((p) => p.role !== 'ai_teacher' && p.online).length,
    elementsCount: room.elements.length,
    conceptProgress: room.orchestration.conceptProgress,
    updatedAt: room.updatedAt,
    // Intentionally omits inviteCode, hostId, participants, messages, and board elements
  };
}

const ALLOWED_ELEMENT_TYPES = new Set([
  'freehand',
  'rect',
  'circle',
  'arrow',
  'text',
  'math',
  'highlight',
  'graph',
]);

export function sanitizeIncomingBoardOperation(
  rawOp: unknown,
  actorId: string,
  actorName: string,
  isHost: boolean
): { valid: true; op: BoardOperation } | { valid: false; error: string } {
  if (!rawOp || typeof rawOp !== 'object') {
    return { valid: false, error: 'Malformed whiteboard operation.' };
  }
  const op = rawOp as Record<string, unknown>;
  const kind = String(op.kind || '');
  const now = Date.now();

  if (kind === 'clear' || kind === 'replace_all') {
    if (!isHost) {
      return { valid: false, error: 'Only the classroom host can clear or replace the entire whiteboard.' };
    }
    if (kind === 'clear') {
      return {
        valid: true,
        op: { kind: 'clear', actorId, actorName, at: now },
      };
    }
    if (!Array.isArray(op.elements) || op.elements.length > 250) {
      return { valid: false, error: 'Invalid elements array for board replacement.' };
    }
    return {
      valid: true,
      op: {
        kind: 'replace_all',
        elements: op.elements as WhiteboardElement[],
        actorId,
        actorName,
        at: now,
      },
    };
  }

  if (kind === 'delete') {
    const elementId = String(op.elementId || '').trim().slice(0, 120);
    if (!elementId) {
      return { valid: false, error: 'Missing elementId for delete operation.' };
    }
    return {
      valid: true,
      op: { kind: 'delete', elementId, actorId, actorName, at: now },
    };
  }

  if (kind === 'create' || kind === 'update') {
    const rawEl = op.element as Record<string, unknown> | undefined;
    if (!rawEl || typeof rawEl !== 'object') {
      return { valid: false, error: 'Missing element payload.' };
    }
    const elType = String(rawEl.type || '');
    if (!ALLOWED_ELEMENT_TYPES.has(elType)) {
      return { valid: false, error: 'Unsupported whiteboard element type.' };
    }
    const id = String(rawEl.id || '').trim().slice(0, 120);
    if (!id) {
      return { valid: false, error: 'Missing whiteboard element ID.' };
    }
    if (elType === 'freehand' && Array.isArray(rawEl.points) && rawEl.points.length > 4000) {
      return { valid: false, error: 'Freehand stroke exceeds maximum point limit.' };
    }
    // Always overwrite authorId and authorName with the verified token identity
    const sanitizedElement: WhiteboardElement = {
      ...(rawEl as unknown as WhiteboardElement),
      id,
      authorId: actorId,
      authorName: actorName,
      timestamp: now,
      version: Math.max(1, Number(rawEl.version) || 1),
    };
    return {
      valid: true,
      op: {
        kind,
        element: sanitizedElement,
        actorId,
        actorName,
        at: now,
      },
    };
  }

  return { valid: false, error: 'Unsupported whiteboard operation kind.' };
}
