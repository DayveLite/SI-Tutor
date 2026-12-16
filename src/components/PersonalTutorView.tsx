import { useEffect, useState } from 'react';
import { BookmarkCheck, FileText, Loader2 } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type {
  AiCapability,
  BoardOperation,
  BoardReplayEntry,
  BoardSnapshot,
  LearnerProfile,
  TeachingOrchestrationState,
  WhiteboardElement,
} from '../shared/types';
import {
  advanceConcept,
  createOrchestrationSession,
  jumpToConcept,
  pauseForInterruption,
  resolveInterruptionAndResume,
} from '../utils/orchestrator';
import { applyBoardOperation } from '../utils/whiteboard';
import { CollaborativeWhiteboard } from './CollaborativeWhiteboard';
import { TeachingOrchestratorPanel, type GatewayMetaBadge } from './TeachingOrchestratorPanel';

interface Props {
  profile: LearnerProfile;
  isAuthenticated: boolean;
  initialTopic?: string;
  allowPdfExport: boolean;
  allowReplay: boolean;
  onSaveSession: (session: {
    id: string;
    mode: 'personal';
    title: string;
    topic: string;
    summary: string;
    conceptProgress: number;
    snapshots: BoardSnapshot[];
  }) => Promise<void>;
  onRequestUpgrade: (reason: string) => void;
  onRequireAuth: (message?: string) => void;
}

const DEFAULT_PERSONAL_BOARD: WhiteboardElement[] = [
  {
    id: 'p_intro_title',
    type: 'text',
    x: 44,
    y: 36,
    text: 'SI-Tutor Personal Whiteboard',
    fontSize: 22,
    fontWeight: 'bold',
    color: '#064e3b',
    authorId: 'ai_teacher',
    authorName: 'SI-Tutor AI',
    timestamp: 1700000000000,
    version: 1,
  },
  {
    id: 'p_intro_note',
    type: 'highlight',
    x: 44,
    y: 86,
    width: 440,
    height: 92,
    color: '#10b981',
    label: 'Enter a topic, course, or study document on the right to begin. You can also sketch, write equations, and interrupt anytime.',
    authorId: 'ai_teacher',
    authorName: 'SI-Tutor AI',
    timestamp: 1700000000001,
    version: 1,
  },
];

