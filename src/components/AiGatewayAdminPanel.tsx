import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Cpu,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type {
  AiCapability,
  AiUsageRecord,
  AiUsageSummary,
  CapabilityModelAssignment,
  OpenRouterModelSpec,
} from '../shared/types';

interface Props {
  isAuthenticated: boolean;
  onRequireAuth: (message?: string) => void;
}

interface GatewayApiResponse {
  configured: boolean;
  baseUrl: string;
  isAdmin: boolean;
  models: OpenRouterModelSpec[];
  capabilityRoutes: Record<AiCapability, CapabilityModelAssignment>;
  usageSummary: AiUsageSummary;
  recentLogs: AiUsageRecord[];
}

const CAPABILITY_ORDER: AiCapability[] = [
  'tutoring',
  'reasoning',
  'document_understanding',
  'course_generation',
  'assessments',
];

export function AiGatewayAdminPanel({ isAuthenticated, onRequireAuth }: Props) {
  const [loading, setLoading] = useState(true);
  const [savingCap, setSavingCap] = useState<AiCapability | null>(null);
  const [gateway, setGateway] = useState<GatewayApiResponse | null>(null);
  const [draftRoutes, setDraftRoutes] = useState<Record<
    AiCapability,
    CapabilityModelAssignment
  > | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Register custom OpenRouter model state
  const [newModelId, setNewModelId] = useState('');
  const [newModelLabel, setNewModelLabel] = useState('');
  const [newModelProvider, setNewModelProvider] = useState('');
  const [newModelPromptCost, setNewModelPromptCost] = useState('0.20');
  const [newModelCompletionCost, setNewModelCompletionCost] = useState('0.60');
  const [newModelVision, setNewModelVision] = useState(false);
  const [newModelStructured, setNewModelStructured] = useState(true);
  const [newModelReasoning, setNewModelReasoning] = useState(false);

  async function fetchGateway() {
    if (!isAuthenticated) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch('/api/ai/gateway');
      const data = (await res.json()) as GatewayApiResponse;
      if (res.ok) {
        setGateway(data);
        setDraftRoutes(data.capabilityRoutes);
      } else {
        setNotice({ type: 'err', text: 'Sign in to view AI gateway usage and configuration.' });
      }
    } catch {
      setNotice({ type: 'err', text: 'Could not load OpenRouter gateway configuration.' });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void fetchGateway();
  }, [isAuthenticated]);

  async function handleSaveCapability(cap: AiCapability) {
    if (!draftRoutes) return;
    const route = draftRoutes[cap];
    setSavingCap(cap);
    setNotice(null);
    try {
      const res = await apiFetch('/api/ai/gateway/config', {
        method: 'POST',
        body: JSON.stringify({
          capability: cap,
          primaryModelId: route.primaryModelId,
          fallbackModelIds: route.fallbackModelIds,
          requireStructuredOutput: route.requireStructuredOutput,
          requireVision: route.requireVision,
          temperature: route.temperature,
          maxTokens: route.maxTokens,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ type: 'err', text: data.error || 'Failed to update capability routing.' });
        return;
      }
      setNotice({
        type: 'ok',
        text: `Updated "${route.label}" to route via ${route.primaryModelId}.`,
      });
      await fetchGateway();
    } catch {
      setNotice({ type: 'err', text: 'Network error saving capability configuration.' });
    } finally {
      setSavingCap(null);
    }
  }

  async function handleResetDefaults() {
    setNotice(null);
    try {
      const res = await apiFetch('/api/ai/gateway/config', {
        method: 'POST',
        body: JSON.stringify({ action: 'reset_defaults' }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setNotice({ type: 'ok', text: 'Restored default OpenRouter model registry and capability assignments.' });
        await fetchGateway();
      } else {
        setNotice({ type: 'err', text: data.error || 'Administrator access required.' });
      }
    } catch {
      setNotice({ type: 'err', text: 'Could not reset defaults.' });
    }
  }

  async function handleToggleModel(modelId: string, enabled: boolean) {
    setNotice(null);
    const res = await apiFetch('/api/ai/gateway/config', {
      method: 'POST',
      body: JSON.stringify({ toggleModelId: modelId, enabled }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      await fetchGateway();
    } else {
      setNotice({ type: 'err', text: data.error || 'Administrator access required.' });
    }
  }

  async function handleRegisterModel(e: React.FormEvent) {
    e.preventDefault();
    if (!newModelId.trim().includes('/')) {
      setNotice({
        type: 'err',
        text: 'Enter a valid OpenRouter model slug such as "openai/gpt-4o" or "anthropic/claude-3.7-sonnet".',
      });
      return;
    }
    setNotice(null);
    try {
      const res = await apiFetch('/api/ai/gateway/config', {
        method: 'POST',
        body: JSON.stringify({
          registerModel: {
            id: newModelId.trim(),
            label: newModelLabel.trim() || newModelId.trim(),
            provider: newModelProvider.trim() || newModelId.trim().split('/')[0],
            promptCostPer1M: Number(newModelPromptCost) || 0,
            completionCostPer1M: Number(newModelCompletionCost) || 0,
            capabilities: {
              text: true,
              image: newModelVision,
              audio: false,
              tools: newModelStructured,
              structuredOutput: newModelStructured,
              reasoning: newModelReasoning,
            },
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ type: 'err', text: data.error || 'Could not register OpenRouter model.' });
        return;
      }
      setNewModelId('');
      setNewModelLabel('');
      setNewModelProvider('');
      setNotice({ type: 'ok', text: 'Registered OpenRouter model in central registry.' });
      await fetchGateway();
    } catch {
      setNotice({ type: 'err', text: 'Network error registering model.' });
    }
  }

  if (!isAuthenticated) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-3">
        <h2 className="text-base font-bold text-slate-900 dark:text-white">
          Sign in to inspect your AI Gateway usage
        </h2>
        <p className="text-xs text-slate-600 dark:text-slate-400">
          OpenRouter gateway usage telemetry and administrator model routing require Firebase authentication.
        </p>
        <button
          type="button"
          onClick={() => onRequireAuth('Sign in to access OpenRouter AI Gateway telemetry and settings.')}
          className="px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
        >
          Sign In
        </button>
      </div>
    );
  }

  if (loading && !gateway) {
    return (
      <div className="p-8 text-center text-sm text-slate-500">
        Loading OpenRouter gateway registry & usage telemetry...
      </div>
    );
  }

  if (!gateway || !draftRoutes) {
    return null;
  }

  const { usageSummary } = gateway;

  return (
    <div className="space-y-8">
      {/* Gateway Status Banner */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
            <Cpu className="w-4 h-4" />
            Primary AI Gateway · OpenRouter ({gateway.baseUrl})
          </div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">
            Centralized Model Routing, Fallbacks & Usage Quotas
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Assign any registered OpenRouter model to each SI-Tutor capability without editing application code.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void fetchGateway()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh Telemetry
          </button>
          <button
            type="button"
            onClick={() => void handleResetDefaults()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Defaults
          </button>
        </div>
      </div>

      {!gateway.configured && (
        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 flex items-start gap-3 text-xs text-amber-900 dark:text-amber-200">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <strong className="font-semibold">OPENROUTER_API_KEY required:</strong> Add{' '}
            <code className="font-mono">OPENROUTER_API_KEY</code> in Settings &gt; Secrets so
            SI-Tutor can invoke live models at{' '}
            <code className="font-mono">{gateway.baseUrl}</code>. Secrets remain strictly on the
            server.
          </div>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className={`p-3.5 rounded-xl border text-xs ${
            notice.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-900 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900 text-rose-900 dark:text-rose-200'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Token & Cost Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Your Monthly Tokens</div>
          <div className="text-xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">
            {usageSummary.userMonthlyTokensUsed.toLocaleString()}
          </div>
          <div className="text-[11px] text-slate-500 tabular-nums mt-0.5">
            Limit:{' '}
            {usageSummary.userMonthlyTokenLimit === -1
              ? 'Unlimited'
              : usageSummary.userMonthlyTokenLimit.toLocaleString()}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Gateway Requests</div>
          <div className="text-xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">
            {usageSummary.totalRequests.toLocaleString()}
          </div>
          <div className="text-[11px] text-slate-500 tabular-nums mt-0.5">
            Total tokens: {usageSummary.totalTokens.toLocaleString()}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Estimated AI Spend</div>
          <div className="text-xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums mt-1">
            ${usageSummary.totalEstimatedCostUsd.toFixed(4)}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            Across all active OpenRouter routes
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Gateway Secret Status</div>
          <div className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-white mt-1.5">
            <ShieldCheck
              className={`w-4 h-4 ${gateway.configured ? 'text-emerald-600' : 'text-amber-500'}`}
            />
            {gateway.configured ? 'Server Key Loaded' : 'Awaiting Key'}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Never exposed to client</div>
        </div>
      </div>

      {/* Capability Routing Configurator */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Capability Model Assignments & Fallback Chains
          </h3>
        </div>
        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {CAPABILITY_ORDER.map((cap) => {
            const route = draftRoutes[cap];
            if (!route) return null;
            const enabledModels = gateway.models.filter((m) => m.enabled);
            const fallbackPrimary = route.fallbackModelIds[0] || '';
            const fallbackSecondary = route.fallbackModelIds[1] || '';

            return (
              <div key={cap} className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
                <div className="lg:col-span-4 space-y-1">
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">
                    {route.label}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {route.description}
                  </div>
                  <div className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400">
                    Capability key: {cap}
                    {route.requireVision ? ' · Vision required' : ''}
                  </div>
                </div>

                <div className="lg:col-span-3 space-y-1">
                  <label
                    htmlFor={`primary-${cap}`}
                    className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400"
                  >
                    Primary Model
                  </label>
                  <select
                    id={`primary-${cap}`}
                    value={route.primaryModelId}
                    onChange={(e) =>
                      setDraftRoutes((prev) =>
                        prev
                          ? {
                              ...prev,
                              [cap]: { ...prev[cap], primaryModelId: e.target.value },
                            }
                          : prev
                      )
                    }
                    className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  >
                    {enabledModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label} ({m.provider})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="lg:col-span-3 space-y-1">
                  <label
                    htmlFor={`fallback-${cap}`}
                    className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400"
                  >
                    Fallback Provider Chain
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <select
                      id={`fallback-${cap}`}
                      aria-label={`${route.label} primary fallback`}
                      value={fallbackPrimary}
                      onChange={(e) => {
                        const nextFb = [e.target.value, fallbackSecondary].filter(
                          (id) => id && id !== route.primaryModelId
                        );
                        setDraftRoutes((prev) =>
                          prev
                            ? { ...prev, [cap]: { ...prev[cap], fallbackModelIds: nextFb } }
                            : prev
                        );
                      }}
                      className="w-full px-2 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    >
                      <option value="">None</option>
                      {enabledModels
                        .filter((m) => m.id !== route.primaryModelId)
                        .map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                          </option>
                        ))}
                    </select>
                    <select
                      aria-label={`${route.label} secondary fallback`}
                      value={fallbackSecondary}
                      onChange={(e) => {
                        const nextFb = [fallbackPrimary, e.target.value].filter(
                          (id) => id && id !== route.primaryModelId
                        );
                        setDraftRoutes((prev) =>
                          prev
                            ? { ...prev, [cap]: { ...prev[cap], fallbackModelIds: nextFb } }
                            : prev
                        );
                      }}
                      className="w-full px-2 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    >
                      <option value="">None</option>
                      {enabledModels
                        .filter((m) => m.id !== route.primaryModelId && m.id !== fallbackPrimary)
                        .map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                          </option>
                        ))}
                    </select>
                  </div>
                </div>

                <div className="lg:col-span-2 flex justify-end">
                  <button
                    type="button"
                    disabled={savingCap === cap}
                    onClick={() => void handleSaveCapability(cap)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {savingCap === cap ? 'Saving...' : 'Apply Route'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Central Model Registry & Modality Support */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            OpenRouter Model Registry & Capability Matrix
          </h3>
          <span className="text-xs text-slate-500">
            Requests verify vision, audio, tools & JSON schema support prior to dispatch
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3 font-semibold">Model Slug</th>
                <th className="px-4 py-3 font-semibold">Provider</th>
                <th className="px-4 py-3 font-semibold">Modalities</th>
                <th className="px-4 py-3 font-semibold">JSON Schema</th>
                <th className="px-4 py-3 font-semibold">Cost / 1M (In · Out)</th>
                <th className="px-4 py-3 font-semibold text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
              {gateway.models.map((m) => (
                <tr key={m.id}>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900 dark:text-white">{m.label}</div>
                    <div className="font-mono text-[11px] text-slate-500">{m.id}</div>
                  </td>
                  <td className="px-4 py-3">{m.provider}</td>
                  <td className="px-4 py-3">
                    {[
                      m.capabilities.text && 'Text',
                      m.capabilities.image && 'Vision',
                      m.capabilities.audio && 'Audio',
                      m.capabilities.tools && 'Tools',
                      m.capabilities.reasoning && 'Reasoning',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </td>
                  <td className="px-4 py-3">
                    {m.capabilities.structuredOutput ? 'Native Schema' : 'JSON Prompt'}
                  </td>
                  <td className="px-4 py-3 tabular-nums">
                    ${m.promptCostPer1M.toFixed(2)} · ${m.completionCostPer1M.toFixed(2)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => void handleToggleModel(m.id, !m.enabled)}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium border cursor-pointer ${
                        m.enabled
                          ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                          : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-500'
                      }`}
                    >
                      {m.enabled ? 'Enabled' : 'Disabled'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Register Custom Model Form */}
        <form
          onSubmit={handleRegisterModel}
          className="p-5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 space-y-3"
        >
          <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
            Add OpenRouter Model to Central Registry
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 items-end">
            <div className="lg:col-span-2">
              <label htmlFor="reg-model-id" className="block text-[11px] text-slate-500 mb-1">
                OpenRouter Model Slug
              </label>
              <input
                id="reg-model-id"
                type="text"
                value={newModelId}
                onChange={(e) => setNewModelId(e.target.value)}
                placeholder="e.g. openai/gpt-4o"
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
              />
            </div>
            <div>
              <label htmlFor="reg-model-label" className="block text-[11px] text-slate-500 mb-1">
                Display Label
              </label>
              <input
                id="reg-model-label"
                type="text"
                value={newModelLabel}
                onChange={(e) => setNewModelLabel(e.target.value)}
                placeholder="GPT-4o"
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div>
              <label htmlFor="reg-model-provider" className="block text-[11px] text-slate-500 mb-1">
                Provider
              </label>
              <input
                id="reg-model-provider"
                type="text"
                value={newModelProvider}
                onChange={(e) => setNewModelProvider(e.target.value)}
                placeholder="OpenAI"
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">In $/1M</label>
                <input
                  type="number"
                  step="0.01"
                  value={newModelPromptCost}
                  onChange={(e) => setNewModelPromptCost(e.target.value)}
                  className="w-full px-2 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Out $/1M</label>
                <input
                  type="number"
                  step="0.01"
                  value={newModelCompletionCost}
                  onChange={(e) => setNewModelCompletionCost(e.target.value)}
                  className="w-full px-2 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 tabular-nums"
                />
              </div>
            </div>
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Register
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-300">
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={newModelVision}
                onChange={(e) => setNewModelVision(e.target.checked)}
              />
              Supports Vision (Images)
            </label>
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={newModelStructured}
                onChange={(e) => setNewModelStructured(e.target.checked)}
              />
              Supports Structured JSON Schema
            </label>
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={newModelReasoning}
                onChange={(e) => setNewModelReasoning(e.target.checked)}
              />
              Deep Reasoning Model
            </label>
          </div>
        </form>
      </div>

      {/* Recent Gateway Logs */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Recent OpenRouter Invocation Telemetry
          </h3>
        </div>
        {gateway.recentLogs.length === 0 ? (
          <div className="p-6 text-xs text-slate-500">
            No OpenRouter model requests recorded yet. Start a lesson or practice assessment to observe live token consumption and cost telemetry.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-semibold">Capability</th>
                  <th className="px-4 py-3 font-semibold">Model Used</th>
                  <th className="px-4 py-3 font-semibold">Tokens (In/Out/Total)</th>
                  <th className="px-4 py-3 font-semibold">Est. Cost</th>
                  <th className="px-4 py-3 font-semibold">Latency</th>
                  <th className="px-4 py-3 font-semibold">Outcome</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                {gateway.recentLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="px-4 py-2.5 font-mono">{log.capability}</td>
                    <td className="px-4 py-2.5 font-mono">{log.modelId}</td>
                    <td className="px-4 py-2.5 tabular-nums">
                      {log.promptTokens.toLocaleString()} / {log.completionTokens.toLocaleString()} /{' '}
                      <strong>{log.totalTokens.toLocaleString()}</strong>
                    </td>
                    <td className="px-4 py-2.5 tabular-nums">${log.estimatedCostUsd.toFixed(5)}</td>
                    <td className="px-4 py-2.5 tabular-nums">{log.latencyMs} ms</td>
                    <td className="px-4 py-2.5 capitalize">
                      {log.status.replace('_', ' ')}
                      {log.errorCode ? ` (${log.errorCode})` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
