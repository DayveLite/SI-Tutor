export type AudienceSegment =
  | 'secondary_student'
  | 'university_student'
  | 'college_student'
  | 'teacher_educator'
  | 'working_professional'
  | 'developer_tech'
  | 'entrepreneur'
  | 'certification_candidate'
  | 'independent_learner'
  | 'lifelong_learner';

export type ExperienceLevel = 'beginner' | 'intermediate' | 'advanced' | 'expert';

export interface AudienceMeta {
  id: AudienceSegment;
  label: string;
  shortLabel: string;
  description: string;
  sampleGoals: string;
  recommendedSubjects: string[];
}

export const AUDIENCE_CATALOG: AudienceMeta[] = [
  {
    id: 'secondary_student',
    label: 'Secondary School Student',
    shortLabel: 'Secondary',
    description: 'Clear step-by-step foundations, visual diagrams, and exam readiness.',
    sampleGoals: 'Master algebra, physics problem solving, and biology diagrams for final exams.',
    recommendedSubjects: ['Mathematics', 'Physics', 'Chemistry', 'Biology', 'Literature'],
  },
  {
    id: 'university_student',
    label: 'University Student',
    shortLabel: 'University',
    description: 'Rigorous proofs, research synthesis, and seminar-level derivations.',
    sampleGoals: 'Derive multivariable calculus theorems and analyze macroeconomic models.',
    recommendedSubjects: ['Calculus & Linear Algebra', 'Computer Science', 'Economics', 'Organic Chemistry'],
  },
  {
    id: 'college_student',
    label: 'College Student',
    shortLabel: 'College',
    description: 'Applied coursework mastery, lab interpretation, and structured study drills.',
    sampleGoals: 'Build confidence in applied statistics and introductory engineering courses.',
    recommendedSubjects: ['Statistics', 'Accounting', 'Mechanics', 'Academic Writing'],
  },
  {
    id: 'teacher_educator',
    label: 'Teacher & Educator',
    shortLabel: 'Educator',
    description: 'Co-teach live cohorts, generate lesson whiteboards, and run comprehension polls.',
    sampleGoals: 'Orchestrate interactive group classes with shared diagrams and live checks.',
    recommendedSubjects: ['Curriculum Design', 'STEM Pedagogy', 'Classroom Facilitation', 'Assessment'],
  },
  {
    id: 'working_professional',
    label: 'Working Professional',
    shortLabel: 'Professional',
    description: 'Practical frameworks, executive analytics, and rapid domain upskilling.',
    sampleGoals: 'Interpret financial models, strategic frameworks, and operational KPIs.',
    recommendedSubjects: ['Financial Modeling', 'Product Strategy', 'Data Analytics', 'Leadership'],
  },
  {
    id: 'developer_tech',
    label: 'Developer & Tech Learner',
    shortLabel: 'Developer',
    description: 'System architecture diagrams, algorithms, and distributed systems walkthroughs.',
    sampleGoals: 'Design resilient distributed architectures and master graph algorithms.',
    recommendedSubjects: ['System Design', 'Algorithms', 'TypeScript & Backend', 'Cloud Architecture'],
  },
  {
    id: 'entrepreneur',
    label: 'Entrepreneur',
    shortLabel: 'Entrepreneur',
    description: 'Unit economics, market sizing, pricing architecture, and operational playbooks.',
    sampleGoals: 'Model SaaS unit economics, customer acquisition loops, and cash runway.',
    recommendedSubjects: ['Unit Economics', 'Go-To-Market', 'Pricing Strategy', 'Fundraising'],
  },
  {
    id: 'certification_candidate',
    label: 'Certification Candidate',
    shortLabel: 'Certification',
    description: 'Targeted blueprint coverage, timed drills, and misconception remediation.',
    sampleGoals: 'Pass cloud architecture, PMP, or CFA certification exams on the first attempt.',
    recommendedSubjects: ['Cloud Certifications', 'Project Management', 'Security+', 'Finance Credentials'],
  },
  {
    id: 'independent_learner',
    label: 'Independent Learner',
    shortLabel: 'Independent',
    description: 'Self-directed deep dives tailored to your curiosity and pace.',
    sampleGoals: 'Explore philosophy, astrophysics, or modern history from first principles.',
    recommendedSubjects: ['Astrophysics', 'Logic & Philosophy', 'World History', 'Cognitive Science'],
  },
  {
    id: 'lifelong_learner',
    label: 'Lifelong Learner',
    shortLabel: 'Lifelong',
    description: 'Accessible, jargon-free mastery of emerging disciplines and timeless ideas.',
    sampleGoals: 'Understand renewable energy grids, nutrition science, and civic economics.',
    recommendedSubjects: ['Climate & Energy', 'Behavioral Economics', 'Art History', 'AI Literacy'],
  },
];

export interface LearnerProfile {
  uid: string;
  displayName: string;
  audience: AudienceSegment;
  experienceLevel: ExperienceLevel;
  goals: string;
  subjects: string[];
  onboardingCompleted?: boolean;
}

