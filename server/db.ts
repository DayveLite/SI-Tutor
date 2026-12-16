import fs from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';
import type {
  AiCapability,
  AiUsageRecord,
  AttendanceRecord,
  BoardReplayEntry,
  BoardSnapshot,
  CapabilityModelAssignment,
  ClassroomMessage,
  ClassroomParticipant,
  ClassroomPoll,
  ClassroomRoom,
  LearnerProfile,
  OpenRouterModelSpec,
  PaymentTransaction,
  SharedMaterial,
  SubscriptionRecord,
  TeachingOrchestrationState,
  WhiteboardElement,
} from '../src/shared/types';
import {
  cloneDefaultRegistry,
  cloneDefaultRoutes,
  seedInitialRooms,
} from './seedData';

export interface QueryResultLike<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number | null;
}

export interface PoolClientLike {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<QueryResultLike<T>>;
  release(): void;
}

export interface PoolLike {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<QueryResultLike<T>>;
  connect(): Promise<PoolClientLike>;
  end(): Promise<void>;
}

export interface DataStore {
  readonly kind: 'postgres' | 'memory';
  ping(): Promise<boolean>;
  close(): Promise<void>;

  upsertUser(profile: LearnerProfile & { email?: string | null }): Promise<LearnerProfile>;
  getUser(uid: string): Promise<LearnerProfile | null>;

  listDiscoverableRooms(uid?: string): Promise<ClassroomRoom[]>;
  getRoomById(id: string): Promise<ClassroomRoom | null>;
  getRoomByInviteCode(code: string): Promise<ClassroomRoom | null>;
  saveRoom(room: ClassroomRoom): Promise<void>;

  getSubscription(userId: string): Promise<SubscriptionRecord | null>;
  saveSubscription(sub: SubscriptionRecord): Promise<void>;
  listTransactions(userId: string): Promise<PaymentTransaction[]>;
  getTransactionByReference(reference: string): Promise<PaymentTransaction | null>;
  recordTransaction(tx: PaymentTransaction): Promise<void>;
  applyPaymentAtomically(params: {
    eventKey?: string;
    eventType: string;
    reference?: string;
    userId: string;
    apply: (params: {
      existingSub: SubscriptionRecord | null;
      existingTx: PaymentTransaction | null;
      userTransactions: PaymentTransaction[];
    }) => {
      subscription: SubscriptionRecord | null;
      transactions: PaymentTransaction[];
    };
  }): Promise<{ duplicate: boolean; subscription: SubscriptionRecord | null }>;

  getMonthlyUsage(userId: string, monthKey?: string): Promise<{ lessonsUsed: number; tokensUsed: number }>;
  incrementMonthlyLessons(userId: string, monthKey?: string): Promise<number>;

  getAiConfig(): Promise<{
    models: OpenRouterModelSpec[];
    capabilityRoutes: Record<AiCapability, CapabilityModelAssignment>;
  }>;
  saveAiRegistry(models: OpenRouterModelSpec[]): Promise<void>;
  saveAiCapabilityRoutes(routes: Record<AiCapability, CapabilityModelAssignment>): Promise<void>;
  recordAiUsage(entry: AiUsageRecord): Promise<void>;
  listAiUsageLogs(limit?: number): Promise<AiUsageRecord[]>;

  seedIfEmpty(): Promise<void>;
}

export function currentMonthKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 7);
}

export function createPostgresPool(connectionString: string): Pool {
  const sslSetting = process.env.DATABASE_SSL?.trim().toLowerCase();
  const useSsl =
    sslSetting === 'true' ||
    sslSetting === 'require' ||
    (sslSetting !== 'false' &&
      !connectionString.includes('localhost') &&
      !connectionString.includes('127.0.0.1'));

  return new Pool({
    connectionString,
    max: Math.max(2, Number(process.env.PG_POOL_MAX) || 15),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ssl: useSsl ? { rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED === 'true' } : false,
  });
}

export async function runMigrations(
  pool: PoolLike,
  migrationsDir: string = path.resolve(process.cwd(), 'server', 'migrations')
): Promise<string[]> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  if (!fs.existsSync(migrationsDir)) {
    return [];
  }

  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const appliedRes = await pool.query<{ version: string }>(
    'SELECT version FROM schema_migrations ORDER BY version ASC'
  );
  const applied = new Set(appliedRes.rows.map((r) => r.version));
  const executed: string[] = [];

  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query(
        'INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT (version) DO NOTHING',
        [file]
      );
      await client.query('COMMIT');
      executed.push(file);
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  return executed;
}

