import crypto from 'node:crypto';
import type {
  PaymentTransaction,
  PlanConfig,
  PlanId,
  SubscriptionRecord,
} from '../shared/types';

export const DEFAULT_PLANS: Record<PlanId, PlanConfig> = {
  free: {
    id: 'free',
    name: 'Free Starter',
    audienceLabel: 'For individual learners trying live AI tutoring',
    priceNgn: 0,
    priceDisplay: 'Free',
    interval: 'free',
    maxParticipantsPerRoom: 5,
    monthlyAiLessons: 10,
    monthlyAiTokenLimit: 150000,
    allowPdfExport: false,
    allowLargeClassrooms: false,
    allowReplay: false,
    features: [
      'Up to 10 AI-orchestrated lessons per month (150k gateway tokens)',
      '1-on-1 Personal Whiteboard & up to 5 classroom participants',
      'PNG board snapshots and Academy starter paths',
    ],
  },
  pro_monthly: {
    id: 'pro_monthly',
    name: 'Pro Monthly',
    audienceLabel: 'For active learners, professionals & small cohorts',
    priceNgn: 9500,
    priceDisplay: '₦9,500 / mo',
    interval: 'monthly',
    maxParticipantsPerRoom: 100,
    monthlyAiLessons: -1,
    monthlyAiTokenLimit: 2500000,
    allowPdfExport: true,
    allowLargeClassrooms: true,
    allowReplay: true,
    paystackPlanCodeEnv: 'PAYSTACK_PLAN_PRO_MONTHLY',
    features: [
      'Unlimited AI-orchestrated lessons (2.5M monthly tokens)',
      'Large live classrooms up to 100 simultaneous participants',
      'PDF board export, session replay, and full Academy access',
    ],
  },
  pro_annual: {
    id: 'pro_annual',
    name: 'Pro Annual',
    audienceLabel: 'For educators, teams & year-round mastery (Save 20%)',
    priceNgn: 91200,
    priceDisplay: '₦91,200 / yr',
    interval: 'annual',
    maxParticipantsPerRoom: 250,
    monthlyAiLessons: -1,
    monthlyAiTokenLimit: 8000000,
    allowPdfExport: true,
    allowLargeClassrooms: true,
    allowReplay: true,
    paystackPlanCodeEnv: 'PAYSTACK_PLAN_PRO_ANNUAL',
    features: [
      'Unlimited AI lessons (8M monthly tokens) & custom Academy cohorts',
      'Large live classrooms up to 250 simultaneous participants',
      'Priority orchestration, PDF export, replay & host moderation',
    ],
  },
};

export function getPlanConfig(
  planId: PlanId,
  overrides?: Partial<Record<PlanId, Partial<PlanConfig>>>
): PlanConfig {
  const base = DEFAULT_PLANS[planId] ?? DEFAULT_PLANS.free;
  const override = overrides?.[planId];
  return override ? { ...base, ...override } : base;
}

export type EntitlementAction =
  | 'create_large_classroom'
  | 'join_room'
  | 'export_pdf'
  | 'start_ai_lesson'
  | 'session_replay';

export function resolveEffectivePlanId(
  subscription: SubscriptionRecord | null | undefined,
  nowMs: number = Date.now()
): PlanId {
  if (!subscription) return 'free';
  if (subscription.planId === 'free') return 'free';
  if (subscription.status === 'expired') return 'free';

  const periodEndMs = Date.parse(subscription.currentPeriodEnd);
  if (Number.isFinite(periodEndMs) && periodEndMs < nowMs) {
    return 'free';
  }

  // Canceled subscriptions retain access until currentPeriodEnd; past_due gets a 3-day grace window
  if (subscription.status === 'active' || subscription.status === 'canceled') {
    return subscription.planId;
  }

  if (subscription.status === 'past_due') {
    return subscription.failedAttempts <= 2 ? subscription.planId : 'free';
  }

  return 'free';
}