export function PersonalTutorView({
  profile,
  isAuthenticated,
  initialTopic,
  allowPdfExport,
  allowReplay,
  onSaveSession,
  onRequestUpgrade,
  onRequireAuth,
}: Props) {
  const [sessionId] = useState(() => `personal_${Date.now()}`);
  const [elements, setElements] = useState<WhiteboardElement[]>(DEFAULT_PERSONAL_BOARD);
  const [replayLog, setReplayLog] = useState<BoardReplayEntry[]>(
    DEFAULT_PERSONAL_BOARD.map((el, seq) => ({
      seq,
      op: { kind: 'create', element: el, actorId: 'ai_teacher', actorName: 'SI-Tutor AI', at: el.timestamp },
    }))
  );
  const [snapshots, setSnapshots] = useState<BoardSnapshot[]>([]);
  const [orchestration, setOrchestration] = useState<TeachingOrchestrationState>(() =>
    createOrchestrationSession({
      lessonId: sessionId,
      topic: initialTopic || '',
      audience: profile.audience,
      experienceLevel: profile.experienceLevel,
      sourceType: 'topic',
      steps: [],
    })
  );

  const [loadingLesson, setLoadingLesson] = useState(false);
  const [loadingInterrupt, setLoadingInterrupt] = useState(false);
  const [loadingAssessment, setLoadingAssessment] = useState(false);
  const [savingSession, setSavingSession] = useState(false);
  const [summaryText, setSummaryText] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [savedToast, setSavedToast] = useState<string | null>(null);
  const [gatewayMeta, setGatewayMeta] = useState<GatewayMetaBadge | null>(null);

  useEffect(() => {
    if (isAuthenticated && initialTopic && initialTopic !== orchestration.topic && orchestration.steps.length === 0) {
      void handleStartLesson({ topic: initialTopic, sourceType: 'topic' });
    }
  }, [initialTopic, isAuthenticated]);

  function applyAndLogOp(op: BoardOperation) {
    setElements((prev) => applyBoardOperation(prev, op));
    setReplayLog((prev) => [...prev, { seq: prev.length, op }]);
  }

  async function handleStartLesson(params: {
    topic: string;
    sourceType: 'topic' | 'course' | 'document';
    documentText?: string;
    capability?: AiCapability;
  }) {
    if (!isAuthenticated) {
      onRequireAuth('Sign in to generate AI-guided lessons and save your progress.');
      return;
    }
    setLoadingLesson(true);
    setErrorMessage(null);
    setSummaryText(null);
    try {
      const res = await apiFetch('/api/ai/lesson', {
        method: 'POST',
        body: JSON.stringify({
          topic: params.topic,
          audience: profile.audience,
          experienceLevel: profile.experienceLevel,
          sourceType: params.sourceType,
          documentText: params.documentText,
          capability: params.capability,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 401) {
          onRequireAuth('Sign in to continue generating AI lessons.');
        } else if (res.status === 403 && data.requiredPlan) {
          onRequestUpgrade(data.error);
        }
        setErrorMessage(data.error || 'Could not generate lesson.');
        return;
      }
      if (data.gatewayMeta) setGatewayMeta(data.gatewayMeta);
      const nextOrch = data.orchestration as TeachingOrchestrationState;
      setOrchestration(nextOrch);
      const firstBoard = nextOrch.steps[0]?.boardElements || [];
      if (firstBoard.length > 0) {
        applyAndLogOp({
          kind: 'replace_all',
          elements: firstBoard,
          actorId: 'ai_teacher',
          actorName: 'SI-Tutor AI',
          at: Date.now(),
        });
      }
    } catch {
      setErrorMessage('Network error while generating lesson.');
    } finally {
      setLoadingLesson(false);
    }
  }

  async function handleInterruptQuestion(question: string, capability?: AiCapability) {
    if (!isAuthenticated) {
      onRequireAuth('Sign in to ask live AI tutoring questions.');
      return;
    }
    setLoadingInterrupt(true);
    setErrorMessage(null);
    const currentStep = orchestration.steps[orchestration.currentStepIndex];
    try {
      const res = await apiFetch('/api/ai/interrupt', {
        method: 'POST',
        body: JSON.stringify({
          question,
          topic: orchestration.topic || 'Current Topic',
          currentStepTitle: currentStep?.title || 'Introduction',
          currentStepSummary: currentStep?.explanation || '',
          audience: profile.audience,
          experienceLevel: profile.experienceLevel,
          capability,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 401) {
          onRequireAuth('Sign in to continue asking AI tutoring questions.');
        } else if (res.status === 403 && data.requiredPlan) {
          onRequestUpgrade(data.error);
        }
        setErrorMessage(data.error || 'Unable to process question.');
        return;
      }
      if (data.gatewayMeta) setGatewayMeta(data.gatewayMeta);
      const interruption = data.interruption;
      setOrchestration((prev) => pauseForInterruption(prev, interruption));
      for (const el of interruption.clarificationBoardElements || []) {
        applyAndLogOp({
          kind: 'create',
          element: el,
          actorId: 'ai_teacher',
          actorName: 'SI-Tutor AI',
          at: Date.now(),
        });
      }
    } catch {
      setErrorMessage('Network error while answering question.');
    } finally {
      setLoadingInterrupt(false);
    }
  }

  async function handleGenerateAssessment() {
    if (!isAuthenticated) {
      onRequireAuth('Sign in to run diagnostic practice checks.');
      return;
    }
    const currentStep = orchestration.steps[orchestration.currentStepIndex];
    if (!orchestration.topic && !currentStep) return;
    setLoadingAssessment(true);
    setErrorMessage(null);
    try {
      const res = await apiFetch('/api/ai/assess', {
        method: 'POST',
        body: JSON.stringify({
          topic: orchestration.topic || currentStep?.title,
          audience: profile.audience,
          experienceLevel: profile.experienceLevel,
          conceptSummary: currentStep?.explanation || '',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 401) {
          onRequireAuth('Sign in to generate practice assessments.');
        } else if (res.status === 403 && data.requiredPlan) {
          onRequestUpgrade(data.error);
        }
        setErrorMessage(data.error || 'Unable to generate practice assessment.');
        return;
      }
      if (data.gatewayMeta) setGatewayMeta(data.gatewayMeta);
      if (data.assessment) {
        setOrchestration((prev) => {
          const steps = [...prev.steps];
          const idx = prev.currentStepIndex;
          if (steps[idx]) {
            steps[idx] = {
              ...steps[idx],
              understandingCheck: {
                question: data.assessment.question,
                options: data.assessment.options,
                correctIndex: data.assessment.correctIndex,
                explanation: data.assessment.explanation,
              },
            };
          }
          return {
            ...prev,
            steps,
            exercisePrompt: data.assessment.practicePrompt || prev.exercisePrompt,
          };
        });
      }
    } catch {
      setErrorMessage('Network error generating practice check.');
    } finally {
      setLoadingAssessment(false);
    }
  }

  function handleNextConcept() {
    setOrchestration((prev) => {
      const next = advanceConcept(prev);
      const stepBoard = next.steps[next.currentStepIndex]?.boardElements;
      if (stepBoard && stepBoard.length > 0) {
        applyAndLogOp({
          kind: 'replace_all',
          elements: stepBoard,
          actorId: 'ai_teacher',
          actorName: 'SI-Tutor AI',
          at: Date.now(),
        });
      }
      return next;
    });
  }

  function handleJumpConcept(stepIndex: number) {
    setOrchestration((prev) => {
      const next = jumpToConcept(prev, stepIndex);
      const stepBoard = next.steps[next.currentStepIndex]?.boardElements;
      if (stepBoard && stepBoard.length > 0) {
        applyAndLogOp({
          kind: 'replace_all',
          elements: stepBoard,
          actorId: 'ai_teacher',
          actorName: 'SI-Tutor AI',
          at: Date.now(),
        });
      }
      return next;
    });
  }

  async function handleSaveAndSummarize() {
    setSavingSession(true);
    setErrorMessage(null);
    let finalSummary = summaryText || `Completed ${orchestration.conceptProgress}% of "${orchestration.topic || 'Personal Study'}".`;
    try {
      if (orchestration.steps.length > 0 && isAuthenticated) {
        const res = await apiFetch('/api/ai/summarize', {
          method: 'POST',
          body: JSON.stringify({
            topic: orchestration.topic,
            messages: orchestration.steps.slice(0, orchestration.currentStepIndex + 1).map((s) => ({
              senderName: 'SI-Tutor AI',
              text: `${s.title}: ${s.explanation}`,
            })),
          }),
        });
        const data = await res.json();
        if (res.ok && data.summary) {
          finalSummary = data.summary;
          setSummaryText(finalSummary);
        }
      }

      await onSaveSession({
        id: sessionId,
        mode: 'personal',
        title: orchestration.topic || 'Personal Tutoring Session',
        topic: orchestration.topic || 'Custom Study',
        summary: finalSummary,
        conceptProgress: orchestration.conceptProgress,
        snapshots,
      });
      setSavedToast('Session & snapshots saved to History.');
      setTimeout(() => setSavedToast(null), 3000);
    } catch {
      setErrorMessage('Could not save session.');
    } finally {
      setSavingSession(false);
    }
  }

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            SI-Tutor Personal Studio
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            One-on-one interactive AI teaching · Collaborative whiteboard · Instant interruption & resumption
          </p>
        </div>

        <div className="flex items-center gap-3">
          {savedToast && (
            <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
              {savedToast}
            </span>
          )}
          <button
            type="button"
            disabled={savingSession}
            onClick={handleSaveAndSummarize}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            {savingSession ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <BookmarkCheck className="w-3.5 h-3.5 text-emerald-600" />
            )}
            Save Session & Summary
          </button>
        </div>
      </div>

      {summaryText && (
        <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 space-y-1">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-900 dark:text-emerald-200">
            <FileText className="w-3.5 h-3.5" />
            Session Summary
          </div>
          <p className="text-xs text-emerald-950 dark:text-emerald-100 whitespace-pre-line">
            {summaryText}
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-8">
          <CollaborativeWhiteboard
            elements={elements}
            replayLog={replayLog}
            snapshots={snapshots}
            canDraw={true}
            allowPdfExport={allowPdfExport}
            allowReplay={allowReplay}
            actorId={profile.uid}
            actorName={profile.displayName}
            onOperation={applyAndLogOp}
            onSaveSnapshot={(title) => {
              const snap: BoardSnapshot = {
                id: `snap_${Date.now()}`,
                title,
                elements: [...elements],
                createdAt: new Date().toISOString(),
                authorName: profile.displayName,
              };
              setSnapshots((prev) => [snap, ...prev]);
            }}
            onRestoreSnapshot={(snap) =>
              applyAndLogOp({
                kind: 'replace_all',
                elements: snap.elements,
                actorId: profile.uid,
                actorName: profile.displayName,
                at: Date.now(),
              })
            }
            onRequestUpgrade={onRequestUpgrade}
          />
        </div>

        <div className="xl:col-span-4">
          <TeachingOrchestratorPanel
            orchestration={orchestration}
            audience={profile.audience}
            experienceLevel={profile.experienceLevel}
            loadingLesson={loadingLesson}
            loadingInterrupt={loadingInterrupt}
            loadingAssessment={loadingAssessment}
            errorMessage={errorMessage}
            gatewayMeta={gatewayMeta}
            onStartLesson={handleStartLesson}
            onInterruptQuestion={handleInterruptQuestion}
            onGenerateAssessment={handleGenerateAssessment}
            onResumeLesson={() => setOrchestration((prev) => resolveInterruptionAndResume(prev))}
            onNextConcept={handleNextConcept}
            onJumpConcept={handleJumpConcept}
          />
        </div>
      </div>
    </div>
  );
}
