import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkModelCompatibility,
  classifyOpenRouterError,
  DEFAULT_CAPABILITY_ROUTES,
  DEFAULT_MODEL_REGISTRY,
  estimateRequestCostUsd,
  evaluateAiQuota,
  resolveCandidateModelsForRequest,
  summarizeAiUsage,
} from './aiGateway';

test('checkModelCompatibility blocks models missing image or audio capabilities', () => {
  const deepseek = DEFAULT_MODEL_REGISTRY.find((m) => m.id === 'deepseek/deepseek-r1')!;
  const gemini = DEFAULT_MODEL_REGISTRY.find((m) => m.id === 'google/gemini-2.5-flash')!;

  const deepseekVision = checkModelCompatibility(deepseek, ['text', 'image']);
  assert.equal(deepseekVision.compatible, false);
  assert.deepEqual(deepseekVision.missingModalities, ['image']);

  const geminiAudio = checkModelCompatibility(gemini, ['text', 'image', 'audio']);
  assert.equal(geminiAudio.compatible, true);
  assert.deepEqual(geminiAudio.missingModalities, []);
});

test('resolveCandidateModelsForRequest skips non-vision models on image requests and respects capability switching', () => {
  const customRoutes = {
    ...DEFAULT_CAPABILITY_ROUTES,
    reasoning: {
      ...DEFAULT_CAPABILITY_ROUTES.reasoning,
      primaryModelId: 'deepseek/deepseek-r1',
      fallbackModelIds: ['anthropic/claude-3.5-sonnet', 'google/gemini-2.5-flash'],
    },
  };

  const visionRes = resolveCandidateModelsForRequest({
    capability: 'reasoning',
    routes: customRoutes,
    registry: DEFAULT_MODEL_REGISTRY,
    requiredModalities: ['image', 'structured_output'],
  });

  // DeepSeek R1 does not support image input, so it must be skipped automatically
  assert.equal(visionRes.skippedModels.some((s) => s.modelId === 'deepseek/deepseek-r1'), true);
  assert.equal(visionRes.candidates[0]?.model.id, 'anthropic/claude-3.5-sonnet');
  assert.equal(visionRes.candidates[1]?.model.id, 'google/gemini-2.5-flash');
});

test('estimateRequestCostUsd and evaluateAiQuota calculate cost and enforce per-plan limits', () => {
  const sonnet = DEFAULT_MODEL_REGISTRY.find((m) => m.id === 'anthropic/claude-3.5-sonnet')!;
  const cost = estimateRequestCostUsd(sonnet, 2000, 1000);
  // (2000/1M)*3 + (1000/1M)*15 = 0.006 + 0.015 = 0.021
  assert.equal(cost, 0.021);

  const freeBlocked = evaluateAiQuota({
    subscription: null,
    monthlyTokensUsed: 150000,
    monthlyLessonsUsed: 2,
  });
  assert.equal(freeBlocked.allowed, false);
  assert.equal(freeBlocked.requiredPlan, 'pro_monthly');

  const proAllowed = evaluateAiQuota({
    subscription: {
      userId: 'u1',
      email: 'u1@example.com',
      planId: 'pro_monthly',
      status: 'active',
      currentPeriodEnd: '2099-01-01T00:00:00.000Z',
      failedAttempts: 0,
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    monthlyTokensUsed: 150000,
    monthlyLessonsUsed: 25,
    isLessonCreation: true,
  });
  assert.equal(proAllowed.allowed, true);
});

test('classifyOpenRouterError distinguishes rate limits, timeouts, and insufficient credits', () => {
  const rateLimit = classifyOpenRouterError({ status: 429 });
  assert.equal(rateLimit.code, 'rate_limit');
  assert.equal(rateLimit.retryableFallback, true);

  const noCredits = classifyOpenRouterError({ status: 402 });
  assert.equal(noCredits.code, 'insufficient_credits');
  assert.equal(noCredits.retryableFallback, false);
  assert.equal(noCredits.httpStatus, 402);

  const timeout = classifyOpenRouterError({ isTimeout: true });
  assert.equal(timeout.code, 'timeout');
  assert.equal(timeout.retryableFallback, true);
  assert.equal(timeout.httpStatus, 504);

  const summary = summarizeAiUsage({
    logs: [
      {
        id: '1',
        userId: 'u1',
        planId: 'free',
        capability: 'tutoring',
        modelId: 'google/gemini-2.5-flash',
        provider: 'Google',
        promptTokens: 1000,
        completionTokens: 500,
        totalTokens: 1500,
        estimatedCostUsd: 0.00045,
        latencyMs: 600,
        status: 'success',
        fallbackUsed: false,
        createdAt: new Date().toISOString(),
      },
    ],
    userId: 'u1',
    subscription: null,
    monthlyLessonsUsed: 1,
  });
  assert.equal(summary.totalTokens, 1500);
  assert.equal(summary.userMonthlyTokensUsed, 1500);
  assert.equal(summary.byCapability[0]?.capability, 'tutoring');
});
