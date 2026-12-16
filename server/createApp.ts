import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import type {
  AiCapability,
  AudienceSegment,
  BoardOperation,
  ClassroomMode,
  ClassroomParticipant,
  ClassroomRoom,
  ExperienceLevel,
  LearnerProfile,
  OpenRouterModelSpec,
  PlanConfig,
  PlanId,
  WhiteboardElement,
} from '../src/shared/types';
import {
  advanceConcept,
  createOrchestrationSession,
  jumpToConcept,
  pauseForInterruption,
  resolveInterruptionAndResume,
  triggerUnderstandingCheck,
} from '../src/utils/orchestrator';
import { applyBoardOperation } from '../src/utils/whiteboard';
import {
  applyPaystackWebhookEvent,
  buildPaystackWebhookEventKey,
  evaluateEntitlement,
  getPlanConfig,
  resolveEffectivePlanId,
  verifyPaystackAmountAndCurrency,
  verifyPaystackWebhookSignature,
  type PaystackWebhookPayload,
} from '../src/utils/paystack';
import { summarizeAiUsage } from '../src/utils/aiGateway';
import {
  AiGatewayError,
  createAiOrchestrator,
  getOpenRouterBaseUrl,
} from './aiOrchestrator';
import {
  createRequireAdminMiddleware,
  createRequireAuthMiddleware,
  extractBearerToken,
  getFirebaseAdminStatus,
  isVerifiedAdminUser,
  verifyFirebaseIdToken,
  type AuthenticatedRequest,
  type TokenVerifier,
} from './auth';
import { currentMonthKey, type DataStore } from './db';
import {
  canUserHostRoom,
  canUserReadRoom,
  createCorsOptions,
  resolveAllowedOrigins,
  sanitizeIncomingBoardOperation,
  sanitizePublicRoomSummary,
  SlidingWindowRateLimiter,
} from './security';
import { cloneDefaultRegistry, cloneDefaultRoutes } from './seedData';

const PARTICIPANT_COLORS = [
  '#059669',
  '#0284c7',
  '#d97706',
  '#7c3aed',
  '#db2777',
  '#0d9488',
  '#2563eb',
];

export function getConfigurablePlanOverrides(): Partial<Record<PlanId, Partial<PlanConfig>>> {
  const overrides: Partial<Record<PlanId, Partial<PlanConfig>>> = {};
  const monthlyPrice = Number(process.env.PAYSTACK_PRICE_PRO_MONTHLY);
  const annualPrice = Number(process.env.PAYSTACK_PRICE_PRO_ANNUAL);
  const freeMax = Number(process.env.PAYSTACK_FREE_MAX_PARTICIPANTS);
  const proMax = Number(process.env.PAYSTACK_PRO_MAX_PARTICIPANTS);

  if (Number.isFinite(freeMax) && freeMax > 0) {
    overrides.free = { maxParticipantsPerRoom: freeMax };
  }
  if ((Number.isFinite(monthlyPrice) && monthlyPrice > 0) || (Number.isFinite(proMax) && proMax > 0)) {
    overrides.pro_monthly = {
      ...(Number.isFinite(monthlyPrice) && monthlyPrice > 0
        ? { priceNgn: monthlyPrice, priceDisplay: `₦${monthlyPrice.toLocaleString()} / mo` }
        : {}),
      ...(Number.isFinite(proMax) && proMax > 0 ? { maxParticipantsPerRoom: proMax } : {}),
    };
  }
  if (Number.isFinite(annualPrice) && annualPrice > 0) {
    overrides.pro_annual = {
      priceNgn: annualPrice,
      priceDisplay: `₦${annualPrice.toLocaleString()} / yr`,
    };
  }
  return overrides;
}

interface AiGeneratedElement {
  type: 'rect' | 'circle' | 'arrow' | 'text' | 'math' | 'highlight' | 'graph';
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  radius?: number;
  points?: number[];
  stroke?: string;
  fill?: string;
  color?: string;
  text?: string;
  fontSize?: number;
  latex?: string;
  label?: string;
  title?: string;
  xLabel?: string;
  yLabel?: string;
  series?: Array<{
    label: string;
    color: string;
    points: Array<{ x: number; y: number }>;
  }>;
}

function normalizeAiBoardElements(
  rawElements: AiGeneratedElement[] | undefined,
  stepPrefix: string
): WhiteboardElement[] {
  if (!Array.isArray(rawElements)) return [];
  const now = Date.now();
  return rawElements.slice(0, 12).map((item, idx): WhiteboardElement => {
    const base = {
      id: `${stepPrefix}_el_${idx}_${crypto.randomBytes(3).toString('hex')}`,
      authorId: 'ai_teacher',
      authorName: 'SI-Tutor AI',
      timestamp: now + idx,
      version: 1,
    };

    switch (item.type) {
      case 'rect':
        return {
          ...base,
          type: 'rect',
          x: Number(item.x) || 60,
          y: Number(item.y) || 120,
          width: Math.max(80, Math.min(420, Number(item.width) || 200)),
          height: Math.max(50, Math.min(260, Number(item.height) || 90)),
          stroke: item.stroke || '#059669',
          fill: item.fill || '#ecfdf5',
          label: item.label || item.text || '',
        };
      case 'circle':
        return {
          ...base,
          type: 'circle',
          x: Number(item.x) || 220,
          y: Number(item.y) || 220,
          radius: Math.max(24, Math.min(120, Number(item.radius) || 48)),
          stroke: item.stroke || '#0284c7',
          fill: item.fill || '#f0f9ff',
          label: item.label || item.text || '',
        };
      case 'arrow':
        return {
          ...base,
          type: 'arrow',
          points:
            Array.isArray(item.points) && item.points.length >= 4
              ? item.points.slice(0, 4).map(Number)
              : [180, 180, 340, 180],
          stroke: item.stroke || '#0f172a',
          label: item.label || '',
        };
      case 'math':
        return {
          ...base,
          type: 'math',
          x: Number(item.x) || 48,
          y: Number(item.y) || 72,
          latex: item.latex || item.text || 'E = mc^2',
          label: item.label || '',
          color: item.color || '#065f46',
        };
      case 'highlight':
        return {
          ...base,
          type: 'highlight',
          x: Number(item.x) || 480,
          y: Number(item.y) || 120,
          width: Math.max(140, Math.min(420, Number(item.width) || 320)),
          height: Math.max(60, Math.min(220, Number(item.height) || 100)),
          color: item.color || '#10b981',
          label: item.label || item.text || 'Key concept',
        };
      case 'graph':
        return {
          ...base,
          type: 'graph',
          x: Number(item.x) || 48,
          y: Number(item.y) || 160,
          width: Math.max(260, Math.min(500, Number(item.width) || 420)),
          height: Math.max(180, Math.min(340, Number(item.height) || 260)),
          title: item.title || 'Concept Plot',
          xLabel: item.xLabel || 'x',
          yLabel: item.yLabel || 'y',
          series:
            Array.isArray(item.series) && item.series.length > 0
              ? item.series.map((s, sIdx) => ({
                  label: s.label || `Series ${sIdx + 1}`,
                  color: s.color || (sIdx === 0 ? '#059669' : '#0284c7'),
                  points: Array.isArray(s.points)
                    ? s.points.map((p) => ({ x: Number(p.x) || 0, y: Number(p.y) || 0 }))
                    : [],
                }))
              : [
                  {
                    label: 'y = f(x)',
                    color: '#059669',
                    points: [
                      { x: 0, y: 0 },
                      { x: 1, y: 2 },
                      { x: 2, y: 4 },
                      { x: 3, y: 6 },
                    ],
                  },
                ],
        };
      case 'text':
      default:
        return {
          ...base,
          type: 'text',
          x: Number(item.x) || 48,
          y: Number(item.y) || 32,
          text: item.text || item.label || 'Lesson Note',
          fontSize: Math.max(13, Math.min(26, Number(item.fontSize) || 18)),
          color: item.color || '#064e3b',
          fontWeight: idx === 0 ? 'bold' : 'normal',
        };
    }
  });
}

export interface AppServerOptions {
  store: DataStore;
  verifyToken?: TokenVerifier;
  attachFrontend?: boolean;
  fetchImpl?: typeof fetch;
}

