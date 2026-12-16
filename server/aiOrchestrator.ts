import crypto from 'node:crypto';
import type {
  AiCapability,
  AiModality,
  AiUsageRecord,
  CapabilityModelAssignment,
  OpenRouterModelSpec,
  PlanConfig,
  PlanId,
  SubscriptionRecord,
} from '../src/shared/types';
import {
  classifyOpenRouterError,
  estimateRequestCostUsd,
  evaluateAiQuota,
  OPENROUTER_DEFAULT_BASE_URL,
  resolveCandidateModelsForRequest,
} from '../src/utils/aiGateway';

export interface UnifiedAiRequest {
  capability: AiCapability;
  userId: string;
  systemInstruction: string;
  prompt: string;
  imageUrls?: string[];
  jsonSchema?: Record<string, unknown>;
  schemaName?: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  isLessonCreation?: boolean;
}

export interface UnifiedAiResult<T = string> {
  data: T;
  rawText: string;
  modelId: string;
  provider: string;
  capability: AiCapability;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  latencyMs: number;
  fallbackUsed: boolean;
  skippedModels: Array<{ modelId: string; reason: string }>;
}

export class AiGatewayError extends Error {
  status: number;
  code: string;
  requiredPlan?: PlanId;

  constructor(message: string, status: number, code: string, requiredPlan?: PlanId) {
    super(message);
    this.status = status;
    this.code = code;
    this.requiredPlan = requiredPlan;
  }
}

export interface AiOrchestratorStoreDeps {
  getConfig: () =>
    | {
        models: OpenRouterModelSpec[];
        capabilityRoutes: Record<AiCapability, CapabilityModelAssignment>;
      }
    | Promise<{
        models: OpenRouterModelSpec[];
        capabilityRoutes: Record<AiCapability, CapabilityModelAssignment>;
      }>;
  getSubscription: (
    userId: string
  ) => SubscriptionRecord | null | undefined | Promise<SubscriptionRecord | null | undefined>;
  getMonthlyTokensUsed: (userId: string) => number | Promise<number>;
  getMonthlyLessonsUsed: (userId: string) => number | Promise<number>;
  getPlanOverrides: () => Partial<Record<PlanId, Partial<PlanConfig>>>;
  recordUsage: (entry: AiUsageRecord) => void | Promise<void>;
}

function getOpenRouterApiKey(): string | null {
  const key = process.env.OPENROUTER_API_KEY?.trim();
  if (!key || key === 'MY_OPENROUTER_API_KEY') return null;
  return key;
}

export function getOpenRouterBaseUrl(): string {
  const configured = process.env.OPENROUTER_BASE_URL?.trim();
  return (configured || OPENROUTER_DEFAULT_BASE_URL).replace(/\/+$/, '');
}

/**
 * Strips optional <think>...</think> blocks and markdown ```json fences
 * so structured-output parsing succeeds across both native JSON-schema models
 * and reasoning models (e.g. DeepSeek R1).
 */
export function extractJsonFromModelOutput(raw: string): unknown {
  let cleaned = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    cleaned = fenceMatch[1].trim();
  }
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }
  return JSON.parse(cleaned);
}

