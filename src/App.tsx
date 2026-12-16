import { useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { Loader2, Moon, Sun } from 'lucide-react';
import { apiFetch } from './lib/api';
import {
  auth,
  listAcademyProgress,
  listUserSessions,
  loadUserProfile,
  saveAcademyModuleProgress,
  saveTeachingSessionRecord,
  saveUserProfile,
  signOutUser,
  type SavedSessionSummary,
} from './lib/firebase';
import type {
  BoardSnapshot,
  LearnerProfile,
  PaymentTransaction,
  PlanConfig,
  PlanId,
  SubscriptionRecord,
} from './shared/types';
import { DEFAULT_PLANS } from './utils/paystack';
import { AcademyView } from './components/AcademyView';
import { AuthModal } from './components/AuthModal';
import { BillingView } from './components/BillingView';
import { ClassroomView } from './components/ClassroomView';
import { HistoryView } from './components/HistoryView';
import { OnboardingView } from './components/OnboardingView';
import { OverviewView } from './components/OverviewView';
import { PersonalTutorView } from './components/PersonalTutorView';
import { TopBar, type AppTab } from './components/TopBar';

const LOCAL_PROFILE_KEY = 'si_tutor_profile_v1';
const LOCAL_SESSIONS_KEY = 'si_tutor_sessions_v1';
const LOCAL_ACADEMY_KEY = 'si_tutor_academy_v1';
const LOCAL_ONBOARDING_PREFIX = 'si_tutor_onboarding_v1_';
const THEME_KEY = 'si_tutor_theme_v1';

function getInitialProfile(): LearnerProfile {
  try {
    const raw = localStorage.getItem(LOCAL_PROFILE_KEY);
    if (raw) return JSON.parse(raw) as LearnerProfile;
  } catch {
    // ignore storage errors
  }
  return {
    uid: '',
    displayName: 'Learner',
    audience: 'working_professional',
    experienceLevel: 'intermediate',
    goals: '',
    subjects: ['Financial Modeling', 'Data Analytics'],
    onboardingCompleted: false,
  };
}

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('overview');
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      return localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<'signin' | 'register'>('signin');
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [pendingTabAfterAuth, setPendingTabAfterAuth] = useState<AppTab | null>(null);
  const [onboardingRequired, setOnboardingRequired] = useState(false);
  const forceOnboardingRef = useRef(false);

  const [profile, setProfile] = useState<LearnerProfile>(getInitialProfile);
  const [sessions, setSessions] = useState<SavedSessionSummary[]>(() => {
    try {
      const raw = localStorage.getItem(LOCAL_SESSIONS_KEY);
      return raw ? (JSON.parse(raw) as SavedSessionSummary[]) : [];
    } catch {
      return [];
    }
  });
  const [academyProgress, setAcademyProgress] = useState<
    Record<string, 'not_started' | 'in_progress' | 'completed'>
  >(() => {
    try {
      const raw = localStorage.getItem(LOCAL_ACADEMY_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });

  const [personalTopic, setPersonalTopic] = useState<string | undefined>(undefined);
  const [inviteRoomId, setInviteRoomId] = useState<string | null>(null);
  const [pendingPaystackRef, setPendingPaystackRef] = useState<string | null>(null);

  // Paystack & entitlements state
  const [paystackConfigured, setPaystackConfigured] = useState(false);
  const [plans, setPlans] = useState<PlanConfig[]>(Object.values(DEFAULT_PLANS));
  const [subscription, setSubscription] = useState<SubscriptionRecord | null>(null);
  const [effectivePlanId, setEffectivePlanId] = useState<PlanId>('free');
  const [transactions, setTransactions] = useState<PaymentTransaction[]>([]);
  const [monthlyLessonsUsed, setMonthlyLessonsUsed] = useState(0);
  const [upgradeBanner, setUpgradeBanner] = useState<string | null>(null);
  const [authMessage, setAuthMessage] = useState<string | null>(null);

  // Sync theme on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  // Deep-link support (?room=... or ?autostart=1 or ?reference=...)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const room = params.get('room');
    const autostart = params.get('autostart');
    const ref = params.get('reference') || params.get('trxref');
    if (room) {
      setInviteRoomId(room);
      setPendingTabAfterAuth('classroom');
    } else if (autostart === '1') {
      setPendingTabAfterAuth('personal');
    } else if (ref) {
      setPendingPaystackRef(ref);
      setPendingTabAfterAuth('billing');
    }
  }, []);

  // Load public Paystack plans config
  useEffect(() => {
    void apiFetch('/api/paystack/config')
      .then((r) => r.json())
      .then((data) => {
        setPaystackConfigured(Boolean(data.configured));
        if (Array.isArray(data.plans)) setPlans(data.plans);
      })
      .catch(() => {});
  }, []);

  async function refreshBilling() {
    if (!auth.currentUser) {
      setSubscription(null);
      setEffectivePlanId('free');
      setTransactions([]);
      setMonthlyLessonsUsed(0);
      return;
    }
    try {
      const res = await apiFetch('/api/billing/status');
      const data = await res.json();
      if (res.ok) {
        setSubscription(data.subscription || null);
        setEffectivePlanId(data.effectivePlanId || 'free');
        setTransactions(Array.isArray(data.transactions) ? data.transactions : []);
        setMonthlyLessonsUsed(Number(data.monthlyLessonsUsed) || 0);
      }
    } catch {
      // ignore transient network errors
    }
  }

  // Firebase Auth listener
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (user) {
        setAuthNotice(null);
        await refreshBilling();
        try {
          const [remoteProfile, backendProfileRes] = await Promise.all([
            loadUserProfile(user.uid).catch(() => null),
            apiFetch('/api/profile')
              .then((r) => (r.ok ? r.json() : null))
              .catch(() => null),
          ]);

          const backendProfile = backendProfileRes?.profile as LearnerProfile | undefined;
          let localOnboarded = false;
          try {
            localOnboarded = localStorage.getItem(`${LOCAL_ONBOARDING_PREFIX}${user.uid}`) === '1';
          } catch {
            localOnboarded = false;
          }

          const hasCompletedOnboarding =
            !forceOnboardingRef.current &&
            Boolean(backendProfile?.onboardingCompleted || localOnboarded);

          const merged: LearnerProfile = {
            uid: user.uid,
            displayName:
              remoteProfile?.displayName ||
              backendProfile?.displayName ||
              user.displayName ||
              (user.email ? user.email.split('@')[0] : 'Learner'),
            audience:
              remoteProfile?.audience || backendProfile?.audience || 'working_professional',
            experienceLevel:
              remoteProfile?.experienceLevel || backendProfile?.experienceLevel || 'intermediate',
            goals: remoteProfile?.goals || backendProfile?.goals || '',
            subjects:
              remoteProfile?.subjects?.length
                ? remoteProfile.subjects
                : backendProfile?.subjects?.length
                  ? backendProfile.subjects
                  : ['Financial Modeling', 'Data Analytics'],
            onboardingCompleted: hasCompletedOnboarding,
          };

          setProfile(merged);
          setOnboardingRequired(!hasCompletedOnboarding);
          forceOnboardingRef.current = false;

          await saveUserProfile(merged).catch(() => {});
          void apiFetch('/api/profile', {
            method: 'PUT',
            body: JSON.stringify(merged),
          }).catch(() => {});

          if (hasCompletedOnboarding && pendingTabAfterAuth) {
            setActiveTab(pendingTabAfterAuth);
            setPendingTabAfterAuth(null);
          }

          const remoteSessions = await listUserSessions(user.uid).catch(() => []);
          if (remoteSessions.length > 0) {
            setSessions(remoteSessions);
          }
          const remoteAcademy = await listAcademyProgress(user.uid).catch(() => ({}));
          if (Object.keys(remoteAcademy).length > 0) {
            setAcademyProgress(remoteAcademy);
          }
        } catch (err) {
          console.error('Syncing Firebase profile:', err);
        }
      } else {
        setOnboardingRequired(false);
        setActiveTab('overview');
        setSubscription(null);
        setEffectivePlanId('free');
        setTransactions([]);
        setMonthlyLessonsUsed(0);
      }
    });
    return unsubscribe;
  }, []);

  // Verify Paystack callback reference once authenticated
  useEffect(() => {
    if (!pendingPaystackRef) return;
    if (!firebaseUser) {
      setAuthNotice('Sign in to finish verifying your Paystack payment.');
      setAuthModalMode('signin');
      setAuthModalOpen(true);
      return;
    }
    const ref = pendingPaystackRef;
    setPendingPaystackRef(null);
    void apiFetch(`/api/paystack/verify/${encodeURIComponent(ref)}`)
      .then(async (res) => {
        const data = await res.json();
        await refreshBilling();
        if (res.ok && data.verified) {
          await handleCompleteOnboarding({ ...profile, onboardingCompleted: true });
          setActiveTab('billing');
        }
      })
      .catch(() => {});
  }, [pendingPaystackRef, firebaseUser]);

  function openAuthPrompt(
    modeOrMessage?: 'signin' | 'register' | string,
    optionalMessage?: string,
    nextTab?: AppTab
  ) {
    if (modeOrMessage === 'signin' || modeOrMessage === 'register') {
      setAuthModalMode(modeOrMessage);
      setAuthNotice(optionalMessage || null);
    } else {
      setAuthModalMode('signin');
      setAuthNotice(modeOrMessage || null);
    }
    if (nextTab) {
      setPendingTabAfterAuth(nextTab);
    }
    setAuthModalOpen(true);
  }

  function handleSelectTab(tab: AppTab) {
    if (tab !== 'overview' && !firebaseUser) {
      openAuthPrompt(
        'register',
        'Create an account or sign in to access Personal Tutoring, Live Classrooms, Academy, History, and Billing.',
        tab
      );
      return;
    }
    if (firebaseUser && onboardingRequired && tab !== 'overview') {
      return;
    }
    setActiveTab(tab);
  }

  async function handleAuthClick(mode: 'signin' | 'register' = 'signin') {
    setAuthMessage(null);
    if (firebaseUser) {
      await signOutUser();
      setActiveTab('overview');
      setOnboardingRequired(false);
      setAuthMessage('Signed out.');
      return;
    }
    openAuthPrompt(mode);
  }

  async function handleSaveProfile(next: LearnerProfile) {
    const uid = firebaseUser?.uid || next.uid;
    const updated: LearnerProfile = {
      ...next,
      uid,
    };
    setProfile(updated);
    try {
      localStorage.setItem(LOCAL_PROFILE_KEY, JSON.stringify(updated));
    } catch {
      // ignore
    }
    if (firebaseUser) {
      await saveUserProfile(updated).catch(() => {});
      await apiFetch('/api/profile', {
        method: 'PUT',
        body: JSON.stringify(updated),
      }).catch(() => {});
    }
  }

  async function handleCompleteOnboarding(nextProfile: LearnerProfile) {
    const uid = firebaseUser?.uid || nextProfile.uid;
    const completed: LearnerProfile = {
      ...nextProfile,
      uid,
      onboardingCompleted: true,
    };
    setProfile(completed);
    setOnboardingRequired(false);
    try {
      localStorage.setItem(LOCAL_PROFILE_KEY, JSON.stringify(completed));
      if (uid) {
        localStorage.setItem(`${LOCAL_ONBOARDING_PREFIX}${uid}`, '1');
      }
    } catch {
      // ignore
    }
    if (firebaseUser) {
      await saveUserProfile(completed).catch(() => {});
      await apiFetch('/api/profile', {
        method: 'PUT',
        body: JSON.stringify(completed),
      }).catch(() => {});
    }
    const targetTab = pendingTabAfterAuth || 'personal';
    setPendingTabAfterAuth(null);
    setActiveTab(targetTab);
  }

  async function handleSaveSession(session: {
    id: string;
    mode: 'personal' | 'classroom_small' | 'classroom_large';
    title: string;
    topic: string;
    summary: string;
    conceptProgress: number;
    attendanceCount?: number;
    snapshots?: BoardSnapshot[];
  }) {
    if (!firebaseUser) return;
    const record: SavedSessionSummary = {
      id: session.id,
      ownerId: firebaseUser.uid,
      mode: session.mode,
      title: session.title,
      topic: session.topic,
      audience: profile.audience,
      summary: session.summary,
      conceptProgress: session.conceptProgress,
      attendanceCount: session.attendanceCount || 1,
      createdAt: new Date().toISOString(),
    };
    setSessions((prev) => {
      const filtered = prev.filter((item) => item.id !== record.id);
      const next = [record, ...filtered];
      try {
        localStorage.setItem(LOCAL_SESSIONS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    await saveTeachingSessionRecord(record).catch(() => {});
  }

  async function handleToggleModuleComplete(pathId: string, moduleId: string) {
    if (!firebaseUser) {
      openAuthPrompt('signin', 'Sign in to track Academy progress.');
      return;
    }
    const current = academyProgress[moduleId] || 'not_started';
    const nextStatus: 'not_started' | 'in_progress' | 'completed' =
      current === 'completed' ? 'in_progress' : 'completed';
    setAcademyProgress((prev) => {
      const next = { ...prev, [moduleId]: nextStatus };
      try {
        localStorage.setItem(LOCAL_ACADEMY_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    await saveAcademyModuleProgress({
      userId: firebaseUser.uid,
      pathId,
      moduleId,
      status: nextStatus,
    }).catch(() => {});
  }

  const activePlan =
    plans.find((p) => p.id === effectivePlanId) || DEFAULT_PLANS[effectivePlanId];
  const isAuthenticated = Boolean(firebaseUser);
  const isOnboarding = isAuthenticated && onboardingRequired;

  function handleRequestUpgrade(reason: string) {
    setUpgradeBanner(reason);
    handleSelectTab('billing');
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <TopBar
        activeTab={activeTab}
        isAuthenticated={isAuthenticated}
        isOnboarding={isOnboarding}
        userEmail={firebaseUser?.email || null}
        userName={profile.displayName}
        onSelectTab={handleSelectTab}
        onAuthClick={handleAuthClick}
      />

      <AuthModal
        open={authModalOpen}
        initialMode={authModalMode}
        notice={authNotice}
        onAuthSuccess={({ isNewSignup }) => {
          if (isNewSignup) {
            forceOnboardingRef.current = true;
            setOnboardingRequired(true);
          }
        }}
        onClose={() => {
          setAuthModalOpen(false);
          setAuthNotice(null);
        }}
      />

      {/* Quiet Context & Theme Bar */}
      <div className="border-b border-slate-200/80 dark:border-slate-800/80 bg-white/60 dark:bg-slate-950/60">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-10 flex items-center justify-between gap-2 sm:gap-4 text-xs text-slate-600 dark:text-slate-400">
          <div className="min-w-0 flex-1 flex items-center gap-1.5 sm:gap-2 truncate">
            {isAuthenticated ? (
              <>
                <span className="truncate">
                  <span className="hidden sm:inline">Profile: </span>
                  <strong className="text-slate-800 dark:text-slate-200">{profile.displayName}</strong>
                </span>
                <span aria-hidden="true">·</span>
                <span className="whitespace-nowrap shrink-0">
                  Plan: <strong className="text-emerald-700 dark:text-emerald-400">{activePlan.name}</strong>
                </span>
              </>
            ) : (
              <span className="truncate">
                Sign in or create an account to start onboarding and access all SI-Tutor features
              </span>
            )}
            {authMessage && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-amber-700 dark:text-amber-400 truncate">{authMessage}</span>
              </>
            )}
          </div>

          <button
            type="button"
            aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`}
            onClick={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
            className="inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {theme === 'light' ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
            <span>{theme === 'light' ? 'Dark' : 'Light'}</span>
            <span className="hidden sm:inline">Mode</span>
          </button>
        </div>
      </div>

      <main className="flex-1">
        {!authReady ? (
          <div className="flex items-center justify-center py-24 text-xs text-slate-500 dark:text-slate-400 gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
            Checking authentication status...
          </div>
        ) : !isAuthenticated ? (
          <OverviewView
            isAuthenticated={false}
            profile={profile}
            onSaveProfile={handleSaveProfile}
            onNavigate={handleSelectTab}
            onQuickStartTopic={(topic) => {
              setPersonalTopic(topic);
              handleSelectTab('personal');
            }}
            onRequireAuth={(mode, msg, nextTab) => openAuthPrompt(mode, msg, nextTab)}
          />
        ) : isOnboarding ? (
          <OnboardingView
            profile={profile}
            userEmail={firebaseUser?.email || ''}
            plans={plans}
            effectivePlanId={effectivePlanId}
            paystackConfigured={paystackConfigured}
            onSaveProfile={handleSaveProfile}
            onCompleteOnboarding={handleCompleteOnboarding}
            onBeforeCheckout={async () => {
              await handleSaveProfile({ ...profile, onboardingCompleted: true });
              try {
                if (firebaseUser?.uid) {
                  localStorage.setItem(`${LOCAL_ONBOARDING_PREFIX}${firebaseUser.uid}`, '1');
                }
              } catch {
                // ignore
              }
            }}
          />
        ) : (
          <>
            {activeTab === 'overview' && (
              <OverviewView
                isAuthenticated={true}
                profile={profile}
                onSaveProfile={handleSaveProfile}
                onNavigate={handleSelectTab}
                onQuickStartTopic={(topic) => {
                  setPersonalTopic(topic);
                  setActiveTab('personal');
                }}
                onRequireAuth={(mode, msg, nextTab) => openAuthPrompt(mode, msg, nextTab)}
              />
            )}

            {activeTab === 'personal' && (
              <PersonalTutorView
                profile={profile}
                isAuthenticated={true}
                initialTopic={personalTopic}
                allowPdfExport={activePlan.allowPdfExport}
                allowReplay={activePlan.allowReplay}
                onSaveSession={handleSaveSession}
                onRequestUpgrade={handleRequestUpgrade}
                onRequireAuth={(msg) => openAuthPrompt('signin', msg)}
              />
            )}

            {activeTab === 'classroom' && (
              <ClassroomView
                profile={profile}
                isAuthenticated={true}
                initialRoomId={inviteRoomId}
                allowPdfExport={activePlan.allowPdfExport}
                allowReplay={activePlan.allowReplay}
                onRequestUpgrade={handleRequestUpgrade}
                onRequireAuth={(msg) => openAuthPrompt('signin', msg)}
                onSaveSessionToHistory={handleSaveSession}
              />
            )}

            {activeTab === 'academy' && (
              <AcademyView
                selectedAudience={profile.audience}
                moduleProgress={academyProgress}
                onToggleModuleComplete={handleToggleModuleComplete}
                onLaunchModuleInTutor={(topic, pathId, moduleId) => {
                  setPersonalTopic(topic);
                  setActiveTab('personal');
                  if (firebaseUser) {
                    void saveAcademyModuleProgress({
                      userId: firebaseUser.uid,
                      pathId,
                      moduleId,
                      status: 'in_progress',
                    });
                  }
                }}
              />
            )}

            {activeTab === 'history' && (
              <HistoryView
                sessions={sessions}
                onReopenTopic={(topic) => {
                  setPersonalTopic(topic);
                  setActiveTab('personal');
                }}
              />
            )}

            {activeTab === 'billing' && (
              <BillingView
                isAuthenticated={true}
                defaultEmail={firebaseUser?.email || ''}
                paystackConfigured={paystackConfigured}
                plans={plans}
                subscription={subscription}
                effectivePlanId={effectivePlanId}
                transactions={transactions}
                monthlyLessonsUsed={monthlyLessonsUsed}
                upgradeBannerMessage={upgradeBanner}
                onRefreshBilling={refreshBilling}
                onRequireAuth={(msg) => openAuthPrompt('signin', msg)}
              />
            )}
          </>
        )}
      </main>

      <footer className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 py-6 mt-12">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
          <span>SI-Tutor — Interactive AI Teaching Platform</span>
          <div className="flex items-center gap-4">
            <button type="button" onClick={() => handleSelectTab('personal')} className="hover:text-slate-900 dark:hover:text-white cursor-pointer">
              Personal
            </button>
            <button type="button" onClick={() => handleSelectTab('classroom')} className="hover:text-slate-900 dark:hover:text-white cursor-pointer">
              Classroom
            </button>
            <button type="button" onClick={() => handleSelectTab('academy')} className="hover:text-slate-900 dark:hover:text-white cursor-pointer">
              Academy
            </button>
            <button type="button" onClick={() => handleSelectTab('billing')} className="hover:text-slate-900 dark:hover:text-white cursor-pointer">
              Plans
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
