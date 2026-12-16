import crypto from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPaystackWebhookEvent,
  evaluateEntitlement,
  resolveEffectivePlanId,
  verifyPaystackWebhookSignature,
} from './paystack';
import type { SubscriptionRecord } from '../shared/types';

test('verifyPaystackWebhookSignature validates HMAC SHA-512 signatures securely', () => {
  const secret = 'whsec_test_secret_123';
  const payload = JSON.stringify({ event: 'charge.success', data: { reference: 'ref_1' } });
  const validSig = crypto.createHmac('sha512', secret).update(payload).digest('hex');

  assert.equal(verifyPaystackWebhookSignature(payload, validSig, secret), true);
  assert.equal(verifyPaystackWebhookSignature(payload, 'deadbeef', secret), false);
  assert.equal(verifyPaystackWebhookSignature(payload, undefined, secret), false);
});

test('applyPaystackWebhookEvent activates subscription on charge.success and handles failed payments', () => {
  const now = new Date('2026-12-16T10:00:00.000Z');
  const successResult = applyPaystackWebhookEvent({
    subscription: null,
    transactions: [],
    now,
    payload: {
      event: 'charge.success',
      data: {
        reference: 'ps_ref_101',
        status: 'success',
        amount: 950000,
        currency: 'NGN',
        channel: 'card',
        customer: { email: 'learner@example.com', customer_code: 'CUS_abc' },
        metadata: { userId: 'user_1', planId: 'pro_monthly' },
      },
    },
  });

  assert.equal(successResult.subscription?.planId, 'pro_monthly');
  assert.equal(successResult.subscription?.status, 'active');
  assert.equal(successResult.transactions.length, 1);
  assert.equal(successResult.transactions[0].status, 'success');

  // Simulate 3 failed renewal attempts -> expired
  let sub: SubscriptionRecord | null = successResult.subscription;
  let txs = successResult.transactions;
  for (let i = 0; i < 3; i += 1) {
    const failed = applyPaystackWebhookEvent({
      subscription: sub,
      transactions: txs,
      now,
      payload: {
        event: 'invoice.payment_failed',
        data: { reference: `fail_${i}`, amount: 950000 },
      },
    });
    sub = failed.subscription;
    txs = failed.transactions;
  }

  assert.equal(sub?.status, 'expired');
  assert.equal(resolveEffectivePlanId(sub, now.getTime()), 'free');
});

test('evaluateEntitlement enforces plan limits and expiration accurately', () => {
  const freeCheck = evaluateEntitlement(null, 'create_large_classroom', {
    requestedMaxParticipants: 40,
  });
  assert.equal(freeCheck.allowed, false);
  assert.equal(freeCheck.requiredPlan, 'pro_monthly');

  const activePro: SubscriptionRecord = {
    userId: 'u1',
    email: 'pro@example.com',
    planId: 'pro_annual',
    status: 'active',
    currentPeriodEnd: '2027-12-16T00:00:00.000Z',
    failedAttempts: 0,
    updatedAt: '2026-12-16T00:00:00.000Z',
  };

  const proCheck = evaluateEntitlement(activePro, 'export_pdf', {
    nowMs: Date.parse('2026-12-16T12:00:00.000Z'),
  });
  assert.equal(proCheck.allowed, true);

  // Expired period automatically drops back to Free limits
  const expiredCheck = evaluateEntitlement(activePro, 'export_pdf', {
    nowMs: Date.parse('2028-01-01T00:00:00.000Z'),
  });
  assert.equal(expiredCheck.allowed, false);
  assert.equal(expiredCheck.effectivePlanId, 'free');
});
