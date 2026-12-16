import type {
  AiCapability,
  AiModality,
  AiUsageRecord,
  AiUsageSummary,
  CapabilityModelAssignment,
  OpenRouterModelSpec,
  PlanConfig,
  PlanId,
  SubscriptionRecord,
} from '../shared/types';
import { getPlanConfig, resolveEffectivePlanId } from './paystack';

export const OPENROUTER_DEFAULT_BASE_URL = 'https://openrouter.ai/api/v1';

export const DEFAULT_MODEL_REGISTRY: OpenRouterModelSpec[] = [
  {
    id: 'google/gemini-2.5-flash',
    label: 'Gemini 2.5 Flash',
    provider: 'Google',
    capabilities: {
      text: true,
      image: true,
      audio: true,
      tools: true,
      structuredOutput: true,
      reasoning: true,
    },
    contextWindow: 1000000,
    promptCostPer1M: 0.15,
    completionCostPer1M: 0.6,
    recommendedFor: ['tutoring', 'document_understanding', 'course_generation'],
    enabled: true,
  },
  {
    id: 'openai/gpt-4o-mini',
    label: 'GPT-4o Mini',
    provider: 'OpenAI',
    capabilities: {
      text: true,
      image: true,
      audio: false,
      tools: true,
      structuredOutput: true,
      reasoning: false,
    },
    contextWindow: 128000,
    promptCostPer1M: 0.15,
    completionCostPer1M: 0.6,
    recommendedFor: ['tutoring', 'course_generation', 'assessments'],
    enabled: true,
  },
  {
    id: 'anthropic/claude-3.5-sonnet',
    label: 'Claude 3.5 Sonnet',
    provider: 'Anthropic',
    capabilities: {
      text: true,
      image: true,
      audio: false,
      tools: true,
      structuredOutput: true,
      reasoning: true,
    },
    contextWindow: 200000,
    promptCostPer1M: 3.0,
    completionCostPer1M: 15.0,
    recommendedFor: ['document_understanding', 'reasoning', 'tutoring'],
    enabled: true,
  },
  {
    id: 'deepseek/deepseek-r1',
    label: 'DeepSeek R1',
    provider: 'DeepSeek',
    capabilities: {
      text: true,
      image: false,
      audio: false,
      tools: false,
      structuredOutput: false,
      reasoning: true,
    },
    contextWindow: 64000,
    promptCostPer1M: 0.55,
    completionCostPer1M: 2.19,
    recommendedFor: ['reasoning'],
    enabled: true,
  },
  {
    id: 'meta-llama/llama-3.3-70b-instruct',
    label: 'Llama 3.3 70B Instruct',
    provider: 'Meta',
    capabilities: {
      text: true,
      image: false,
      audio: false,
      tools: true,
      structuredOutput: false,
      reasoning: false,
    },
    contextWindow: 128000,
    promptCostPer1M: 0.12,
    completionCostPer1M: 0.3,
    recommendedFor: ['tutoring', 'assessments'],
    enabled: true,
  },
  {
    id: 'qwen/qwen-2.5-72b-instruct',
    label: 'Qwen 2.5 72B Instruct',
    provider: 'Qwen',
    capabilities: {
      text: true,
      image: false,
      audio: false,
      tools: true,
      structuredOutput: true,
      reasoning: true,
    },
    contextWindow: 128000,
    promptCostPer1M: 0.23,
    completionCostPer1M: 0.4,
    recommendedFor: ['assessments', 'course_generation'],
    enabled: true,
  },
];

