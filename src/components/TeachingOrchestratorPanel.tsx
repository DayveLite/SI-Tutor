import { useRef, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  ChevronRight,
  FileUp,
  HelpCircle,
  Loader2,
  Mic,
  MicOff,
  PauseCircle,
  PlayCircle,
  Send,
  Sparkles,
} from 'lucide-react';
import type {
  AiCapability,
  AudienceSegment,
  ExperienceLevel,
  TeachingOrchestrationState,
} from '../shared/types';
import { AUDIENCE_CATALOG } from '../shared/types';

export interface GatewayMetaBadge {
  modelId: string;
  provider: string;
  capability: AiCapability;
  totalTokens: number;
  estimatedCostUsd: number;
  fallbackUsed?: boolean;
}

interface Props {
  orchestration: TeachingOrchestrationState;
  audience: AudienceSegment;
  experienceLevel: ExperienceLevel;
  loadingLesson: boolean;
  loadingInterrupt: boolean;
  loadingAssessment?: boolean;
  errorMessage: string | null;
  gatewayMeta?: GatewayMetaBadge | null;
  onStartLesson: (params: {
    topic: string;
    sourceType: 'topic' | 'course' | 'document';
    documentText?: string;
    capability?: AiCapability;
  }) => void;
  onInterruptQuestion: (question: string, capability?: AiCapability) => void;
  onGenerateAssessment?: () => void;
  onResumeLesson: () => void;
  onNextConcept: () => void;
  onJumpConcept: (stepIndex: number) => void;
}