export async function createAppServer(options: AppServerOptions) {
  const {
    store,
    verifyToken = verifyFirebaseIdToken,
    attachFrontend = true,
    fetchImpl = fetch,
  } = options;

  const app = express();
  app.set('trust proxy', 1);

  const requireAuth = createRequireAuthMiddleware(verifyToken);
  const requireAdmin = createRequireAdminMiddleware(verifyToken);
  const aiRateLimiter = new SlidingWindowRateLimiter(
    Math.max(5, Number(process.env.AI_RATE_LIMIT_PER_MIN) || 24),
    60_000
  );
  const wsRateLimiter = new SlidingWindowRateLimiter(120, 10_000);

  // In-memory active room cache synchronized with persistent store
  const activeRoomsCache = new Map<string, ClassroomRoom>();
  const roomPersistQueues = new Map<string, Promise<void>>();

  async function getRoom(roomId: string): Promise<ClassroomRoom | null> {
    const cached = activeRoomsCache.get(roomId);
    if (cached) return cached;
    const loaded = await store.getRoomById(roomId);
    if (loaded) activeRoomsCache.set(loaded.id, loaded);
    return loaded;
  }

  function queuePersistRoom(room: ClassroomRoom): Promise<void> {
    activeRoomsCache.set(room.id, room);
    const prev = roomPersistQueues.get(room.id) || Promise.resolve();
    const next = prev
      .catch(() => {})
      .then(() => store.saveRoom(room))
      .catch((err) => console.error(`Failed to persist room ${room.id}:`, err));
    roomPersistQueues.set(room.id, next);
    return next;
  }

  const aiOrchestrator = createAiOrchestrator({
    getConfig: () => store.getAiConfig(),
    getSubscription: (userId) => store.getSubscription(userId),
    getMonthlyTokensUsed: async (userId) => {
      const usage = await store.getMonthlyUsage(userId);
      return usage.tokensUsed;
    },
    getMonthlyLessonsUsed: async (userId) => {
      const usage = await store.getMonthlyUsage(userId);
      return usage.lessonsUsed;
    },
    getPlanOverrides: getConfigurablePlanOverrides,
    recordUsage: (entry) => store.recordAiUsage(entry),
  });

  // Strict CORS configuration for Vercel frontend + EthioDeploy backend
  app.use(cors(createCorsOptions()));
  app.use((err: Error, _req: Request, res: Response, next: NextFunction) => {
    if (err?.message?.includes('CORS')) {
      return res.status(403).json({ error: err.message });
    }
    return next(err);
  });

  // Paystack webhook MUST receive raw unparsed JSON body for HMAC-SHA512 verification
  app.post(
    ['/api/payments/webhook', '/api/paystack/webhook'],
    express.raw({ type: 'application/json', limit: '1mb' }),
    async (req, res) => {
      const signature = req.header('x-paystack-signature');
      const webhookSecret = process.env.PAYSTACK_WEBHOOK_SECRET || process.env.PAYSTACK_SECRET_KEY;
      if (!webhookSecret) {
        return res
          .status(503)
          .json({ error: 'PAYSTACK_WEBHOOK_SECRET is not configured on the server.' });
      }
      const rawBody = Buffer.isBuffer(req.body)
        ? req.body
        : Buffer.from(JSON.stringify(req.body || {}));
      if (!verifyPaystackWebhookSignature(rawBody, signature, webhookSecret)) {
        return res.status(401).json({ error: 'Invalid Paystack webhook signature.' });
      }

      try {
        const payload = JSON.parse(rawBody.toString('utf8')) as PaystackWebhookPayload;
        const eventKey = buildPaystackWebhookEventKey(payload);
        const reference = String(payload.data?.reference || '').trim();
        const metadataUserId = String(payload.data?.metadata?.userId || '').trim();

        const txRecord = reference ? await store.getTransactionByReference(reference) : null;
        const targetUserId = txRecord?.userId || metadataUserId;

        if (!targetUserId && payload.event === 'charge.success') {
          return res.status(400).json({ error: 'Missing verified user binding on webhook payload.' });
        }

        const planId: PlanId =
          txRecord?.planId || payload.data?.metadata?.planId || 'pro_monthly';
        if (payload.event === 'charge.success' && payload.data?.status === 'success') {
          const amountCheck = verifyPaystackAmountAndCurrency({
            planId,
            paidAmountKobo: payload.data?.amount,
            currency: payload.data?.currency,
            expectedAmountKobo: txRecord?.amountKobo,
            planOverrides: getConfigurablePlanOverrides(),
          });
          if (!amountCheck.valid) {
            return res.status(400).json({ error: amountCheck.reason });
          }
        }

        const outcome = await store.applyPaymentAtomically({
          eventKey,
          eventType: String(payload.event || 'unknown'),
          reference: reference || undefined,
          userId: targetUserId,
          apply: ({ existingSub, userTransactions }) => {
            const safePayload: PaystackWebhookPayload = {
              ...payload,
              data: {
                ...payload.data,
                metadata: {
                  ...payload.data?.metadata,
                  userId: targetUserId,
                  planId,
                },
              },
            };
            return applyPaystackWebhookEvent({
              subscription: existingSub,
              transactions: userTransactions,
              payload: safePayload,
            });
          },
        });

        return res.status(200).json({ received: true, duplicate: outcome.duplicate });
      } catch (err) {
        console.error('Webhook processing error:', err);
        return res.status(400).json({ error: 'Malformed webhook payload.' });
      }
    }
  );

  app.use(express.json({ limit: '2mb' }));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 512 * 1024 });

  // Track active authenticated sockets per room
  const roomSockets = new Map<string, Set<{ ws: WebSocket; participantId: string }>>();

  function broadcastToRoom(roomId: string, payload: unknown, excludeParticipantId?: string) {
    const clients = roomSockets.get(roomId);
    if (!clients) return;
    const message = JSON.stringify(payload);
    for (const client of clients) {
      if (excludeParticipantId && client.participantId === excludeParticipantId) continue;
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(message);
      }
    }
  }

  wss.on('connection', (ws, req) => {
    const origin = req.headers.origin;
    if (origin) {
      const allowed = resolveAllowedOrigins();
      const clean = origin.replace(/\/+$/, '');
      const previewOk =
        process.env.NODE_ENV !== 'production' &&
        /^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.run\.app$/i.test(clean);
      if (!allowed.includes(clean) && !previewOk) {
        ws.send(JSON.stringify({ type: 'error', error: 'Origin not allowed.' }));
        ws.close(4403, 'Origin not allowed');
        return;
      }
    }

    let authenticated = false;
    let boundRoomId = '';
    let participantId = '';
    let clientEntry: { ws: WebSocket; participantId: string } | null = null;

    const authTimeout = setTimeout(() => {
      if (!authenticated) {
        ws.send(JSON.stringify({ type: 'error', error: 'WebSocket authentication timed out.' }));
        ws.close(4401, 'Authentication timeout');
      }
    }, 5000);

    ws.on('message', async (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as { type?: string; [key: string]: unknown };
        if (!msg || typeof msg.type !== 'string') return;

        // First message MUST be Firebase ID token authentication
        if (!authenticated) {
          if (msg.type !== 'auth') {
            ws.send(JSON.stringify({ type: 'error', error: 'Authenticate first before sending room events.' }));
            ws.close(4401, 'Authentication required');
            return;
          }

          clearTimeout(authTimeout);
          const token = typeof msg.token === 'string' ? msg.token.trim() : '';
          const requestedRoomId = typeof msg.roomId === 'string' ? msg.roomId.trim() : '';
          if (!token || !requestedRoomId) {
            ws.send(JSON.stringify({ type: 'error', error: 'Missing Firebase token or roomId.' }));
            ws.close(4401, 'Missing auth credentials');
            return;
          }

          let authUser;
          try {
            authUser = await verifyToken(token);
          } catch {
            ws.send(JSON.stringify({ type: 'error', error: 'Invalid or expired Firebase authentication token.' }));
            ws.close(4401, 'Invalid token');
            return;
          }

          const room = await getRoom(requestedRoomId);
          if (!room) {
            ws.send(JSON.stringify({ type: 'error', error: 'Classroom session not found.' }));
            ws.close(4404, 'Room not found');
            return;
          }

          // Strict membership validation: users must join via HTTP /api/rooms/join first
          if (!canUserReadRoom(room, authUser.uid)) {
            ws.send(
              JSON.stringify({
                type: 'error',
                error: 'Access denied. Join this classroom with an invite code before connecting.',
              })
            );
            ws.close(4403, 'Not a room member');
            return;
          }

          const onlineOthers = room.participants.filter(
            (p) => p.role !== 'ai_teacher' && p.online && p.id !== authUser.uid
          ).length;
          if (onlineOthers >= room.maxParticipants) {
            ws.send(
              JSON.stringify({
                type: 'error',
                error: `Classroom is at maximum capacity (${room.maxParticipants} participants).`,
              })
            );
            ws.close(4403, 'Room full');
            return;
          }

          authenticated = true;
          boundRoomId = room.id;
          participantId = authUser.uid;
          const nowIso = new Date().toISOString();
          const verifiedRole: 'host' | 'participant' =
            room.hostId === authUser.uid ? 'host' : 'participant';

          const existing = room.participants.find((p) => p.id === participantId);
          if (existing) {
            existing.online = true;
            existing.role = verifiedRole;
            existing.name = authUser.name || existing.name;
            existing.lastActiveAt = nowIso;
          } else {
            const newParticipant: ClassroomParticipant = {
              id: participantId,
              name: authUser.name,
              role: verifiedRole,
              color: PARTICIPANT_COLORS[room.participants.length % PARTICIPANT_COLORS.length],
              handRaised: false,
              canDraw: true,
              canChat: true,
              canSpeak: true,
              online: true,
              joinedAt: nowIso,
              lastActiveAt: nowIso,
            };
            room.participants.push(newParticipant);
          }

          const att = room.attendanceLog.find((a) => a.participantId === participantId);
          if (att) {
            att.status = 'present';
            att.lastSeenAt = nowIso;
          } else {
            room.attendanceLog.push({
              participantId,
              name: authUser.name,
              role: verifiedRole,
              joinedAt: nowIso,
              lastSeenAt: nowIso,
              status: 'present',
            });
          }

          room.updatedAt = nowIso;
          await queuePersistRoom(room);

          if (!roomSockets.has(boundRoomId)) {
            roomSockets.set(boundRoomId, new Set());
          }
          clientEntry = { ws, participantId };
          roomSockets.get(boundRoomId)!.add(clientEntry);

          ws.send(JSON.stringify({ type: 'room:init', room }));
          broadcastToRoom(
            boundRoomId,
            {
              type: 'participants:updated',
              participants: room.participants,
              attendanceLog: room.attendanceLog,
            },
            participantId
          );
          return;
        }

        // Rate limit authenticated WebSocket actions
        if (!wsRateLimiter.check(`${boundRoomId}:${participantId}`).allowed) {
          ws.send(JSON.stringify({ type: 'error', error: 'Rate limit exceeded. Slow down briefly.' }));
          return;
        }

        const currentRoom = await getRoom(boundRoomId);
        if (!currentRoom) return;
        const actor = currentRoom.participants.find((p) => p.id === participantId);
        if (!actor) return;

        const isVerifiedHost = canUserHostRoom(currentRoom, participantId);
        const tsIso = new Date().toISOString();
        actor.lastActiveAt = tsIso;

        switch (msg.type) {
          case 'cursor:move': {
            const x = Number(msg.x);
            const y = Number(msg.y);
            if (!Number.isFinite(x) || !Number.isFinite(y)) return;
            actor.cursor = { x, y };
            broadcastToRoom(
              boundRoomId,
              {
                type: 'cursor:moved',
                participantId,
                name: actor.name,
                color: actor.color,
                x,
                y,
              },
              participantId
            );
            break;
          }

          case 'board:op': {
            if (!actor.canDraw && !isVerifiedHost) {
              ws.send(
                JSON.stringify({
                  type: 'error',
                  error: 'Drawing permission is currently restricted by the host.',
                })
              );
              return;
            }
            const sanitized = sanitizeIncomingBoardOperation(
              msg.op,
              actor.id,
              actor.name,
              isVerifiedHost
            );
            if (!sanitized.valid) {
              ws.send(JSON.stringify({ type: 'error', error: sanitized.error }));
              return;
            }
            const op: BoardOperation = sanitized.op;
            currentRoom.elements = applyBoardOperation(currentRoom.elements, op);
            currentRoom.replayLog.push({ seq: currentRoom.replayLog.length, op });
            if (currentRoom.replayLog.length > 2000) {
              currentRoom.replayLog = currentRoom.replayLog.slice(-2000);
            }
            currentRoom.updatedAt = tsIso;
            void queuePersistRoom(currentRoom);
            broadcastToRoom(boundRoomId, { type: 'board:op', op, elements: currentRoom.elements });
            break;
          }

          case 'chat:send': {
            if (!actor.canChat && !isVerifiedHost) {
              ws.send(JSON.stringify({ type: 'error', error: 'Chat permission is muted by the host.' }));
              return;
            }
            const text = String(msg.text || '').trim().slice(0, 1500);
            if (!text) return;
            const chatMsg = {
              id: `msg_${crypto.randomBytes(5).toString('hex')}`,
              senderId: actor.id,
              senderName: actor.name,
              senderRole: isVerifiedHost ? ('host' as const) : ('participant' as const),
              text,
              type: (msg.messageType === 'question' ? 'question' : 'chat') as 'question' | 'chat',
              timestamp: tsIso,
            };
            currentRoom.messages.push(chatMsg);
            currentRoom.updatedAt = tsIso;
            void queuePersistRoom(currentRoom);
            broadcastToRoom(boundRoomId, { type: 'chat:message', message: chatMsg });
            break;
          }

          case 'hand:toggle': {
            actor.handRaised = typeof msg.raised === 'boolean' ? msg.raised : !actor.handRaised;
            currentRoom.updatedAt = tsIso;
            void queuePersistRoom(currentRoom);
            broadcastToRoom(boundRoomId, {
              type: 'participants:updated',
              participants: currentRoom.participants,
              attendanceLog: currentRoom.attendanceLog,
            });
            break;
          }

          case 'poll:create': {
            if (!isVerifiedHost) {
              ws.send(JSON.stringify({ type: 'error', error: 'Only the session host can launch live polls.' }));
              return;
            }
            const question = String(msg.question || '').trim().slice(0, 240);
            const rawOpts = Array.isArray(msg.options) ? msg.options : [];
            const optionsList = rawOpts
              .map((o, idx) => ({ id: `opt_${idx}`, text: String(o).trim().slice(0, 120), votes: 0 }))
              .filter((o) => o.text.length > 0)
              .slice(0, 5);
            if (!question || optionsList.length < 2) return;
            const poll = {
              id: `poll_${crypto.randomBytes(4).toString('hex')}`,
              question,
              options: optionsList,
              voterIds: {},
              createdBy: actor.name,
              isOpen: true,
              createdAt: tsIso,
            };
            currentRoom.polls.unshift(poll);
            currentRoom.updatedAt = tsIso;
            void queuePersistRoom(currentRoom);
            broadcastToRoom(boundRoomId, { type: 'polls:updated', polls: currentRoom.polls });
            break;
          }

          case 'poll:vote': {
            const pollId = String(msg.pollId || '');
            const optionId = String(msg.optionId || '');
            const poll = currentRoom.polls.find((p) => p.id === pollId && p.isOpen);
            if (!poll) return;
            const prevOptionId = poll.voterIds[participantId];
            if (prevOptionId === optionId) return;
            if (prevOptionId) {
              const prevOpt = poll.options.find((o) => o.id === prevOptionId);
              if (prevOpt && prevOpt.votes > 0) prevOpt.votes -= 1;
            }
            const nextOpt = poll.options.find((o) => o.id === optionId);
            if (!nextOpt) return;
            nextOpt.votes += 1;
            poll.voterIds[participantId] = optionId;
            currentRoom.updatedAt = tsIso;
            void queuePersistRoom(currentRoom);
            broadcastToRoom(boundRoomId, { type: 'polls:updated', polls: currentRoom.polls });
            break;
          }

          case 'poll:close': {
            if (!isVerifiedHost) {
              ws.send(JSON.stringify({ type: 'error', error: 'Only the host can close polls.' }));
              return;
            }
            const poll = currentRoom.polls.find((p) => p.id === String(msg.pollId || ''));
            if (poll) {
              poll.isOpen = false;
              currentRoom.updatedAt = tsIso;
              void queuePersistRoom(currentRoom);
              broadcastToRoom(boundRoomId, { type: 'polls:updated', polls: currentRoom.polls });
            }
            break;
          }

          case 'material:add': {
            if (!actor.canChat && !isVerifiedHost) {
              ws.send(JSON.stringify({ type: 'error', error: 'Sharing materials is currently restricted by the host.' }));
              return;
            }
            const title = String(msg.title || '').trim().slice(0, 140);
            const content = String(msg.content || '').trim().slice(0, 8000);
            if (!title || !content) return;
            const mat = {
              id: `mat_${crypto.randomBytes(4).toString('hex')}`,
              title,
              kind: (msg.kind === 'document' || msg.kind === 'exercise' ? msg.kind : 'note') as
                | 'document'
                | 'note'
                | 'exercise',
              content,
              uploadedBy: actor.name,
              createdAt: tsIso,
            };
            currentRoom.materials.unshift(mat);
            currentRoom.updatedAt = tsIso;
            void queuePersistRoom(currentRoom);
            broadcastToRoom(boundRoomId, { type: 'materials:updated', materials: currentRoom.materials });
            break;
          }

          case 'host:permission': {
            if (!isVerifiedHost) {
              ws.send(JSON.stringify({ type: 'error', error: 'Only the host can modify participant permissions.' }));
              return;
            }
            const target = currentRoom.participants.find((p) => p.id === String(msg.targetId || ''));
            if (!target || target.role === 'ai_teacher' || target.id === currentRoom.hostId) return;
            if (typeof msg.canDraw === 'boolean') target.canDraw = msg.canDraw;
            if (typeof msg.canChat === 'boolean') target.canChat = msg.canChat;
            if (typeof msg.canSpeak === 'boolean') target.canSpeak = msg.canSpeak;
            if (typeof msg.handRaised === 'boolean') target.handRaised = msg.handRaised;
            currentRoom.updatedAt = tsIso;
            void queuePersistRoom(currentRoom);
            broadcastToRoom(boundRoomId, {
              type: 'participants:updated',
              participants: currentRoom.participants,
              attendanceLog: currentRoom.attendanceLog,
            });
            break;
          }

          case 'snapshot:save': {
            if (!isVerifiedHost && !actor.canDraw) {
              ws.send(JSON.stringify({ type: 'error', error: 'Drawing permission required to save snapshots.' }));
              return;
            }
            const title = String(msg.title || `Snapshot ${currentRoom.snapshots.length + 1}`).slice(0, 140);
            const snap = {
              id: `snap_${crypto.randomBytes(4).toString('hex')}`,
              title,
              elements: [...currentRoom.elements],
              createdAt: tsIso,
              authorName: actor.name,
              notes: String(msg.notes || '').slice(0, 500),
            };
            currentRoom.snapshots.unshift(snap);
            currentRoom.updatedAt = tsIso;
            void queuePersistRoom(currentRoom);
            broadcastToRoom(boundRoomId, { type: 'snapshots:updated', snapshots: currentRoom.snapshots });
            break;
          }
        }
      } catch (err) {
        console.error('WS message parse error:', err);
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      if (!authenticated || !boundRoomId) return;
      const clients = roomSockets.get(boundRoomId);
      if (clients && clientEntry) {
        clients.delete(clientEntry);
      }
      void getRoom(boundRoomId).then((currentRoom) => {
        if (!currentRoom) return;
        const p = currentRoom.participants.find((item) => item.id === participantId);
        if (p) {
          p.online = false;
          p.cursor = undefined;
        }
        const attRecord = currentRoom.attendanceLog.find((a) => a.participantId === participantId);
        if (attRecord) {
          attRecord.lastSeenAt = new Date().toISOString();
        }
        void queuePersistRoom(currentRoom);
        broadcastToRoom(boundRoomId, {
          type: 'participants:updated',
          participants: currentRoom.participants,
          attendanceLog: currentRoom.attendanceLog,
        });
      });
    });
  });

  // --- API ROUTES ---

  // Health Check (no secrets leaked)
  app.get('/api/health', async (_req, res) => {
    const dbConnected = await store.ping();
    const firebaseStatus = getFirebaseAdminStatus();
    const statusCode = dbConnected ? 200 : 503;
    return res.status(statusCode).json({
      status: dbConnected ? 'ok' : 'degraded',
      storage: store.kind,
      databaseConnected: dbConnected,
      firebaseAdminReady: firebaseStatus.initialized || firebaseStatus.hasServiceAccount,
      timestamp: new Date().toISOString(),
    });
  });

  // Authenticated Learner Profile Sync
  app.get('/api/profile', requireAuth, async (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const existing = await store.getUser(user.uid);
    return res.json({
      profile: existing || {
        uid: user.uid,
        displayName: user.name,
        audience: 'working_professional',
        experienceLevel: 'intermediate',
        goals: '',
        subjects: ['Financial Modeling', 'Data Analytics'],
        onboardingCompleted: false,
      },
    });
  });

  app.put('/api/profile', requireAuth, async (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const body = (req.body || {}) as Partial<LearnerProfile>;
    const existing = await store.getUser(user.uid);
    const saved = await store.upsertUser({
      uid: user.uid,
      email: user.email,
      displayName: String(body.displayName || user.name || 'Learner').slice(0, 120),
      audience: (body.audience || 'working_professional') as AudienceSegment,
      experienceLevel: (body.experienceLevel || 'intermediate') as ExperienceLevel,
      goals: String(body.goals || '').slice(0, 500),
      subjects: Array.isArray(body.subjects)
        ? body.subjects.map((s) => String(s).slice(0, 80)).slice(0, 20)
        : [],
      onboardingCompleted:
        typeof body.onboardingCompleted === 'boolean'
          ? body.onboardingCompleted
          : Boolean(existing?.onboardingCompleted),
    });
    return res.json({ profile: saved });
  });

  // 1. Plan & Paystack Configuration (public non-secret config)
  app.get('/api/paystack/config', (_req, res) => {
    const overrides = getConfigurablePlanOverrides();
    const plans: PlanConfig[] = (['free', 'pro_monthly', 'pro_annual'] as PlanId[]).map((id) =>
      getPlanConfig(id, overrides)
    );
    res.json({
      configured: Boolean(process.env.PAYSTACK_SECRET_KEY && process.env.PAYSTACK_PUBLIC_KEY),
      webhookConfigured: Boolean(process.env.PAYSTACK_WEBHOOK_SECRET || process.env.PAYSTACK_SECRET_KEY),
      publicKey: process.env.PAYSTACK_PUBLIC_KEY || '',
      plans,
    });
  });

  app.get('/api/billing/status', requireAuth, async (req: AuthenticatedRequest, res) => {
    const userId = req.authUser!.uid;
    const [sub, userTransactions, usage] = await Promise.all([
      store.getSubscription(userId),
      store.listTransactions(userId),
      store.getMonthlyUsage(userId),
    ]);
    const effectivePlanId = resolveEffectivePlanId(sub);
    const overrides = getConfigurablePlanOverrides();
    const planConfig = getPlanConfig(effectivePlanId, overrides);

    return res.json({
      subscription: sub,
      effectivePlanId,
      planConfig,
      transactions: userTransactions,
      monthlyLessonsUsed: usage.lessonsUsed,
      monthlyTokensUsed: usage.tokensUsed,
    });
  });

  app.post('/api/paystack/initialize', requireAuth, async (req: AuthenticatedRequest, res) => {
    const secretKey = process.env.PAYSTACK_SECRET_KEY;
    const publicKey = process.env.PAYSTACK_PUBLIC_KEY || '';
    if (!secretKey) {
      return res.status(503).json({
        error: 'Paystack is not configured on the server. Set PAYSTACK_SECRET_KEY and PAYSTACK_PUBLIC_KEY.',
      });
    }

    // Bind strictly to authenticated Firebase user UID (never trust client userId)
    const userId = req.authUser!.uid;
    const billingEmail = String(req.authUser!.email || req.body?.email || '').trim().toLowerCase();
    const planId = String(req.body?.planId || '') as PlanId;
    const requestedCallback = String(req.body?.callbackUrl || '').trim();
    const allowedOrigins = resolveAllowedOrigins();
    const safeCallback =
      requestedCallback && allowedOrigins.some((o) => requestedCallback.startsWith(o))
        ? requestedCallback
        : process.env.FRONTEND_URL || process.env.APP_URL || '';

    if (!billingEmail || !billingEmail.includes('@') || (planId !== 'pro_monthly' && planId !== 'pro_annual')) {
      return res.status(400).json({ error: 'Valid email and paid planId (pro_monthly or pro_annual) are required.' });
    }

    const plan = getPlanConfig(planId, getConfigurablePlanOverrides());
    const amountKobo = Math.round(plan.priceNgn * 100);
    const reference = `sit_${planId}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

    const planCodeEnvName = plan.paystackPlanCodeEnv;
    const planCode = planCodeEnvName ? process.env[planCodeEnvName] : undefined;

    try {
      const paystackRes = await fetchImpl('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secretKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email: billingEmail,
          amount: amountKobo,
          currency: 'NGN',
          reference,
          ...(planCode ? { plan: planCode } : {}),
          ...(safeCallback ? { callback_url: safeCallback } : {}),
          metadata: {
            userId,
            planId,
            platform: 'SI-Tutor',
          },
        }),
      });

      const data = (await paystackRes.json()) as {
        status?: boolean;
        message?: string;
        data?: { authorization_url?: string; access_code?: string; reference?: string };
      };

      if (!paystackRes.ok || !data.status || !data.data?.authorization_url) {
        return res.status(502).json({
          error: data.message || 'Paystack rejected transaction initialization.',
        });
      }

      const finalReference = data.data.reference || reference;
      await store.recordTransaction({
        reference: finalReference,
        userId,
        email: billingEmail,
        planId,
        amountKobo,
        currency: 'NGN',
        status: 'initialized',
        createdAt: new Date().toISOString(),
      });

      return res.json({
        authorizationUrl: data.data.authorization_url,
        accessCode: data.data.access_code,
        reference: finalReference,
        publicKey,
      });
    } catch (err) {
      console.error('Paystack initialize error:', err);
      return res.status(502).json({ error: 'Failed to reach Paystack initialization API.' });
    }
  });

  app.get('/api/paystack/verify/:reference', requireAuth, async (req: AuthenticatedRequest, res) => {
    const secretKey = process.env.PAYSTACK_SECRET_KEY;
    if (!secretKey) {
      return res.status(503).json({
        error: 'PAYSTACK_SECRET_KEY is not configured on the server.',
      });
    }

    const userId = req.authUser!.uid;
    const reference = String(req.params.reference || '').trim();
    if (!reference || !/^[a-zA-Z0-9_\-]+$/.test(reference)) {
      return res.status(400).json({ error: 'Invalid payment reference.' });
    }

    const existingTx = await store.getTransactionByReference(reference);
    if (existingTx && existingTx.userId !== userId) {
      return res.status(403).json({ error: 'This payment reference belongs to another account.' });
    }

    try {
      const verifyRes = await fetchImpl(
        `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
        {
          headers: { Authorization: `Bearer ${secretKey}` },
        }
      );
      const data = (await verifyRes.json()) as {
        status?: boolean;
        message?: string;
        data?: PaystackWebhookPayload['data'];
      };

      if (!verifyRes.ok || !data.status || !data.data) {
        return res.status(502).json({ error: data.message || 'Paystack verification failed.' });
      }

      const metaUserId = String(data.data.metadata?.userId || '').trim();
      if (metaUserId && metaUserId !== userId) {
        return res.status(403).json({ error: 'Transaction metadata does not match authenticated user.' });
      }
      if (!existingTx && !metaUserId) {
        return res.status(403).json({ error: 'Transaction is not bound to the authenticated user.' });
      }

      const txStatus = data.data.status;
      if (txStatus !== 'success') {
        if (existingTx) {
          await store.recordTransaction({
            ...existingTx,
            status: txStatus === 'abandoned' ? 'abandoned' : 'failed',
          });
        }
        return res.json({ verified: false, status: txStatus || 'failed' });
      }

      const planId: PlanId = existingTx?.planId || data.data.metadata?.planId || 'pro_monthly';
      const amountCheck = verifyPaystackAmountAndCurrency({
        planId,
        paidAmountKobo: data.data.amount,
        currency: data.data.currency,
        expectedAmountKobo: existingTx?.amountKobo,
        planOverrides: getConfigurablePlanOverrides(),
      });
      if (!amountCheck.valid) {
        return res.status(400).json({ error: amountCheck.reason || 'Payment amount or currency mismatch.' });
      }

      const outcome = await store.applyPaymentAtomically({
        reference,
        eventType: 'verify.charge.success',
        userId,
        apply: ({ existingSub, existingTx: lockedTx, userTransactions }) => {
          if (lockedTx?.status === 'success' && existingSub) {
            return { subscription: existingSub, transactions: userTransactions };
          }
          return applyPaystackWebhookEvent({
            subscription: existingSub,
            transactions: userTransactions,
            payload: {
              event: 'charge.success',
              data: {
                ...data.data,
                reference,
                metadata: {
                  ...data.data?.metadata,
                  userId,
                  planId,
                },
              },
            },
          });
        },
      });

      return res.json({
        verified: true,
        status: 'success',
        subscription: outcome.subscription,
      });
    } catch (err) {
      console.error('Paystack verify error:', err);
      return res.status(502).json({ error: 'Unable to verify Paystack transaction.' });
    }
  });

  app.post('/api/paystack/cancel', requireAuth, async (req: AuthenticatedRequest, res) => {
    const userId = req.authUser!.uid;
    const sub = await store.getSubscription(userId);
    if (!sub || sub.planId === 'free') {
      return res.status(400).json({ error: 'No active paid subscription found to cancel.' });
    }

    const secretKey = process.env.PAYSTACK_SECRET_KEY;
    if (secretKey && sub.paystackSubscriptionCode) {
      try {
        await fetchImpl('https://api.paystack.co/subscription/disable', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${secretKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            code: sub.paystackSubscriptionCode,
            token: String(req.body?.emailToken || ''),
          }),
        });
      } catch (err) {
        console.error('Paystack subscription disable warning:', err);
      }
    }

    const updated = {
      ...sub,
      status: 'canceled' as const,
      updatedAt: new Date().toISOString(),
    };
    await store.saveSubscription(updated);
    return res.json({ subscription: updated });
  });

  app.post('/api/paystack/downgrade', requireAuth, async (req: AuthenticatedRequest, res) => {
    const userId = req.authUser!.uid;
    const sub = await store.getSubscription(userId);
    if (!sub) {
      return res.json({ effectivePlanId: 'free' });
    }
    const updated = {
      ...sub,
      planId: 'free' as const,
      status: 'active' as const,
      updatedAt: new Date().toISOString(),
    };
    await store.saveSubscription(updated);
    return res.json({ subscription: updated, effectivePlanId: 'free' });
  });

  // 2. Classroom Rooms API (public summaries omit inviteCodes/hostIds/private payloads)
  app.get('/api/rooms', async (req, res) => {
    let uid: string | undefined;
    const token = extractBearerToken(req.header('authorization'));
    if (token) {
      try {
        const verified = await verifyToken(token);
        uid = verified.uid;
      } catch {
        // Ignore invalid optional token and return only public rooms
      }
    }

    const rooms = await store.listDiscoverableRooms(uid);
    const summaries = rooms.map((r) => sanitizePublicRoomSummary(activeRoomsCache.get(r.id) || r));
    return res.json({ rooms: summaries });
  });

  // Protected room read: only host or joined participants may view room details & inviteCode
  app.get('/api/rooms/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '').trim();
    const room = await getRoom(id);
    if (!room) {
      return res.status(404).json({ error: 'Classroom room not found.' });
    }
    if (!canUserReadRoom(room, req.authUser!.uid)) {
      return res.status(403).json({
        error: 'Access denied. Join this classroom with an invite code to view room details.',
      });
    }
    return res.json({ room });
  });

  // Explicit join endpoint: requires inviteCode for private rooms, or roomId when room isPublic
  app.post('/api/rooms/join', requireAuth, async (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const inviteCode = String(req.body?.inviteCode || '').trim();
    const roomId = String(req.body?.roomId || '').trim();

    let room: ClassroomRoom | null = null;
    if (inviteCode) {
      room = await store.getRoomByInviteCode(inviteCode);
      if (room && activeRoomsCache.has(room.id)) {
        room = activeRoomsCache.get(room.id)!;
      }
    } else if (roomId) {
      room = await getRoom(roomId);
      if (room && !room.isPublic && !canUserReadRoom(room, user.uid)) {
        return res.status(403).json({
          error: 'Private classrooms require a valid invite code.',
        });
      }
    } else {
      return res.status(400).json({ error: 'Provide an inviteCode or public roomId to join.' });
    }

    if (!room) {
      return res.status(404).json({ error: 'Classroom session not found. Check the invite code.' });
    }

    const alreadyMember = canUserReadRoom(room, user.uid);
    if (!alreadyMember) {
      const onlineHumans = room.participants.filter(
        (p) => p.role !== 'ai_teacher' && p.online
      ).length;
      const capCheck = evaluateEntitlement(null, 'join_room', {
        currentParticipantCount: onlineHumans,
        requestedMaxParticipants: room.maxParticipants,
        planOverrides: getConfigurablePlanOverrides(),
      });
      if (!capCheck.allowed) {
        return res.status(403).json({ error: capCheck.reason });
      }
    }

    const nowIso = new Date().toISOString();
    const assignedRole: 'host' | 'participant' = room.hostId === user.uid ? 'host' : 'participant';
    const existing = room.participants.find((p) => p.id === user.uid);
    if (existing) {
      existing.name = user.name || existing.name;
      existing.role = assignedRole;
      existing.lastActiveAt = nowIso;
    } else {
      room.participants.push({
        id: user.uid,
        name: user.name,
        role: assignedRole,
        color: PARTICIPANT_COLORS[room.participants.length % PARTICIPANT_COLORS.length],
        handRaised: false,
        canDraw: true,
        canChat: true,
        canSpeak: true,
        online: false,
        joinedAt: nowIso,
        lastActiveAt: nowIso,
      });
    }
    if (!room.attendanceLog.some((a) => a.participantId === user.uid)) {
      room.attendanceLog.push({
        participantId: user.uid,
        name: user.name,
        role: assignedRole,
        joinedAt: nowIso,
        lastSeenAt: nowIso,
        status: 'present',
      });
    }
    room.updatedAt = nowIso;
    await queuePersistRoom(room);

    return res.json({ room });
  });

  app.post('/api/rooms', requireAuth, async (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const userId = user.uid;
    const hostName = user.name.slice(0, 64);
    const title = String(req.body?.title || 'Live SI-Tutor Session').trim().slice(0, 160);
    const topic = String(req.body?.topic || title).trim().slice(0, 240);
    const mode: ClassroomMode =
      req.body?.mode === 'classroom_large' || req.body?.mode === 'personal'
        ? req.body.mode
        : 'classroom_small';
    const isPublic = Boolean(req.body?.isPublic);
    const requestedMax = Math.max(
      1,
      Math.min(
        250,
        Number(req.body?.maxParticipants) || (mode === 'personal' ? 1 : mode === 'classroom_large' ? 50 : 5)
      )
    );
    const audience = (req.body?.audience || 'working_professional') as AudienceSegment;
    const experienceLevel = (req.body?.experienceLevel || 'intermediate') as ExperienceLevel;

    if (mode === 'classroom_large' || requestedMax > 5) {
      const sub = await store.getSubscription(userId);
      const entitlement = evaluateEntitlement(sub, 'create_large_classroom', {
        requestedMaxParticipants: requestedMax,
        planOverrides: getConfigurablePlanOverrides(),
      });
      if (!entitlement.allowed) {
        return res.status(403).json({
          error: entitlement.reason,
          requiredPlan: entitlement.requiredPlan,
        });
      }
    }

    const now = new Date().toISOString();
    const roomId = `room_${crypto.randomBytes(4).toString('hex')}`;
    const inviteCode = `SI-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    const initialElements: WhiteboardElement[] = [
      {
        id: `init_title_${Date.now()}`,
        type: 'text',
        x: 40,
        y: 32,
        text: topic,
        fontSize: 22,
        fontWeight: 'bold',
        color: '#064e3b',
        authorId: 'ai_teacher',
        authorName: 'SI-Tutor AI',
        timestamp: Date.now(),
        version: 1,
      },
    ];

    const newRoom: ClassroomRoom = {
      id: roomId,
      inviteCode,
      title,
      topic,
      mode,
      isPublic,
      maxParticipants: mode === 'personal' ? 2 : requestedMax,
      hostId: userId,
      hostName,
      participants: [
        {
          id: 'ai_teacher',
          name: 'SI-Tutor AI Teacher',
          role: 'ai_teacher',
          color: '#059669',
          handRaised: false,
          canDraw: true,
          canChat: true,
          canSpeak: true,
          online: true,
          joinedAt: now,
          lastActiveAt: now,
        },
        {
          id: userId,
          name: hostName,
          role: 'host',
          color: '#0284c7',
          handRaised: false,
          canDraw: true,
          canChat: true,
          canSpeak: true,
          online: true,
          joinedAt: now,
          lastActiveAt: now,
        },
      ],
      attendanceLog: [
        {
          participantId: userId,
          name: hostName,
          role: 'host',
          joinedAt: now,
          lastSeenAt: now,
          status: 'present',
        },
      ],
      elements: initialElements,
      replayLog: initialElements.map((el, seq) => ({
        seq,
        op: {
          kind: 'create',
          element: el,
          actorId: 'ai_teacher',
          actorName: 'SI-Tutor AI',
          at: el.timestamp,
        },
      })),
      snapshots: [],
      messages: [
        {
          id: `msg_${Date.now()}`,
          senderId: 'ai_teacher',
          senderName: 'SI-Tutor AI Teacher',
          senderRole: 'ai_teacher',
          text: `Classroom "${title}" is ready. Generate a structured lesson or share materials to begin teaching.`,
          type: 'system',
          timestamp: now,
        },
      ],
      polls: [],
      materials: [],
      orchestration: createOrchestrationSession({
        lessonId: `les_${roomId}`,
        topic,
        audience,
        experienceLevel,
        sourceType: 'topic',
        steps: [],
      }),
      sessionSummary: '',
      createdAt: now,
      updatedAt: now,
    };

    await queuePersistRoom(newRoom);
    return res.status(201).json({ room: newRoom });
  });

  app.post('/api/rooms/:id/orchestration', requireAuth, async (req: AuthenticatedRequest, res) => {
    const room = await getRoom(String(req.params.id || ''));
    if (!room) return res.status(404).json({ error: 'Room not found.' });

    if (!canUserHostRoom(room, req.authUser!.uid)) {
      return res.status(403).json({
        error: 'Only the classroom host can advance or modify the live lesson flow.',
      });
    }

    const action = String(req.body?.action || '');
    let nextOrch = room.orchestration;

    if (action === 'next') {
      nextOrch = advanceConcept(nextOrch);
    } else if (action === 'jump') {
      nextOrch = jumpToConcept(nextOrch, Number(req.body?.stepIndex) || 0);
    } else if (action === 'resume') {
      nextOrch = resolveInterruptionAndResume(nextOrch);
    } else if (action === 'check') {
      nextOrch = triggerUnderstandingCheck(nextOrch);
    }

    room.orchestration = nextOrch;
    const activeStep = nextOrch.steps[nextOrch.currentStepIndex];
    if ((action === 'next' || action === 'jump') && activeStep && activeStep.boardElements.length > 0) {
      room.elements = activeStep.boardElements;
      room.replayLog.push({
        seq: room.replayLog.length,
        op: {
          kind: 'replace_all',
          elements: activeStep.boardElements,
          actorId: 'ai_teacher',
          actorName: 'SI-Tutor AI',
          at: Date.now(),
        },
      });
      broadcastToRoom(room.id, {
        type: 'board:op',
        op: { kind: 'replace_all', elements: room.elements },
        elements: room.elements,
      });
    }

    if (action === 'next' || action === 'jump' || action === 'resume') {
      const msg = {
        id: `msg_${crypto.randomBytes(4).toString('hex')}`,
        senderId: 'ai_teacher',
        senderName: 'SI-Tutor AI Teacher',
        senderRole: 'ai_teacher' as const,
        text:
          action === 'resume' && activeStep
            ? `Resuming lesson at "${activeStep.title}": ${activeStep.explanation}`
            : nextOrch.status === 'completed'
              ? `Lesson complete on "${nextOrch.topic}". Review takeaways or attempt the practice exercise.`
              : activeStep
                ? `${activeStep.title}: ${activeStep.explanation}`
                : 'Lesson step updated.',
        type: 'ai_lesson' as const,
        timestamp: new Date().toISOString(),
      };
      room.messages.push(msg);
      broadcastToRoom(room.id, { type: 'chat:message', message: msg });
    }

    room.updatedAt = new Date().toISOString();
    await queuePersistRoom(room);
    broadcastToRoom(room.id, { type: 'orchestration:updated', orchestration: room.orchestration });
    return res.json({ orchestration: room.orchestration, elements: room.elements });
  });

  // 3. Centralized OpenRouter AI Gateway, Model Registry & Orchestration Routes
  app.get('/api/ai/gateway', requireAuth, async (req: AuthenticatedRequest, res) => {
    const userId = req.authUser!.uid;
    const isAdmin = isVerifiedAdminUser(req.authUser);

    const [aiConfig, sub, usage, allLogs] = await Promise.all([
      store.getAiConfig(),
      store.getSubscription(userId),
      store.getMonthlyUsage(userId),
      store.listAiUsageLogs(isAdmin ? 100 : 50),
    ]);

    const visibleLogs = isAdmin ? allLogs : allLogs.filter((l) => l.userId === userId);
    const summary = summarizeAiUsage({
      logs: visibleLogs,
      userId,
      subscription: sub,
      monthlyLessonsUsed: usage.lessonsUsed,
      planOverrides: getConfigurablePlanOverrides(),
    });
    summary.userMonthlyTokensUsed = Math.max(summary.userMonthlyTokensUsed, usage.tokensUsed);

    return res.json({
      configured: Boolean(process.env.OPENROUTER_API_KEY?.trim()),
      baseUrl: getOpenRouterBaseUrl(),
      isAdmin,
      models: aiConfig.models,
      capabilityRoutes: aiConfig.capabilityRoutes,
      usageSummary: summary,
      recentLogs: visibleLogs.slice(0, 25),
    });
  });

  app.post('/api/ai/gateway/config', requireAdmin, async (req: AuthenticatedRequest, res) => {
    const aiConfig = await store.getAiConfig();
    let registry = [...aiConfig.models];
    let routes = { ...aiConfig.capabilityRoutes };

    if (req.body?.action === 'reset_defaults') {
      registry = cloneDefaultRegistry();
      routes = cloneDefaultRoutes();
      await Promise.all([store.saveAiRegistry(registry), store.saveAiCapabilityRoutes(routes)]);
      return res.json({ models: registry, capabilityRoutes: routes });
    }

    if (req.body?.registerModel) {
      const rm = req.body.registerModel as Partial<OpenRouterModelSpec>;
      const id = String(rm.id || '').trim();
      const label = String(rm.label || id).trim().slice(0, 80);
      const provider = String(rm.provider || id.split('/')[0] || 'OpenRouter').trim().slice(0, 40);
      if (!id || !id.includes('/')) {
        return res
          .status(400)
          .json({ error: 'Model ID must be a valid OpenRouter slug (e.g. openai/gpt-4o).' });
      }
      const existingIdx = registry.findIndex((m) => m.id === id);
      const spec: OpenRouterModelSpec = {
        id,
        label,
        provider,
        capabilities: {
          text: rm.capabilities?.text !== false,
          image: Boolean(rm.capabilities?.image),
          audio: Boolean(rm.capabilities?.audio),
          tools: Boolean(rm.capabilities?.tools),
          structuredOutput: Boolean(rm.capabilities?.structuredOutput),
          reasoning: Boolean(rm.capabilities?.reasoning),
        },
        contextWindow: Math.max(4096, Number(rm.contextWindow) || 128000),
        promptCostPer1M: Math.max(0, Number(rm.promptCostPer1M) || 0),
        completionCostPer1M: Math.max(0, Number(rm.completionCostPer1M) || 0),
        recommendedFor: Array.isArray(rm.recommendedFor) ? rm.recommendedFor : ['tutoring'],
        enabled: rm.enabled !== false,
      };
      if (existingIdx >= 0) {
        registry[existingIdx] = spec;
      } else {
        registry.push(spec);
      }
      await store.saveAiRegistry(registry);
      return res.json({ models: registry, capabilityRoutes: routes });
    }

    if (req.body?.toggleModelId) {
      const targetId = String(req.body.toggleModelId);
      const model = registry.find((m) => m.id === targetId);
      if (!model) {
        return res.status(404).json({ error: 'Model not found in registry.' });
      }
      model.enabled = typeof req.body.enabled === 'boolean' ? req.body.enabled : !model.enabled;
      await store.saveAiRegistry(registry);
      return res.json({ models: registry, capabilityRoutes: routes });
    }

    const capability = String(req.body?.capability || '') as AiCapability;
    if (!routes[capability]) {
      return res.status(400).json({ error: 'Invalid AI capability specified.' });
    }

    const primaryModelId = String(req.body?.primaryModelId || '').trim();
    if (!registry.some((m) => m.id === primaryModelId)) {
      return res.status(400).json({ error: 'Primary model must exist in the central model registry.' });
    }

    const rawFallbacks = Array.isArray(req.body?.fallbackModelIds)
      ? req.body.fallbackModelIds.map((id: unknown) => String(id).trim())
      : routes[capability].fallbackModelIds;
    const validFallbacks = rawFallbacks.filter(
      (id: string) => id !== primaryModelId && registry.some((m) => m.id === id)
    );

    const existing = routes[capability];
    routes[capability] = {
      ...existing,
      primaryModelId,
      fallbackModelIds: Array.from(new Set(validFallbacks)),
      requireStructuredOutput:
        typeof req.body?.requireStructuredOutput === 'boolean'
          ? req.body.requireStructuredOutput
          : existing.requireStructuredOutput,
      requireVision:
        typeof req.body?.requireVision === 'boolean'
          ? req.body.requireVision
          : existing.requireVision,
      temperature:
        typeof req.body?.temperature === 'number'
          ? Math.max(0, Math.min(1.2, req.body.temperature))
          : existing.temperature,
      maxTokens:
        typeof req.body?.maxTokens === 'number'
          ? Math.max(512, Math.min(16000, Math.round(req.body.maxTokens)))
          : existing.maxTokens,
      updatedAt: new Date().toISOString(),
    };

    await store.saveAiCapabilityRoutes(routes);
    return res.json({ models: registry, capabilityRoutes: routes });
  });

  app.post('/api/ai/lesson', requireAuth, async (req: AuthenticatedRequest, res) => {
    const userId = req.authUser!.uid;
    const rate = aiRateLimiter.check(userId);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      return res.status(429).json({
        error: `AI rate limit reached. Try again in ${rate.retryAfterSec}s.`,
      });
    }

    const topic = String(req.body?.topic || '').trim().slice(0, 240);
    const audience = String(req.body?.audience || 'working_professional') as AudienceSegment;
    const experienceLevel = String(req.body?.experienceLevel || 'intermediate') as ExperienceLevel;
    const sourceType = (req.body?.sourceType === 'document' || req.body?.sourceType === 'course'
      ? req.body.sourceType
      : 'topic') as 'topic' | 'course' | 'document';
    const documentText = String(req.body?.documentText || '').trim().slice(0, 12000);
    const roomId = req.body?.roomId ? String(req.body.roomId).trim() : '';
    const imageUrls = Array.isArray(req.body?.imageUrls)
      ? req.body.imageUrls.filter((u: unknown): u is string => typeof u === 'string').slice(0, 3)
      : undefined;

    if (!topic && !documentText) {
      return res.status(400).json({ error: 'Provide a topic or study document to teach.' });
    }

    if (roomId) {
      const room = await getRoom(roomId);
      if (!room) return res.status(404).json({ error: 'Classroom session not found.' });
      if (!canUserHostRoom(room, userId)) {
        return res.status(403).json({
          error: 'Only the classroom host can start or replace the live room lesson.',
        });
      }
    }

    const aiConfig = await store.getAiConfig();
    const requestedCap = req.body?.capability as AiCapability | undefined;
    const capability: AiCapability =
      requestedCap && aiConfig.capabilityRoutes[requestedCap]
        ? requestedCap
        : sourceType === 'document'
          ? 'document_understanding'
          : sourceType === 'course'
            ? 'course_generation'
            : 'tutoring';

    const prompt = `You are SI-Tutor, an expert interactive human-grade teacher conducting a live visual whiteboard lesson.
Target learner profile: ${audience.replace(/_/g, ' ')} at ${experienceLevel} level.
Source type: ${sourceType}.
Topic: ${topic || 'Uploaded study material'}.
${documentText ? `Reference Document Content:\n"""\n${documentText}\n"""` : ''}

Design a 4-step progressive lesson that teaches deeply, visually, and interactively on a 960x560 whiteboard canvas.
For each step, generate clear explanation prose, 2-3 key takeaways, an understanding check question with 3 options, and 3-5 structured whiteboard elements positioned cleanly without overlapping (x between 40 and 820, y between 28 and 480).
Use diverse whiteboard element types when relevant:
- "text" for headings and concise annotations
- "math" for LaTeX equations (e.g. "\\\\frac{d}{dx}(x^n) = nx^{n-1}" or financial/physics formulas)
- "rect" and "circle" with short labels + "arrow" connecting nodes for concept diagrams
- "highlight" for critical insights
- "graph" with numeric (x, y) series points whenever relationships, trends, curves, or unit economics can be plotted.

Return valid JSON matching the requested schema.`;

    const lessonSchema = {
      type: 'object',
      properties: {
        lessonTitle: { type: 'string' },
        exercisePrompt: { type: 'string' },
        steps: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              explanation: { type: 'string' },
              keyTakeaways: { type: 'array', items: { type: 'string' } },
              understandingCheck: {
                type: 'object',
                properties: {
                  question: { type: 'string' },
                  options: { type: 'array', items: { type: 'string' } },
                  correctIndex: { type: 'integer' },
                  explanation: { type: 'string' },
                },
                required: ['question', 'options', 'correctIndex', 'explanation'],
              },
              boardElements: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    type: {
                      type: 'string',
                      enum: ['text', 'math', 'rect', 'circle', 'arrow', 'highlight', 'graph'],
                    },
                    x: { type: 'number' },
                    y: { type: 'number' },
                    width: { type: 'number' },
                    height: { type: 'number' },
                    radius: { type: 'number' },
                    points: { type: 'array', items: { type: 'number' } },
                    text: { type: 'string' },
                    latex: { type: 'string' },
                    label: { type: 'string' },
                    title: { type: 'string' },
                    xLabel: { type: 'string' },
                    yLabel: { type: 'string' },
                    stroke: { type: 'string' },
                    fill: { type: 'string' },
                    color: { type: 'string' },
                    series: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          label: { type: 'string' },
                          color: { type: 'string' },
                          points: {
                            type: 'array',
                            items: {
                              type: 'object',
                              properties: {
                                x: { type: 'number' },
                                y: { type: 'number' },
                              },
                              required: ['x', 'y'],
                            },
                          },
                        },
                        required: ['label', 'points'],
                      },
                    },
                  },
                  required: ['type'],
                },
              },
            },
            required: ['title', 'explanation', 'keyTakeaways', 'boardElements'],
          },
        },
      },
      required: ['lessonTitle', 'exercisePrompt', 'steps'],
    };

    try {
      const result = await aiOrchestrator.executeUnifiedAiRequest<{
        lessonTitle: string;
        exercisePrompt: string;
        steps: Array<{
          title: string;
          explanation: string;
          keyTakeaways: string[];
          understandingCheck?: {
            question: string;
            options: string[];
            correctIndex: number;
            explanation: string;
          };
          boardElements: AiGeneratedElement[];
        }>;
      }>({
        capability,
        userId,
        systemInstruction:
          'You are SI-Tutor, an interactive AI teacher. Prioritize pedagogical clarity, progressive visual diagrams, mathematical precision, and accurate comprehension checks.',
        prompt,
        imageUrls,
        jsonSchema: lessonSchema,
        schemaName: 'si_tutor_lesson',
        isLessonCreation: true,
      });

      const parsed = result.data;
      const steps = (parsed.steps || []).slice(0, 6).map((s, index) => ({
        index,
        title: s.title || `Concept ${index + 1}`,
        explanation: s.explanation || '',
        keyTakeaways: Array.isArray(s.keyTakeaways) ? s.keyTakeaways.slice(0, 4) : [],
        understandingCheck: s.understandingCheck,
        boardElements: normalizeAiBoardElements(s.boardElements, `step_${index}_${Date.now()}`),
      }));

      const orchestration = createOrchestrationSession({
        lessonId: `les_${crypto.randomBytes(4).toString('hex')}`,
        topic: parsed.lessonTitle || topic,
        audience,
        experienceLevel,
        sourceType,
        steps,
        exercisePrompt: parsed.exercisePrompt,
      });

      const monthlyLessonsUsed = await store.incrementMonthlyLessons(userId, currentMonthKey());

      if (roomId) {
        const room = await getRoom(roomId);
        if (room) {
          room.topic = orchestration.topic;
          room.orchestration = orchestration;
          if (steps[0]?.boardElements?.length) {
            room.elements = steps[0].boardElements;
            room.replayLog.push({
              seq: room.replayLog.length,
              op: {
                kind: 'replace_all',
                elements: room.elements,
                actorId: 'ai_teacher',
                actorName: 'SI-Tutor AI',
                at: Date.now(),
              },
            });
            broadcastToRoom(room.id, {
              type: 'board:op',
              op: { kind: 'replace_all', elements: room.elements },
              elements: room.elements,
            });
          }
          const msg = {
            id: `msg_${crypto.randomBytes(4).toString('hex')}`,
            senderId: 'ai_teacher',
            senderName: 'SI-Tutor AI Teacher',
            senderRole: 'ai_teacher' as const,
            text: `Starting lesson "${orchestration.topic}" (${steps.length} concepts via ${result.modelId}). ${steps[0]?.title}: ${steps[0]?.explanation}`,
            type: 'ai_lesson' as const,
            timestamp: new Date().toISOString(),
          };
          room.messages.push(msg);
          room.updatedAt = new Date().toISOString();
          await queuePersistRoom(room);
          broadcastToRoom(room.id, { type: 'orchestration:updated', orchestration });
          broadcastToRoom(room.id, { type: 'chat:message', message: msg });
        }
      }

      return res.json({
        orchestration,
        monthlyLessonsUsed,
        gatewayMeta: {
          modelId: result.modelId,
          provider: result.provider,
          capability: result.capability,
          totalTokens: result.totalTokens,
          estimatedCostUsd: result.estimatedCostUsd,
          fallbackUsed: result.fallbackUsed,
        },
      });
    } catch (err) {
      if (err instanceof AiGatewayError) {
        return res.status(err.status).json({
          error: err.message,
          code: err.code,
          requiredPlan: err.requiredPlan,
        });
      }
      console.error('OpenRouter lesson generation error:', err);
      const message = err instanceof Error ? err.message : 'Failed to generate lesson via OpenRouter.';
      return res.status(502).json({ error: message });
    }
  });

  app.post('/api/ai/interrupt', requireAuth, async (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const userId = user.uid;
    const rate = aiRateLimiter.check(userId);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      return res.status(429).json({
        error: `AI rate limit reached. Try again in ${rate.retryAfterSec}s.`,
      });
    }

    const question = String(req.body?.question || '').trim().slice(0, 1200);
    const askedBy = user.name.slice(0, 64);
    const topic = String(req.body?.topic || 'Current Lesson').slice(0, 240);
    const currentStepTitle = String(req.body?.currentStepTitle || '').slice(0, 200);
    const currentStepSummary = String(req.body?.currentStepSummary || '').slice(0, 1500);
    const audience = String(req.body?.audience || 'working_professional');
    const experienceLevel = String(req.body?.experienceLevel || 'intermediate');
    const roomId = req.body?.roomId ? String(req.body.roomId).trim() : '';
    const capability: AiCapability =
      req.body?.capability === 'reasoning' ? 'reasoning' : 'tutoring';

    if (!question) {
      return res.status(400).json({ error: 'Question cannot be empty.' });
    }

    if (roomId) {
      const room = await getRoom(roomId);
      if (!room) return res.status(404).json({ error: 'Classroom session not found.' });
      if (!canUserReadRoom(room, userId)) {
        return res.status(403).json({ error: 'Only joined classroom participants can ask live questions.' });
      }
    }

    const prompt = `You are SI-Tutor teaching a live lesson on "${topic}" to a ${audience.replace(/_/g, ' ')} (${experienceLevel}).
You were currently teaching: "${currentStepTitle}" (${currentStepSummary}).
${askedBy} interrupted with this question: "${question}"

1. Give a clear, direct pedagogical answer tailored to their level.
2. Provide 1-2 whiteboard clarification elements (e.g., a math formula or highlight note placed at x: 520, y: 380 so it complements existing board work).
3. Ask a concise 1-sentence comprehension check question before resuming "${currentStepTitle}".`;

    const interruptSchema = {
      type: 'object',
      properties: {
        answer: { type: 'string' },
        followUpCheck: { type: 'string' },
        clarificationElements: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              type: { type: 'string', enum: ['text', 'math', 'highlight', 'rect'] },
              x: { type: 'number' },
              y: { type: 'number' },
              width: { type: 'number' },
              height: { type: 'number' },
              text: { type: 'string' },
              latex: { type: 'string' },
              label: { type: 'string' },
              color: { type: 'string' },
            },
            required: ['type'],
          },
        },
      },
      required: ['answer', 'followUpCheck', 'clarificationElements'],
    };

    try {
      const result = await aiOrchestrator.executeUnifiedAiRequest<{
        answer: string;
        followUpCheck: string;
        clarificationElements: AiGeneratedElement[];
      }>({
        capability,
        userId,
        systemInstruction:
          'You are SI-Tutor handling a mid-lesson learner question. Answer accurately, clarify on the whiteboard, check understanding, and prepare to resume the exact paused teaching point.',
        prompt,
        jsonSchema: interruptSchema,
        schemaName: 'si_tutor_interruption',
      });

      const parsed = result.data;
      const clarificationBoardElements = normalizeAiBoardElements(
        parsed.clarificationElements,
        `clarify_${Date.now()}`
      );
      const interruption = {
        id: `int_${crypto.randomBytes(4).toString('hex')}`,
        question,
        askedBy,
        answer: parsed.answer,
        clarificationBoardElements,
        followUpCheck: parsed.followUpCheck,
        askedAt: new Date().toISOString(),
      };

      if (roomId) {
        const room = await getRoom(roomId);
        if (room) {
          room.orchestration = pauseForInterruption(room.orchestration, interruption);
          for (const el of clarificationBoardElements) {
            const op: BoardOperation = {
              kind: 'create',
              element: el,
              actorId: 'ai_teacher',
              actorName: 'SI-Tutor AI',
              at: Date.now(),
            };
            room.elements = applyBoardOperation(room.elements, op);
            room.replayLog.push({ seq: room.replayLog.length, op });
          }
          const qMsg = {
            id: `msg_${crypto.randomBytes(4).toString('hex')}`,
            senderId: userId,
            senderName: askedBy,
            senderRole: (room.hostId === userId ? 'host' : 'participant') as 'host' | 'participant',
            text: question,
            type: 'question' as const,
            timestamp: new Date().toISOString(),
          };
          const aMsg = {
            id: `msg_${crypto.randomBytes(4).toString('hex')}`,
            senderId: 'ai_teacher',
            senderName: 'SI-Tutor AI Teacher',
            senderRole: 'ai_teacher' as const,
            text: `${parsed.answer} — Quick check: ${parsed.followUpCheck}`,
            type: 'ai_answer' as const,
            timestamp: new Date().toISOString(),
          };
          room.messages.push(qMsg, aMsg);
          room.updatedAt = new Date().toISOString();
          await queuePersistRoom(room);

          broadcastToRoom(room.id, { type: 'chat:message', message: qMsg });
          broadcastToRoom(room.id, { type: 'chat:message', message: aMsg });
          broadcastToRoom(room.id, {
            type: 'board:op',
            op: { kind: 'replace_all', elements: room.elements },
            elements: room.elements,
          });
          broadcastToRoom(room.id, {
            type: 'orchestration:updated',
            orchestration: room.orchestration,
          });
        }
      }

      return res.json({
        interruption,
        gatewayMeta: {
          modelId: result.modelId,
          provider: result.provider,
          capability: result.capability,
          totalTokens: result.totalTokens,
          estimatedCostUsd: result.estimatedCostUsd,
          fallbackUsed: result.fallbackUsed,
        },
      });
    } catch (err) {
      if (err instanceof AiGatewayError) {
        return res.status(err.status).json({
          error: err.message,
          code: err.code,
          requiredPlan: err.requiredPlan,
        });
      }
      console.error('OpenRouter interruption error:', err);
      const message = err instanceof Error ? err.message : 'Failed to answer question via OpenRouter.';
      return res.status(502).json({ error: message });
    }
  });

  app.post('/api/ai/assess', requireAuth, async (req: AuthenticatedRequest, res) => {
    const userId = req.authUser!.uid;
    const rate = aiRateLimiter.check(userId);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      return res.status(429).json({
        error: `AI rate limit reached. Try again in ${rate.retryAfterSec}s.`,
      });
    }

    const topic = String(req.body?.topic || '').trim().slice(0, 240);
    const audience = String(req.body?.audience || 'working_professional');
    const experienceLevel = String(req.body?.experienceLevel || 'intermediate');
    const conceptSummary = String(req.body?.conceptSummary || '').slice(0, 2000);

    if (!topic) {
      return res.status(400).json({ error: 'Provide a topic to generate an assessment.' });
    }

    const assessSchema = {
      type: 'object',
      properties: {
        question: { type: 'string' },
        options: { type: 'array', items: { type: 'string' } },
        correctIndex: { type: 'integer' },
        explanation: { type: 'string' },
        practicePrompt: { type: 'string' },
      },
      required: ['question', 'options', 'correctIndex', 'explanation', 'practicePrompt'],
    };

    try {
      const result = await aiOrchestrator.executeUnifiedAiRequest<{
        question: string;
        options: string[];
        correctIndex: number;
        explanation: string;
        practicePrompt: string;
      }>({
        capability: 'assessments',
        userId,
        systemInstruction:
          'You are SI-Tutor Assessment Engine. Create diagnostic multiple-choice checks and applied practice prompts calibrated to learner proficiency.',
        prompt: `Topic: ${topic}\nAudience: ${audience.replace(/_/g, ' ')} (${experienceLevel})\nContext: ${conceptSummary}\nGenerate 1 diagnostic multiple-choice understanding check with 3 plausible options and 1 applied practice exercise prompt.`,
        jsonSchema: assessSchema,
        schemaName: 'si_tutor_assessment',
      });

      return res.json({
        assessment: result.data,
        gatewayMeta: {
          modelId: result.modelId,
          provider: result.provider,
          capability: result.capability,
          totalTokens: result.totalTokens,
          estimatedCostUsd: result.estimatedCostUsd,
          fallbackUsed: result.fallbackUsed,
        },
      });
    } catch (err) {
      if (err instanceof AiGatewayError) {
        return res.status(err.status).json({
          error: err.message,
          code: err.code,
          requiredPlan: err.requiredPlan,
        });
      }
      console.error('OpenRouter assessment error:', err);
      return res.status(502).json({ error: 'Failed to generate diagnostic assessment.' });
    }
  });

  app.post('/api/ai/summarize', requireAuth, async (req: AuthenticatedRequest, res) => {
    const userId = req.authUser!.uid;
    const rate = aiRateLimiter.check(userId);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      return res.status(429).json({
        error: `AI rate limit reached. Try again in ${rate.retryAfterSec}s.`,
      });
    }

    const topic = String(req.body?.topic || 'Teaching Session').slice(0, 240);
    const transcript = Array.isArray(req.body?.messages)
      ? req.body.messages
          .slice(-20)
          .map(
            (m: { senderName?: string; text?: string }) =>
              `${String(m.senderName || 'User').slice(0, 60)}: ${String(m.text || '').slice(0, 600)}`
          )
          .join('\n')
      : '';
    const roomId = req.body?.roomId ? String(req.body.roomId).trim() : '';

    if (roomId) {
      const room = await getRoom(roomId);
      if (!room) return res.status(404).json({ error: 'Classroom session not found.' });
      if (!canUserReadRoom(room, userId)) {
        return res.status(403).json({ error: 'Only classroom members can generate a room summary.' });
      }
    }

    try {
      const result = await aiOrchestrator.executeUnifiedAiRequest<string>({
        capability: 'tutoring',
        userId,
        systemInstruction:
          'You summarize interactive SI-Tutor sessions clearly in 3 concise bullet points covering concepts taught, questions resolved, and recommended practice.',
        prompt: `Summarize this SI-Tutor teaching session on "${topic}":\n\nTranscript:\n${transcript}`,
      });

      const summary = result.rawText?.trim() || 'Session summary generated.';
      if (roomId) {
        const room = await getRoom(roomId);
        if (room) {
          room.sessionSummary = summary;
          room.updatedAt = new Date().toISOString();
          await queuePersistRoom(room);
        }
      }
      return res.json({
        summary,
        gatewayMeta: {
          modelId: result.modelId,
          provider: result.provider,
          capability: result.capability,
          totalTokens: result.totalTokens,
          estimatedCostUsd: result.estimatedCostUsd,
        },
      });
    } catch (err) {
      if (err instanceof AiGatewayError) {
        return res.status(err.status).json({
          error: err.message,
          code: err.code,
          requiredPlan: err.requiredPlan,
        });
      }
      console.error('OpenRouter summarize error:', err);
      return res.status(502).json({ error: 'Failed to generate session summary.' });
    }
  });

  if (attachFrontend) {
    if (process.env.NODE_ENV !== 'production') {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } else if (process.env.SERVE_STATIC_DIST === 'true') {
      const distDir = path.resolve(process.cwd(), 'dist');
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    } else {
      app.get('/', (_req, res) => {
        res.json({
          service: 'si-tutor-backend',
          status: 'running',
          health: '/api/health',
        });
      });
    }
  }

  return { app, server, wss };
}