export type WhiteboardTool =
  | 'select'
  | 'pen'
  | 'rect'
  | 'circle'
  | 'arrow'
  | 'text'
  | 'math'
  | 'highlight'
  | 'eraser';

export interface WhiteboardBaseElement {
  id: string;
  type: 'freehand' | 'rect' | 'circle' | 'arrow' | 'text' | 'math' | 'highlight' | 'graph';
  authorId: string;
  authorName: string;
  timestamp: number;
  version: number;
}

export interface FreehandElement extends WhiteboardBaseElement {
  type: 'freehand';
  points: number[];
  stroke: string;
  strokeWidth: number;
}

export interface RectElement extends WhiteboardBaseElement {
  type: 'rect';
  x: number;
  y: number;
  width: number;
  height: number;
  stroke: string;
  fill?: string;
  label?: string;
}

export interface CircleElement extends WhiteboardBaseElement {
  type: 'circle';
  x: number;
  y: number;
  radius: number;
  stroke: string;
  fill?: string;
  label?: string;
}

export interface ArrowElement extends WhiteboardBaseElement {
  type: 'arrow';
  points: number[];
  stroke: string;
  label?: string;
}

export interface TextElement extends WhiteboardBaseElement {
  type: 'text';
  x: number;
  y: number;
  text: string;
  fontSize: number;
  color: string;
  fontWeight?: 'normal' | 'bold';
}

export interface MathElement extends WhiteboardBaseElement {
  type: 'math';
  x: number;
  y: number;
  latex: string;
  label?: string;
  color: string;
}

export interface HighlightElement extends WhiteboardBaseElement {
  type: 'highlight';
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  label?: string;
}

export interface GraphSeries {
  label: string;
  color: string;
  points: Array<{ x: number; y: number }>;
}

export interface GraphElement extends WhiteboardBaseElement {
  type: 'graph';
  x: number;
  y: number;
  width: number;
  height: number;
  title: string;
  xLabel: string;
  yLabel: string;
  series: GraphSeries[];
}

export type WhiteboardElement =
  | FreehandElement
  | RectElement
  | CircleElement
  | ArrowElement
  | TextElement
  | MathElement
  | HighlightElement
  | GraphElement;

export type BoardOperation =
  | { kind: 'create'; element: WhiteboardElement; actorId: string; actorName: string; at: number }
  | { kind: 'update'; element: WhiteboardElement; actorId: string; actorName: string; at: number }
  | { kind: 'delete'; elementId: string; actorId: string; actorName: string; at: number }
  | { kind: 'clear'; actorId: string; actorName: string; at: number }
  | { kind: 'replace_all'; elements: WhiteboardElement[]; actorId: string; actorName: string; at: number };

export interface BoardReplayEntry {
  seq: number;
  op: BoardOperation;
}

export interface BoardSnapshot {
  id: string;
  title: string;
  elements: WhiteboardElement[];
  createdAt: string;
  authorName: string;
  notes?: string;
}

