import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import test, { describe } from 'node:test';
import { WebSocket } from 'ws';
import type { VerifiedAuthUser } from '../auth';
import { createAppServer } from '../createApp';
import {
  createMemoryDataStore,
  PostgresDataStore,
  runMigrations,
  type PoolClientLike,
  type PoolLike,
  type QueryResultLike,
} from '../db';
import type { ClassroomRoom } from '../../src/shared/types';
import { DEFAULT_PLANS } from '../../src/utils/paystack';
import { createOrchestrationSession } from '../../src/utils/orchestrator';

const USERS: Record<string, VerifiedAuthUser> = {
  'token-host': {
    uid: 'uid_host_1',
    email: 'host@example.com',
    emailVerified: true,
    name: 'Ada Host',
  },
  'token-learner': {
    uid: 'uid_learner_2',
    email: 'learner@example.com',
    emailVerified: true,
    name: 'Chidi Learner',
  },
  'token-outsider': {
    uid: 'uid_outsider_3',
    email: 'outsider@example.com',
    emailVerified: true,
    name: 'Outsider Eve',
  },
  'token-admin': {
    uid: 'uid_admin_9',
    email: 'admin@si-tutor.app',
    emailVerified: true,
    name: 'Platform Admin',
  },
};

async function testTokenVerifier(token: string): Promise<VerifiedAuthUser> {
  const user = USERS[token];
  if (!user) {
    throw new Error('Invalid test Firebase ID token.');
  }
  return user;
}

async function startTestServer(customFetch?: typeof fetch) {
  const store = createMemoryDataStore();
  const { server } = await createAppServer({
    store,
    verifyToken: testTokenVerifier,
    attachFrontend: false,
    fetchImpl: customFetch,
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const wsUrl = `ws://127.0.0.1:${addr.port}/ws`;

  return {
    store,
    baseUrl,
    wsUrl,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

function connectWs(wsUrl: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    ws.once('open', () => resolve(ws));
    ws.once('error', (err) => reject(err));
  });
}

function nextWsMessage(ws: WebSocket, timeoutMs: number = 2500): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for WS message')), timeoutMs);
    ws.once('message', (data) => {
      clearTimeout(timer);
      resolve(JSON.parse(data.toString()) as Record<string, unknown>);
    });
  });
}

function waitForWsClose(ws: WebSocket, timeoutMs: number = 2500): Promise<{ code: number; reason: string }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for WS close')), timeoutMs);
    ws.once('close', (code, reason) => {
      clearTimeout(timer);
      resolve({ code, reason: reason.toString() });
    });
  });
}

