import { useEffect, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Check,
  GraduationCap,
  Layers,
  Lock,
  Users,
} from 'lucide-react';
import type {
  AudienceSegment,
  ExperienceLevel,
  LearnerProfile,
} from '../shared/types';
import { AUDIENCE_CATALOG } from '../shared/types';
import type { AppTab } from './TopBar';

interface Props {
  isAuthenticated: boolean;
  profile: LearnerProfile;
  onSaveProfile: (next: LearnerProfile) => void;
  onNavigate: (tab: AppTab) => void;
  onQuickStartTopic: (topic: string) => void;
  onRequireAuth: (mode?: 'signin' | 'register', message?: string, nextTab?: AppTab) => void;
}

const EXPERIENCE_LEVELS: Array<{ id: ExperienceLevel; label: string }> = [
  { id: 'beginner', label: 'Beginner' },
  { id: 'intermediate', label: 'Intermediate' },
  { id: 'advanced', label: 'Advanced' },
  { id: 'expert', label: 'Expert' },
];

export function OverviewView({
  isAuthenticated,
  profile,
  onSaveProfile,
  onNavigate,
  onQuickStartTopic,
  onRequireAuth,
}: Props) {
  const [draft, setDraft] = useState<LearnerProfile>(profile);
  const [customSubject, setCustomSubject] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setDraft(profile);
  }, [profile]);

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

  function handleSave() {
    onSaveProfile(draft);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2500);
  }

  function handleFeatureLaunch(tab: AppTab, promptText: string) {
    if (!isAuthenticated) {
      onRequireAuth('register', promptText, tab);
      return;
    }
    onNavigate(tab);
  }

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-8 space-y-14">
      {/* Hero Split */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        <div className="lg:col-span-7 flex flex-col justify-between bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 sm:p-10 space-y-8">
          <div className="space-y-4">
            <p className="text-xs font-semibold tracking-wide text-emerald-700 dark:text-emerald-400">
              AI Teaching Platform · Personal · Classroom · Academy
            </p>
            <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-slate-900 dark:text-white leading-[1.12]">
              An interactive AI teacher with a live collaborative whiteboard
            </h1>
            <p className="text-base text-slate-600 dark:text-slate-300 max-w-2xl leading-relaxed">
              SI-Tutor teaches concepts progressively on a shared canvas, pauses cleanly for
              student questions, checks understanding, and adapts across secondary school,
              university, professional upskilling, and group cohorts.
            </p>
          </div>

          {isAuthenticated ? (
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onNavigate('personal')}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-lg text-sm font-semibold bg-emerald-600 text-white hover:bg-emerald-700 transition-colors cursor-pointer"
              >
                Launch SI-Tutor Personal
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('classroom')}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-lg text-sm font-semibold border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                Join or Host Live Classroom
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() =>
                    onRequireAuth(
                      'register',
                      'Create your SI-Tutor account to personalize your learning profile, select a plan, and unlock all features.'
                    )
                  }
                  className="inline-flex items-center gap-2 px-5 py-3 rounded-lg text-sm font-semibold bg-emerald-600 text-white hover:bg-emerald-700 transition-colors cursor-pointer"
                >
                  Create Account & Get Started
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onRequireAuth('signin', 'Sign in to access your SI-Tutor workspace.')
                  }
                  className="inline-flex items-center gap-2 px-5 py-3 rounded-lg text-sm font-semibold border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  Sign In
                </button>
              </div>
              <p className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                <Lock className="w-3.5 h-3.5 text-emerald-600" />
                All tutoring studios, live classrooms, Academy paths, and billing unlock right after sign-up & onboarding.
              </p>
            </div>
          )}
        </div>

        <div className="lg:col-span-5 rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 min-h-[300px]">
          <img
            src="/src/assets/images/hero_tutor_studio_1797419603712.jpg"
            alt="Collaborative study room with natural light, emerald green accents, and glass whiteboard"
            referrerPolicy="no-referrer"
            className="w-full h-full lg:h-full object-cover"
          />
        </div>
      </section>

      {/* Three Pillars */}
      <section className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="text-2xl font-bold text-slate-900 dark:text-white">
              Three ways to learn and teach on SI-Tutor
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Every mode combines structured pedagogy, live visual diagrams, and active retention checks.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <article className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between space-y-5">
            <div className="space-y-3">
              <div className="w-10 h-10 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 flex items-center justify-center">
                <BookOpen className="w-5 h-5" />
              </div>
              <h3 className="text-lg font-semibold text-slate-900 dark:text-white">
                01. SI-Tutor Personal
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                Private one-on-one AI tutoring from any topic, course, or uploaded document.
                Ask voice or text questions mid-lesson and resume from your exact step.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                handleFeatureLaunch(
                  'personal',
                  'Create an account or sign in to start a private SI-Tutor Personal session.'
                )
              }
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
            >
              {isAuthenticated ? 'Open Personal Studio' : 'Sign Up to Open Personal Studio'}
              <ArrowRight className="w-4 h-4" />
            </button>
          </article>

          <article className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between space-y-5">
            <div className="space-y-3">
              <div className="w-10 h-10 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 flex items-center justify-center">
                <Users className="w-5 h-5" />
              </div>
              <h3 className="text-lg font-semibold text-slate-900 dark:text-white">
                02. SI-Tutor Classroom
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                AI-led group teaching for small cohorts or large rooms. Synchronized
                whiteboard cursors, raise-hand queue, live polls, attendance, and host moderation.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                handleFeatureLaunch(
                  'classroom',
                  'Create an account or sign in to join or host a live collaborative classroom.'
                )
              }
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
            >
              {isAuthenticated ? 'Enter Live Classrooms' : 'Sign Up to Enter Live Classrooms'}
              <ArrowRight className="w-4 h-4" />
            </button>
          </article>

          <article className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between space-y-5">
            <div className="space-y-3">
              <div className="w-10 h-10 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 flex items-center justify-center">
                <GraduationCap className="w-5 h-5" />
              </div>
              <h3 className="text-lg font-semibold text-slate-900 dark:text-white">
                03. SI-Tutor Academy
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                Structured learning paths spanning STEM, software architecture, unit
                economics, certifications, and classroom pedagogy with progress tracking.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                handleFeatureLaunch(
                  'academy',
                  'Create an account or sign in to explore SI-Tutor Academy learning paths.'
                )
              }
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
            >
              {isAuthenticated ? 'Explore Academy Paths' : 'Sign Up to Explore Academy Paths'}
              <ArrowRight className="w-4 h-4" />
            </button>
          </article>
        </div>
      </section>

      {/* Profile customizer appears on Overview ONLY after authentication & onboarding */}
      {isAuthenticated && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                <Layers className="w-4 h-4" />
                Tailored For Every Learner & Educator
              </div>
              <h2 className="text-2xl font-bold text-slate-900 dark:text-white">
                Personalize your learning profile & goals
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                Select your profile, experience level, and subjects so the AI teacher calibrates derivations, examples, and pacing.
              </p>
            </div>
            <div className="flex items-center gap-3">
              {savedNotice && (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  <Check className="w-4 h-4" />
                  Profile saved
                </span>
              )}
              <button
                type="button"
                onClick={handleSave}
                className="px-4 py-2 rounded-lg text-sm font-semibold bg-emerald-600 text-white hover:bg-emerald-700 transition-colors cursor-pointer"
              >
                Save Learning Profile
              </button>
            </div>
          </div>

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
                <label htmlFor="profile-name" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Display Name
                </label>
                <input
                  id="profile-name"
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
              <label htmlFor="learning-goals" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Learning Goals
              </label>
              <textarea
                id="learning-goals"
                rows={3}
                value={draft.goals}
                onChange={(e) => setDraft({ ...draft, goals: e.target.value })}
                placeholder={selectedAudienceMeta.sampleGoals}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={() => {
                  onSaveProfile(draft);
                  const starter =
                    draft.subjects[0] || selectedAudienceMeta.recommendedSubjects[0] || 'Core Concepts';
                  onQuickStartTopic(starter);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
              >
                Start a personalized lesson on {draft.subjects[0] || selectedAudienceMeta.recommendedSubjects[0]}
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