function toIso(val: unknown): string {
  if (!val) return new Date().toISOString();
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

export class PostgresDataStore implements DataStore {
  readonly kind = 'postgres' as const;
  private readonly pool: PoolLike;

  constructor(pool: PoolLike) {
    this.pool = pool;
  }

  async ping(): Promise<boolean> {
    try {
      await this.pool.query('SELECT 1 AS ok');
      return true;
    } catch {
      return false;
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  async upsertUser(profile: LearnerProfile & { email?: string | null }): Promise<LearnerProfile> {
    const subjects = Array.isArray(profile.subjects) ? profile.subjects.slice(0, 20) : [];
    const onboardingCompleted = Boolean(profile.onboardingCompleted);
    await this.pool.query(
      `
      INSERT INTO users (uid, email, display_name, audience, experience_level, goals, subjects_json, onboarding_completed, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, NOW())
      ON CONFLICT (uid) DO UPDATE SET
        email = COALESCE(EXCLUDED.email, users.email),
        display_name = EXCLUDED.display_name,
        audience = EXCLUDED.audience,
        experience_level = EXCLUDED.experience_level,
        goals = EXCLUDED.goals,
        subjects_json = EXCLUDED.subjects_json,
        onboarding_completed = EXCLUDED.onboarding_completed,
        updated_at = NOW()
      `,
      [
        profile.uid,
        profile.email ?? null,
        profile.displayName.slice(0, 120) || 'Learner',
        profile.audience,
        profile.experienceLevel,
        profile.goals.slice(0, 500),
        JSON.stringify(subjects),
        onboardingCompleted,
      ]
    );
    return {
      uid: profile.uid,
      displayName: profile.displayName.slice(0, 120) || 'Learner',
      audience: profile.audience,
      experienceLevel: profile.experienceLevel,
      goals: profile.goals.slice(0, 500),
      subjects,
      onboardingCompleted,
    };
  }

  async getUser(uid: string): Promise<LearnerProfile | null> {
    const res = await this.pool.query<Record<string, unknown>>(
      'SELECT uid, display_name, audience, experience_level, goals, subjects_json, onboarding_completed FROM users WHERE uid = $1',
      [uid]
    );
    if (res.rows.length === 0) return null;
    const row = res.rows[0];
    return {
      uid: String(row.uid),
      displayName: String(row.display_name || 'Learner'),
      audience: row.audience as LearnerProfile['audience'],
      experienceLevel: row.experience_level as LearnerProfile['experienceLevel'],
      goals: String(row.goals || ''),
      subjects: Array.isArray(row.subjects_json) ? (row.subjects_json as string[]) : [],
      onboardingCompleted: Boolean(row.onboarding_completed),
    };
  }

  private async hydrateRoom(roomRow: Record<string, unknown>): Promise<ClassroomRoom> {
    const roomId = String(roomRow.id);
    const [pRes, attRes, msgRes, elRes, repRes, snapRes, pollRes, matRes] = await Promise.all([
      this.pool.query<Record<string, unknown>>(
        'SELECT * FROM classroom_participants WHERE room_id = $1 ORDER BY joined_at ASC',
        [roomId]
      ),
      this.pool.query<Record<string, unknown>>(
        'SELECT * FROM classroom_attendance WHERE room_id = $1 ORDER BY joined_at ASC',
        [roomId]
      ),
      this.pool.query<Record<string, unknown>>(
        'SELECT * FROM classroom_messages WHERE room_id = $1 ORDER BY timestamp ASC',
        [roomId]
      ),
      this.pool.query<Record<string, unknown>>(
        'SELECT payload FROM whiteboard_elements WHERE room_id = $1 ORDER BY updated_at ASC',
        [roomId]
      ),
      this.pool.query<Record<string, unknown>>(
        'SELECT seq, op_json FROM whiteboard_replay_log WHERE room_id = $1 ORDER BY seq ASC LIMIT 2000',
        [roomId]
      ),
      this.pool.query<Record<string, unknown>>(
        'SELECT * FROM whiteboard_snapshots WHERE room_id = $1 ORDER BY created_at DESC',
        [roomId]
      ),
      this.pool.query<Record<string, unknown>>(
        'SELECT * FROM classroom_polls WHERE room_id = $1 ORDER BY created_at DESC',
        [roomId]
      ),
      this.pool.query<Record<string, unknown>>(
        'SELECT * FROM classroom_materials WHERE room_id = $1 ORDER BY created_at DESC',
        [roomId]
      ),
    ]);

    const participants: ClassroomParticipant[] = pRes.rows.map((r) => ({
      id: String(r.participant_id),
      name: String(r.name),
      role: r.role as ClassroomParticipant['role'],
      color: String(r.color),
      handRaised: Boolean(r.hand_raised),
      canDraw: Boolean(r.can_draw),
      canChat: Boolean(r.can_chat),
      canSpeak: Boolean(r.can_speak),
      online: Boolean(r.online),
      joinedAt: toIso(r.joined_at),
      lastActiveAt: toIso(r.last_active_at),
    }));

    const attendanceLog: AttendanceRecord[] = attRes.rows.map((r) => ({
      participantId: String(r.participant_id),
      name: String(r.name),
      role: (r.role === 'host' ? 'host' : 'participant') as 'host' | 'participant',
      joinedAt: toIso(r.joined_at),
      lastSeenAt: toIso(r.last_seen_at),
      status: r.status === 'left' ? 'left' : 'present',
    }));

    const messages: ClassroomMessage[] = msgRes.rows.map((r) => ({
      id: String(r.id),
      senderId: String(r.sender_id),
      senderName: String(r.sender_name),
      senderRole: r.sender_role as ClassroomMessage['senderRole'],
      text: String(r.text),
      type: r.type as ClassroomMessage['type'],
      timestamp: toIso(r.timestamp),
    }));

    const elements = elRes.rows.map((r) => r.payload as WhiteboardElement);
    const replayLog: BoardReplayEntry[] = repRes.rows.map((r) => ({
      seq: Number(r.seq),
      op: r.op_json as BoardReplayEntry['op'],
    }));
    const snapshots: BoardSnapshot[] = snapRes.rows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      elements: (r.elements_json as WhiteboardElement[]) || [],
      createdAt: toIso(r.created_at),
      authorName: String(r.author_name),
      notes: r.notes ? String(r.notes) : undefined,
    }));
    const polls: ClassroomPoll[] = pollRes.rows.map((r) => ({
      id: String(r.id),
      question: String(r.question),
      options: (r.options_json as ClassroomPoll['options']) || [],
      voterIds: (r.voter_ids_json as Record<string, string>) || {},
      createdBy: String(r.created_by),
      isOpen: Boolean(r.is_open),
      createdAt: toIso(r.created_at),
    }));
    const materials: SharedMaterial[] = matRes.rows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      kind: r.kind as SharedMaterial['kind'],
      content: String(r.content),
      uploadedBy: String(r.uploaded_by),
      createdAt: toIso(r.created_at),
    }));

    return {
      id: roomId,
      inviteCode: String(roomRow.invite_code),
      title: String(roomRow.title),
      topic: String(roomRow.topic),
      mode: roomRow.mode as ClassroomRoom['mode'],
      isPublic: Boolean(roomRow.is_public),
      maxParticipants: Number(roomRow.max_participants) || 15,
      hostId: String(roomRow.host_id),
      hostName: String(roomRow.host_name),
      participants,
      attendanceLog,
      elements,
      replayLog,
      snapshots,
      messages,
      polls,
      materials,
      orchestration: roomRow.orchestration_json as TeachingOrchestrationState,
      sessionSummary: String(roomRow.session_summary || ''),
      createdAt: toIso(roomRow.created_at),
      updatedAt: toIso(roomRow.updated_at),
    };
  }

  async listDiscoverableRooms(uid?: string): Promise<ClassroomRoom[]> {
    const res = uid
      ? await this.pool.query<Record<string, unknown>>(
          `
          SELECT DISTINCT c.*
          FROM classrooms c
          LEFT JOIN classroom_participants p ON p.room_id = c.id AND p.participant_id = $1
          WHERE c.is_public = TRUE OR c.host_id = $1 OR p.participant_id IS NOT NULL
          ORDER BY c.updated_at DESC
          LIMIT 50
          `,
          [uid]
        )
      : await this.pool.query<Record<string, unknown>>(
          'SELECT * FROM classrooms WHERE is_public = TRUE ORDER BY updated_at DESC LIMIT 50'
        );

    return Promise.all(res.rows.map((row) => this.hydrateRoom(row)));
  }

  async getRoomById(id: string): Promise<ClassroomRoom | null> {
    const res = await this.pool.query<Record<string, unknown>>(
      'SELECT * FROM classrooms WHERE id = $1',
      [id]
    );
    if (res.rows.length === 0) return null;
    return this.hydrateRoom(res.rows[0]);
  }

  async getRoomByInviteCode(code: string): Promise<ClassroomRoom | null> {
    const res = await this.pool.query<Record<string, unknown>>(
      'SELECT * FROM classrooms WHERE UPPER(invite_code) = UPPER($1)',
      [code]
    );
    if (res.rows.length === 0) return null;
    return this.hydrateRoom(res.rows[0]);
  }

  async saveRoom(room: ClassroomRoom): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `
        INSERT INTO classrooms (
          id, invite_code, title, topic, mode, is_public, max_participants,
          host_id, host_name, orchestration_json, session_summary, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12::timestamptz, $13::timestamptz)
        ON CONFLICT (id) DO UPDATE SET
          title = EXCLUDED.title,
          topic = EXCLUDED.topic,
          mode = EXCLUDED.mode,
          is_public = EXCLUDED.is_public,
          max_participants = EXCLUDED.max_participants,
          orchestration_json = EXCLUDED.orchestration_json,
          session_summary = EXCLUDED.session_summary,
          updated_at = EXCLUDED.updated_at
        `,
        [
          room.id,
          room.inviteCode,
          room.title,
          room.topic,
          room.mode,
          Boolean(room.isPublic),
          room.maxParticipants,
          room.hostId,
          room.hostName,
          JSON.stringify(room.orchestration),
          room.sessionSummary || '',
          room.createdAt,
          room.updatedAt,
        ]
      );

      await client.query('DELETE FROM classroom_participants WHERE room_id = $1', [room.id]);
      for (const p of room.participants) {
        await client.query(
          `
          INSERT INTO classroom_participants (
            room_id, participant_id, name, role, color, hand_raised,
            can_draw, can_chat, can_speak, online, joined_at, last_active_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::timestamptz, $12::timestamptz)
          `,
          [
            room.id,
            p.id,
            p.name,
            p.role,
            p.color,
            p.handRaised,
            p.canDraw,
            p.canChat,
            p.canSpeak,
            p.online,
            p.joinedAt,
            p.lastActiveAt,
          ]
        );
      }

      await client.query('DELETE FROM classroom_attendance WHERE room_id = $1', [room.id]);
      for (const a of room.attendanceLog) {
        await client.query(
          `
          INSERT INTO classroom_attendance (room_id, participant_id, name, role, joined_at, last_seen_at, status)
          VALUES ($1, $2, $3, $4, $5::timestamptz, $6::timestamptz, $7)
          `,
          [room.id, a.participantId, a.name, a.role, a.joinedAt, a.lastSeenAt, a.status]
        );
      }

      await client.query('DELETE FROM classroom_messages WHERE room_id = $1', [room.id]);
      for (const m of room.messages.slice(-300)) {
        await client.query(
          `
          INSERT INTO classroom_messages (id, room_id, sender_id, sender_name, sender_role, text, type, timestamp)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz)
          ON CONFLICT (id) DO NOTHING
          `,
          [m.id, room.id, m.senderId, m.senderName, m.senderRole, m.text, m.type, m.timestamp]
        );
      }

      await client.query('DELETE FROM whiteboard_elements WHERE room_id = $1', [room.id]);
      for (const el of room.elements) {
        await client.query(
          `
          INSERT INTO whiteboard_elements (room_id, element_id, payload, updated_at)
          VALUES ($1, $2, $3::jsonb, NOW())
          `,
          [room.id, el.id, JSON.stringify(el)]
        );
      }

      await client.query('DELETE FROM whiteboard_replay_log WHERE room_id = $1', [room.id]);
      for (const entry of room.replayLog.slice(-1000)) {
        await client.query(
          `
          INSERT INTO whiteboard_replay_log (room_id, seq, op_json)
          VALUES ($1, $2, $3::jsonb)
          ON CONFLICT (room_id, seq) DO UPDATE SET op_json = EXCLUDED.op_json
          `,
          [room.id, entry.seq, JSON.stringify(entry.op)]
        );
      }

      await client.query('DELETE FROM whiteboard_snapshots WHERE room_id = $1', [room.id]);
      for (const snap of room.snapshots.slice(0, 50)) {
        await client.query(
          `
          INSERT INTO whiteboard_snapshots (id, room_id, title, elements_json, author_name, notes, created_at)
          VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7::timestamptz)
          `,
          [
            snap.id,
            room.id,
            snap.title,
            JSON.stringify(snap.elements),
            snap.authorName,
            snap.notes ?? null,
            snap.createdAt,
          ]
        );
      }

      await client.query('DELETE FROM classroom_polls WHERE room_id = $1', [room.id]);
      for (const poll of room.polls) {
        await client.query(
          `
          INSERT INTO classroom_polls (id, room_id, question, options_json, voter_ids_json, created_by, is_open, created_at)
          VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7, $8::timestamptz)
          `,
          [
            poll.id,
            room.id,
            poll.question,
            JSON.stringify(poll.options),
            JSON.stringify(poll.voterIds),
            poll.createdBy,
            poll.isOpen,
            poll.createdAt,
          ]
        );
      }

      await client.query('DELETE FROM classroom_materials WHERE room_id = $1', [room.id]);
      for (const mat of room.materials) {
        await client.query(
          `
          INSERT INTO classroom_materials (id, room_id, title, kind, content, uploaded_by, created_at)
          VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz)
          `,
          [mat.id, room.id, mat.title, mat.kind, mat.content, mat.uploadedBy, mat.createdAt]
        );
      }

      if (room.orchestration?.lessonId) {
        await client.query(
          `
          INSERT INTO lesson_orchestrations (lesson_id, room_id, user_id, topic, state_json, updated_at)
          VALUES ($1, $2, $3, $4, $5::jsonb, NOW())
          ON CONFLICT (lesson_id) DO UPDATE SET
            room_id = EXCLUDED.room_id,
            topic = EXCLUDED.topic,
            state_json = EXCLUDED.state_json,
            updated_at = NOW()
          `,
          [
            room.orchestration.lessonId,
            room.id,
            room.hostId,
            room.orchestration.topic || room.topic,
            JSON.stringify(room.orchestration),
          ]
        );
      }

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  private mapSubRow(r: Record<string, unknown>): SubscriptionRecord {
    return {
      userId: String(r.user_id),
      email: String(r.email),
      planId: r.plan_id as SubscriptionRecord['planId'],
      status: r.status as SubscriptionRecord['status'],
      paystackCustomerCode: r.paystack_customer_code ? String(r.paystack_customer_code) : undefined,
      paystackSubscriptionCode: r.paystack_subscription_code
        ? String(r.paystack_subscription_code)
        : undefined,
      currentPeriodEnd: toIso(r.current_period_end),
      lastPaymentRef: r.last_payment_ref ? String(r.last_payment_ref) : undefined,
      failedAttempts: Number(r.failed_attempts) || 0,
      updatedAt: toIso(r.updated_at),
    };
  }

  private mapTxRow(r: Record<string, unknown>): PaymentTransaction {
    return {
      reference: String(r.reference),
      userId: String(r.user_id),
      email: String(r.email),
      planId: r.plan_id as PaymentTransaction['planId'],
      amountKobo: Number(r.amount_kobo) || 0,
      currency: String(r.currency || 'NGN'),
      status: r.status as PaymentTransaction['status'],
      channel: r.channel ? String(r.channel) : undefined,
      paidAt: r.paid_at ? toIso(r.paid_at) : undefined,
      createdAt: toIso(r.created_at),
    };
  }

  async getSubscription(userId: string): Promise<SubscriptionRecord | null> {
    const res = await this.pool.query<Record<string, unknown>>(
      'SELECT * FROM subscriptions WHERE user_id = $1',
      [userId]
    );
    return res.rows[0] ? this.mapSubRow(res.rows[0]) : null;
  }

  async saveSubscription(sub: SubscriptionRecord): Promise<void> {
    await this.pool.query(
      `
      INSERT INTO subscriptions (
        user_id, email, plan_id, status, paystack_customer_code,
        paystack_subscription_code, current_period_end, last_payment_ref, failed_attempts, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, $8, $9, $10::timestamptz)
      ON CONFLICT (user_id) DO UPDATE SET
        email = EXCLUDED.email,
        plan_id = EXCLUDED.plan_id,
        status = EXCLUDED.status,
        paystack_customer_code = COALESCE(EXCLUDED.paystack_customer_code, subscriptions.paystack_customer_code),
        paystack_subscription_code = COALESCE(EXCLUDED.paystack_subscription_code, subscriptions.paystack_subscription_code),
        current_period_end = EXCLUDED.current_period_end,
        last_payment_ref = COALESCE(EXCLUDED.last_payment_ref, subscriptions.last_payment_ref),
        failed_attempts = EXCLUDED.failed_attempts,
        updated_at = EXCLUDED.updated_at
      `,
      [
        sub.userId,
        sub.email,
        sub.planId,
        sub.status,
        sub.paystackCustomerCode ?? null,
        sub.paystackSubscriptionCode ?? null,
        sub.currentPeriodEnd,
        sub.lastPaymentRef ?? null,
        sub.failedAttempts || 0,
        sub.updatedAt,
      ]
    );
  }

  async listTransactions(userId: string): Promise<PaymentTransaction[]> {
    const res = await this.pool.query<Record<string, unknown>>(
      'SELECT * FROM payment_transactions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100',
      [userId]
    );
    return res.rows.map((r) => this.mapTxRow(r));
  }

  async getTransactionByReference(reference: string): Promise<PaymentTransaction | null> {
    const res = await this.pool.query<Record<string, unknown>>(
      'SELECT * FROM payment_transactions WHERE reference = $1',
      [reference]
    );
    return res.rows[0] ? this.mapTxRow(res.rows[0]) : null;
  }

  async recordTransaction(tx: PaymentTransaction): Promise<void> {
    await this.pool.query(
      `
      INSERT INTO payment_transactions (
        reference, user_id, email, plan_id, amount_kobo, currency, status, channel, paid_at, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::timestamptz, $10::timestamptz)
      ON CONFLICT (reference) DO UPDATE SET
        status = EXCLUDED.status,
        channel = COALESCE(EXCLUDED.channel, payment_transactions.channel),
        paid_at = COALESCE(EXCLUDED.paid_at, payment_transactions.paid_at)
      `,
      [
        tx.reference,
        tx.userId,
        tx.email,
        tx.planId,
        tx.amountKobo,
        tx.currency,
        tx.status,
        tx.channel ?? null,
        tx.paidAt ?? null,
        tx.createdAt,
      ]
    );
  }

  async applyPaymentAtomically(params: {
    eventKey?: string;
    eventType: string;
    reference?: string;
    userId: string;
    apply: (ctx: {
      existingSub: SubscriptionRecord | null;
      existingTx: PaymentTransaction | null;
      userTransactions: PaymentTransaction[];
    }) => {
      subscription: SubscriptionRecord | null;
      transactions: PaymentTransaction[];
    };
  }): Promise<{ duplicate: boolean; subscription: SubscriptionRecord | null }> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      if (params.eventKey) {
        const dedup = await client.query<{ event_key: string }>(
          `
          INSERT INTO processed_webhooks (event_key, event_type, reference, user_id)
          VALUES ($1, $2, $3, $4)
          ON CONFLICT (event_key) DO NOTHING
          RETURNING event_key
          `,
          [params.eventKey, params.eventType, params.reference ?? null, params.userId || null]
        );
        if (dedup.rows.length === 0) {
          await client.query('COMMIT');
          return { duplicate: true, subscription: null };
        }
      }

      let existingTx: PaymentTransaction | null = null;
      if (params.reference) {
        const txRes = await client.query<Record<string, unknown>>(
          'SELECT * FROM payment_transactions WHERE reference = $1 FOR UPDATE',
          [params.reference]
        );
        existingTx = txRes.rows[0] ? this.mapTxRow(txRes.rows[0]) : null;
      }

      const targetUserId = params.userId || existingTx?.userId || '';
      const subRes = targetUserId
        ? await client.query<Record<string, unknown>>(
            'SELECT * FROM subscriptions WHERE user_id = $1 FOR UPDATE',
            [targetUserId]
          )
        : { rows: [] as Record<string, unknown>[] };
      const existingSub = subRes.rows[0] ? this.mapSubRow(subRes.rows[0]) : null;

      const userTxRes = targetUserId
        ? await client.query<Record<string, unknown>>(
            'SELECT * FROM payment_transactions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50',
            [targetUserId]
          )
        : { rows: [] as Record<string, unknown>[] };
      const userTransactions = userTxRes.rows.map((r) => this.mapTxRow(r));

      const result = params.apply({ existingSub, existingTx, userTransactions });

      if (result.subscription && result.subscription.userId) {
        const sub = result.subscription;
        await client.query(
          `
          INSERT INTO subscriptions (
            user_id, email, plan_id, status, paystack_customer_code,
            paystack_subscription_code, current_period_end, last_payment_ref, failed_attempts, updated_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, $8, $9, $10::timestamptz)
          ON CONFLICT (user_id) DO UPDATE SET
            email = EXCLUDED.email,
            plan_id = EXCLUDED.plan_id,
            status = EXCLUDED.status,
            paystack_customer_code = COALESCE(EXCLUDED.paystack_customer_code, subscriptions.paystack_customer_code),
            paystack_subscription_code = COALESCE(EXCLUDED.paystack_subscription_code, subscriptions.paystack_subscription_code),
            current_period_end = EXCLUDED.current_period_end,
            last_payment_ref = COALESCE(EXCLUDED.last_payment_ref, subscriptions.last_payment_ref),
            failed_attempts = EXCLUDED.failed_attempts,
            updated_at = EXCLUDED.updated_at
          `,
          [
            sub.userId,
            sub.email,
            sub.planId,
            sub.status,
            sub.paystackCustomerCode ?? null,
            sub.paystackSubscriptionCode ?? null,
            sub.currentPeriodEnd,
            sub.lastPaymentRef ?? null,
            sub.failedAttempts || 0,
            sub.updatedAt,
          ]
        );
      }

      for (const tx of result.transactions.slice(0, 10)) {
        await client.query(
          `
          INSERT INTO payment_transactions (
            reference, user_id, email, plan_id, amount_kobo, currency, status, channel, paid_at, created_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::timestamptz, $10::timestamptz)
          ON CONFLICT (reference) DO UPDATE SET
            status = EXCLUDED.status,
            channel = COALESCE(EXCLUDED.channel, payment_transactions.channel),
            paid_at = COALESCE(EXCLUDED.paid_at, payment_transactions.paid_at)
          `,
          [
            tx.reference,
            tx.userId,
            tx.email,
            tx.planId,
            tx.amountKobo,
            tx.currency,
            tx.status,
            tx.channel ?? null,
            tx.paidAt ?? null,
            tx.createdAt,
          ]
        );
      }

      await client.query('COMMIT');
      return { duplicate: false, subscription: result.subscription };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async getMonthlyUsage(
    userId: string,
    monthKey: string = currentMonthKey()
  ): Promise<{ lessonsUsed: number; tokensUsed: number }> {
    const res = await this.pool.query<{ lessons_used: number; tokens_used: string | number }>(
      'SELECT lessons_used, tokens_used FROM user_monthly_usage WHERE user_id = $1 AND month_key = $2',
      [userId, monthKey]
    );
    if (res.rows.length === 0) {
      return { lessonsUsed: 0, tokensUsed: 0 };
    }
    return {
      lessonsUsed: Number(res.rows[0].lessons_used) || 0,
      tokensUsed: Number(res.rows[0].tokens_used) || 0,
    };
  }

  async incrementMonthlyLessons(
    userId: string,
    monthKey: string = currentMonthKey()
  ): Promise<number> {
    const res = await this.pool.query<{ lessons_used: number }>(
      `
      INSERT INTO user_monthly_usage (user_id, month_key, lessons_used, tokens_used, updated_at)
      VALUES ($1, $2, 1, 0, NOW())
      ON CONFLICT (user_id, month_key) DO UPDATE SET
        lessons_used = user_monthly_usage.lessons_used + 1,
        updated_at = NOW()
      RETURNING lessons_used
      `,
      [userId, monthKey]
    );
    return Number(res.rows[0]?.lessons_used) || 1;
  }

  async getAiConfig(): Promise<{
    models: OpenRouterModelSpec[];
    capabilityRoutes: Record<AiCapability, CapabilityModelAssignment>;
  }> {
    const [mRes, rRes] = await Promise.all([
      this.pool.query<{ spec_json: OpenRouterModelSpec; enabled: boolean }>(
        'SELECT spec_json, enabled FROM ai_model_registry ORDER BY id ASC'
      ),
      this.pool.query<{ capability: AiCapability; assignment_json: CapabilityModelAssignment }>(
        'SELECT capability, assignment_json FROM ai_capability_routes'
      ),
    ]);

    const models =
      mRes.rows.length > 0
        ? mRes.rows.map((r) => ({ ...r.spec_json, enabled: Boolean(r.enabled) }))
        : cloneDefaultRegistry();

    const routes = cloneDefaultRoutes();
    for (const row of rRes.rows) {
      if (row.capability && row.assignment_json) {
        routes[row.capability] = row.assignment_json;
      }
    }

    return { models, capabilityRoutes: routes };
  }

  async saveAiRegistry(models: OpenRouterModelSpec[]): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM ai_model_registry');
      for (const model of models) {
        await client.query(
          `
          INSERT INTO ai_model_registry (id, spec_json, enabled, updated_at)
          VALUES ($1, $2::jsonb, $3, NOW())
          `,
          [model.id, JSON.stringify(model), model.enabled]
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async saveAiCapabilityRoutes(
    routes: Record<AiCapability, CapabilityModelAssignment>
  ): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      for (const [capability, assignment] of Object.entries(routes)) {
        await client.query(
          `
          INSERT INTO ai_capability_routes (capability, assignment_json, updated_at)
          VALUES ($1, $2::jsonb, NOW())
          ON CONFLICT (capability) DO UPDATE SET
            assignment_json = EXCLUDED.assignment_json,
            updated_at = NOW()
          `,
          [capability, JSON.stringify(assignment)]
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async recordAiUsage(entry: AiUsageRecord): Promise<void> {
    const monthKey = (entry.createdAt || new Date().toISOString()).slice(0, 7);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `
        INSERT INTO ai_usage_logs (
          id, user_id, plan_id, capability, model_id, provider,
          prompt_tokens, completion_tokens, total_tokens, estimated_cost_usd,
          latency_ms, status, fallback_used, error_code, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::timestamptz)
        `,
        [
          entry.id,
          entry.userId,
          entry.planId,
          entry.capability,
          entry.modelId,
          entry.provider,
          entry.promptTokens,
          entry.completionTokens,
          entry.totalTokens,
          entry.estimatedCostUsd,
          entry.latencyMs,
          entry.status,
          entry.fallbackUsed,
          entry.errorCode ?? null,
          entry.createdAt,
        ]
      );

      if (entry.totalTokens > 0) {
        await client.query(
          `
          INSERT INTO user_monthly_usage (user_id, month_key, lessons_used, tokens_used, updated_at)
          VALUES ($1, $2, 0, $3, NOW())
          ON CONFLICT (user_id, month_key) DO UPDATE SET
            tokens_used = user_monthly_usage.tokens_used + EXCLUDED.tokens_used,
            updated_at = NOW()
          `,
          [entry.userId, monthKey, entry.totalTokens]
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async listAiUsageLogs(limit: number = 100): Promise<AiUsageRecord[]> {
    const res = await this.pool.query<Record<string, unknown>>(
      'SELECT * FROM ai_usage_logs ORDER BY created_at DESC LIMIT $1',
      [Math.max(1, Math.min(500, limit))]
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      planId: r.plan_id as AiUsageRecord['planId'],
      capability: r.capability as AiUsageRecord['capability'],
      modelId: String(r.model_id),
      provider: String(r.provider),
      promptTokens: Number(r.prompt_tokens) || 0,
      completionTokens: Number(r.completion_tokens) || 0,
      totalTokens: Number(r.total_tokens) || 0,
      estimatedCostUsd: Number(r.estimated_cost_usd) || 0,
      latencyMs: Number(r.latency_ms) || 0,
      status: r.status as AiUsageRecord['status'],
      fallbackUsed: Boolean(r.fallback_used),
      errorCode: r.error_code ? String(r.error_code) : undefined,
      createdAt: toIso(r.created_at),
    }));
  }

  async seedIfEmpty(): Promise<void> {
    const roomCountRes = await this.pool.query<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM classrooms'
    );
    if (Number(roomCountRes.rows[0]?.count || 0) === 0) {
      const seeds = seedInitialRooms();
      for (const room of Object.values(seeds)) {
        await this.saveRoom(room);
      }
    }

    const modelCountRes = await this.pool.query<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM ai_model_registry'
    );
    if (Number(modelCountRes.rows[0]?.count || 0) === 0) {
      await this.saveAiRegistry(cloneDefaultRegistry());
    }

    const routeCountRes = await this.pool.query<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM ai_capability_routes'
    );
    if (Number(routeCountRes.rows[0]?.count || 0) === 0) {
      await this.saveAiCapabilityRoutes(cloneDefaultRoutes());
    }
  }
}