describe('SI-Tutor Production Security, RBAC, Paystack, AI Gateway & PostgreSQL Tests', () => {
  test('1 & 2. Rejects missing or invalid Firebase tokens on protected HTTP routes with 401', async () => {
    const srv = await startTestServer();
    try {
      const protectedCalls: Array<{ method: string; path: string; body?: unknown }> = [
        { method: 'GET', path: '/api/profile' },
        { method: 'PUT', path: '/api/profile', body: { displayName: 'Spoof' } },
        { method: 'GET', path: '/api/billing/status' },
        { method: 'POST', path: '/api/paystack/initialize', body: { planId: 'pro_monthly' } },
        { method: 'GET', path: '/api/rooms/CALC-101' },
        { method: 'POST', path: '/api/rooms/join', body: { roomId: 'CALC-101' } },
        { method: 'POST', path: '/api/rooms', body: { title: 'Test' } },
        { method: 'POST', path: '/api/rooms/CALC-101/orchestration', body: { action: 'next' } },
        { method: 'GET', path: '/api/ai/gateway' },
        { method: 'POST', path: '/api/ai/lesson', body: { topic: 'Derivatives' } },
        { method: 'POST', path: '/api/ai/interrupt', body: { question: 'Why?' } },
        { method: 'POST', path: '/api/ai/assess', body: { topic: 'Calculus' } },
        { method: 'POST', path: '/api/ai/summarize', body: { topic: 'Calculus', messages: [] } },
      ];

      for (const call of protectedCalls) {
        const noAuthRes = await fetch(`${srv.baseUrl}${call.path}`, {
          method: call.method,
          headers: call.body ? { 'Content-Type': 'application/json' } : undefined,
          body: call.body ? JSON.stringify(call.body) : undefined,
        });
        assert.equal(
          noAuthRes.status,
          401,
          `Expected 401 without token on ${call.method} ${call.path}, got ${noAuthRes.status}`
        );

        const badAuthRes = await fetch(`${srv.baseUrl}${call.path}`, {
          method: call.method,
          headers: {
            Authorization: 'Bearer forged-invalid-token-1234567890',
            ...(call.body ? { 'Content-Type': 'application/json' } : {}),
          },
          body: call.body ? JSON.stringify(call.body) : undefined,
        });
        assert.equal(
          badAuthRes.status,
          401,
          `Expected 401 with invalid token on ${call.method} ${call.path}, got ${badAuthRes.status}`
        );
      }
    } finally {
      await srv.close();
    }
  });

  test('3. Ignores spoofed userId / adminEmail in body or query and binds operations to verified UID', async () => {
    let capturedPaystackBody: Record<string, unknown> | undefined;
    const mockFetch: typeof fetch = async (_input, init) => {
      const parsed = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      capturedPaystackBody = parsed;
      return new Response(
        JSON.stringify({
          status: true,
          data: {
            authorization_url: 'https://checkout.paystack.com/test123',
            access_code: 'ac_test',
            reference: String(parsed.reference || 'ref_test'),
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const prevPaystack = process.env.PAYSTACK_SECRET_KEY;
    process.env.PAYSTACK_SECRET_KEY = 'sk_test_spoof_check';

    const srv = await startTestServer(mockFetch);
    try {
      // Learner spoofs userId of host in profile PUT and paystack initialize
      const profileRes = await fetch(`${srv.baseUrl}/api/profile`, {
        method: 'PUT',
        headers: {
          Authorization: 'Bearer token-learner',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          uid: 'uid_host_1',
          userId: 'uid_host_1',
          displayName: 'Verified Learner',
          audience: 'university_student',
          experienceLevel: 'intermediate',
          goals: 'Master linear algebra',
          subjects: ['Linear Algebra'],
        }),
      });
      assert.equal(profileRes.status, 200);
      const profileJson = (await profileRes.json()) as { profile: { uid: string } };
      assert.equal(profileJson.profile.uid, 'uid_learner_2');

      const initRes = await fetch(`${srv.baseUrl}/api/paystack/initialize?userId=uid_host_1`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-learner',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          userId: 'uid_host_1',
          email: 'attacker@evil.com',
          amount: 100, // client tries to tamper with price
          planId: 'pro_monthly',
        }),
      });
      assert.equal(initRes.status, 200);
      if (!capturedPaystackBody) {
        assert.fail('Expected mockFetch to capture Paystack initialize body');
      }
      const sentBody = capturedPaystackBody as {
        metadata: { userId: string };
        email: string;
        amount: number;
      };
      assert.equal(sentBody.metadata.userId, 'uid_learner_2');
      // Must use verified token email and server plan price in kobo
      assert.equal(sentBody.email, 'learner@example.com');
      assert.equal(sentBody.amount, DEFAULT_PLANS.pro_monthly.priceNgn * 100);
    } finally {
      if (prevPaystack === undefined) delete process.env.PAYSTACK_SECRET_KEY;
      else process.env.PAYSTACK_SECRET_KEY = prevPaystack;
      await srv.close();
    }
  });

  test('4 & 5. Enforces private room access, omits inviteCode from public list, and blocks host privilege escalation', async () => {
    const srv = await startTestServer();
    try {
      // Host creates a private classroom
      const createRes = await fetch(`${srv.baseUrl}/api/rooms`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-host',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'Private Executive Finance',
          topic: 'DCF Valuation',
          mode: 'classroom_small',
          isPublic: false,
          maxParticipants: 4,
        }),
      });
      assert.equal(createRes.status, 201);
      const { room: privateRoom } = (await createRes.json()) as { room: ClassroomRoom };
      assert.ok(privateRoom.inviteCode.startsWith('SI-'));
      assert.equal(privateRoom.hostId, 'uid_host_1');

      // Public /api/rooms listing omits inviteCode and hostId and excludes private room
      const publicListRes = await fetch(`${srv.baseUrl}/api/rooms`);
      assert.equal(publicListRes.status, 200);
      const publicListJson = (await publicListRes.json()) as {
        rooms: Array<Record<string, unknown>>;
      };
      assert.ok(publicListJson.rooms.length >= 2);
      for (const summary of publicListJson.rooms) {
        assert.equal(summary.inviteCode, undefined);
        assert.equal(summary.hostId, undefined);
        assert.notEqual(summary.id, privateRoom.id);
      }

      // Outsider cannot read private room directly (403)
      const outsiderRead = await fetch(`${srv.baseUrl}/api/rooms/${privateRoom.id}`, {
        headers: { Authorization: 'Bearer token-outsider' },
      });
      assert.equal(outsiderRead.status, 403);

      // Outsider cannot join private room via roomId without inviteCode (403)
      const joinWithoutCode = await fetch(`${srv.baseUrl}/api/rooms/join`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-outsider',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ roomId: privateRoom.id }),
      });
      assert.equal(joinWithoutCode.status, 403);

      // Learner joins with inviteCode -> succeeds with participant role (not host)
      const joinWithCode = await fetch(`${srv.baseUrl}/api/rooms/join`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-learner',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ inviteCode: privateRoom.inviteCode, role: 'host' }),
      });
      assert.equal(joinWithCode.status, 200);
      const joinedJson = (await joinWithCode.json()) as { room: ClassroomRoom };
      const joinedParticipant = joinedJson.room.participants.find((p) => p.id === 'uid_learner_2');
      assert.equal(joinedParticipant?.role, 'participant');

      // Non-host learner cannot trigger host-only lesson orchestration (403)
      const orchEscalation = await fetch(
        `${srv.baseUrl}/api/rooms/${privateRoom.id}/orchestration`,
        {
          method: 'POST',
          headers: {
            Authorization: 'Bearer token-learner',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ action: 'next' }),
        }
      );
      assert.equal(orchEscalation.status, 403);
    } finally {
      await srv.close();
    }
  });

  test('6 & 7. WebSocket authenticates token-first, validates membership, and blocks unauthorized board/host actions', async () => {
    const srv = await startTestServer();
    try {
      // Create a private room as host
      const createRes = await fetch(`${srv.baseUrl}/api/rooms`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-host',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'WS Protected Math Lab',
          topic: 'Eigenvalues',
          isPublic: false,
        }),
      });
      const { room } = (await createRes.json()) as { room: ClassroomRoom };

      // A) Unauthenticated / forged WS token rejected (4401) even with ?participantId=spoof
      const badWs = await connectWs(`${srv.wsUrl}?participantId=${room.hostId}&role=host`);
      const badClosePromise = waitForWsClose(badWs);
      badWs.send(JSON.stringify({ type: 'auth', token: 'forged-ws-token', roomId: room.id }));
      const badMsg = await nextWsMessage(badWs);
      assert.equal(badMsg.type, 'error');
      const badClose = await badClosePromise;
      assert.equal(badClose.code, 4401);

      // B) Valid token for non-member rejected (4403)
      const outsiderWs = await connectWs(srv.wsUrl);
      const outsiderClosePromise = waitForWsClose(outsiderWs);
      outsiderWs.send(JSON.stringify({ type: 'auth', token: 'token-outsider', roomId: room.id }));
      const outsiderMsg = await nextWsMessage(outsiderWs);
      assert.equal(outsiderMsg.type, 'error');
      const outsiderClose = await outsiderClosePromise;
      assert.equal(outsiderClose.code, 4403);

      // C) Learner joins properly with invite code first
      const joinRes = await fetch(`${srv.baseUrl}/api/rooms/join`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-learner',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ inviteCode: room.inviteCode }),
      });
      assert.equal(joinRes.status, 200);

      // Connect Host WS and Learner WS
      const hostWs = await connectWs(srv.wsUrl);
      const hostInitPromise = nextWsMessage(hostWs);
      hostWs.send(JSON.stringify({ type: 'auth', token: 'token-host', roomId: room.id }));
      const hostInit = await hostInitPromise;
      assert.equal(hostInit.type, 'room:init');

      const learnerWs = await connectWs(srv.wsUrl);
      const learnerInitPromise = nextWsMessage(learnerWs);
      learnerWs.send(JSON.stringify({ type: 'auth', token: 'token-learner', roomId: room.id }));
      const learnerInit = await learnerInitPromise;
      assert.equal(learnerInit.type, 'room:init');

      // Wait/drain broadcast notifications briefly or check direct error replies
      // Non-host learner tries host-only actions -> must receive error
      const clearErrPromise = nextWsMessage(learnerWs);
      learnerWs.send(JSON.stringify({ type: 'board:op', op: { kind: 'clear' } }));
      const clearErr = await clearErrPromise;
      assert.equal(clearErr.type, 'error');

      const pollErrPromise = nextWsMessage(learnerWs);
      learnerWs.send(
        JSON.stringify({
          type: 'poll:create',
          question: 'Hijack poll?',
          options: ['Yes', 'No'],
        })
      );
      const pollErr = await pollErrPromise;
      assert.equal(pollErr.type, 'error');

      const permEscErrPromise = nextWsMessage(learnerWs);
      learnerWs.send(
        JSON.stringify({
          type: 'host:permission',
          targetId: 'uid_learner_2',
          canDraw: true,
        })
      );
      const permEscErr = await permEscErrPromise;
      assert.equal(permEscErr.type, 'error');

      // Host revokes learner's draw permission via WS
      const learnerPermUpdatePromise = nextWsMessage(learnerWs);
      hostWs.send(
        JSON.stringify({
          type: 'host:permission',
          targetId: 'uid_learner_2',
          canDraw: false,
        })
      );
      const permUpdate = await learnerPermUpdatePromise;
      assert.equal(permUpdate.type, 'participants:updated');

      // Learner tries drawing while canDraw=false -> blocked
      const drawDeniedPromise = nextWsMessage(learnerWs);
      learnerWs.send(
        JSON.stringify({
          type: 'board:op',
          op: {
            kind: 'create',
            element: {
              id: 'el_unauthorized',
              type: 'text',
              x: 50,
              y: 50,
              text: 'Should be blocked',
              fontSize: 16,
              color: '#000',
            },
          },
        })
      );
      const drawDenied = await drawDeniedPromise;
      assert.equal(drawDenied.type, 'error');

      hostWs.close();
      learnerWs.close();
    } finally {
      await srv.close();
    }
  });

  test('8, 9, 10 & 11. Paystack webhook verifies HMAC-SHA512, rejects underpayment/bad currency, deduplicates replays, and activates Pro entitlements', async () => {
    const prevWebhookSecret = process.env.PAYSTACK_WEBHOOK_SECRET;
    process.env.PAYSTACK_WEBHOOK_SECRET = 'whsec_test_super_secret';
    const srv = await startTestServer();

    try {
      const sign = (raw: string) =>
        crypto.createHmac('sha512', 'whsec_test_super_secret').update(raw).digest('hex');

      // 8. Invalid signature rejected (401)
      const validChargePayload = {
        event: 'charge.success',
        data: {
          reference: 'sit_pro_monthly_ref_1001',
          status: 'success',
          amount: DEFAULT_PLANS.pro_monthly.priceNgn * 100,
          currency: 'NGN',
          channel: 'card',
          paid_at: '2026-06-01T10:00:00.000Z',
          customer: { email: 'learner@example.com', customer_code: 'CUS_123' },
          metadata: { userId: 'uid_learner_2', planId: 'pro_monthly' },
        },
      };
      const rawValid = JSON.stringify(validChargePayload);

      const badSigRes = await fetch(`${srv.baseUrl}/api/payments/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-paystack-signature': 'deadbeef',
        },
        body: rawValid,
      });
      assert.equal(badSigRes.status, 401);

      // 9a. Underpayment rejected (400)
      const underpaidRaw = JSON.stringify({
        ...validChargePayload,
        data: {
          ...validChargePayload.data,
          reference: 'sit_underpaid_1',
          amount: 100, // 1 NGN instead of 9,500 NGN
        },
      });
      const underpaidRes = await fetch(`${srv.baseUrl}/api/payments/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-paystack-signature': sign(underpaidRaw),
        },
        body: underpaidRaw,
      });
      assert.equal(underpaidRes.status, 400);

      // 9b. Wrong currency rejected (400)
      const wrongCurrencyRaw = JSON.stringify({
        ...validChargePayload,
        data: {
          ...validChargePayload.data,
          reference: 'sit_usd_1',
          currency: 'USD',
        },
      });
      const wrongCurrencyRes = await fetch(`${srv.baseUrl}/api/payments/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-paystack-signature': sign(wrongCurrencyRaw),
        },
        body: wrongCurrencyRaw,
      });
      assert.equal(wrongCurrencyRes.status, 400);

      // 11. Valid webhook activates Pro Monthly subscription
      const okRes = await fetch(`${srv.baseUrl}/api/payments/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-paystack-signature': sign(rawValid),
        },
        body: rawValid,
      });
      assert.equal(okRes.status, 200);
      const okJson = (await okRes.json()) as { received: boolean; duplicate: boolean };
      assert.equal(okJson.received, true);
      assert.equal(okJson.duplicate, false);

      const billingRes = await fetch(`${srv.baseUrl}/api/billing/status`, {
        headers: { Authorization: 'Bearer token-learner' },
      });
      assert.equal(billingRes.status, 200);
      const billingJson = (await billingRes.json()) as {
        effectivePlanId: string;
        transactions: Array<{ reference: string; status: string }>;
      };
      assert.equal(billingJson.effectivePlanId, 'pro_monthly');
      assert.equal(billingJson.transactions.length, 1);

      // 10. Duplicate webhook delivery is idempotently ignored
      const dupRes = await fetch(`${srv.baseUrl}/api/payments/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-paystack-signature': sign(rawValid),
        },
        body: rawValid,
      });
      assert.equal(dupRes.status, 200);
      const dupJson = (await dupRes.json()) as { received: boolean; duplicate: boolean };
      assert.equal(dupJson.duplicate, true);

      const billingAfterDup = await fetch(`${srv.baseUrl}/api/billing/status`, {
        headers: { Authorization: 'Bearer token-learner' },
      });
      const billingAfterDupJson = (await billingAfterDup.json()) as {
        transactions: unknown[];
      };
      assert.equal(billingAfterDupJson.transactions.length, 1);
    } finally {
      if (prevWebhookSecret === undefined) delete process.env.PAYSTACK_WEBHOOK_SECRET;
      else process.env.PAYSTACK_WEBHOOK_SECRET = prevWebhookSecret;
      await srv.close();
    }
  });

  test('12. AI admin configuration endpoints fail-closed when SI_TUTOR_ADMIN_EMAILS is empty and reject non-admins', async () => {
    const prevAdmins = process.env.SI_TUTOR_ADMIN_EMAILS;
    delete process.env.SI_TUTOR_ADMIN_EMAILS;

    const srv = await startTestServer();
    try {
      // Empty SI_TUTOR_ADMIN_EMAILS -> fail closed even if client passes adminEmail in body
      const emptyEnvRes = await fetch(`${srv.baseUrl}/api/ai/gateway/config`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-admin',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          adminEmail: 'admin@si-tutor.app',
          action: 'reset_defaults',
        }),
      });
      assert.equal(emptyEnvRes.status, 403);

      // Configure allowlist -> non-admin still blocked even if spoofing adminEmail
      process.env.SI_TUTOR_ADMIN_EMAILS = 'admin@si-tutor.app';
      const nonAdminSpoofRes = await fetch(`${srv.baseUrl}/api/ai/gateway/config`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-learner',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          adminEmail: 'admin@si-tutor.app',
          action: 'reset_defaults',
        }),
      });
      assert.equal(nonAdminSpoofRes.status, 403);

      // Verified allowlisted admin succeeds
      const adminOkRes = await fetch(`${srv.baseUrl}/api/ai/gateway/config`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-admin',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ action: 'reset_defaults' }),
      });
      assert.equal(adminOkRes.status, 200);
    } finally {
      if (prevAdmins === undefined) delete process.env.SI_TUTOR_ADMIN_EMAILS;
      else process.env.SI_TUTOR_ADMIN_EMAILS = prevAdmins;
      await srv.close();
    }
  });

  test('13. Enforces per-user AI monthly lesson quota and sliding-window rate limit', async () => {
    const prevRate = process.env.AI_RATE_LIMIT_PER_MIN;
    process.env.AI_RATE_LIMIT_PER_MIN = '5';
    const srv = await startTestServer();

    try {
      // Seed user to free plan monthly limit (10 lessons)
      for (let i = 0; i < DEFAULT_PLANS.free.monthlyAiLessons; i++) {
        await srv.store.incrementMonthlyLessons('uid_learner_2');
      }

      // Attempt another lesson even with forged client requestId / userId -> quota exceeded (403 or 429)
      const quotaRes = await fetch(`${srv.baseUrl}/api/ai/lesson`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-learner',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          userId: 'uid_host_1',
          requestId: 'forged_bypass_id',
          topic: 'Quantum Mechanics',
        }),
      });
      assert.equal(quotaRes.status, 403);

      // Rapidly exceed per-user sliding window rate limit -> HTTP 429 + Retry-After
      let saw429 = false;
      for (let i = 0; i < 6; i++) {
        const res = await fetch(`${srv.baseUrl}/api/ai/assess`, {
          method: 'POST',
          headers: {
            Authorization: 'Bearer token-learner',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ topic: 'Calculus', requestId: `bypass_${i}` }),
        });
        if (res.status === 429) {
          saw429 = true;
          assert.ok(res.headers.get('retry-after'));
          break;
        }
      }
      assert.equal(saw429, true, 'Expected HTTP 429 rate-limit response');
    } finally {
      if (prevRate === undefined) delete process.env.AI_RATE_LIMIT_PER_MIN;
      else process.env.AI_RATE_LIMIT_PER_MIN = prevRate;
      await srv.close();
    }
  });

  test('14. PostgreSQL migrations & PostgresDataStore use parameterized SQL and atomic transactions with rollback', async () => {
    const executedQueries: Array<{ text: string; params: unknown[] }> = [];
    const appliedMigrations = new Set<string>();
    const savedClassrooms = new Map<string, Record<string, unknown>>();
    const processedWebhooks = new Set<string>();
    const savedSubs = new Map<string, Record<string, unknown>>();
    const savedTxs = new Map<string, Record<string, unknown>>();
    let failOnNextSubInsert = false;

    const handleQuery = async (text: string, params: unknown[] = []): Promise<QueryResultLike<any>> => {
      executedQueries.push({ text, params });
      const normalized = text.replace(/\s+/g, ' ').trim();

      if (normalized === 'BEGIN' || normalized === 'COMMIT' || normalized === 'ROLLBACK') {
        return { rows: [], rowCount: 0 };
      }
      if (normalized.startsWith('SELECT version FROM schema_migrations')) {
        return {
          rows: Array.from(appliedMigrations).map((version) => ({ version })),
          rowCount: appliedMigrations.size,
        };
      }
      if (normalized.startsWith('INSERT INTO schema_migrations')) {
        appliedMigrations.add(String(params[0]));
        return { rows: [], rowCount: 1 };
      }
      if (normalized.startsWith('INSERT INTO classrooms')) {
        savedClassrooms.set(String(params[0]), {
          id: params[0],
          invite_code: params[1],
          title: params[2],
          topic: params[3],
          mode: params[4],
          is_public: params[5],
          max_participants: params[6],
          host_id: params[7],
          host_name: params[8],
          orchestration_json: JSON.parse(String(params[9])),
          session_summary: params[10],
          created_at: params[11],
          updated_at: params[12],
        });
        return { rows: [], rowCount: 1 };
      }
      if (normalized.startsWith('SELECT * FROM classrooms WHERE UPPER(invite_code) = UPPER($1)')) {
        const needle = String(params[0]).toUpperCase();
        const found = Array.from(savedClassrooms.values()).find(
          (r) => String(r.invite_code).toUpperCase() === needle
        );
        return { rows: found ? [found] : [], rowCount: found ? 1 : 0 };
      }
      if (normalized.startsWith('INSERT INTO processed_webhooks')) {
        const key = String(params[0]);
        if (processedWebhooks.has(key)) {
          return { rows: [], rowCount: 0 };
        }
        processedWebhooks.add(key);
        return { rows: [{ event_key: key }], rowCount: 1 };
      }
      if (normalized.startsWith('SELECT * FROM payment_transactions WHERE reference = $1')) {
        const row = savedTxs.get(String(params[0]));
        return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
      }
      if (normalized.startsWith('SELECT * FROM subscriptions WHERE user_id = $1')) {
        const row = savedSubs.get(String(params[0]));
        return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
      }
      if (normalized.startsWith('SELECT * FROM payment_transactions WHERE user_id = $1')) {
        const rows = Array.from(savedTxs.values()).filter((t) => t.user_id === params[0]);
        return { rows, rowCount: rows.length };
      }
      if (normalized.startsWith('INSERT INTO subscriptions')) {
        if (failOnNextSubInsert) {
          throw new Error('Simulated PostgreSQL serialization failure');
        }
        savedSubs.set(String(params[0]), {
          user_id: params[0],
          email: params[1],
          plan_id: params[2],
          status: params[3],
          paystack_customer_code: params[4],
          paystack_subscription_code: params[5],
          current_period_end: params[6],
          last_payment_ref: params[7],
          failed_attempts: params[8],
          updated_at: params[9],
        });
        return { rows: [], rowCount: 1 };
      }
      if (normalized.startsWith('INSERT INTO payment_transactions')) {
        savedTxs.set(String(params[0]), {
          reference: params[0],
          user_id: params[1],
          email: params[2],
          plan_id: params[3],
          amount_kobo: params[4],
          currency: params[5],
          status: params[6],
          channel: params[7],
          paid_at: params[8],
          created_at: params[9],
        });
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    };

    const mockClient: PoolClientLike = {
      query: handleQuery,
      release() {},
    };

    const mockPool: PoolLike = {
      query: handleQuery,
      async connect() {
        return mockClient;
      },
      async end() {},
    };

    // Run real SQL migration files against mock pool
    const executed = await runMigrations(mockPool);
    assert.deepEqual(executed, ['001_initial_schema.sql', '002_user_onboarding.sql']);
    const rerun = await runMigrations(mockPool);
    assert.deepEqual(rerun, []);

    const pgStore = new PostgresDataStore(mockPool);
    const now = new Date().toISOString();
    const room: ClassroomRoom = {
      id: 'room_pg_1',
      inviteCode: 'SI-PGSQL1',
      title: "SQL Injection'; DROP TABLE users;--",
      topic: 'PostgreSQL Persistence',
      mode: 'classroom_small',
      isPublic: false,
      maxParticipants: 10,
      hostId: 'uid_host_1',
      hostName: 'Ada Host',
      participants: [],
      attendanceLog: [],
      elements: [],
      replayLog: [],
      snapshots: [],
      messages: [],
      polls: [],
      materials: [],
      orchestration: createOrchestrationSession({
        lessonId: 'les_pg_1',
        topic: 'PostgreSQL Persistence',
        audience: 'developer_tech',
        experienceLevel: 'advanced',
        sourceType: 'topic',
        steps: [],
      }),
      sessionSummary: '',
      createdAt: now,
      updatedAt: now,
    };

    await pgStore.saveRoom(room);
    // Verify malicious title was passed as parameter $3, never interpolated into SQL text
    const insertClassroomQuery = executedQueries.find((q) =>
      q.text.includes('INSERT INTO classrooms')
    );
    assert.ok(insertClassroomQuery);
    assert.equal(insertClassroomQuery.text.includes('DROP TABLE'), false);
    assert.equal(insertClassroomQuery.params[2], room.title);

    const hydrated = await pgStore.getRoomByInviteCode('si-pgsql1');
    assert.equal(hydrated?.id, 'room_pg_1');
    assert.equal(hydrated?.title, room.title);

    // Atomic webhook deduplication in PostgresDataStore
    const first = await pgStore.applyPaymentAtomically({
      eventKey: 'charge.success:ref_pg_1:success',
      eventType: 'charge.success',
      reference: 'ref_pg_1',
      userId: 'uid_learner_2',
      apply: () => ({
        subscription: {
          userId: 'uid_learner_2',
          email: 'learner@example.com',
          planId: 'pro_annual',
          status: 'active',
          currentPeriodEnd: '2027-06-01T00:00:00.000Z',
          failedAttempts: 0,
          updatedAt: now,
        },
        transactions: [],
      }),
    });
    assert.equal(first.duplicate, false);

    const second = await pgStore.applyPaymentAtomically({
      eventKey: 'charge.success:ref_pg_1:success',
      eventType: 'charge.success',
      reference: 'ref_pg_1',
      userId: 'uid_learner_2',
      apply: () => {
        throw new Error('Should not invoke apply on duplicate webhook');
      },
    });
    assert.equal(second.duplicate, true);

    // Verify transaction ROLLBACK on error
    failOnNextSubInsert = true;
    await assert.rejects(() =>
      pgStore.applyPaymentAtomically({
        eventKey: 'charge.success:ref_pg_fail:success',
        eventType: 'charge.success',
        reference: 'ref_pg_fail',
        userId: 'uid_learner_2',
        apply: () => ({
          subscription: {
            userId: 'uid_learner_2',
            email: 'learner@example.com',
            planId: 'pro_monthly',
            status: 'active',
            currentPeriodEnd: '2027-01-01T00:00:00.000Z',
            failedAttempts: 0,
            updatedAt: now,
          },
          transactions: [],
        }),
      })
    );
    assert.ok(
      executedQueries.some((q) => q.text.trim() === 'ROLLBACK'),
      'Expected ROLLBACK when transactional Postgres operation fails'
    );
  });
});