export function TeachingOrchestratorPanel({
  orchestration,
  audience,
  experienceLevel,
  loadingLesson,
  loadingInterrupt,
  loadingAssessment = false,
  errorMessage,
  gatewayMeta,
  onStartLesson,
  onInterruptQuestion,
  onGenerateAssessment,
  onResumeLesson,
  onNextConcept,
  onJumpConcept,
}: Props) {
  const [sourceType, setSourceType] = useState<'topic' | 'course' | 'document'>('topic');
  const [deepReasoning, setDeepReasoning] = useState(false);
  const [topicInput, setTopicInput] = useState(orchestration.topic || '');
  const [documentText, setDocumentText] = useState('');
  const [questionInput, setQuestionInput] = useState('');
  const [selectedOption, setSelectedOption] = useState<number | null>(null);
  const [listening, setListening] = useState(false);
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const currentStep = orchestration.steps[orchestration.currentStepIndex];
  const audienceMeta = AUDIENCE_CATALOG.find((a) => a.id === audience);

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setDocumentText(text.slice(0, 12000));
    if (!topicInput.trim()) {
      setTopicInput(file.name.replace(/\.[^.]+$/, ''));
    }
    setSourceType('document');
  }

  function handleVoiceQuestion() {
    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;

    if (!SpeechRec) {
      setVoiceNote('Voice recognition is unavailable in this browser; type your question below.');
      return;
    }

    try {
      const recognition = new SpeechRec() as {
        lang: string;
        interimResults: boolean;
        onresult: (evt: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
      };
      recognition.lang = 'en-US';
      recognition.interimResults = false;
      setListening(true);
      setVoiceNote('Listening for your spoken question...');

      recognition.onresult = (event) => {
        const transcript = event.results[0]?.[0]?.transcript || '';
        if (transcript) {
          setQuestionInput(transcript);
          setVoiceNote(`Captured: "${transcript}"`);
        }
      };
      recognition.onerror = () => {
        setListening(false);
        setVoiceNote('Could not capture audio. Check microphone permissions or type below.');
      };
      recognition.onend = () => {
        setListening(false);
      };
      recognition.start();
    } catch {
      setListening(false);
      setVoiceNote('Microphone capture could not start in this environment.');
    }
  }

  return (
    <div className="flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
      {/* Lesson Builder Header */}
      <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              AI Teaching Orchestrator
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {audienceMeta?.label || audience} · {experienceLevel}
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
            {orchestration.conceptProgress}% complete
          </span>
        </div>

        {/* Source Switcher */}
        <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 dark:bg-slate-950 rounded-lg">
          {(['topic', 'course', 'document'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setSourceType(mode)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors capitalize ${
                sourceType === mode
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-2xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {mode === 'document' ? 'Document' : mode === 'course' ? 'Course' : 'Topic'}
            </button>
          ))}
        </div>

        <div className="space-y-2">
          <label htmlFor="lesson-topic-input" className="sr-only">
            Lesson Topic or Course Title
          </label>
          <input
            id="lesson-topic-input"
            type="text"
            value={topicInput}
            onChange={(e) => setTopicInput(e.target.value)}
            placeholder={
              sourceType === 'course'
                ? 'e.g. Linear Algebra Foundations Course'
                : sourceType === 'document'
                  ? 'Document lesson title'
                  : 'Enter any topic (e.g. Bayes Theorem, Unit Economics)'
            }
            className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />

          {sourceType === 'document' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs text-slate-600 dark:text-slate-400">
                  Upload text/markdown notes or paste excerpt:
                </span>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
                >
                  <FileUp className="w-3.5 h-3.5" />
                  Upload File
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".txt,.md,.csv,.json"
                  onChange={handleFileUpload}
                  className="hidden"
                />
              </div>
              <textarea
                rows={3}
                value={documentText}
                onChange={(e) => setDocumentText(e.target.value)}
                placeholder="Paste study notes, lecture excerpt, or technical spec..."
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </div>
          )}

          <label className="flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer py-0.5">
            <span>Prioritize Deep Reasoning model (proofs & derivations)</span>
            <input
              type="checkbox"
              checked={deepReasoning}
              onChange={(e) => setDeepReasoning(e.target.checked)}
              className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
            />
          </label>

          <button
            type="button"
            disabled={loadingLesson || (!topicInput.trim() && !documentText.trim())}
            onClick={() => {
              setSelectedOption(null);
              onStartLesson({
                topic: topicInput.trim() || 'Uploaded Study Material',
                sourceType,
                documentText: sourceType === 'document' ? documentText : undefined,
                capability: deepReasoning ? 'reasoning' : undefined,
              });
            }}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 transition-colors cursor-pointer"
          >
            {loadingLesson ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Orchestrating Lesson & Board...
              </>
            ) : (
              <>
                <BookOpen className="w-4 h-4" />
                Teach on Live Whiteboard
              </>
            )}
          </button>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-800 dark:text-rose-200"
          >
            {errorMessage}
          </div>
        )}
      </div>

      {/* Active Interruption / Pause Banner */}
      {orchestration.status === 'paused_for_question' && orchestration.activeInterruption && (
        <div className="p-4 bg-amber-50 dark:bg-amber-950/30 border-b border-amber-200 dark:border-amber-900 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-900 dark:text-amber-200">
              <PauseCircle className="w-4 h-4" />
              Lesson Paused at Concept {(orchestration.pausedAtStepIndex ?? 0) + 1}
            </span>
            <button
              type="button"
              onClick={onResumeLesson}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700"
            >
              <PlayCircle className="w-3.5 h-3.5" />
              Resume Lesson
            </button>
          </div>
          <p className="text-xs font-medium text-slate-800 dark:text-slate-100">
            Question from {orchestration.activeInterruption.askedBy}: “{orchestration.activeInterruption.question}”
          </p>
          <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
            {orchestration.activeInterruption.answer}
          </p>
          <p className="text-xs font-medium text-emerald-800 dark:text-emerald-300">
            Check: {orchestration.activeInterruption.followUpCheck}
          </p>
        </div>
      )}

      {/* Concept Syllabus & Active Teaching Step */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {orchestration.steps.length === 0 ? (
          <div className="py-8 text-center space-y-2">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              No active AI lesson loaded yet
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Enter a topic, course title, or upload study notes above to generate a step-by-step whiteboard lesson.
            </p>
          </div>
        ) : (
          <>
            {/* Syllabus Step Selector */}
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                Lesson Roadmap
              </div>
              <div className="space-y-1">
                {orchestration.steps.map((step, idx) => {
                  const isCurrent = idx === orchestration.currentStepIndex;
                  const isCompleted =
                    orchestration.status === 'completed' || idx < orchestration.currentStepIndex;
                  return (
                    <button
                      key={step.index}
                      type="button"
                      onClick={() => {
                        setSelectedOption(null);
                        onJumpConcept(idx);
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-left text-xs transition-colors border ${
                        isCurrent
                          ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-800 text-emerald-950 dark:text-emerald-100 font-semibold'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <span className="truncate">{step.title}</span>
                      {isCompleted && !isCurrent && (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Active Concept Explanation */}
            {currentStep && (
              <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="flex items-start justify-between gap-2">
                  <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {currentStep.title}
                  </h4>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedOption(null);
                      onNextConcept();
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 shrink-0"
                  >
                    {orchestration.currentStepIndex >= orchestration.steps.length - 1
                      ? 'Finish'
                      : 'Next Concept'}
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                  {currentStep.explanation}
                </p>

                {currentStep.keyTakeaways.length > 0 && (
                  <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-400 list-disc pl-4">
                    {currentStep.keyTakeaways.map((point, idx) => (
                      <li key={idx}>{point}</li>
                    ))}
                  </ul>
                )}

                {/* Understanding Check */}
                {currentStep.understandingCheck && (
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                      <HelpCircle className="w-3.5 h-3.5 text-emerald-600" />
                      Understanding Check
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-300">
                      {currentStep.understandingCheck.question}
                    </p>
                    <div className="space-y-1.5">
                      {currentStep.understandingCheck.options.map((opt, oIdx) => {
                        const chosen = selectedOption === oIdx;
                        const isCorrect = oIdx === currentStep.understandingCheck?.correctIndex;
                        return (
                          <button
                            key={oIdx}
                            type="button"
                            onClick={() => setSelectedOption(oIdx)}
                            className={`w-full text-left px-2.5 py-1.5 rounded-md text-xs border transition-colors ${
                              chosen
                                ? isCorrect
                                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-500 text-emerald-900 dark:text-emerald-200 font-medium'
                                  : 'bg-rose-50 dark:bg-rose-950/40 border-rose-400 text-rose-900 dark:text-rose-200'
                                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-emerald-400'
                            }`}
                          >
                            {opt}
                          </button>
                        );
                      })}
                    </div>
                    {selectedOption !== null && (
                      <p className="text-xs text-slate-600 dark:text-slate-300 pt-1">
                        {selectedOption === currentStep.understandingCheck.correctIndex
                          ? 'Correct — '
                          : 'Clarification — '}
                        {currentStep.understandingCheck.explanation}
                      </p>
                    )}
                  </div>
                )}

                {orchestration.exercisePrompt && (
                  <div className="p-3 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/20 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-900 dark:text-emerald-300">
                        <Sparkles className="w-3.5 h-3.5" />
                        Practice Exercise
                      </div>
                      {onGenerateAssessment && (
                        <button
                          type="button"
                          disabled={loadingAssessment}
                          onClick={() => {
                            setSelectedOption(null);
                            onGenerateAssessment();
                          }}
                          className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline disabled:opacity-50 cursor-pointer"
                        >
                          {loadingAssessment ? 'Generating check...' : 'New Assessment Check'}
                        </button>
                      )}
                    </div>
                    <p className="text-xs text-emerald-950 dark:text-emerald-200">
                      {orchestration.exercisePrompt}
                    </p>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* Interrupt / Ask Question Bar (Text + Voice) */}
      <div className="p-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 space-y-2">
        {voiceNote && (
          <div className="text-[11px] text-slate-600 dark:text-slate-300">{voiceNote}</div>
        )}
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label="Ask voice question"
            title="Ask voice question"
            onClick={handleVoiceQuestion}
            className={`p-2 rounded-lg border transition-colors shrink-0 ${
              listening
                ? 'bg-rose-600 text-white border-rose-600'
                : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>
          <input
            type="text"
            aria-label="Ask the AI teacher a question"
            value={questionInput}
            onChange={(e) => setQuestionInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && questionInput.trim() && !loadingInterrupt) {
                const q = questionInput.trim();
                setQuestionInput('');
                onInterruptQuestion(q, deepReasoning ? 'reasoning' : 'tutoring');
              }
            }}
            placeholder="Interrupt with a question..."
            className="flex-1 min-w-0 px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
          <button
            type="button"
            aria-label="Send question"
            disabled={loadingInterrupt || !questionInput.trim()}
            onClick={() => {
              const q = questionInput.trim();
              setQuestionInput('');
              onInterruptQuestion(q, deepReasoning ? 'reasoning' : 'tutoring');
            }}
            className="p-2 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40 shrink-0"
          >
            {loadingInterrupt ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Send className="w-4 h-4" />
            )}
          </button>
        </div>
        {gatewayMeta && (
          <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
            Routed via {gatewayMeta.modelId} ({gatewayMeta.capability}) ·{' '}
            {gatewayMeta.totalTokens.toLocaleString()} tokens
            {gatewayMeta.fallbackUsed ? ' · fallback active' : ''}
          </div>
        )}
      </div>
    </div>
  );
}