export const DEFAULT_CAPABILITY_ROUTES: Record<AiCapability, CapabilityModelAssignment> = {
  tutoring: {
    capability: 'tutoring',
    label: 'Live Interactive Tutoring',
    description: 'Step-by-step whiteboard lessons, mid-lesson Q&A interruptions, and session summaries.',
    primaryModelId: 'google/gemini-2.5-flash',
    fallbackModelIds: ['openai/gpt-4o-mini', 'meta-llama/llama-3.3-70b-instruct'],
    requireStructuredOutput: true,
    requireVision: false,
    temperature: 0.35,
    maxTokens: 3200,
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  reasoning: {
    capability: 'reasoning',
    label: 'Deep Reasoning & Derivations',
    description: 'Mathematical proofs, multi-step analytical derivations, and systems trade-off analysis.',
    primaryModelId: 'deepseek/deepseek-r1',
    fallbackModelIds: ['anthropic/claude-3.5-sonnet', 'google/gemini-2.5-flash'],
    requireStructuredOutput: true,
    requireVision: false,
    temperature: 0.2,
    maxTokens: 4000,
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  document_understanding: {
    capability: 'document_understanding',
    label: 'Document Understanding & Extraction',
    description: 'Synthesizing uploaded readings, notes, and visual study materials into whiteboard lessons.',
    primaryModelId: 'anthropic/claude-3.5-sonnet',
    fallbackModelIds: ['google/gemini-2.5-flash', 'openai/gpt-4o-mini'],
    requireStructuredOutput: true,
    requireVision: true,
    temperature: 0.25,
    maxTokens: 3600,
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  course_generation: {
    capability: 'course_generation',
    label: 'Structured Course Generation',
    description: 'Building multi-concept curriculum sequences, diagrams, and progressive milestones.',
    primaryModelId: 'openai/gpt-4o-mini',
    fallbackModelIds: ['google/gemini-2.5-flash', 'qwen/qwen-2.5-72b-instruct'],
    requireStructuredOutput: true,
    requireVision: false,
    temperature: 0.4,
    maxTokens: 3600,
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  assessments: {
    capability: 'assessments',
    label: 'Assessments & Understanding Checks',
    description: 'Generating diagnostic quizzes, practice exercises, and misconception feedback.',
    primaryModelId: 'qwen/qwen-2.5-72b-instruct',
    fallbackModelIds: ['openai/gpt-4o-mini', 'google/gemini-2.5-flash'],
    requireStructuredOutput: true,
    requireVision: false,
    temperature: 0.3,
    maxTokens: 2000,
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
};

export interface ModelCompatibilityResult {
  compatible: boolean;
  missingModalities: AiModality[];
}

export function checkModelCompatibility(
  model: OpenRouterModelSpec,
  requiredModalities: AiModality[]
): ModelCompatibilityResult {
  if (!model.enabled) {
    return { compatible: false, missingModalities: [...requiredModalities] };
  }
  const missing: AiModality[] = [];
  for (const mod of requiredModalities) {
    if (mod === 'text' && !model.capabilities.text) missing.push('text');
    if (mod === 'image' && !model.capabilities.image) missing.push('image');
    if (mod === 'audio' && !model.capabilities.audio) missing.push('audio');
    if (mod === 'tools' && !model.capabilities.tools) missing.push('tools');
    if (mod === 'structured_output' && !model.capabilities.structuredOutput) {
      missing.push('structured_output');
    }
  }
  return {
    compatible: missing.length === 0,
    missingModalities: missing,
  };
}

/**
 * Selects ordered candidate models for a capability after verifying modality constraints.
 * Never assumes every OpenRouter model supports images, audio, tools, or strict JSON schema:
 * - Hard-filters models missing required input modalities ('image', 'audio', 'tools').
 * - Prefers models with native 'structured_output' when requested, appending text-only models
 *   as fallback with `useJsonSchemaMode: false` so JSON-prompted reasoning models like DeepSeek R1
 *   still work cleanly when configured.
 */
export function resolveCandidateModelsForRequest(params: {
  capability: AiCapability;
  routes: Record<AiCapability, CapabilityModelAssignment>;
  registry: OpenRouterModelSpec[];
  requiredModalities?: AiModality[];
}): {
  assignment: CapabilityModelAssignment;
  candidates: Array<{ model: OpenRouterModelSpec; supportsStructuredSchema: boolean }>;
  skippedModels: Array<{ modelId: string; reason: string }>;
} {
  const assignment = params.routes[params.capability] ?? DEFAULT_CAPABILITY_ROUTES[params.capability];
  const orderedIds = Array.from(
    new Set([assignment.primaryModelId, ...(assignment.fallbackModelIds || [])].filter(Boolean))
  );

  const requestedModalities = new Set<AiModality>(['text', ...(params.requiredModalities || [])]);
  if (assignment.requireVision) {
    requestedModalities.add('image');
  }
  const hardModalities: AiModality[] = Array.from(requestedModalities).filter(
    (m) => m !== 'structured_output'
  );
  const wantsStructured =
    requestedModalities.has('structured_output') || assignment.requireStructuredOutput;

  const modelMap = new Map(params.registry.map((m) => [m.id, m]));
  const primaryMatch: Array<{ model: OpenRouterModelSpec; supportsStructuredSchema: boolean }> = [];
  const relaxedJsonFallback: Array<{ model: OpenRouterModelSpec; supportsStructuredSchema: boolean }> =
    [];
  const skippedModels: Array<{ modelId: string; reason: string }> = [];

  for (const id of orderedIds) {
    const spec = modelMap.get(id);
    if (!spec) {
      skippedModels.push({ modelId: id, reason: 'Model not registered in central registry' });
      continue;
    }
    if (!spec.enabled) {
      skippedModels.push({ modelId: id, reason: 'Model disabled by administrator' });
      continue;
    }
    const hardCheck = checkModelCompatibility(spec, hardModalities);
    if (!hardCheck.compatible) {
      skippedModels.push({
        modelId: id,
        reason: `Missing required capabilities: ${hardCheck.missingModalities.join(', ')}`,
      });
      continue;
    }
    if (wantsStructured && !spec.capabilities.structuredOutput) {
      // Compatible with JSON-prompt extraction, placed after native structured_output models unless primary
      if (id === assignment.primaryModelId) {
        primaryMatch.push({ model: spec, supportsStructuredSchema: false });
      } else {
        relaxedJsonFallback.push({ model: spec, supportsStructuredSchema: false });
      }
      continue;
    }
    primaryMatch.push({ model: spec, supportsStructuredSchema: spec.capabilities.structuredOutput });
  }

  return {
    assignment,
    candidates: [...primaryMatch, ...relaxedJsonFallback],
    skippedModels,
  };
}

export function estimateRequestCostUsd(
  model: Pick<OpenRouterModelSpec, 'promptCostPer1M' | 'completionCostPer1M'>,
  promptTokens: number,
  completionTokens: number
): number {
  const safePrompt = Math.max(0, Number(promptTokens) || 0);
  const safeCompletion = Math.max(0, Number(completionTokens) || 0);
  const cost =
    (safePrompt / 1_000_000) * model.promptCostPer1M +
    (safeCompletion / 1_000_000) * model.completionCostPer1M;
  return Number(cost.toFixed(6));
}

export function evaluateAiQuota(params: {
  subscription: SubscriptionRecord | null | undefined;
  monthlyTokensUsed: number;
  monthlyLessonsUsed: number;
  isLessonCreation?: boolean;
  planOverrides?: Partial<Record<PlanId, Partial<PlanConfig>>>;
  nowMs?: number;
}): {
  allowed: boolean;
  effectivePlanId: PlanId;
  reason?: string;
  requiredPlan?: PlanId;
  tokenLimit: number;
  lessonLimit: number;
} {
  const effectivePlanId = resolveEffectivePlanId(params.subscription, params.nowMs);
  const plan = getPlanConfig(effectivePlanId, params.planOverrides);

  if (
    params.isLessonCreation &&
    plan.monthlyAiLessons !== -1 &&
    params.monthlyLessonsUsed >= plan.monthlyAiLessons
  ) {
    return {
      allowed: false,
      effectivePlanId,
      requiredPlan: 'pro_monthly',
      tokenLimit: plan.monthlyAiTokenLimit,
      lessonLimit: plan.monthlyAiLessons,
      reason: `Monthly limit of ${plan.monthlyAiLessons} AI lessons reached on ${plan.name}. Upgrade for unlimited lessons.`,
    };
  }

  if (
    plan.monthlyAiTokenLimit !== -1 &&
    params.monthlyTokensUsed >= plan.monthlyAiTokenLimit
  ) {
    return {
      allowed: false,
      effectivePlanId,
      requiredPlan: effectivePlanId === 'free' ? 'pro_monthly' : 'pro_annual',
      tokenLimit: plan.monthlyAiTokenLimit,
      lessonLimit: plan.monthlyAiLessons,
      reason: `Monthly AI token budget (${plan.monthlyAiTokenLimit.toLocaleString()} tokens) reached on ${plan.name}. Upgrade to continue.`,
    };
  }

  return {
    allowed: true,
    effectivePlanId,
    tokenLimit: plan.monthlyAiTokenLimit,
    lessonLimit: plan.monthlyAiLessons,
  };
}

export function classifyOpenRouterError(params: {
  status?: number;
  message?: string;
  isTimeout?: boolean;
}): {
  code: 'rate_limit' | 'insufficient_credits' | 'timeout' | 'provider_failure' | 'auth_error' | 'bad_request';
  retryableFallback: boolean;
  httpStatus: number;
  userMessage: string;
} {
  if (params.isTimeout || params.status === 408 || params.status === 504) {
    return {
      code: 'timeout',
      retryableFallback: true,
      httpStatus: 504,
      userMessage: 'AI provider timed out before completing the response.',
    };
  }
  if (params.status === 429) {
    return {
      code: 'rate_limit',
      retryableFallback: true,
      httpStatus: 429,
      userMessage: 'AI provider rate limit reached. Retrying with fallback provider.',
    };
  }
  if (params.status === 402) {
    return {
      code: 'insufficient_credits',
      retryableFallback: false,
      httpStatus: 402,
      userMessage: 'OpenRouter account has insufficient credits to complete this request.',
    };
  }
  if (params.status === 401 || params.status === 403) {
    return {
      code: 'auth_error',
      retryableFallback: false,
      httpStatus: 503,
      userMessage: 'OPENROUTER_API_KEY was rejected by OpenRouter. Check Settings > Secrets.',
    };
  }
  if (params.status && params.status >= 500) {
    return {
      code: 'provider_failure',
      retryableFallback: true,
      httpStatus: 502,
      userMessage: params.message || 'Upstream AI provider returned a temporary server error.',
    };
  }
  return {
    code: 'bad_request',
    retryableFallback: true,
    httpStatus: 502,
    userMessage: params.message || 'OpenRouter rejected the request parameters.',
  };
}

export function summarizeAiUsage(params: {
  logs: AiUsageRecord[];
  userId: string;
  subscription: SubscriptionRecord | null | undefined;
  monthlyLessonsUsed: number;
  planOverrides?: Partial<Record<PlanId, Partial<PlanConfig>>>;
}): AiUsageSummary {
  const effectivePlanId = resolveEffectivePlanId(params.subscription);
  const plan = getPlanConfig(effectivePlanId, params.planOverrides);

  const monthPrefix = new Date().toISOString().slice(0, 7); // YYYY-MM
  let totalRequests = 0;
  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;
  let totalTokens = 0;
  let totalEstimatedCostUsd = 0;
  let userMonthlyTokensUsed = 0;

  const modelMap = new Map<
    string,
    { modelId: string; provider: string; requests: number; totalTokens: number; estimatedCostUsd: number }
  >();
  const capMap = new Map<
    AiCapability,
    { capability: AiCapability; requests: number; totalTokens: number; estimatedCostUsd: number }
  >();

  for (const log of params.logs) {
    totalRequests += 1;
    totalPromptTokens += log.promptTokens;
    totalCompletionTokens += log.completionTokens;
    totalTokens += log.totalTokens;
    totalEstimatedCostUsd += log.estimatedCostUsd;

    if (log.userId === params.userId && log.createdAt.startsWith(monthPrefix)) {
      userMonthlyTokensUsed += log.totalTokens;
    }

    const mEntry = modelMap.get(log.modelId) ?? {
      modelId: log.modelId,
      provider: log.provider,
      requests: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
    };
    mEntry.requests += 1;
    mEntry.totalTokens += log.totalTokens;
    mEntry.estimatedCostUsd = Number((mEntry.estimatedCostUsd + log.estimatedCostUsd).toFixed(6));
    modelMap.set(log.modelId, mEntry);

    const cEntry = capMap.get(log.capability) ?? {
      capability: log.capability,
      requests: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
    };
    cEntry.requests += 1;
    cEntry.totalTokens += log.totalTokens;
    cEntry.estimatedCostUsd = Number((cEntry.estimatedCostUsd + log.estimatedCostUsd).toFixed(6));
    capMap.set(log.capability, cEntry);
  }

  return {
    totalRequests,
    totalPromptTokens,
    totalCompletionTokens,
    totalTokens,
    totalEstimatedCostUsd: Number(totalEstimatedCostUsd.toFixed(6)),
    byModel: Array.from(modelMap.values()).sort((a, b) => b.totalTokens - a.totalTokens),
    byCapability: Array.from(capMap.values()).sort((a, b) => b.totalTokens - a.totalTokens),
    userMonthlyTokensUsed,
    userMonthlyTokenLimit: plan.monthlyAiTokenLimit,
    userMonthlyLessonsUsed: params.monthlyLessonsUsed,
    userMonthlyLessonLimit: plan.monthlyAiLessons,
  };
}