interface OpenRouterChatCompletionResponse {
  id?: string;
  model?: string;
  choices?: Array<{
    message?: {
      content?: string | Array<{ type?: string; text?: string }>;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
  error?: {
    message?: string;
    code?: number | string;
  };
}

export function createAiOrchestrator(deps: AiOrchestratorStoreDeps) {
  async function executeUnifiedAiRequest<T = string>(
    req: UnifiedAiRequest
  ): Promise<UnifiedAiResult<T>> {
    const subscription = await deps.getSubscription(req.userId);
    const monthlyTokensUsed = await deps.getMonthlyTokensUsed(req.userId);
    const monthlyLessonsUsed = await deps.getMonthlyLessonsUsed(req.userId);
    const quota = evaluateAiQuota({
      subscription,
      monthlyTokensUsed,
      monthlyLessonsUsed,
      isLessonCreation: req.isLessonCreation,
      planOverrides: deps.getPlanOverrides(),
    });

    if (!quota.allowed) {
      throw new AiGatewayError(
        quota.reason || 'AI usage quota reached for your current plan.',
        403,
        'quota_exceeded',
        quota.requiredPlan
      );
    }

    const apiKey = getOpenRouterApiKey();
    if (!apiKey) {
      throw new AiGatewayError(
        'OPENROUTER_API_KEY is not configured on the server. Add OPENROUTER_API_KEY in server environment secrets.',
        503,
        'missing_api_key'
      );
    }

    const requiredModalities: AiModality[] = ['text'];
    const hasImages = Array.isArray(req.imageUrls) && req.imageUrls.length > 0;
    if (hasImages) requiredModalities.push('image');
    if (req.jsonSchema) requiredModalities.push('structured_output');

    const { models, capabilityRoutes } = await deps.getConfig();
    const resolution = resolveCandidateModelsForRequest({
      capability: req.capability,
      routes: capabilityRoutes,
      registry: models,
      requiredModalities,
    });

    if (resolution.candidates.length === 0) {
      throw new AiGatewayError(
        `No registered OpenRouter model supports the required modalities (${requiredModalities.join(', ')}) for capability "${req.capability}".`,
        422,
        'incompatible_model'
      );
    }

    const baseUrl = getOpenRouterBaseUrl();
    const referer = process.env.OPENROUTER_HTTP_REFERER || process.env.APP_URL || 'https://si-tutor.app';
    const appTitle = process.env.OPENROUTER_APP_TITLE || 'SI-Tutor';
    const timeoutMs = req.timeoutMs ?? 45000;

    let lastError: ReturnType<typeof classifyOpenRouterError> | null = null;
    let lastRawErrorMessage = 'All OpenRouter candidate models failed.';

    for (let i = 0; i < resolution.candidates.length; i++) {
      const candidate = resolution.candidates[i];
      const isFallback = i > 0;
      const startedAt = Date.now();

      const userContent: unknown = hasImages
        ? [
            { type: 'text', text: req.prompt },
            ...req.imageUrls!.map((url) => ({
              type: 'image_url',
              image_url: { url },
            })),
          ]
        : req.prompt;

      const systemPrompt =
        req.jsonSchema && !candidate.supportsStructuredSchema
          ? `${req.systemInstruction}\n\nIMPORTANT: Return ONLY valid JSON matching this JSON Schema:\n${JSON.stringify(req.jsonSchema)}`
          : req.systemInstruction;

      const bodyPayload: Record<string, unknown> = {
        model: candidate.model.id,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent },
        ],
        temperature: req.temperature ?? resolution.assignment.temperature,
        max_tokens: req.maxTokens ?? resolution.assignment.maxTokens,
        provider: {
          allow_fallbacks: true,
        },
      };

      if (req.jsonSchema) {
        if (candidate.supportsStructuredSchema) {
          bodyPayload.response_format = {
            type: 'json_schema',
            json_schema: {
              name: req.schemaName || 'si_tutor_response',
              strict: false,
              schema: req.jsonSchema,
            },
          };
        } else {
          bodyPayload.response_format = { type: 'json_object' };
        }
      }

      try {
        const response = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': referer,
            'X-Title': appTitle,
          },
          body: JSON.stringify(bodyPayload),
          signal: AbortSignal.timeout(timeoutMs),
        });

        const payload = (await response.json().catch(() => ({}))) as OpenRouterChatCompletionResponse;
        const latencyMs = Date.now() - startedAt;

        if (!response.ok || payload.error) {
          const errMsg = payload.error?.message || `OpenRouter HTTP ${response.status}`;
          const classified = classifyOpenRouterError({
            status: response.status,
            message: errMsg,
          });
          lastError = classified;
          lastRawErrorMessage = errMsg;

          await deps.recordUsage({
            id: `aiu_${crypto.randomBytes(4).toString('hex')}`,
            userId: req.userId,
            planId: quota.effectivePlanId,
            capability: req.capability,
            modelId: candidate.model.id,
            provider: candidate.model.provider,
            promptTokens: 0,
            completionTokens: 0,
            totalTokens: 0,
            estimatedCostUsd: 0,
            latencyMs,
            status: 'error',
            fallbackUsed: isFallback,
            errorCode: classified.code,
            createdAt: new Date().toISOString(),
          });

          if (!classified.retryableFallback) {
            throw new AiGatewayError(classified.userMessage, classified.httpStatus, classified.code);
          }
          continue;
        }

