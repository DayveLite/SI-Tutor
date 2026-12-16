import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CreditCard,
  Layers,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type {
  AudienceSegment,
  ExperienceLevel,
  LearnerProfile,
  PlanConfig,
  PlanId,
} from '../shared/types';
import { AUDIENCE_CATALOG } from '../shared/types';

interface Props {
  profile: LearnerProfile;
  userEmail: string;
  plans: PlanConfig[];
  effectivePlanId: PlanId;
  paystackConfigured: boolean;
  onSaveProfile: (next: LearnerProfile) => Promise<void>;
  onCompleteOnboarding: (nextProfile: LearnerProfile) => Promise<void>;
  onBeforeCheckout: () => Promise<void>;
}

const EXPERIENCE_LEVELS: Array<{ id: ExperienceLevel; label: string }> = [
  { id: 'beginner', label: 'Beginner' },
  { id: 'intermediate', label: 'Intermediate' },
  { id: 'advanced', label: 'Advanced' },
  { id: 'expert', label: 'Expert' },
];

export function OnboardingView({
  profile,
  userEmail,
  plans,
  effectivePlanId,
  paystackConfigured,
  onSaveProfile,
  onCompleteOnboarding,
  onBeforeCheckout,
}: Props) {
  const [step, setStep] = useState<'profile' | 'billing'>('profile');
  const [draft, setDraft] = useState<LearnerProfile>(profile);
  const [customSubject, setCustomSubject] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  const [billingEmail, setBillingEmail] = useState(userEmail);
  const [emailError, setEmailError] = useState(false);
  const emailInputRef = useRef<HTMLInputElement | null>(null);
  const [loadingPlan, setLoadingPlan] = useState<PlanId | null>(null);
  const [completingFree, setCompletingFree] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    setDraft(profile);
  }, [profile]);

  useEffect(() => {
    if (userEmail && !billingEmail.trim()) {
      setBillingEmail(userEmail);
    }
  }, [userEmail, billingEmail]);

  const selectedAudienceMeta =
    AUDIENCE_CATALOG.find((a) => a.id === draft.audience) || AUDIENCE_CATALOG[0];

  function toggleSubject(subject: string) {
    setDraft((prev) => {
      const exists = prev.subjects.includes(subject);
      const nextSubjects = exists
        ? prev.subjects.filter((s) => s !== subject)
        : [...prev.subjects, subject].slice(0, 15);
      return { ...prev, subjects: nextSubjects };
    });
  }

  async function handleSaveProfileAndContinue() {
    setSavingProfile(true);
    setFeedback(null);
    try {
      const next: LearnerProfile = {
        ...draft,
        displayName: draft.displayName.trim() || 'Learner',
      };
      await onSaveProfile(next);
      setStep('billing');
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleFinishWithFreeOrCurrent() {
    setCompletingFree(true);
    setFeedback(null);
    try {
      await onCompleteOnboarding({
        ...draft,
        onboardingCompleted: true,
      });
    } finally {
      setCompletingFree(false);
    }
  }

  async function handlePaystackUpgrade(planId: PlanId) {
    if (planId === 'free') {
      await handleFinishWithFreeOrCurrent();
      return;
    }
    if (!billingEmail.trim() || !billingEmail.includes('@')) {
      setEmailError(true);
      setFeedback('Enter a valid billing email address for Paystack.');
      emailInputRef.current?.focus();
      return;
    }
    setEmailError(false);
    setLoadingPlan(planId);
    setFeedback(null);
    try {
      await onBeforeCheckout();
      const res = await apiFetch('/api/paystack/initialize', {
        method: 'POST',
        body: JSON.stringify({
          email: billingEmail.trim(),
          planId,
          callbackUrl: window.location.origin,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback(data.error || 'Could not initialize Paystack checkout.');
        return;
      }
      if (data.authorizationUrl) {
        window.location.assign(data.authorizationUrl);
      }
    } catch {
      setFeedback('Network error contacting Paystack backend.');
    } finally {
      setLoadingPlan(null);
    }
  }

  return (
    <div className="max-w-[1160px] mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-6">
      {/* Onboarding Progress Header */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
            Account Setup · Welcome to SI-Tutor
          </p>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white mt-0.5">
            {step === 'profile'
              ? 'Step 1 of 2: Personalize your learning profile & goals'
              : 'Step 2 of 2: Choose your plan & billing'}
          </h1>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => setStep('profile')}
            className={`px-3 py-1.5 rounded-lg font-semibold border cursor-pointer ${
              step === 'profile'
                ? 'bg-emerald-600 text-white border-emerald-600'
                : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
            }`}
          >
            1. Profile & Goals
          </button>
          <span className="text-slate-400">→</span>
          <button
            type="button"
            onClick={() => setStep('billing')}
            className={`px-3 py-1.5 rounded-lg font-semibold border cursor-pointer ${
              step === 'billing'
                ? 'bg-emerald-600 text-white border-emerald-600'
                : 'bg-slate-100 dark:bg-slate-950 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-800'
            }`}
          >
            2. Plan & Billing
          </button>
        </div>
      </div>

      {step === 'profile' ? (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                <Layers className="w-4 h-4" />
                Tailored For Every Learner & Educator
              </div>
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                Personalize your learning profile & goals
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                Select your profile, experience level, and subjects so the AI teacher calibrates derivations, examples, and pacing.
              </p>
            </div>
          </div>

          {/* 10 Target Audiences Grid */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Select Your Profile (All 10 Audiences Supported)
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
              {AUDIENCE_CATALOG.map((aud) => {
                const selected = draft.audience === aud.id;
                return (
                  <button
                    key={aud.id}
                    type="button"
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        audience: aud.id as AudienceSegment,
                        goals: prev.goals || aud.sampleGoals,
                      }))
                    }
                    className={`p-3 rounded-xl text-left border transition-colors cursor-pointer ${
                      selected
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-500 text-emerald-950 dark:text-emerald-100'
                        : 'bg-slate-50/70 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 hover:border-emerald-400'
                    }`}
                  >
                    <div className="text-xs font-semibold">{aud.label}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">
                      {aud.description}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-2">
            <div className="lg:col-span-4 space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="onboard-name" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Display Name
                </label>
                <input
                  id="onboard-name"
                  type="text"
                  value={draft.displayName}
                  onChange={(e) => setDraft({ ...draft, displayName: e.target.value })}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="space-y-1.5">
                <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Experience Level
                </span>
                <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 dark:bg-slate-950 rounded-lg">
                  {EXPERIENCE_LEVELS.map((lvl) => (
                    <button
                      key={lvl.id}
                      type="button"
                      onClick={() => setDraft({ ...draft, experienceLevel: lvl.id })}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                        draft.experienceLevel === lvl.id
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {lvl.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="lg:col-span-4 space-y-2">
              <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Subjects & Professional Interests
              </span>
              <div className="flex flex-wrap gap-1.5">
                {Array.from(
                  new Set([...selectedAudienceMeta.recommendedSubjects, ...draft.subjects])
                ).map((subj) => {
                  const active = draft.subjects.includes(subj);
                  return (
                    <button
                      key={subj}
                      type="button"
                      onClick={() => toggleSubject(subj)}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
                        active
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-emerald-400'
                      }`}
                    >
                      {subj}
                    </button>
                  );
                })}
              </div>
              <div className="flex gap-2 pt-1">
                <input
                  type="text"
                  value={customSubject}
                  onChange={(e) => setCustomSubject(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && customSubject.trim()) {
                      e.preventDefault();
                      toggleSubject(customSubject.trim());
                      setCustomSubject('');
                    }
                  }}
                  placeholder="Add custom subject..."
                  className="flex-1 px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (customSubject.trim()) {
                      toggleSubject(customSubject.trim());
                      setCustomSubject('');
                    }
                  }}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Add
                </button>
              </div>
            </div>

            <div className="lg:col-span-4 space-y-2">
              <label htmlFor="onboard-goals" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Learning Goals
              </label>
              <textarea
                id="onboard-goals"
                rows={4}
                value={draft.goals}
                onChange={(e) => setDraft({ ...draft, goals: e.target.value })}
                placeholder={selectedAudienceMeta.sampleGoals}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="flex justify-end pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              disabled={savingProfile}
              onClick={() => void handleSaveProfileAndContinue()}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-semibold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
            >
              {savingProfile ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              Save Profile & Continue to Billing
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </section>
      ) : (
        <section className="space-y-6">
          {feedback && (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 text-xs text-rose-900 dark:text-rose-200"
            >
              {feedback}
            </div>
          )}

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-1.5 flex-1 min-w-[240px] max-w-md">
              <label htmlFor="onboard-billing-email" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Paystack Receipt & Billing Email
              </label>
              <input
                ref={emailInputRef}
                id="onboard-billing-email"
                type="email"
                value={billingEmail}
                onChange={(e) => {
                  setBillingEmail(e.target.value);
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

            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              <span>
                {paystackConfigured
                  ? 'Paystack checkout & webhook verification active'
                  : 'You can start on Free Starter now and upgrade anytime in Billing'}
              </span>
            </div>
          </div>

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
                          Active
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {plan.audienceLabel}
                    </p>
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

                  {plan.id === 'free' ? (
                    <button
                      type="button"
                      disabled={completingFree}
                      onClick={() => void handleFinishWithFreeOrCurrent()}
                      className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg text-xs font-semibold border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                    >
                      {completingFree && <Loader2 className="w-4 h-4 animate-spin" />}
                      Start with Free Starter
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={loadingPlan === plan.id}
                      onClick={() => void handlePaystackUpgrade(plan.id)}
                      className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                    >
                      {loadingPlan === plan.id ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <CreditCard className="w-4 h-4" />
                      )}
                      {loadingPlan === plan.id ? 'Initializing Paystack...' : `Select ${plan.name}`}
                    </button>
                  )}
                </article>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
            <button
              type="button"
              onClick={() => setStep('profile')}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to Profile & Goals
            </button>

            <button
              type="button"
              disabled={completingFree}
              onClick={() => void handleFinishWithFreeOrCurrent()}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-semibold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
            >
              {completingFree && <Loader2 className="w-4 h-4 animate-spin" />}
              Complete Setup & Enter SI-Tutor
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