export function evaluateEntitlement(
  subscription: SubscriptionRecord | null | undefined,
  action: EntitlementAction,
  context: {
    currentParticipantCount?: number;
    requestedMaxParticipants?: number;
    monthlyLessonsUsed?: number;
    nowMs?: number;
    planOverrides?: Partial<Record<PlanId, Partial<PlanConfig>>>;
  } = {}
): { allowed: boolean; effectivePlanId: PlanId; reason?: string; requiredPlan?: PlanId } {
  const effectivePlanId = resolveEffectivePlanId(subscription, context.nowMs);
  const plan = getPlanConfig(effectivePlanId, context.planOverrides);

  switch (action) {
    case 'create_large_classroom': {
      const requested = context.requestedMaxParticipants ?? 25;
      if (!plan.allowLargeClassrooms || requested > plan.maxParticipantsPerRoom) {
        return {
          allowed: false,
          effectivePlanId,
          requiredPlan: 'pro_monthly',
          reason: `Your ${plan.name} plan supports up to ${plan.maxParticipantsPerRoom} participants per classroom.`,
        };
      }
      return { allowed: true, effectivePlanId };
    }

    case 'join_room': {
      const count = context.currentParticipantCount ?? 0;
      const maxCap = context.requestedMaxParticipants ?? plan.maxParticipantsPerRoom;
      if (count >= maxCap) {
        return {
          allowed: false,
          effectivePlanId,
          reason: `Classroom has reached its configured capacity of ${maxCap} participants.`,
        };
      }
      return { allowed: true, effectivePlanId };
    }

    case 'export_pdf': {
      if (!plan.allowPdfExport) {
        return {
          allowed: false,
          effectivePlanId,
          requiredPlan: 'pro_monthly',
          reason: 'PDF whiteboard export requires a Pro Monthly or Pro Annual subscription.',
        };
      }
      return { allowed: true, effectivePlanId };
    }

    case 'session_replay': {
      if (!plan.allowReplay) {
        return {
          allowed: false,
          effectivePlanId,
          requiredPlan: 'pro_monthly',
          reason: 'Interactive session replay requires a Pro Monthly or Pro Annual subscription.',
        };
      }
      return { allowed: true, effectivePlanId };
    }

    case 'start_ai_lesson': {
      const used = context.monthlyLessonsUsed ?? 0;
      if (plan.monthlyAiLessons !== -1 && used >= plan.monthlyAiLessons) {
        return {
          allowed: false,
          effectivePlanId,
          requiredPlan: 'pro_monthly',
          reason: `Monthly limit of ${plan.monthlyAiLessons} AI lessons reached on ${plan.name}. Upgrade for unlimited lessons.`,
        };
      }
      return { allowed: true, effectivePlanId };
    }

    default:
      return { allowed: true, effectivePlanId };
  }
}