export function createMemoryDataStore(): DataStore {
  const users = new Map<string, LearnerProfile>();
  const rooms = new Map<string, ClassroomRoom>();
  const subscriptions = new Map<string, SubscriptionRecord>();
  const transactions: PaymentTransaction[] = [];
  const processedWebhooks = new Set<string>();
  const monthlyUsage = new Map<string, { lessonsUsed: number; tokensUsed: number }>();
  let aiRegistry = cloneDefaultRegistry();
  let aiRoutes = cloneDefaultRoutes();
  let aiUsageLogs: AiUsageRecord[] = [];

  for (const [id, room] of Object.entries(seedInitialRooms())) {
    rooms.set(id, room);
  }

  return {
    kind: 'memory',
    async ping() {
      return true;
    },
    async close() {},
    async upsertUser(profile) {
      const clean: LearnerProfile = {
        uid: profile.uid,
        displayName: profile.displayName.slice(0, 120) || 'Learner',
        audience: profile.audience,
        experienceLevel: profile.experienceLevel,
        goals: profile.goals.slice(0, 500),
        subjects: Array.isArray(profile.subjects) ? profile.subjects.slice(0, 20) : [],
        onboardingCompleted: Boolean(profile.onboardingCompleted),
      };
      users.set(clean.uid, clean);
      return clean;
    },
    async getUser(uid) {
      return users.get(uid) || null;
    },
    async listDiscoverableRooms(uid) {
      return Array.from(rooms.values())
        .filter(
          (r) =>
            r.isPublic ||
            (uid && (r.hostId === uid || r.participants.some((p) => p.id === uid)))
        )
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    },
    async getRoomById(id) {
      return rooms.get(id) || null;
    },
    async getRoomByInviteCode(code) {
      const upper = code.trim().toUpperCase();
      for (const room of rooms.values()) {
        if (room.inviteCode.toUpperCase() === upper) return room;
      }
      return null;
    },
    async saveRoom(room) {
      rooms.set(room.id, room);
    },
    async getSubscription(userId) {
      return subscriptions.get(userId) || null;
    },
    async saveSubscription(sub) {
      subscriptions.set(sub.userId, sub);
    },
    async listTransactions(userId) {
      return transactions.filter((t) => t.userId === userId);
    },
    async getTransactionByReference(reference) {
      return transactions.find((t) => t.reference === reference) || null;
    },
    async recordTransaction(tx) {
      const idx = transactions.findIndex((t) => t.reference === tx.reference);
      if (idx >= 0) {
        transactions[idx] = { ...transactions[idx], ...tx };
      } else {
        transactions.unshift(tx);
      }
    },
    async applyPaymentAtomically(params) {
      if (params.eventKey) {
        if (processedWebhooks.has(params.eventKey)) {
          return { duplicate: true, subscription: null };
        }
        processedWebhooks.add(params.eventKey);
      }

      const existingTx = params.reference
        ? transactions.find((t) => t.reference === params.reference) || null
        : null;
      const targetUserId = params.userId || existingTx?.userId || '';
      const existingSub = targetUserId ? subscriptions.get(targetUserId) || null : null;
      const userTransactions = targetUserId
        ? transactions.filter((t) => t.userId === targetUserId)
        : [];

      const result = params.apply({ existingSub, existingTx, userTransactions });
      if (result.subscription && result.subscription.userId) {
        subscriptions.set(result.subscription.userId, result.subscription);
      }
      for (const tx of result.transactions) {
        const idx = transactions.findIndex((t) => t.reference === tx.reference);
        if (idx >= 0) {
          transactions[idx] = tx;
        } else {
          transactions.unshift(tx);
        }
      }
      return { duplicate: false, subscription: result.subscription };
    },
    async getMonthlyUsage(userId, monthKey = currentMonthKey()) {
      return monthlyUsage.get(`${userId}:${monthKey}`) || { lessonsUsed: 0, tokensUsed: 0 };
    },
    async incrementMonthlyLessons(userId, monthKey = currentMonthKey()) {
      const key = `${userId}:${monthKey}`;
      const cur = monthlyUsage.get(key) || { lessonsUsed: 0, tokensUsed: 0 };
      const next = { ...cur, lessonsUsed: cur.lessonsUsed + 1 };
      monthlyUsage.set(key, next);
      return next.lessonsUsed;
    },
    async getAiConfig() {
      return { models: aiRegistry, capabilityRoutes: aiRoutes };
    },
    async saveAiRegistry(models) {
      aiRegistry = models;
    },
    async saveAiCapabilityRoutes(routes) {
      aiRoutes = routes;
    },
    async recordAiUsage(entry) {
      aiUsageLogs.unshift(entry);
      if (aiUsageLogs.length > 500) {
        aiUsageLogs = aiUsageLogs.slice(0, 500);
      }
      if (entry.totalTokens > 0) {
        const key = `${entry.userId}:${(entry.createdAt || new Date().toISOString()).slice(0, 7)}`;
        const cur = monthlyUsage.get(key) || { lessonsUsed: 0, tokensUsed: 0 };
        monthlyUsage.set(key, { ...cur, tokensUsed: cur.tokensUsed + entry.totalTokens });
      }
    },
    async listAiUsageLogs(limit = 100) {
      return aiUsageLogs.slice(0, limit);
    },
    async seedIfEmpty() {},
  };
}

export async function initializeDataStore(): Promise<DataStore> {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  const isProd = process.env.NODE_ENV === 'production';

  if (databaseUrl) {
    const pool = createPostgresPool(databaseUrl);
    await runMigrations(pool);
    const store = new PostgresDataStore(pool);
    await store.seedIfEmpty();
    return store;
  }

  if (isProd) {
    throw new Error(
      'DATABASE_URL environment variable is required in production (NODE_ENV=production).'
    );
  }

  console.warn(
    'DATABASE_URL is not set; using non-production in-memory store. Configure DATABASE_URL for PostgreSQL persistence.'
  );
  return createMemoryDataStore();
}
