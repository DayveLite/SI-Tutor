import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CreditCard,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type {
  PaymentTransaction,
  PlanConfig,
  PlanId,
  SubscriptionRecord,
} from '../shared/types';
import { AiGatewayAdminPanel } from './AiGatewayAdminPanel';

interface Props {
  isAuthenticated: boolean;
  defaultEmail: string;
  paystackConfigured: boolean;
  plans: PlanConfig[];
  subscription: SubscriptionRecord | null;
  effectivePlanId: PlanId;
  transactions: PaymentTransaction[];
  monthlyLessonsUsed: number;
  upgradeBannerMessage?: string | null;
  onRefreshBilling: () => Promise<void>;
  onRequireAuth: (message?: string) => void;
}

export function BillingView({
  isAuthenticated,
  defaultEmail,
  paystackConfigured,
  plans,
  subscription,
  effectivePlanId,
  transactions,
  monthlyLessonsUsed,
  upgradeBannerMessage,
  onRefreshBilling,
  onRequireAuth,
}: Props) {
  const [activeSection, setActiveSection] = useState<'paystack' | 'ai_gateway'>('paystack');
  const [email, setEmail] = useState(defaultEmail);
  const [emailError, setEmailError] = useState(false);
  const emailInputRef = useRef<HTMLInputElement | null>(null);
  const [verifyRef, setVerifyRef] = useState('');
  const [loadingPlan, setLoadingPlan] = useState<PlanId | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (defaultEmail && !email.trim()) {
      setEmail(defaultEmail);
      setEmailError(false);
    }
  }, [defaultEmail, email]);

  async function handleCheckout(planId: PlanId) {
    if (!isAuthenticated) {
      onRequireAuth('Sign in with your account to upgrade or manage subscriptions.');
      return;
    }
    if (planId === 'free') {
      await handleDowngrade();
      return;
    }
    if (!email.trim() || !email.includes('@')) {
      setEmailError(true);
      setFeedback({ type: 'err', text: 'Enter a valid billing email address for Paystack.' });
      emailInputRef.current?.focus();
      return;
    }
    setEmailError(false);
    setLoadingPlan(planId);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/paystack/initialize', {
        method: 'POST',
        body: JSON.stringify({
          email: email.trim(),
          planId,
          callbackUrl: window.location.origin,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 401) {
          onRequireAuth('Sign in to initialize Paystack checkout.');
        }
        setFeedback({ type: 'err', text: data.error || 'Could not initialize Paystack payment.' });
        return;
      }
      setVerifyRef(data.reference);
      setFeedback({
        type: 'ok',
        text: `Paystack transaction initialized (${data.reference}). Complete payment in the Paystack window, then click Verify Reference.`,
      });
      if (data.authorizationUrl) {
        window.location.assign(data.authorizationUrl);
      }
    } catch {
      setFeedback({ type: 'err', text: 'Network error contacting Paystack backend.' });
    } finally {
      setLoadingPlan(null);
    }
  }

  async function handleVerifyReference() {
    if (!isAuthenticated) {
      onRequireAuth('Sign in to verify a Paystack payment reference.');
      return;
    }
    if (!verifyRef.trim()) return;
    setVerifying(true);
    setFeedback(null);
    try {
      const res = await apiFetch(`/api/paystack/verify/${encodeURIComponent(verifyRef.trim())}`);
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.error || 'Verification failed.' });
        return;
      }
      if (data.verified) {
        setFeedback({ type: 'ok', text: 'Payment verified and subscription activated.' });
      } else {
        setFeedback({
          type: 'err',
          text: `Payment status is "${data.status}". No subscription activated.`,
        });
      }
      await onRefreshBilling();
    } catch {
      setFeedback({ type: 'err', text: 'Error verifying transaction reference.' });
    } finally {
      setVerifying(false);
    }
  }

  async function handleCancelSubscription() {
    if (!isAuthenticated) {
      onRequireAuth('Sign in to manage your subscription.');
      return;
    }
    setCanceling(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/paystack/cancel', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.error || 'Cancellation failed.' });
        return;
      }
      setFeedback({
        type: 'ok',
        text: 'Subscription canceled. Pro access remains active until the end of your current period.',
      });
      await onRefreshBilling();
    } finally {
      setCanceling(false);
    }
  }

  async function handleDowngrade() {
    if (!isAuthenticated) {
      onRequireAuth('Sign in to manage your subscription.');
      return;
    }
    setCanceling(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/paystack/downgrade', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      if (res.ok) {
        setFeedback({ type: 'ok', text: 'Plan downgraded to Free Starter.' });
        await onRefreshBilling();
      }
    } finally {
      setCanceling(false);
    }
  }

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-8 space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-6">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
            <CreditCard className="w-4 h-4" />
            Paystack Subscription & Entitlements
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
            Plans, billing & usage limits
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Server-verified Paystack payments and webhook-driven subscription entitlements.
          </p>
        </div>

        <div className="text-right text-xs text-slate-600 dark:text-slate-300 space-y-1.5">
          <div className="inline-flex p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setActiveSection('paystack')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                activeSection === 'paystack'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Plans & Paystack
            </button>
            <button
              type="button"
              onClick={() => setActiveSection('ai_gateway')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                activeSection === 'ai_gateway'
                  ? 'bg-white dark:bg-slate-800 text-emerald-700 dark:text-emerald-400 shadow-2xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              AI Gateway & Models
            </button>
          </div>
          <div>
            Current Effective Plan:{' '}
            <strong className="text-emerald-700 dark:text-emerald-400 uppercase">
              {effectivePlanId.replace('_', ' ')}
            </strong>
          </div>
          <div className="tabular-nums text-slate-500">
            AI Lessons Used This Month: {monthlyLessonsUsed}
            {subscription?.currentPeriodEnd && effectivePlanId !== 'free'
              ? ` · Renews/Ends ${new Date(subscription.currentPeriodEnd).toLocaleDateString()}`
              : ''}
          </div>
        </div>
      </div>

      {activeSection === 'ai_gateway' ? (
        <AiGatewayAdminPanel
          isAuthenticated={isAuthenticated}
          onRequireAuth={onRequireAuth}
        />
      ) : (
        <>

      {upgradeBannerMessage && (
        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-sm text-amber-900 dark:text-amber-200">
          {upgradeBannerMessage}
        </div>
      )}

      {!paystackConfigured && (
        <div className="p-4 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-start gap-3 text-xs text-slate-700 dark:text-slate-300">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <strong className="text-slate-900 dark:text-white">Paystack keys required for live checkout:</strong>{' '}
            Set <code className="font-mono">PAYSTACK_SECRET_KEY</code>,{' '}
            <code className="font-mono">PAYSTACK_PUBLIC_KEY</code>, and{' '}
            <code className="font-mono">PAYSTACK_WEBHOOK_SECRET</code> in Settings &gt; Secrets to enable live transactions. SI-Tutor never simulates paid subscriptions.
          </div>
        </div>
      )}

      {subscription?.status === 'past_due' && (
        <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 text-xs text-rose-900 dark:text-rose-200">
          <strong>Payment recovery required:</strong> Your last renewal attempt failed ({subscription.failedAttempts} attempt(s)). Re-initialize payment below to keep Pro access active.
        </div>
      )}

      {feedback && (
        <div
          role="status"
          className={`p-3.5 rounded-xl border text-xs ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-900 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900 text-rose-900 dark:text-rose-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Billing Email & Verification Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
        <div className="space-y-1.5">
          <label htmlFor="billing-email" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Paystack Receipt & Billing Email
          </label>
          <input
            ref={emailInputRef}
            id="billing-email"
            type="email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (emailError) setEmailError(false);
            }}
            placeholder="you@domain.com"
            className={`w-full px-3 py-2 text-sm rounded-lg border bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 ${
              emailError
                ? 'border-rose-500 ring-2 ring-rose-500/20'
                : 'border-slate-300 dark:border-slate-700'
            }`}
          />
        </div>

        <div className="flex gap-2 items-end">
          <div className="flex-1 space-y-1.5">
            <label htmlFor="verify-ref" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Verify Paystack Reference
            </label>
            <input
              id="verify-ref"
              type="text"
              value={verifyRef}
              onChange={(e) => setVerifyRef(e.target.value)}
              placeholder="sit_pro_monthly_..."
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-mono"
            />
          </div>
          <button
            type="button"
            disabled={verifying || !verifyRef.trim()}
            onClick={handleVerifyReference}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
          >
            {verifying ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
            Verify
          </button>
        </div>
      </div>

      {/* Pricing Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {plans.map((plan) => {
          const isCurrent = effectivePlanId === plan.id;
          return (
            <article
              key={plan.id}
              className={`rounded-2xl p-6 border flex flex-col justify-between space-y-6 bg-white dark:bg-slate-900 ${
                plan.id === 'pro_monthly'
                  ? 'border-emerald-500'
                  : 'border-slate-200 dark:border-slate-800'
              }`}
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                    {plan.name}
                  </h2>
                  {isCurrent && (
                    <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                      Current Plan
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">{plan.audienceLabel}</p>
                <div className="text-3xl font-bold text-slate-900 dark:text-white tabular-nums pt-1">
                  {plan.priceDisplay}
                </div>

                <ul className="space-y-2 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300">
                  {plan.features.map((f, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="space-y-2">
                {plan.id === 'free' ? (
                  effectivePlanId !== 'free' ? (
                    <button
                      type="button"
                      disabled={canceling}
                      onClick={handleDowngrade}
                      className="w-full py-2.5 px-4 rounded-lg text-xs font-semibold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Downgrade to Free
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled
                      className="w-full py-2.5 px-4 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-500"
                    >
                      Active Starter Plan
                    </button>
                  )
                ) : (
                  <button
                    type="button"
                    disabled={loadingPlan === plan.id}
                    onClick={() => void handleCheckout(plan.id)}
                    className="w-full py-2.5 px-4 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                  >
                    {loadingPlan === plan.id
                      ? 'Initializing Paystack...'
                      : isCurrent
                        ? 'Renew / Update Payment'
                        : `Upgrade to ${plan.name}`}
                  </button>
                )}

                {isCurrent && plan.id !== 'free' && subscription?.status === 'active' && (
                  <button
                    type="button"
                    disabled={canceling}
                    onClick={handleCancelSubscription}
                    className="w-full py-2 px-4 rounded-lg text-xs font-medium text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                  >
                    Cancel Renewal
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </div>

      {/* Concrete Plan Limits Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Plan Entitlements & Configurable Limits
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400">
              <tr>
                <th className="px-5 py-3 font-semibold">Capability</th>
                {plans.map((p) => (
                  <th key={p.id} className="px-5 py-3 font-semibold">
                    {p.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
              <tr>
                <td className="px-5 py-3 font-medium">Max Classroom Participants</td>
                {plans.map((p) => (
                  <td key={p.id} className="px-5 py-3 tabular-nums">
                    {p.maxParticipantsPerRoom} participants
                  </td>
                ))}
              </tr>
              <tr>
                <td className="px-5 py-3 font-medium">Monthly AI-Orchestrated Lessons</td>
                {plans.map((p) => (
                  <td key={p.id} className="px-5 py-3 tabular-nums">
                    {p.monthlyAiLessons === -1 ? 'Unlimited' : `${p.monthlyAiLessons} / month`}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="px-5 py-3 font-medium">Whiteboard PDF Export</td>
                {plans.map((p) => (
                  <td key={p.id} className="px-5 py-3">
                    {p.allowPdfExport ? 'Included' : 'PNG only'}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="px-5 py-3 font-medium">Session Replay Reconstruction</td>
                {plans.map((p) => (
                  <td key={p.id} className="px-5 py-3">
                    {p.allowReplay ? 'Included' : 'Pro only'}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* Payment History */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Paystack Payment History
          </h3>
        </div>
        {transactions.length === 0 ? (
          <div className="p-6 text-xs text-slate-500">
            No Paystack transactions recorded for this account yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400">
                <tr>
                  <th className="px-5 py-3 font-semibold">Reference</th>
                  <th className="px-5 py-3 font-semibold">Plan</th>
                  <th className="px-5 py-3 font-semibold">Amount</th>
                  <th className="px-5 py-3 font-semibold">Status</th>
                  <th className="px-5 py-3 font-semibold">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                {transactions.map((tx) => (
                  <tr key={tx.reference}>
                    <td className="px-5 py-3 font-mono">{tx.reference}</td>
                    <td className="px-5 py-3 capitalize">{tx.planId.replace('_', ' ')}</td>
                    <td className="px-5 py-3 tabular-nums">
                      {tx.currency} {(tx.amountKobo / 100).toLocaleString()}
                    </td>
                    <td className="px-5 py-3 capitalize font-medium">{tx.status}</td>
                    <td className="px-5 py-3 tabular-nums">
                      {new Date(tx.paidAt || tx.createdAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
        </>
      )}
    </div>
  );
}