export interface UnderstandingCheck {
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

export interface TeachingStep {
  index: number;
  title: string;
  explanation: string;
  keyTakeaways: string[];
  boardElements: WhiteboardElement[];
  understandingCheck?: UnderstandingCheck;
}

export interface TeachingInterruption {
  id: string;
  question: string;
  askedBy: string;
  answer: string;
  clarificationBoardElements: WhiteboardElement[];
  followUpCheck: string;
  resolved: boolean;
  askedAt: string;
}

export interface TeachingOrchestrationState {
  lessonId: string;
  topic: string;
  audience: AudienceSegment;
  experienceLevel: ExperienceLevel;
  sourceType: 'topic' | 'course' | 'document';
  steps: TeachingStep[];
  currentStepIndex: number;
  pausedAtStepIndex: number | null;
  status: 'idle' | 'teaching' | 'paused_for_question' | 'checking_understanding' | 'completed';
  activeInterruption: TeachingInterruption | null;
  interruptionHistory: TeachingInterruption[];
  conceptProgress: number;
  exercisePrompt?: string;
}

export type ClassroomMode = 'personal' | 'classroom_small' | 'classroom_large';

export interface ClassroomParticipant {
  id: string;
  name: string;
  role: 'host' | 'participant' | 'ai_teacher';
  color: string;
  handRaised: boolean;
  canDraw: boolean;
  canChat: boolean;
  canSpeak: boolean;
  online: boolean;
  joinedAt: string;
  lastActiveAt: string;
  cursor?: { x: number; y: number };
}

export interface AttendanceRecord {
  participantId: string;
  name: string;
  role: 'host' | 'participant';
  joinedAt: string;
  lastSeenAt: string;
  status: 'present' | 'left';
}

export interface ClassroomPollOption {
  id: string;
  text: string;
  votes: number;
}

export interface ClassroomPoll {
  id: string;
  question: string;
  options: ClassroomPollOption[];
  voterIds: Record<string, string>;
  createdBy: string;
  isOpen: boolean;
  createdAt: string;
}

export interface ClassroomMessage {
  id: string;
  senderId: string;
  senderName: string;
  senderRole: 'host' | 'participant' | 'ai_teacher';
  text: string;
  type: 'chat' | 'question' | 'ai_answer' | 'ai_lesson' | 'system';
  timestamp: string;
}

export interface SharedMaterial {
  id: string;
  title: string;
  kind: 'document' | 'note' | 'exercise';
  content: string;
  uploadedBy: string;
  createdAt: string;
}

export interface ClassroomRoom {
  id: string;
  inviteCode: string;
  title: string;
  topic: string;
  mode: ClassroomMode;
  isPublic?: boolean;
  maxParticipants: number;
  hostId: string;
  hostName: string;
  participants: ClassroomParticipant[];
  attendanceLog: AttendanceRecord[];
  elements: WhiteboardElement[];
  replayLog: BoardReplayEntry[];
  snapshots: BoardSnapshot[];
  messages: ClassroomMessage[];
  polls: ClassroomPoll[];
  materials: SharedMaterial[];
  orchestration: TeachingOrchestrationState;
  sessionSummary: string;
  createdAt: string;
  updatedAt: string;
}

export interface PublicRoomSummary {
  id: string;
  title: string;
  topic: string;
  mode: ClassroomMode;
  isPublic: boolean;
  maxParticipants: number;
  hostName: string;
  onlineCount: number;
  elementsCount: number;
  conceptProgress: number;
  updatedAt: string;
}

export type PlanId = 'free' | 'pro_monthly' | 'pro_annual';

export interface PlanConfig {
  id: PlanId;
  name: string;
  audienceLabel: string;
  priceNgn: number;
  priceDisplay: string;
  interval: 'free' | 'monthly' | 'annual';
  maxParticipantsPerRoom: number;
  monthlyAiLessons: number; // -1 means unlimited
  monthlyAiTokenLimit: number; // -1 means unlimited
  allowPdfExport: boolean;
  allowLargeClassrooms: boolean;
  allowReplay: boolean;
  paystackPlanCodeEnv?: string;
  features: string[];
}

export interface SubscriptionRecord {
  userId: string;
  email: string;
  planId: PlanId;
  status: 'active' | 'past_due' | 'canceled' | 'expired';
  paystackCustomerCode?: string;
  paystackSubscriptionCode?: string;
  currentPeriodEnd: string;
  lastPaymentRef?: string;
  failedAttempts: number;
  updatedAt: string;
}

export interface PaymentTransaction {
  reference: string;
  userId: string;
  email: string;
  planId: PlanId;
  amountKobo: number;
  currency: string;
  status: 'initialized' | 'success' | 'failed' | 'abandoned';
  channel?: string;
  paidAt?: string;
  createdAt: string;
}

export interface AcademyModule {
  id: string;
  title: string;
  durationMinutes: number;
  objective: string;
  starterTopic: string;
}

export interface AcademyPath {
  id: string;
  title: string;
  category: string;
  audiences: AudienceSegment[];
  level: ExperienceLevel;
  description: string;
  imageUrl?: string;
  modules: AcademyModule[];
}

export type AiCapability =
  | 'tutoring'
  | 'reasoning'
  | 'document_understanding'
  | 'course_generation'
  | 'assessments';

export type AiModality = 'text' | 'image' | 'audio' | 'tools' | 'structured_output';

export interface OpenRouterModelCapabilities {
  text: boolean;
  image: boolean;
  audio: boolean;
  tools: boolean;
  structuredOutput: boolean;
  reasoning: boolean;
}

export interface OpenRouterModelSpec {
  id: string;
  label: string;
  provider: string;
  capabilities: OpenRouterModelCapabilities;
  contextWindow: number;
  promptCostPer1M: number;
  completionCostPer1M: number;
  recommendedFor: AiCapability[];
  enabled: boolean;
}

export interface CapabilityModelAssignment {
  capability: AiCapability;
  label: string;
  description: string;
  primaryModelId: string;
  fallbackModelIds: string[];
  requireStructuredOutput: boolean;
  requireVision: boolean;
  temperature: number;
  maxTokens: number;
  updatedAt: string;
}

export interface AiUsageRecord {
  id: string;
  userId: string;
  planId: PlanId;
  capability: AiCapability;
  modelId: string;
  provider: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  latencyMs: number;
  status: 'success' | 'fallback_success' | 'error';
  fallbackUsed: boolean;
  errorCode?: string;
  createdAt: string;
}

export interface AiUsageSummary {
  totalRequests: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  totalTokens: number;
  totalEstimatedCostUsd: number;
  byModel: Array<{
    modelId: string;
    provider: string;
    requests: number;
    totalTokens: number;
    estimatedCostUsd: number;
  }>;
  byCapability: Array<{
    capability: AiCapability;
    requests: number;
    totalTokens: number;
    estimatedCostUsd: number;
  }>;
  userMonthlyTokensUsed: number;
  userMonthlyTokenLimit: number;
  userMonthlyLessonsUsed: number;
  userMonthlyLessonLimit: number;
}

