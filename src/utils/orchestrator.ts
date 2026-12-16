import type {
  AudienceSegment,
  ExperienceLevel,
  TeachingInterruption,
  TeachingOrchestrationState,
  TeachingStep,
} from '../shared/types';

export function calculateProgressPercent(
  currentStepIndex: number,
  totalSteps: number,
  completed: boolean
): number {
  if (totalSteps <= 0) return 0;
  if (completed) return 100;
  const clampedIndex = Math.max(0, Math.min(currentStepIndex, totalSteps - 1));
  return Math.round(((clampedIndex + 1) / totalSteps) * 100);
}

export function createOrchestrationSession(params: {
  lessonId: string;
  topic: string;
  audience: AudienceSegment;
  experienceLevel: ExperienceLevel;
  sourceType: 'topic' | 'course' | 'document';
  steps: TeachingStep[];
  exercisePrompt?: string;
}): TeachingOrchestrationState {
  const total = params.steps.length;
  return {
    lessonId: params.lessonId,
    topic: params.topic,
    audience: params.audience,
    experienceLevel: params.experienceLevel,
    sourceType: params.sourceType,
    steps: params.steps,
    currentStepIndex: 0,
    pausedAtStepIndex: null,
    status: total > 0 ? 'teaching' : 'idle',
    activeInterruption: null,
    interruptionHistory: [],
    conceptProgress: total > 0 ? calculateProgressPercent(0, total, false) : 0,
    exercisePrompt: params.exercisePrompt,
  };
}

export function advanceConcept(
  state: TeachingOrchestrationState
): TeachingOrchestrationState {
  if (state.steps.length === 0) return state;

  // If currently paused for a question, resume first rather than skipping the paused concept
  if (state.status === 'paused_for_question' && state.pausedAtStepIndex !== null) {
    return resolveInterruptionAndResume(state);
  }

  const nextIndex = state.currentStepIndex + 1;
  if (nextIndex >= state.steps.length) {
    return {
      ...state,
      status: 'completed',
      conceptProgress: 100,
    };
  }

  return {
    ...state,
    currentStepIndex: nextIndex,
    status: 'teaching',
    conceptProgress: calculateProgressPercent(nextIndex, state.steps.length, false),
  };
}

export function jumpToConcept(
  state: TeachingOrchestrationState,
  stepIndex: number
): TeachingOrchestrationState {
  if (state.steps.length === 0) return state;
  const clamped = Math.max(0, Math.min(stepIndex, state.steps.length - 1));
  return {
    ...state,
    currentStepIndex: clamped,
    pausedAtStepIndex: null,
    activeInterruption: null,
    status: 'teaching',
    conceptProgress: calculateProgressPercent(clamped, state.steps.length, false),
  };
}

export function pauseForInterruption(
  state: TeachingOrchestrationState,
  interruption: Omit<TeachingInterruption, 'resolved'>
): TeachingOrchestrationState {
  const resumeIndex =
    state.status === 'paused_for_question' && state.pausedAtStepIndex !== null
      ? state.pausedAtStepIndex
      : state.currentStepIndex;

  const fullInterruption: TeachingInterruption = {
    ...interruption,
    resolved: false,
  };

  return {
    ...state,
    pausedAtStepIndex: resumeIndex,
    status: 'paused_for_question',
    activeInterruption: fullInterruption,
    interruptionHistory: [...state.interruptionHistory, fullInterruption],
  };
}

export function resolveInterruptionAndResume(
  state: TeachingOrchestrationState
): TeachingOrchestrationState {
  const targetIndex =
    state.pausedAtStepIndex !== null ? state.pausedAtStepIndex : state.currentStepIndex;

  const updatedHistory = state.activeInterruption
    ? state.interruptionHistory.map((item) =>
        item.id === state.activeInterruption?.id ? { ...item, resolved: true } : item
      )
    : state.interruptionHistory;

  return {
    ...state,
    currentStepIndex: targetIndex,
    pausedAtStepIndex: null,
    status: state.steps.length > 0 ? 'teaching' : 'idle',
    activeInterruption: state.activeInterruption
      ? { ...state.activeInterruption, resolved: true }
      : null,
    interruptionHistory: updatedHistory,
    conceptProgress: calculateProgressPercent(
      targetIndex,
      state.steps.length,
      state.status === 'completed'
    ),
  };
}

export function triggerUnderstandingCheck(
  state: TeachingOrchestrationState
): TeachingOrchestrationState {
  if (state.steps.length === 0) return state;
  return {
    ...state,
    status: 'checking_understanding',
  };
}
