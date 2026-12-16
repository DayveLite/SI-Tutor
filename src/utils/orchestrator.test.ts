import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceConcept,
  createOrchestrationSession,
  jumpToConcept,
  pauseForInterruption,
  resolveInterruptionAndResume,
  triggerUnderstandingCheck,
} from './orchestrator';
import type { TeachingStep } from '../shared/types';

const sampleSteps: TeachingStep[] = [
  {
    index: 0,
    title: 'Concept 1: Rate of Change',
    explanation: 'Understanding average vs instantaneous rate of change.',
    keyTakeaways: ['Secant slope approaches tangent slope'],
    boardElements: [],
  },
  {
    index: 1,
    title: 'Concept 2: Limit Definition',
    explanation: 'Formalizing the derivative using limits.',
    keyTakeaways: ['h approaches 0'],
    boardElements: [],
  },
  {
    index: 2,
    title: 'Concept 3: Power Rule',
    explanation: 'Shortcut for polynomial derivatives.',
    keyTakeaways: ['d/dx(x^n) = nx^(n-1)'],
    boardElements: [],
  },
];

test('createOrchestrationSession initializes at step 0 with progress', () => {
  const session = createOrchestrationSession({
    lessonId: 'les_1',
    topic: 'Derivatives',
    audience: 'university_student',
    experienceLevel: 'intermediate',
    sourceType: 'topic',
    steps: sampleSteps,
  });

  assert.equal(session.currentStepIndex, 0);
  assert.equal(session.status, 'teaching');
  assert.equal(session.conceptProgress, 33);
  assert.equal(session.pausedAtStepIndex, null);
});

test('pauseForInterruption preserves exact step and resolveInterruptionAndResume returns to it', () => {
  let session = createOrchestrationSession({
    lessonId: 'les_2',
    topic: 'Derivatives',
    audience: 'secondary_student',
    experienceLevel: 'beginner',
    sourceType: 'topic',
    steps: sampleSteps,
  });

  // Advance to Concept 2 (index 1)
  session = advanceConcept(session);
  assert.equal(session.currentStepIndex, 1);

  // Student interrupts with a question
  session = pauseForInterruption(session, {
    id: 'int_1',
    question: 'Why cannot h equal zero directly?',
    askedBy: 'Ada',
    answer: 'Division by zero is undefined, so we evaluate the limit as h approaches zero.',
    clarificationBoardElements: [],
    followUpCheck: 'Does the limit depend on the value at h = 0 itself?',
    askedAt: '2026-12-16T00:00:00.000Z',
  });

  assert.equal(session.status, 'paused_for_question');
  assert.equal(session.pausedAtStepIndex, 1);
  assert.equal(session.interruptionHistory.length, 1);
  assert.equal(session.interruptionHistory[0].resolved, false);

  // Resume from exact position
  session = resolveInterruptionAndResume(session);
  assert.equal(session.status, 'teaching');
  assert.equal(session.currentStepIndex, 1);
  assert.equal(session.pausedAtStepIndex, null);
  assert.equal(session.interruptionHistory[0].resolved, true);
});

test('advanceConcept completes lesson at final step and supports understanding checks', () => {
  let session = createOrchestrationSession({
    lessonId: 'les_3',
    topic: 'Derivatives',
    audience: 'developer_tech',
    experienceLevel: 'advanced',
    sourceType: 'document',
    steps: sampleSteps,
  });

  session = triggerUnderstandingCheck(session);
  assert.equal(session.status, 'checking_understanding');

  session = advanceConcept(session); // index 1
  session = advanceConcept(session); // index 2
  assert.equal(session.currentStepIndex, 2);
  assert.equal(session.conceptProgress, 100);

  session = advanceConcept(session); // completed
  assert.equal(session.status, 'completed');
  assert.equal(session.conceptProgress, 100);

  session = jumpToConcept(session, 0);
  assert.equal(session.currentStepIndex, 0);
  assert.equal(session.status, 'teaching');
});