        const rawContent = payload.choices?.[0]?.message?.content;
        const rawText = Array.isArray(rawContent)
          ? rawContent.map((part) => part.text || '').join('')
          : String(rawContent || '');

        if (!rawText.trim()) {
          lastRawErrorMessage = `Empty response from ${candidate.model.id}`;
          lastError = classifyOpenRouterError({ status: 502, message: lastRawErrorMessage });
          continue;
        }

        let parsedData: T;
        if (req.jsonSchema) {
          try {
            parsedData = extractJsonFromModelOutput(rawText) as T;
          } catch {
            lastRawErrorMessage = `Model ${candidate.model.id} returned non-JSON output for structured request.`;
            lastError = classifyOpenRouterError({ status: 502, message: lastRawErrorMessage });
            continue;
          }
        } else {
          parsedData = rawText.trim() as unknown as T;
        }

        const promptTokens =
          Number(payload.usage?.prompt_tokens) || Math.ceil((systemPrompt.length + req.prompt.length) / 4);
        const completionTokens =
          Number(payload.usage?.completion_tokens) || Math.ceil(rawText.length / 4);
        const totalTokens = Number(payload.usage?.total_tokens) || promptTokens + completionTokens;
        const estimatedCostUsd = estimateRequestCostUsd(
          candidate.model,
          promptTokens,
          completionTokens
        );

        const usedModelId = payload.model || candidate.model.id;
        await deps.recordUsage({
          id: `aiu_${crypto.randomBytes(4).toString('hex')}`,
          userId: req.userId,
          planId: quota.effectivePlanId,
          capability: req.capability,
          modelId: usedModelId,
          provider: candidate.model.provider,
          promptTokens,
          completionTokens,
          totalTokens,
          estimatedCostUsd,
          latencyMs,
          status: isFallback ? 'fallback_success' : 'success',
          fallbackUsed: isFallback,
          createdAt: new Date().toISOString(),
        });

        return {
          data: parsedData,
          rawText,
          modelId: usedModelId,
          provider: candidate.model.provider,
          capability: req.capability,
          promptTokens,
          completionTokens,
          totalTokens,
          estimatedCostUsd,
          latencyMs,
          fallbackUsed: isFallback,
          skippedModels: resolution.skippedModels,
        };
      } catch (err) {
        if (err instanceof AiGatewayError) {
          throw err;
        }
        const latencyMs = Date.now() - startedAt;
        const isTimeout =
          err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
        const classified = classifyOpenRouterError({
          isTimeout,
          message: err instanceof Error ? err.message : 'Network error contacting OpenRouter.',
        });
        lastError = classified;
        lastRawErrorMessage = classified.userMessage;

        await deps.recordUsage({
          id: `aiu_${crypto.randomBytes(4).toString('hex')}`,
          userId: req.userId,
          planId: quota.effectivePlanId,
          capability: req.capability,
          modelId: candidate.model.id,
          provider: candidate.model.provider,
          promptTokens: 0,
          completionTokens: 0,
          totalTokens: 0,
          estimatedCostUsd: 0,
          latencyMs,
          status: 'error',
          fallbackUsed: isFallback,
          errorCode: classified.code,
          createdAt: new Date().toISOString(),
        });

        if (!classified.retryableFallback) {
          throw new AiGatewayError(classified.userMessage, classified.httpStatus, classified.code);
        }
      }
    }

    throw new AiGatewayError(
      lastError?.userMessage || lastRawErrorMessage,
      lastError?.httpStatus || 502,
      lastError?.code || 'provider_failure'
    );
  }

  return {
    executeUnifiedAiRequest,
  };
}