export function verifyPaystackWebhookSignature(
  rawBody: string | Buffer,
  signatureHeader: string | undefined,
  webhookSecret: string | undefined
): boolean {
  if (!signatureHeader || !webhookSecret) return false;
  const expected = crypto
    .createHmac('sha512', webhookSecret)
    .update(rawBody)
    .digest('hex');

  const sigBuf = Buffer.from(signatureHeader.trim().toLowerCase(), 'utf8');
  const expBuf = Buffer.from(expected.toLowerCase(), 'utf8');
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

export function computeNextPeriodEnd(planId: PlanId, fromDate: Date = new Date()): string {
  const next = new Date(fromDate.getTime());
  if (planId === 'pro_annual') {
    next.setUTCFullYear(next.getUTCFullYear() + 1);
  } else if (planId === 'pro_monthly') {
    next.setUTCMonth(next.getUTCMonth() + 1);
  } else {
    next.setUTCFullYear(next.getUTCFullYear() + 10);
  }
  return next.toISOString();
}

export interface PaystackWebhookPayload {
  event: string;
  data: {
    reference?: string;
    status?: string;
    amount?: number;
    currency?: string;
    channel?: string;
    paid_at?: string;
    subscription_code?: string;
    customer?: {
      email?: string;
      customer_code?: string;
    };
    metadata?: {
      userId?: string;
      planId?: PlanId;
    };
    plan?: {
      plan_code?: string;
    };
  };
}

export function applyPaystackWebhookEvent(params: {
  subscription: SubscriptionRecord | null;
  transactions: PaymentTransaction[];
  payload: PaystackWebhookPayload;
  now?: Date;
}): {
  subscription: SubscriptionRecord | null;
  transactions: PaymentTransaction[];
} {
  const now = params.now ?? new Date();
  const nowIso = now.toISOString();
  const { event, data } = params.payload;
  const ref = data.reference;
  const userId = data.metadata?.userId ?? params.subscription?.userId ?? '';
  const email = data.customer?.email ?? params.subscription?.email ?? '';
  const planId: PlanId = data.metadata?.planId ?? params.subscription?.planId ?? 'pro_monthly';

  let nextSub = params.subscription ? { ...params.subscription } : null;
  let nextTx = [...params.transactions];

  if (event === 'charge.success' && data.status === 'success') {
    const updatedTx: PaymentTransaction = {
      reference: ref || `ps_${now.getTime()}`,
      userId,
      email,
      planId,
      amountKobo: typeof data.amount === 'number' ? data.amount : DEFAULT_PLANS[planId].priceNgn * 100,
      currency: data.currency || 'NGN',
      status: 'success',
      channel: data.channel || 'card',
      paidAt: data.paid_at || nowIso,
      createdAt: nowIso,
    };
    const existingIdx = nextTx.findIndex((t) => t.reference === updatedTx.reference);
    if (existingIdx >= 0) {
      nextTx[existingIdx] = { ...nextTx[existingIdx], ...updatedTx };
    } else {
      nextTx.unshift(updatedTx);
    }

    if (userId) {
      nextSub = {
        userId,
        email,
        planId,
        status: 'active',
        paystackCustomerCode: data.customer?.customer_code ?? nextSub?.paystackCustomerCode,
        paystackSubscriptionCode: data.subscription_code ?? nextSub?.paystackSubscriptionCode,
        currentPeriodEnd: computeNextPeriodEnd(planId, now),
        lastPaymentRef: updatedTx.reference,
        failedAttempts: 0,
        updatedAt: nowIso,
      };
    }
  } else if (event === 'invoice.payment_failed') {
    if (nextSub) {
      const attempts = (nextSub.failedAttempts || 0) + 1;
      nextSub = {
        ...nextSub,
        status: attempts >= 3 ? 'expired' : 'past_due',
        failedAttempts: attempts,
        updatedAt: nowIso,
      };
    }
    if (ref) {
      const existingIdx = nextTx.findIndex((t) => t.reference === ref);
      if (existingIdx >= 0) {
        nextTx[existingIdx] = { ...nextTx[existingIdx], status: 'failed' };
      } else if (userId) {
        nextTx.unshift({
          reference: ref,
          userId,
          email,
          planId,
          amountKobo: typeof data.amount === 'number' ? data.amount : 0,
          currency: data.currency || 'NGN',
          status: 'failed',
          createdAt: nowIso,
        });
      }
    }
  } else if (event === 'subscription.disable' || event === 'subscription.not_renew') {
    if (nextSub) {
      nextSub = {
        ...nextSub,
        status: 'canceled',
        updatedAt: nowIso,
      };
    }
  } else if (event === 'subscription.create') {
    if (userId) {
      nextSub = {
        userId,
        email,
        planId,
        status: 'active',
        paystackCustomerCode: data.customer?.customer_code ?? nextSub?.paystackCustomerCode,
        paystackSubscriptionCode: data.subscription_code ?? nextSub?.paystackSubscriptionCode,
        currentPeriodEnd: nextSub?.currentPeriodEnd ?? computeNextPeriodEnd(planId, now),
        lastPaymentRef: nextSub?.lastPaymentRef,
        failedAttempts: 0,
        updatedAt: nowIso,
      };
    }
  }

  return { subscription: nextSub, transactions: nextTx };
}

export function verifyPaystackAmountAndCurrency(params: {
  planId: PlanId;
  paidAmountKobo: unknown;
  currency: unknown;
  expectedAmountKobo?: number;
  planOverrides?: Partial<Record<PlanId, Partial<PlanConfig>>>;
}): { valid: boolean; reason?: string; expectedAmountKobo: number } {
  const plan = getPlanConfig(params.planId, params.planOverrides);
  const expectedAmountKobo =
    typeof params.expectedAmountKobo === 'number' && params.expectedAmountKobo > 0
      ? params.expectedAmountKobo
      : Math.round(plan.priceNgn * 100);

  if (params.planId === 'free' || expectedAmountKobo <= 0) {
    return { valid: false, expectedAmountKobo, reason: 'Free plans do not accept paid verification.' };
  }

  const paidAmount = Number(params.paidAmountKobo);
  if (!Number.isFinite(paidAmount) || paidAmount < expectedAmountKobo) {
    return {
      valid: false,
      expectedAmountKobo,
      reason: `Paid amount (${paidAmount || 0} kobo) does not match required plan amount (${expectedAmountKobo} kobo).`,
    };
  }

  const currency = String(params.currency || '').trim().toUpperCase();
  if (currency !== 'NGN') {
    return {
      valid: false,
      expectedAmountKobo,
      reason: `Unexpected currency "${currency || 'missing'}"; expected NGN.`,
    };
  }

  return { valid: true, expectedAmountKobo };
}

export function buildPaystackWebhookEventKey(payload: PaystackWebhookPayload): string {
  const event = String(payload.event || 'unknown').trim();
  const ref = String(payload.data?.reference || '').trim();
  const subCode = String(payload.data?.subscription_code || '').trim();
  const status = String(payload.data?.status || '').trim();
  const paidAt = String(payload.data?.paid_at || '').trim();
  if (ref) {
    return `${event}:${ref}:${status || 'na'}`;
  }
  if (subCode) {
    return `${event}:${subCode}:${paidAt || 'na'}`;
  }
  const digest = crypto
    .createHash('sha256')
    .update(JSON.stringify(payload))
    .digest('hex')
    .slice(0, 24);
  return `${event}:${digest}`;
}

