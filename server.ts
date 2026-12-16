import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import { createServer as createViteServer } from 'vite';
import type {
  AiCapability,
  AiUsageRecord,
  AudienceSegment,
  BoardOperation,
  CapabilityModelAssignment,
  ClassroomMode,
  ClassroomParticipant,
  ClassroomRoom,
  ExperienceLevel,
  OpenRouterModelSpec,
  PaymentTransaction,
  PlanConfig,
  PlanId,
  SubscriptionRecord,
  TeachingStep,
  WhiteboardElement,
} from './src/shared/types';
import {
  advanceConcept,
  createOrchestrationSession,
  jumpToConcept,
  pauseForInterruption,
  resolveInterruptionAndResume,
  triggerUnderstandingCheck,
} from './src/utils/orchestrator';
import { applyBoardOperation } from './src/utils/whiteboard';
import {
  applyPaystackWebhookEvent,
  DEFAULT_PLANS,
  evaluateEntitlement,
  getPlanConfig,
  resolveEffectivePlanId,
  verifyPaystackWebhookSignature,
  type PaystackWebhookPayload,
} from './src/utils/paystack';
import {
  DEFAULT_CAPABILITY_ROUTES,
  DEFAULT_MODEL_REGISTRY,
  summarizeAiUsage,
} from './src/utils/aiGateway';
import {
  AiGatewayError,
  createAiOrchestrator,
  getOpenRouterBaseUrl,
} from './server/aiOrchestrator';

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.join(DATA_DIR, 'si-tutor-store.json');

interface ServerStore {
  rooms: Record<string, ClassroomRoom>;
  subscriptions: Record<string, SubscriptionRecord>;
  transactions: PaymentTransaction[];
  monthlyLessonCounts: Record<string, number>;
  aiRegistry: OpenRouterModelSpec[];
  aiCapabilityRoutes: Record<AiCapability, CapabilityModelAssignment>;
  aiUsageLogs: AiUsageRecord[];
}

const PARTICIPANT_COLORS = [
  '#059669',
  '#0284c7',
  '#d97706',
  '#7c3aed',
  '#db2777',
  '#0d9488',
  '#2563eb',
];

function getConfigurablePlanOverrides(): Partial<Record<PlanId, Partial<PlanConfig>>> {
  const overrides: Partial<Record<PlanId, Partial<PlanConfig>>> = {};
  const monthlyPrice = Number(process.env.PAYSTACK_PRICE_PRO_MONTHLY);
  const annualPrice = Number(process.env.PAYSTACK_PRICE_PRO_ANNUAL);
  const freeMax = Number(process.env.PAYSTACK_FREE_MAX_PARTICIPANTS);
  const proMax = Number(process.env.PAYSTACK_PRO_MAX_PARTICIPANTS);

  if (Number.isFinite(freeMax) && freeMax > 0) {
    overrides.free = { maxParticipantsPerRoom: freeMax };
  }
  if ((Number.isFinite(monthlyPrice) && monthlyPrice > 0) || (Number.isFinite(proMax) && proMax > 0)) {
    overrides.pro_monthly = {
      ...(Number.isFinite(monthlyPrice) && monthlyPrice > 0
        ? { priceNgn: monthlyPrice, priceDisplay: `₦${monthlyPrice.toLocaleString()} / mo` }
        : {}),
      ...(Number.isFinite(proMax) && proMax > 0 ? { maxParticipantsPerRoom: proMax } : {}),
    };
  }
  if (Number.isFinite(annualPrice) && annualPrice > 0) {
    overrides.pro_annual = {
      priceNgn: annualPrice,
      priceDisplay: `₦${annualPrice.toLocaleString()} / yr`,
    };
  }
  return overrides;
}

function seedInitialRooms(): Record<string, ClassroomRoom> {
  const now = new Date().toISOString();
  const calcBoard: WhiteboardElement[] = [
    {
      id: 'seed_calc_title',
      type: 'text',
      x: 40,
      y: 28,
      text: 'Instantaneous Rate of Change & Tangent Geometry',
      fontSize: 20,
      fontWeight: 'bold',
      color: '#064e3b',
      authorId: 'ai_teacher',
      authorName: 'SI-Tutor AI',
      timestamp: 1700000001000,
      version: 1,
    },
    {
      id: 'seed_calc_math',
      type: 'math',
      x: 40,
      y: 72,
      latex: "f'(x) = \\lim_{h \\to 0} \\frac{f(x + h) - f(x)}{h}",
      label: 'Limit definition of derivative',
      color: '#047857',
      authorId: 'ai_teacher',
      authorName: 'SI-Tutor AI',
      timestamp: 1700000001001,
      version: 1,
    },
    {
      id: 'seed_calc_graph',
      type: 'graph',
      x: 40,
      y: 155,
      width: 440,
      height: 280,
      title: 'f(x) = x² and Tangent Line at x = 2',
      xLabel: 'x',
      yLabel: 'y',
      series: [
        {
          label: 'f(x) = x²',
          color: '#059669',
          points: [
            { x: 0, y: 0 },
            { x: 1, y: 1 },
            { x: 2, y: 4 },
            { x: 3, y: 9 },
            { x: 4, y: 16 },
          ],
        },
        {
          label: 'Tangent y = 4x - 4',
          color: '#0284c7',
          points: [
            { x: 1, y: 0 },
            { x: 2, y: 4 },
            { x: 3, y: 8 },
            { x: 4, y: 12 },
          ],
        },
      ],
      authorId: 'ai_teacher',
      authorName: 'SI-Tutor AI',
      timestamp: 1700000001002,
      version: 1,
    },
    {
      id: 'seed_calc_highlight',
      type: 'highlight',
      x: 520,
      y: 165,
      width: 340,
      height: 110,
      color: '#10b981',
      label: 'Key Insight: As h → 0, the secant slope converges to the exact tangent slope 2x.',
      authorId: 'ai_teacher',
      authorName: 'SI-Tutor AI',
      timestamp: 1700000001003,
      version: 1,
    },
  ];

  const calcSteps: TeachingStep[] = [
    {
      index: 0,
      title: '1. From Secant Slope to Tangent Slope',
      explanation:
        'A secant line connects two distinct points (x, f(x)) and (x+h, f(x+h)) on a curve. Shrinking the horizontal step h brings the second point arbitrarily close to the first.',
      keyTakeaways: [
        'Average rate of change uses Δy / Δx over a finite interval h',
        'Shrinking h → 0 transforms the secant into the tangent line',
      ],
      boardElements: calcBoard,
      understandingCheck: {
        question: 'What happens geometrically as h approaches 0 in the difference quotient?',
        options: [
          'The secant line becomes parallel to the x-axis',
          'The secant line converges to the tangent line at x',
          'The function becomes linear everywhere',
        ],
        correctIndex: 1,
        explanation: 'As the two intersection points merge at x, the secant line approaches the tangent line.',
      },
    },
    {
      index: 1,
      title: '2. Evaluating the Limit Algebraically',
      explanation:
        'For f(x) = x², expanding (x+h)² gives x² + 2xh + h². Subtracting x² and dividing by h leaves 2x + h, which evaluates cleanly to 2x as h → 0.',
      keyTakeaways: [
        'Cancel h from numerator and denominator before substituting h = 0',
        'At x = 2, the instantaneous slope is 2(2) = 4',
      ],
      boardElements: [
        ...calcBoard,
        {
          id: 'seed_calc_step2_box',
          type: 'rect',
          x: 520,
          y: 300,
          width: 340,
          height: 115,
          stroke: '#059669',
          fill: '#ecfdf5',
          label: '((x+h)² - x²) / h = (2xh + h²) / h = 2x + h → 2x',
          authorId: 'ai_teacher',
          authorName: 'SI-Tutor AI',
          timestamp: 1700000002000,
          version: 1,
        },
      ],
      understandingCheck: {
        question: 'What is the instantaneous slope of f(x) = x² at x = 3?',
        options: ['3', '6', '9'],
        correctIndex: 1,
        explanation: 'Using f\'(x) = 2x, substituting x = 3 yields 2 × 3 = 6.',
      },
    },
  ];

  const systemsBoard: WhiteboardElement[] = [
    {
      id: 'seed_sys_title',
      type: 'text',
      x: 40,
      y: 28,
      text: 'Event-Driven WebSocket Sync & Conflict Resolution',
      fontSize: 20,
      fontWeight: 'bold',
      color: '#064e3b',
      authorId: 'ai_teacher',
      authorName: 'SI-Tutor AI',
      timestamp: 1700000003000,
      version: 1,
    },
    {
      id: 'seed_sys_client_a',
      type: 'rect',
      x: 48,
      y: 110,
      width: 190,
      height: 82,
      stroke: '#059669',
      fill: '#ecfdf5',
      label: 'Client A (Optimistic UI)',
      authorId: 'ai_teacher',
      authorName: 'SI-Tutor AI',
      timestamp: 1700000003001,
      version: 1,
    },
    {
      id: 'seed_sys_server',
      type: 'rect',
      x: 340,
      y: 110,
      width: 220,
      height: 82,
      stroke: '#0284c7',
      fill: '#f0f9ff',
      label: 'Authoritative WS Server (LWW)',
      authorId: 'ai_teacher',
      authorName: 'SI-Tutor AI',
      timestamp: 1700000003002,
      version: 1,
    },
    {
      id: 'seed_sys_client_b',
      type: 'rect',
      x: 660,
      y: 110,
      width: 190,
      height: 82,
      stroke: '#059669',
      fill: '#ecfdf5',
      label: 'Client B (Synced Canvas)',
      authorId: 'ai_teacher',
      authorName: 'SI-Tutor AI',
      timestamp: 1700000003003,
      version: 1,
    },
    {
      id: 'seed_sys_arrow_1',
      type: 'arrow',
      points: [238, 151, 340, 151],
      stroke: '#0f172a',
      label: 'board:op (v2)',
      authorId: 'ai_teacher',
      authorName: 'SI-Tutor AI',
      timestamp: 1700000003004,
      version: 1,
    },
    {
      id: 'seed_sys_arrow_2',
      type: 'arrow',
      points: [560, 151, 660, 151],
      stroke: '#0f172a',
      label: 'broadcast delta',
      authorId: 'ai_teacher',
      authorName: 'SI-Tutor AI',
      timestamp: 1700000003005,
      version: 1,
    },
  ];

  return {
    room_calculus_101: {
      id: 'room_calculus_101',
      inviteCode: 'CALC-101',
      title: 'Calculus Seminar: Tangent Slopes & Limits',
      topic: 'Derivatives and Instantaneous Rate of Change',
      mode: 'classroom_small',
      maxParticipants: 15,
      hostId: 'host_seed_1',
      hostName: 'Dr. Amara Okafor',
      participants: [
        {
          id: 'ai_teacher',
          name: 'SI-Tutor AI Teacher',
          role: 'ai_teacher',
          color: '#059669',
          handRaised: false,
          canDraw: true,
          canChat: true,
          canSpeak: true,
          online: true,
          joinedAt: now,
          lastActiveAt: now,
        },
        {
          id: 'host_seed_1',
          name: 'Dr. Amara Okafor',
          role: 'host',
          color: '#0284c7',
          handRaised: false,
          canDraw: true,
          canChat: true,
          canSpeak: true,
          online: true,
          joinedAt: now,
          lastActiveAt: now,
        },
      ],
      attendanceLog: [
        {
          participantId: 'host_seed_1',
          name: 'Dr. Amara Okafor',
          role: 'host',
          joinedAt: now,
          lastSeenAt: now,
          status: 'present',
        },
      ],
      elements: calcBoard,
      replayLog: calcBoard.map((el, idx) => ({
        seq: idx,
        op: { kind: 'create', element: el, actorId: 'ai_teacher', actorName: 'SI-Tutor AI', at: el.timestamp },
      })),
      snapshots: [
        {
          id: 'snap_calc_intro',
          title: 'Secant vs Tangent Setup',
          elements: calcBoard,
          createdAt: now,
          authorName: 'SI-Tutor AI',
          notes: 'Initial plotted curve and limit definition.',
        },
      ],
      messages: [
        {
          id: 'msg_seed_1',
          senderId: 'ai_teacher',
          senderName: 'SI-Tutor AI Teacher',
          senderRole: 'ai_teacher',
          text: 'Welcome to the Calculus Seminar. We are starting with Concept 1: how a secant slope converges to a tangent slope as h approaches zero.',
          type: 'ai_lesson',
          timestamp: now,
        },
      ],
      polls: [
        {
          id: 'poll_seed_1',
          question: 'Which quantity does f\'(2) represent on the plotted parabola?',
          options: [
            { id: 'opt_a', text: 'The height of the curve at x = 2', votes: 1 },
            { id: 'opt_b', text: 'The slope of the tangent line at x = 2', votes: 4 },
            { id: 'opt_c', text: 'The area under the curve from 0 to 2', votes: 0 },
          ],
          voterIds: {},
          createdBy: 'Dr. Amara Okafor',
          isOpen: true,
          createdAt: now,
        },
      ],
      materials: [
        {
          id: 'mat_seed_1',
          title: 'Derivative Limit Worksheet',
          kind: 'exercise',
          content: 'Compute f\'(x) from first principles for f(x) = 3x² - 2x and verify at x = 1.',
          uploadedBy: 'Dr. Amara Okafor',
          createdAt: now,
        },
      ],
      orchestration: createOrchestrationSession({
        lessonId: 'les_seed_calc',
        topic: 'Derivatives and Instantaneous Rate of Change',
        audience: 'university_student',
        experienceLevel: 'intermediate',
        sourceType: 'topic',
        steps: calcSteps,
        exercisePrompt: 'Use the limit definition to compute f\'(x) for f(x) = x³.',
      }),
      sessionSummary: 'Active seminar introducing secant-to-tangent limits and algebraic evaluation.',
      createdAt: now,
      updatedAt: now,
    },
    room_systems_lab: {
      id: 'room_systems_lab',
      inviteCode: 'SYS-204',
      title: 'Distributed Systems: Real-Time Collaboration Lab',
      topic: 'WebSockets, Idempotency & Conflict Resolution',
      mode: 'classroom_small',
      maxParticipants: 25,
      hostId: 'host_seed_2',
      hostName: 'Tunde Adeyemi',
      participants: [
        {
          id: 'ai_teacher',
          name: 'SI-Tutor AI Teacher',
          role: 'ai_teacher',
          color: '#059669',
          handRaised: false,
          canDraw: true,
          canChat: true,
          canSpeak: true,
          online: true,
          joinedAt: now,
          lastActiveAt: now,
        },
      ],
      attendanceLog: [],
      elements: systemsBoard,
      replayLog: systemsBoard.map((el, idx) => ({
        seq: idx,
        op: { kind: 'create', element: el, actorId: 'ai_teacher', actorName: 'SI-Tutor AI', at: el.timestamp },
      })),
      snapshots: [],
      messages: [
        {
          id: 'msg_sys_1',
          senderId: 'ai_teacher',
          senderName: 'SI-Tutor AI Teacher',
          senderRole: 'ai_teacher',
          text: 'Session ready. Ask any question about WebSocket fanout, optimistic updates, or monotonic version conflict resolution.',
          type: 'ai_lesson',
          timestamp: now,
        },
      ],
      polls: [],
      materials: [
        {
          id: 'mat_sys_1',
          title: 'Architecture Checklist',
          kind: 'note',
          content: '1. Server as source of truth. 2. Idempotent create ops by UUID. 3. Last-write-wins via version + timestamp.',
          uploadedBy: 'Tunde Adeyemi',
          createdAt: now,
        },
      ],
      orchestration: createOrchestrationSession({
        lessonId: 'les_seed_sys',
        topic: 'WebSockets, Idempotency & Conflict Resolution',
        audience: 'developer_tech',
        experienceLevel: 'advanced',
        sourceType: 'course',
        steps: [
          {
            index: 0,
            title: '1. Server-Authoritative Event Loop',
            explanation:
              'Every mutation flows from client to server, where permissions and conflict versions are validated before broadcasting minimal deltas to room subscribers.',
            keyTakeaways: [
              'Never trust client clocks alone; assign server-authoritative ordering',
              'Idempotent create handlers prevent duplicate objects on reconnect',
            ],
            boardElements: systemsBoard,
          },
        ],
        exercisePrompt: 'Trace what happens when Client A and Client B edit the same rectangle offline.',
      }),
      sessionSummary: 'Engineering workshop covering real-time collaborative whiteboard transport.',
      createdAt: now,
      updatedAt: now,
    },
  };
}

function cloneDefaultRegistry(): OpenRouterModelSpec[] {
  return DEFAULT_MODEL_REGISTRY.map((m) => ({
    ...m,
    capabilities: { ...m.capabilities },
    recommendedFor: [...m.recommendedFor],
  }));
}

function cloneDefaultRoutes(): Record<AiCapability, CapabilityModelAssignment> {
  return {
    tutoring: { ...DEFAULT_CAPABILITY_ROUTES.tutoring, fallbackModelIds: [...DEFAULT_CAPABILITY_ROUTES.tutoring.fallbackModelIds] },
    reasoning: { ...DEFAULT_CAPABILITY_ROUTES.reasoning, fallbackModelIds: [...DEFAULT_CAPABILITY_ROUTES.reasoning.fallbackModelIds] },
    document_understanding: { ...DEFAULT_CAPABILITY_ROUTES.document_understanding, fallbackModelIds: [...DEFAULT_CAPABILITY_ROUTES.document_understanding.fallbackModelIds] },
    course_generation: { ...DEFAULT_CAPABILITY_ROUTES.course_generation, fallbackModelIds: [...DEFAULT_CAPABILITY_ROUTES.course_generation.fallbackModelIds] },
    assessments: { ...DEFAULT_CAPABILITY_ROUTES.assessments, fallbackModelIds: [...DEFAULT_CAPABILITY_ROUTES.assessments.fallbackModelIds] },
  };
}

function loadStore(): ServerStore {
  try {
    if (fs.existsSync(STORE_PATH)) {
      const raw = fs.readFileSync(STORE_PATH, 'utf8');
      const parsed = JSON.parse(raw) as Partial<ServerStore>;
      return {
        rooms: parsed.rooms && Object.keys(parsed.rooms).length > 0 ? parsed.rooms : seedInitialRooms(),
        subscriptions: parsed.subscriptions || {},
        transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
        monthlyLessonCounts: parsed.monthlyLessonCounts || {},
        aiRegistry:
          Array.isArray(parsed.aiRegistry) && parsed.aiRegistry.length > 0
            ? parsed.aiRegistry
            : cloneDefaultRegistry(),
        aiCapabilityRoutes:
          parsed.aiCapabilityRoutes && parsed.aiCapabilityRoutes.tutoring
            ? { ...cloneDefaultRoutes(), ...parsed.aiCapabilityRoutes }
            : cloneDefaultRoutes(),
        aiUsageLogs: Array.isArray(parsed.aiUsageLogs) ? parsed.aiUsageLogs : [],
      };
    }
  } catch (err) {
    console.error('Failed to read store, initializing fresh store:', err);
  }
  return {
    rooms: seedInitialRooms(),
    subscriptions: {},
    transactions: [],
    monthlyLessonCounts: {},
    aiRegistry: cloneDefaultRegistry(),
    aiCapabilityRoutes: cloneDefaultRoutes(),
    aiUsageLogs: [],
  };
}

const store: ServerStore = loadStore();

function getUserMonthlyTokensUsed(userId: string): number {
  const monthPrefix = new Date().toISOString().slice(0, 7);
  let total = 0;
  for (const log of store.aiUsageLogs) {
    if (log.userId === userId && log.createdAt.startsWith(monthPrefix)) {
      total += log.totalTokens;
    }
  }
  return total;
}

const aiOrchestrator = createAiOrchestrator({
  getConfig: () => ({
    models: store.aiRegistry,
    capabilityRoutes: store.aiCapabilityRoutes,
  }),
  getSubscription: (userId) => store.subscriptions[userId],
  getMonthlyTokensUsed: getUserMonthlyTokensUsed,
  getMonthlyLessonsUsed: (userId) => store.monthlyLessonCounts[userId] || 0,
  getPlanOverrides: getConfigurablePlanOverrides,
  recordUsage: (entry) => {
    store.aiUsageLogs.unshift(entry);
    if (store.aiUsageLogs.length > 500) {
      store.aiUsageLogs = store.aiUsageLogs.slice(0, 500);
    }
    schedulePersist();
  },
});

let persistTimer: NodeJS.Timeout | null = null;

function schedulePersist() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2), 'utf8');
    } catch (err) {
      console.error('Failed to persist store:', err);
    }
  }, 400);
}

function persistImmediately() {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2), 'utf8');
  } catch (err) {
    console.error('Failed to persist store immediately:', err);
  }
}

interface AiGeneratedElement {
  type: 'rect' | 'circle' | 'arrow' | 'text' | 'math' | 'highlight' | 'graph';
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  radius?: number;
  points?: number[];
  stroke?: string;
  fill?: string;
  color?: string;
  text?: string;
  fontSize?: number;
  latex?: string;
  label?: string;
  title?: string;
  xLabel?: string;
  yLabel?: string;
  series?: Array<{
    label: string;
    color: string;
    points: Array<{ x: number; y: number }>;
  }>;
}

function normalizeAiBoardElements(
  rawElements: AiGeneratedElement[] | undefined,
  stepPrefix: string
): WhiteboardElement[] {
  if (!Array.isArray(rawElements)) return [];
  const now = Date.now();
  return rawElements.slice(0, 12).map((item, idx): WhiteboardElement => {
    const base = {
      id: `${stepPrefix}_el_${idx}_${crypto.randomBytes(3).toString('hex')}`,
      authorId: 'ai_teacher',
      authorName: 'SI-Tutor AI',
      timestamp: now + idx,
      version: 1,
    };

    switch (item.type) {
      case 'rect':
        return {
          ...base,
          type: 'rect',
          x: Number(item.x) || 60,
          y: Number(item.y) || 120,
          width: Math.max(80, Math.min(420, Number(item.width) || 200)),
          height: Math.max(50, Math.min(260, Number(item.height) || 90)),
          stroke: item.stroke || '#059669',
          fill: item.fill || '#ecfdf5',
          label: item.label || item.text || '',
        };
      case 'circle':
        return {
          ...base,
          type: 'circle',
          x: Number(item.x) || 220,
          y: Number(item.y) || 220,
          radius: Math.max(24, Math.min(120, Number(item.radius) || 48)),
          stroke: item.stroke || '#0284c7',
          fill: item.fill || '#f0f9ff',
          label: item.label || item.text || '',
        };
      case 'arrow':
        return {
          ...base,
          type: 'arrow',
          points:
            Array.isArray(item.points) && item.points.length >= 4
              ? item.points.slice(0, 4).map(Number)
              : [180, 180, 340, 180],
          stroke: item.stroke || '#0f172a',
          label: item.label || '',
        };
      case 'math':
        return {
          ...base,
          type: 'math',
          x: Number(item.x) || 48,
          y: Number(item.y) || 72,
          latex: item.latex || item.text || 'E = mc^2',
          label: item.label || '',
          color: item.color || '#065f46',
        };
      case 'highlight':
        return {
          ...base,
          type: 'highlight',
          x: Number(item.x) || 480,
          y: Number(item.y) || 120,
          width: Math.max(140, Math.min(420, Number(item.width) || 320)),
          height: Math.max(60, Math.min(220, Number(item.height) || 100)),
          color: item.color || '#10b981',
          label: item.label || item.text || 'Key concept',
        };
      case 'graph':
        return {
          ...base,
          type: 'graph',
          x: Number(item.x) || 48,
          y: Number(item.y) || 160,
          width: Math.max(260, Math.min(500, Number(item.width) || 420)),
          height: Math.max(180, Math.min(340, Number(item.height) || 260)),
          title: item.title || 'Concept Plot',
          xLabel: item.xLabel || 'x',
          yLabel: item.yLabel || 'y',
          series:
            Array.isArray(item.series) && item.series.length > 0
              ? item.series.map((s, sIdx) => ({
                  label: s.label || `Series ${sIdx + 1}`,
                  color: s.color || (sIdx === 0 ? '#059669' : '#0284c7'),
                  points: Array.isArray(s.points)
                    ? s.points.map((p) => ({ x: Number(p.x) || 0, y: Number(p.y) || 0 }))
                    : [],
                }))
              : [
                  {
                    label: 'y = f(x)',
                    color: '#059669',
                    points: [
                      { x: 0, y: 0 },
                      { x: 1, y: 2 },
                      { x: 2, y: 4 },
                      { x: 3, y: 6 },
                    ],
                  },
                ],
        };
      case 'text':
      default:
        return {
          ...base,
          type: 'text',
          x: Number(item.x) || 48,
          y: Number(item.y) || 32,
          text: item.text || item.label || 'Lesson Note',
          fontSize: Math.max(13, Math.min(26, Number(item.fontSize) || 18)),
          color: item.color || '#064e3b',
          fontWeight: idx === 0 ? 'bold' : 'normal',
        };
    }
  });
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // Paystack webhook MUST receive raw unparsed JSON body for HMAC-SHA512 verification
  app.post('/api/paystack/webhook', express.raw({ type: 'application/json' }), (req, res) => {
    const signature = req.header('x-paystack-signature');
    const webhookSecret = process.env.PAYSTACK_WEBHOOK_SECRET || process.env.PAYSTACK_SECRET_KEY;
    if (!webhookSecret) {
      return res.status(503).json({ error: 'PAYSTACK_WEBHOOK_SECRET is not configured on the server.' });
    }
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body || {}));
    if (!verifyPaystackWebhookSignature(rawBody, signature, webhookSecret)) {
      return res.status(401).json({ error: 'Invalid Paystack webhook signature.' });
    }

    try {
      const payload = JSON.parse(rawBody.toString('utf8')) as PaystackWebhookPayload;
      const userId = payload.data?.metadata?.userId || '';
      const existingSub = userId ? store.subscriptions[userId] || null : null;
      const result = applyPaystackWebhookEvent({
        subscription: existingSub,
        transactions: store.transactions,
        payload,
      });
      if (result.subscription && result.subscription.userId) {
        store.subscriptions[result.subscription.userId] = result.subscription;
      }
      store.transactions = result.transactions.slice(0, 250);
      persistImmediately();
      return res.status(200).json({ received: true });
    } catch (err) {
      console.error('Webhook processing error:', err);
      return res.status(400).json({ error: 'Malformed webhook payload.' });
    }
  });

  app.use(express.json({ limit: '4mb' }));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  // Track active sockets per room
  const roomSockets = new Map<string, Set<{ ws: WebSocket; participantId: string }>>();

  function broadcastToRoom(roomId: string, payload: unknown, excludeParticipantId?: string) {
    const clients = roomSockets.get(roomId);
    if (!clients) return;
    const message = JSON.stringify(payload);
    for (const client of clients) {
      if (excludeParticipantId && client.participantId === excludeParticipantId) continue;
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(message);
      }
    }
  }

  wss.on('connection', (ws, req) => {
    const reqUrl = new URL(req.url || '/ws', `http://${req.headers.host || 'localhost'}`);
    const roomId = reqUrl.searchParams.get('roomId') || '';
    const participantId = (reqUrl.searchParams.get('participantId') || `guest_${crypto.randomBytes(4).toString('hex')}`).slice(0, 64);
    const participantName = (reqUrl.searchParams.get('name') || 'Learner').slice(0, 64);
    const requestedRole = reqUrl.searchParams.get('role') === 'host' ? 'host' : 'participant';

    const room = store.rooms[roomId];
    if (!room) {
      ws.send(JSON.stringify({ type: 'error', error: 'Classroom session not found.' }));
      ws.close();
      return;
    }

    const humanCount = room.participants.filter((p) => p.role !== 'ai_teacher' && p.online && p.id !== participantId).length;
    if (humanCount >= room.maxParticipants) {
      ws.send(
        JSON.stringify({
          type: 'error',
          error: `Classroom is at maximum capacity (${room.maxParticipants} participants).`,
        })
      );
      ws.close();
      return;
    }

    const nowIso = new Date().toISOString();
    const existingParticipant = room.participants.find((p) => p.id === participantId);
    if (existingParticipant) {
      existingParticipant.online = true;
      existingParticipant.name = participantName || existingParticipant.name;
      existingParticipant.lastActiveAt = nowIso;
    } else {
      const assignedRole = room.hostId === participantId || requestedRole === 'host' ? 'host' : 'participant';
      const newParticipant: ClassroomParticipant = {
        id: participantId,
        name: participantName,
        role: assignedRole,
        color: PARTICIPANT_COLORS[room.participants.length % PARTICIPANT_COLORS.length],
        handRaised: false,
        canDraw: true,
        canChat: true,
        canSpeak: true,
        online: true,
        joinedAt: nowIso,
        lastActiveAt: nowIso,
      };
      room.participants.push(newParticipant);
      if (!room.attendanceLog.some((a) => a.participantId === participantId)) {
        room.attendanceLog.push({
          participantId,
          name: participantName,
          role: assignedRole,
          joinedAt: nowIso,
          lastSeenAt: nowIso,
          status: 'present',
        });
      }
    }

    const att = room.attendanceLog.find((a) => a.participantId === participantId);
    if (att) {
      att.status = 'present';
      att.lastSeenAt = nowIso;
    }
    room.updatedAt = nowIso;
    schedulePersist();

    if (!roomSockets.has(roomId)) {
      roomSockets.set(roomId, new Set());
    }
    const clientEntry = { ws, participantId };
    roomSockets.get(roomId)!.add(clientEntry);

    ws.send(JSON.stringify({ type: 'room:init', room }));
    broadcastToRoom(roomId, { type: 'participants:updated', participants: room.participants, attendanceLog: room.attendanceLog }, participantId);

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as { type: string; [key: string]: unknown };
        const currentRoom = store.rooms[roomId];
        if (!currentRoom) return;
        const actor = currentRoom.participants.find((p) => p.id === participantId);
        if (!actor) return;
        const tsIso = new Date().toISOString();
        actor.lastActiveAt = tsIso;

        switch (msg.type) {
          case 'cursor:move': {
            const x = Number(msg.x) || 0;
            const y = Number(msg.y) || 0;
            actor.cursor = { x, y };
            broadcastToRoom(
              roomId,
              {
                type: 'cursor:moved',
                participantId,
                name: actor.name,
                color: actor.color,
                x,
                y,
              },
              participantId
            );
            break;
          }

          case 'board:op': {
            if (!actor.canDraw && actor.role !== 'host') {
              ws.send(JSON.stringify({ type: 'error', error: 'Drawing permission is currently restricted by the host.' }));
              return;
            }
            const op = msg.op as BoardOperation;
            if (!op || typeof op.kind !== 'string') return;
            currentRoom.elements = applyBoardOperation(currentRoom.elements, op);
            currentRoom.replayLog.push({ seq: currentRoom.replayLog.length, op });
            if (currentRoom.replayLog.length > 2000) {
              currentRoom.replayLog = currentRoom.replayLog.slice(-2000);
            }
            currentRoom.updatedAt = tsIso;
            schedulePersist();
            broadcastToRoom(roomId, { type: 'board:op', op, elements: currentRoom.elements });
            break;
          }

          case 'chat:send': {
            if (!actor.canChat && actor.role !== 'host') {
              ws.send(JSON.stringify({ type: 'error', error: 'Chat permission is muted by the host.' }));
              return;
            }
            const text = String(msg.text || '').trim().slice(0, 1500);
            if (!text) return;
            const chatMsg = {
              id: `msg_${crypto.randomBytes(5).toString('hex')}`,
              senderId: actor.id,
              senderName: actor.name,
              senderRole: actor.role,
              text,
              type: (msg.messageType === 'question' ? 'question' : 'chat') as 'question' | 'chat',
              timestamp: tsIso,
            };
            currentRoom.messages.push(chatMsg);
            currentRoom.updatedAt = tsIso;
            schedulePersist();
            broadcastToRoom(roomId, { type: 'chat:message', message: chatMsg });
            break;
          }

          case 'hand:toggle': {
            actor.handRaised = typeof msg.raised === 'boolean' ? msg.raised : !actor.handRaised;
            currentRoom.updatedAt = tsIso;
            schedulePersist();
            broadcastToRoom(roomId, {
              type: 'participants:updated',
              participants: currentRoom.participants,
              attendanceLog: currentRoom.attendanceLog,
            });
            break;
          }

          case 'poll:create': {
            if (actor.role !== 'host') {
              ws.send(JSON.stringify({ type: 'error', error: 'Only the session host can launch live polls.' }));
              return;
            }
            const question = String(msg.question || '').trim().slice(0, 240);
            const rawOpts = Array.isArray(msg.options) ? msg.options : [];
            const options = rawOpts
              .map((o, idx) => ({ id: `opt_${idx}`, text: String(o).trim().slice(0, 120), votes: 0 }))
              .filter((o) => o.text.length > 0)
              .slice(0, 5);
            if (!question || options.length < 2) return;
            const poll = {
              id: `poll_${crypto.randomBytes(4).toString('hex')}`,
              question,
              options,
              voterIds: {},
              createdBy: actor.name,
              isOpen: true,
              createdAt: tsIso,
            };
            currentRoom.polls.unshift(poll);
            currentRoom.updatedAt = tsIso;
            schedulePersist();
            broadcastToRoom(roomId, { type: 'polls:updated', polls: currentRoom.polls });
            break;
          }

          case 'poll:vote': {
            const pollId = String(msg.pollId || '');
            const optionId = String(msg.optionId || '');
            const poll = currentRoom.polls.find((p) => p.id === pollId && p.isOpen);
            if (!poll) return;
            const prevOptionId = poll.voterIds[participantId];
            if (prevOptionId === optionId) return;
            if (prevOptionId) {
              const prevOpt = poll.options.find((o) => o.id === prevOptionId);
              if (prevOpt && prevOpt.votes > 0) prevOpt.votes -= 1;
            }
            const nextOpt = poll.options.find((o) => o.id === optionId);
            if (!nextOpt) return;
            nextOpt.votes += 1;
            poll.voterIds[participantId] = optionId;
            currentRoom.updatedAt = tsIso;
            schedulePersist();
            broadcastToRoom(roomId, { type: 'polls:updated', polls: currentRoom.polls });
            break;
          }

          case 'poll:close': {
            if (actor.role !== 'host') return;
            const poll = currentRoom.polls.find((p) => p.id === String(msg.pollId || ''));
            if (poll) {
              poll.isOpen = false;
              schedulePersist();
              broadcastToRoom(roomId, { type: 'polls:updated', polls: currentRoom.polls });
            }
            break;
          }

          case 'material:add': {
            const title = String(msg.title || '').trim().slice(0, 140);
            const content = String(msg.content || '').trim().slice(0, 8000);
            if (!title || !content) return;
            const mat = {
              id: `mat_${crypto.randomBytes(4).toString('hex')}`,
              title,
              kind: (msg.kind === 'document' || msg.kind === 'exercise' ? msg.kind : 'note') as
                | 'document'
                | 'note'
                | 'exercise',
              content,
              uploadedBy: actor.name,
              createdAt: tsIso,
            };
            currentRoom.materials.unshift(mat);
            schedulePersist();
            broadcastToRoom(roomId, { type: 'materials:updated', materials: currentRoom.materials });
            break;
          }

          case 'host:permission': {
            if (actor.role !== 'host') {
              ws.send(JSON.stringify({ type: 'error', error: 'Only the host can modify participant permissions.' }));
              return;
            }
            const target = currentRoom.participants.find((p) => p.id === String(msg.targetId || ''));
            if (!target || target.role === 'ai_teacher') return;
            if (typeof msg.canDraw === 'boolean') target.canDraw = msg.canDraw;
            if (typeof msg.canChat === 'boolean') target.canChat = msg.canChat;
            if (typeof msg.canSpeak === 'boolean') target.canSpeak = msg.canSpeak;
            if (typeof msg.handRaised === 'boolean') target.handRaised = msg.handRaised;
            schedulePersist();
            broadcastToRoom(roomId, {
              type: 'participants:updated',
              participants: currentRoom.participants,
              attendanceLog: currentRoom.attendanceLog,
            });
            break;
          }

          case 'snapshot:save': {
            const title = String(msg.title || `Snapshot ${currentRoom.snapshots.length + 1}`).slice(0, 140);
            const snap = {
              id: `snap_${crypto.randomBytes(4).toString('hex')}`,
              title,
              elements: [...currentRoom.elements],
              createdAt: tsIso,
              authorName: actor.name,
              notes: String(msg.notes || '').slice(0, 500),
            };
            currentRoom.snapshots.unshift(snap);
            schedulePersist();
            broadcastToRoom(roomId, { type: 'snapshots:updated', snapshots: currentRoom.snapshots });
            break;
          }
        }
      } catch (err) {
        console.error('WS message parse error:', err);
      }
    });

    ws.on('close', () => {
      const clients = roomSockets.get(roomId);
      if (clients) {
        clients.delete(clientEntry);
      }
      const currentRoom = store.rooms[roomId];
      if (currentRoom) {
        const p = currentRoom.participants.find((item) => item.id === participantId);
        if (p) {
          p.online = false;
          p.cursor = undefined;
        }
        const attRecord = currentRoom.attendanceLog.find((a) => a.participantId === participantId);
        if (attRecord) {
          attRecord.lastSeenAt = new Date().toISOString();
        }
        schedulePersist();
        broadcastToRoom(roomId, {
          type: 'participants:updated',
          participants: currentRoom.participants,
          attendanceLog: currentRoom.attendanceLog,
        });
      }
    });
  });

  // --- API ROUTES ---

  // 1. Plan & Paystack Configuration (never exposes secret keys)
  app.get('/api/paystack/config', (_req, res) => {
    const overrides = getConfigurablePlanOverrides();
    const plans: PlanConfig[] = (['free', 'pro_monthly', 'pro_annual'] as PlanId[]).map((id) =>
      getPlanConfig(id, overrides)
    );
    res.json({
      configured: Boolean(process.env.PAYSTACK_SECRET_KEY && process.env.PAYSTACK_PUBLIC_KEY),
      webhookConfigured: Boolean(process.env.PAYSTACK_WEBHOOK_SECRET || process.env.PAYSTACK_SECRET_KEY),
      publicKey: process.env.PAYSTACK_PUBLIC_KEY || '',
      plans,
    });
  });

  app.get('/api/billing/status', (req, res) => {
    const userId = String(req.query.userId || 'local_learner');
    const sub = store.subscriptions[userId] || null;
    const effectivePlanId = resolveEffectivePlanId(sub);
    const overrides = getConfigurablePlanOverrides();
    const planConfig = getPlanConfig(effectivePlanId, overrides);
    const userTransactions = store.transactions.filter((t) => t.userId === userId);
    const monthlyLessonsUsed = store.monthlyLessonCounts[userId] || 0;

    res.json({
      subscription: sub,
      effectivePlanId,
      planConfig,
      transactions: userTransactions,
      monthlyLessonsUsed,
    });
  });

  app.post('/api/paystack/initialize', async (req, res) => {
    const secretKey = process.env.PAYSTACK_SECRET_KEY;
    const publicKey = process.env.PAYSTACK_PUBLIC_KEY || '';
    if (!secretKey) {
      return res.status(503).json({
        error: 'Paystack is not configured on the server. Add PAYSTACK_SECRET_KEY and PAYSTACK_PUBLIC_KEY in Settings > Secrets.',
      });
    }

    const userId = String(req.body?.userId || '').trim();
    const email = String(req.body?.email || '').trim();
    const planId = String(req.body?.planId || '') as PlanId;
    const callbackUrl = String(req.body?.callbackUrl || process.env.APP_URL || '').trim();

    if (!userId || !email || (planId !== 'pro_monthly' && planId !== 'pro_annual')) {
      return res.status(400).json({ error: 'Valid userId, email, and paid planId are required.' });
    }

    const plan = getPlanConfig(planId, getConfigurablePlanOverrides());
    const amountKobo = Math.round(plan.priceNgn * 100);
    const reference = `sit_${planId}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

    const planCodeEnvName = plan.paystackPlanCodeEnv;
    const planCode = planCodeEnvName ? process.env[planCodeEnvName] : undefined;

    try {
      const paystackRes = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secretKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email,
          amount: amountKobo,
          reference,
          ...(planCode ? { plan: planCode } : {}),
          ...(callbackUrl ? { callback_url: callbackUrl } : {}),
          metadata: {
            userId,
            planId,
            platform: 'SI-Tutor',
          },
        }),
      });

      const data = (await paystackRes.json()) as {
        status?: boolean;
        message?: string;
        data?: { authorization_url?: string; access_code?: string; reference?: string };
      };

      if (!paystackRes.ok || !data.status || !data.data?.authorization_url) {
        return res.status(502).json({
          error: data.message || 'Paystack rejected transaction initialization.',
        });
      }

      store.transactions.unshift({
        reference: data.data.reference || reference,
        userId,
        email,
        planId,
        amountKobo,
        currency: 'NGN',
        status: 'initialized',
        createdAt: new Date().toISOString(),
      });
      persistImmediately();

      return res.json({
        authorizationUrl: data.data.authorization_url,
        accessCode: data.data.access_code,
        reference: data.data.reference || reference,
        publicKey,
      });
    } catch (err) {
      console.error('Paystack initialize error:', err);
      return res.status(502).json({ error: 'Failed to reach Paystack initialization API.' });
    }
  });

  app.get('/api/paystack/verify/:reference', async (req, res) => {
    const secretKey = process.env.PAYSTACK_SECRET_KEY;
    if (!secretKey) {
      return res.status(503).json({
        error: 'PAYSTACK_SECRET_KEY is not configured on the server.',
      });
    }

    const reference = String(req.params.reference || '').trim();
    if (!reference || !/^[a-zA-Z0-9_\-]+$/.test(reference)) {
      return res.status(400).json({ error: 'Invalid payment reference.' });
    }

    try {
      const verifyRes = await fetch(
        `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
        {
          headers: { Authorization: `Bearer ${secretKey}` },
        }
      );
      const data = (await verifyRes.json()) as {
        status?: boolean;
        message?: string;
        data?: PaystackWebhookPayload['data'];
      };

      if (!verifyRes.ok || !data.status || !data.data) {
        return res.status(502).json({ error: data.message || 'Paystack verification failed.' });
      }

      const txStatus = data.data.status;
      if (txStatus !== 'success') {
        const idx = store.transactions.findIndex((t) => t.reference === reference);
        if (idx >= 0) {
          store.transactions[idx].status = txStatus === 'abandoned' ? 'abandoned' : 'failed';
          persistImmediately();
        }
        return res.json({ verified: false, status: txStatus || 'failed' });
      }

      const userId = data.data.metadata?.userId || store.transactions.find((t) => t.reference === reference)?.userId || '';
      const existingSub = userId ? store.subscriptions[userId] || null : null;
      const result = applyPaystackWebhookEvent({
        subscription: existingSub,
        transactions: store.transactions,
        payload: { event: 'charge.success', data: data.data },
      });
      if (result.subscription && result.subscription.userId) {
        store.subscriptions[result.subscription.userId] = result.subscription;
      }
      store.transactions = result.transactions.slice(0, 250);
      persistImmediately();

      return res.json({
        verified: true,
        status: 'success',
        subscription: result.subscription,
      });
    } catch (err) {
      console.error('Paystack verify error:', err);
      return res.status(502).json({ error: 'Unable to verify Paystack transaction.' });
    }
  });

  app.post('/api/paystack/cancel', async (req, res) => {
    const userId = String(req.body?.userId || '').trim();
    const sub = store.subscriptions[userId];
    if (!sub || sub.planId === 'free') {
      return res.status(400).json({ error: 'No active paid subscription found to cancel.' });
    }

    const secretKey = process.env.PAYSTACK_SECRET_KEY;
    if (secretKey && sub.paystackSubscriptionCode) {
      try {
        await fetch('https://api.paystack.co/subscription/disable', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${secretKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            code: sub.paystackSubscriptionCode,
            token: String(req.body?.emailToken || ''),
          }),
        });
      } catch (err) {
        console.error('Paystack subscription disable warning:', err);
      }
    }

    sub.status = 'canceled';
    sub.updatedAt = new Date().toISOString();
    persistImmediately();
    return res.json({ subscription: sub });
  });

  app.post('/api/paystack/downgrade', (req, res) => {
    const userId = String(req.body?.userId || '').trim();
    const sub = store.subscriptions[userId];
    if (!sub) {
      return res.json({ effectivePlanId: 'free' });
    }
    sub.planId = 'free';
    sub.status = 'active';
    sub.updatedAt = new Date().toISOString();
    persistImmediately();
    return res.json({ subscription: sub, effectivePlanId: 'free' });
  });

  // 2. Classroom Rooms API
  app.get('/api/rooms', (_req, res) => {
    const rooms = Object.values(store.rooms)
      .map((r) => ({
        id: r.id,
        inviteCode: r.inviteCode,
        title: r.title,
        topic: r.topic,
        mode: r.mode,
        maxParticipants: r.maxParticipants,
        hostName: r.hostName,
        onlineCount: r.participants.filter((p) => p.role !== 'ai_teacher' && p.online).length,
        elementsCount: r.elements.length,
        conceptProgress: r.orchestration.conceptProgress,
        updatedAt: r.updatedAt,
      }))
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    res.json({ rooms });
  });

  app.get('/api/rooms/:idOrCode', (req, res) => {
    const key = String(req.params.idOrCode || '').trim();
    const byId = store.rooms[key];
    const byCode = Object.values(store.rooms).find(
      (r) => r.inviteCode.toUpperCase() === key.toUpperCase()
    );
    const room = byId || byCode;
    if (!room) {
      return res.status(404).json({ error: 'Classroom room not found.' });
    }
    return res.json({ room });
  });

  app.post('/api/rooms', (req, res) => {
    const userId = String(req.body?.userId || 'local_learner');
    const hostName = String(req.body?.hostName || 'Instructor').slice(0, 64);
    const title = String(req.body?.title || 'Live SI-Tutor Session').trim().slice(0, 160);
    const topic = String(req.body?.topic || title).trim().slice(0, 240);
    const mode: ClassroomMode =
      req.body?.mode === 'classroom_large' || req.body?.mode === 'personal'
        ? req.body.mode
        : 'classroom_small';
    const requestedMax = Math.max(1, Math.min(250, Number(req.body?.maxParticipants) || (mode === 'personal' ? 1 : mode === 'classroom_large' ? 50 : 5)));
    const audience = (req.body?.audience || 'working_professional') as AudienceSegment;
    const experienceLevel = (req.body?.experienceLevel || 'intermediate') as ExperienceLevel;

    if (mode === 'classroom_large' || requestedMax > 5) {
      const entitlement = evaluateEntitlement(
        store.subscriptions[userId],
        'create_large_classroom',
        {
          requestedMaxParticipants: requestedMax,
          planOverrides: getConfigurablePlanOverrides(),
        }
      );
      if (!entitlement.allowed) {
        return res.status(403).json({
          error: entitlement.reason,
          requiredPlan: entitlement.requiredPlan,
        });
      }
    }

    const now = new Date().toISOString();
    const roomId = `room_${crypto.randomBytes(4).toString('hex')}`;
    const inviteCode = `SI-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    const initialElements: WhiteboardElement[] = [
      {
        id: `init_title_${Date.now()}`,
        type: 'text',
        x: 40,
        y: 32,
        text: topic,
        fontSize: 22,
        fontWeight: 'bold',
        color: '#064e3b',
        authorId: 'ai_teacher',
        authorName: 'SI-Tutor AI',
        timestamp: Date.now(),
        version: 1,
      },
    ];

    const newRoom: ClassroomRoom = {
      id: roomId,
      inviteCode,
      title,
      topic,
      mode,
      maxParticipants: mode === 'personal' ? 2 : requestedMax,
      hostId: userId,
      hostName,
      participants: [
        {
          id: 'ai_teacher',
          name: 'SI-Tutor AI Teacher',
          role: 'ai_teacher',
          color: '#059669',
          handRaised: false,
          canDraw: true,
          canChat: true,
          canSpeak: true,
          online: true,
          joinedAt: now,
          lastActiveAt: now,
        },
        {
          id: userId,
          name: hostName,
          role: 'host',
          color: '#0284c7',
          handRaised: false,
          canDraw: true,
          canChat: true,
          canSpeak: true,
          online: true,
          joinedAt: now,
          lastActiveAt: now,
        },
      ],
      attendanceLog: [
        {
          participantId: userId,
          name: hostName,
          role: 'host',
          joinedAt: now,
          lastSeenAt: now,
          status: 'present',
        },
      ],
      elements: initialElements,
      replayLog: initialElements.map((el, seq) => ({
        seq,
        op: { kind: 'create', element: el, actorId: 'ai_teacher', actorName: 'SI-Tutor AI', at: el.timestamp },
      })),
      snapshots: [],
      messages: [
        {
          id: `msg_${Date.now()}`,
          senderId: 'ai_teacher',
          senderName: 'SI-Tutor AI Teacher',
          senderRole: 'ai_teacher',
          text: `Classroom "${title}" is ready. Generate a structured lesson or share materials to begin teaching.`,
          type: 'system',
          timestamp: now,
        },
      ],
      polls: [],
      materials: [],
      orchestration: createOrchestrationSession({
        lessonId: `les_${roomId}`,
        topic,
        audience,
        experienceLevel,
        sourceType: 'topic',
        steps: [],
      }),
      sessionSummary: '',
      createdAt: now,
      updatedAt: now,
    };

    store.rooms[roomId] = newRoom;
    persistImmediately();
    return res.status(201).json({ room: newRoom });
  });

  app.post('/api/rooms/:id/orchestration', (req, res) => {
    const room = store.rooms[String(req.params.id || '')];
    if (!room) return res.status(404).json({ error: 'Room not found.' });

    const action = String(req.body?.action || '');
    let nextOrch = room.orchestration;

    if (action === 'next') {
      nextOrch = advanceConcept(nextOrch);
    } else if (action === 'jump') {
      nextOrch = jumpToConcept(nextOrch, Number(req.body?.stepIndex) || 0);
    } else if (action === 'resume') {
      nextOrch = resolveInterruptionAndResume(nextOrch);
    } else if (action === 'check') {
      nextOrch = triggerUnderstandingCheck(nextOrch);
    }

    room.orchestration = nextOrch;
    const activeStep = nextOrch.steps[nextOrch.currentStepIndex];
    if ((action === 'next' || action === 'jump') && activeStep && activeStep.boardElements.length > 0) {
      room.elements = activeStep.boardElements;
      room.replayLog.push({
        seq: room.replayLog.length,
        op: {
          kind: 'replace_all',
          elements: activeStep.boardElements,
          actorId: 'ai_teacher',
          actorName: 'SI-Tutor AI',
          at: Date.now(),
        },
      });
      broadcastToRoom(room.id, { type: 'board:op', op: { kind: 'replace_all', elements: room.elements }, elements: room.elements });
    }

    if (action === 'next' || action === 'jump' || action === 'resume') {
      const msg = {
        id: `msg_${crypto.randomBytes(4).toString('hex')}`,
        senderId: 'ai_teacher',
        senderName: 'SI-Tutor AI Teacher',
        senderRole: 'ai_teacher' as const,
        text:
          action === 'resume' && activeStep
            ? `Resuming lesson at "${activeStep.title}": ${activeStep.explanation}`
            : nextOrch.status === 'completed'
              ? `Lesson complete on "${nextOrch.topic}". Review takeaways or attempt the practice exercise.`
              : activeStep
                ? `${activeStep.title}: ${activeStep.explanation}`
                : 'Lesson step updated.',
        type: 'ai_lesson' as const,
        timestamp: new Date().toISOString(),
      };
      room.messages.push(msg);
      broadcastToRoom(room.id, { type: 'chat:message', message: msg });
    }

    room.updatedAt = new Date().toISOString();
    schedulePersist();
    broadcastToRoom(room.id, { type: 'orchestration:updated', orchestration: room.orchestration });
    return res.json({ orchestration: room.orchestration, elements: room.elements });
  });

  // 3. Centralized OpenRouter AI Gateway, Model Registry & Orchestration Routes
  app.get('/api/ai/gateway', (req, res) => {
    const userId = String(req.query.userId || 'local_learner');
    const summary = summarizeAiUsage({
      logs: store.aiUsageLogs,
      userId,
      subscription: store.subscriptions[userId],
      monthlyLessonsUsed: store.monthlyLessonCounts[userId] || 0,
      planOverrides: getConfigurablePlanOverrides(),
    });

    return res.json({
      configured: Boolean(process.env.OPENROUTER_API_KEY?.trim()),
      baseUrl: getOpenRouterBaseUrl(),
      models: store.aiRegistry,
      capabilityRoutes: store.aiCapabilityRoutes,
      usageSummary: summary,
      recentLogs: store.aiUsageLogs.slice(0, 25),
    });
  });

  app.post('/api/ai/gateway/config', (req, res) => {
    const adminAllowList = (process.env.SI_TUTOR_ADMIN_EMAILS || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const actorEmail = String(req.body?.adminEmail || '').trim().toLowerCase();
    if (adminAllowList.length > 0 && !adminAllowList.includes(actorEmail)) {
      return res.status(403).json({
        error: 'Administrator privileges required to modify central AI model configuration.',
      });
    }

    if (req.body?.action === 'reset_defaults') {
      store.aiRegistry = cloneDefaultRegistry();
      store.aiCapabilityRoutes = cloneDefaultRoutes();
      persistImmediately();
      return res.json({
        models: store.aiRegistry,
        capabilityRoutes: store.aiCapabilityRoutes,
      });
    }

    if (req.body?.registerModel) {
      const rm = req.body.registerModel as Partial<OpenRouterModelSpec>;
      const id = String(rm.id || '').trim();
      const label = String(rm.label || id).trim().slice(0, 80);
      const provider = String(rm.provider || id.split('/')[0] || 'OpenRouter').trim().slice(0, 40);
      if (!id || !id.includes('/')) {
        return res.status(400).json({ error: 'Model ID must be a valid OpenRouter slug (e.g. openai/gpt-4o).' });
      }
      const existingIdx = store.aiRegistry.findIndex((m) => m.id === id);
      const spec: OpenRouterModelSpec = {
        id,
        label,
        provider,
        capabilities: {
          text: rm.capabilities?.text !== false,
          image: Boolean(rm.capabilities?.image),
          audio: Boolean(rm.capabilities?.audio),
          tools: Boolean(rm.capabilities?.tools),
          structuredOutput: Boolean(rm.capabilities?.structuredOutput),
          reasoning: Boolean(rm.capabilities?.reasoning),
        },
        contextWindow: Math.max(4096, Number(rm.contextWindow) || 128000),
        promptCostPer1M: Math.max(0, Number(rm.promptCostPer1M) || 0),
        completionCostPer1M: Math.max(0, Number(rm.completionCostPer1M) || 0),
        recommendedFor: Array.isArray(rm.recommendedFor) ? rm.recommendedFor : ['tutoring'],
        enabled: rm.enabled !== false,
      };
      if (existingIdx >= 0) {
        store.aiRegistry[existingIdx] = spec;
      } else {
        store.aiRegistry.push(spec);
      }
      persistImmediately();
      return res.json({
        models: store.aiRegistry,
        capabilityRoutes: store.aiCapabilityRoutes,
      });
    }

    if (req.body?.toggleModelId) {
      const targetId = String(req.body.toggleModelId);
      const model = store.aiRegistry.find((m) => m.id === targetId);
      if (!model) {
        return res.status(404).json({ error: 'Model not found in registry.' });
      }
      model.enabled = typeof req.body.enabled === 'boolean' ? req.body.enabled : !model.enabled;
      persistImmediately();
      return res.json({
        models: store.aiRegistry,
        capabilityRoutes: store.aiCapabilityRoutes,
      });
    }

    const capability = String(req.body?.capability || '') as AiCapability;
    if (!store.aiCapabilityRoutes[capability]) {
      return res.status(400).json({ error: 'Invalid AI capability specified.' });
    }

    const primaryModelId = String(req.body?.primaryModelId || '').trim();
    if (!store.aiRegistry.some((m) => m.id === primaryModelId)) {
      return res.status(400).json({ error: 'Primary model must exist in the central model registry.' });
    }

    const rawFallbacks = Array.isArray(req.body?.fallbackModelIds)
      ? req.body.fallbackModelIds.map((id: unknown) => String(id).trim())
      : store.aiCapabilityRoutes[capability].fallbackModelIds;
    const validFallbacks = rawFallbacks.filter(
      (id: string) => id !== primaryModelId && store.aiRegistry.some((m) => m.id === id)
    );

    const existing = store.aiCapabilityRoutes[capability];
    store.aiCapabilityRoutes[capability] = {
      ...existing,
      primaryModelId,
      fallbackModelIds: Array.from(new Set(validFallbacks)),
      requireStructuredOutput:
        typeof req.body?.requireStructuredOutput === 'boolean'
          ? req.body.requireStructuredOutput
          : existing.requireStructuredOutput,
      requireVision:
        typeof req.body?.requireVision === 'boolean'
          ? req.body.requireVision
          : existing.requireVision,
      temperature:
        typeof req.body?.temperature === 'number'
          ? Math.max(0, Math.min(1.2, req.body.temperature))
          : existing.temperature,
      maxTokens:
        typeof req.body?.maxTokens === 'number'
          ? Math.max(512, Math.min(16000, Math.round(req.body.maxTokens)))
          : existing.maxTokens,
      updatedAt: new Date().toISOString(),
    };

    persistImmediately();
    return res.json({
      models: store.aiRegistry,
      capabilityRoutes: store.aiCapabilityRoutes,
    });
  });

  app.post('/api/ai/lesson', async (req, res) => {
    const userId = String(req.body?.userId || 'local_learner');
    const topic = String(req.body?.topic || '').trim().slice(0, 240);
    const audience = String(req.body?.audience || 'working_professional') as AudienceSegment;
    const experienceLevel = String(req.body?.experienceLevel || 'intermediate') as ExperienceLevel;
    const sourceType = (req.body?.sourceType === 'document' || req.body?.sourceType === 'course'
      ? req.body.sourceType
      : 'topic') as 'topic' | 'course' | 'document';
    const documentText = String(req.body?.documentText || '').trim().slice(0, 12000);
    const roomId = req.body?.roomId ? String(req.body.roomId) : '';
    const imageUrls = Array.isArray(req.body?.imageUrls)
      ? req.body.imageUrls.filter((u: unknown): u is string => typeof u === 'string').slice(0, 3)
      : undefined;

    if (!topic && !documentText) {
      return res.status(400).json({ error: 'Provide a topic or study document to teach.' });
    }

    // Route automatically based on capability & pedagogical mode without hardcoding model IDs
    const requestedCap = req.body?.capability as AiCapability | undefined;
    const capability: AiCapability =
      requestedCap && store.aiCapabilityRoutes[requestedCap]
        ? requestedCap
        : sourceType === 'document'
          ? 'document_understanding'
          : sourceType === 'course'
            ? 'course_generation'
            : 'tutoring';

    const prompt = `You are SI-Tutor, an expert interactive human-grade teacher conducting a live visual whiteboard lesson.
Target learner profile: ${audience.replace(/_/g, ' ')} at ${experienceLevel} level.
Source type: ${sourceType}.
Topic: ${topic || 'Uploaded study material'}.
${documentText ? `Reference Document Content:\n"""\n${documentText}\n"""` : ''}

Design a 4-step progressive lesson that teaches deeply, visually, and interactively on a 960x560 whiteboard canvas.
For each step, generate clear explanation prose, 2-3 key takeaways, an understanding check question with 3 options, and 3-5 structured whiteboard elements positioned cleanly without overlapping (x between 40 and 820, y between 28 and 480).
Use diverse whiteboard element types when relevant:
- "text" for headings and concise annotations
- "math" for LaTeX equations (e.g. "\\\\frac{d}{dx}(x^n) = nx^{n-1}" or financial/physics formulas)
- "rect" and "circle" with short labels + "arrow" connecting nodes for concept diagrams
- "highlight" for critical insights
- "graph" with numeric (x, y) series points whenever relationships, trends, curves, or unit economics can be plotted.

Return valid JSON matching the requested schema.`;

    const lessonSchema = {
      type: 'object',
      properties: {
        lessonTitle: { type: 'string' },
        exercisePrompt: { type: 'string' },
        steps: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              explanation: { type: 'string' },
              keyTakeaways: { type: 'array', items: { type: 'string' } },
              understandingCheck: {
                type: 'object',
                properties: {
                  question: { type: 'string' },
                  options: { type: 'array', items: { type: 'string' } },
                  correctIndex: { type: 'integer' },
                  explanation: { type: 'string' },
                },
                required: ['question', 'options', 'correctIndex', 'explanation'],
              },
              boardElements: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    type: {
                      type: 'string',
                      enum: ['text', 'math', 'rect', 'circle', 'arrow', 'highlight', 'graph'],
                    },
                    x: { type: 'number' },
                    y: { type: 'number' },
                    width: { type: 'number' },
                    height: { type: 'number' },
                    radius: { type: 'number' },
                    points: { type: 'array', items: { type: 'number' } },
                    text: { type: 'string' },
                    latex: { type: 'string' },
                    label: { type: 'string' },
                    title: { type: 'string' },
                    xLabel: { type: 'string' },
                    yLabel: { type: 'string' },
                    stroke: { type: 'string' },
                    fill: { type: 'string' },
                    color: { type: 'string' },
                    series: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          label: { type: 'string' },
                          color: { type: 'string' },
                          points: {
                            type: 'array',
                            items: {
                              type: 'object',
                              properties: {
                                x: { type: 'number' },
                                y: { type: 'number' },
                              },
                              required: ['x', 'y'],
                            },
                          },
                        },
                        required: ['label', 'points'],
                      },
                    },
                  },
                  required: ['type'],
                },
              },
            },
            required: ['title', 'explanation', 'keyTakeaways', 'boardElements'],
          },
        },
      },
      required: ['lessonTitle', 'exercisePrompt', 'steps'],
    };

    try {
      const result = await aiOrchestrator.executeUnifiedAiRequest<{
        lessonTitle: string;
        exercisePrompt: string;
        steps: Array<{
          title: string;
          explanation: string;
          keyTakeaways: string[];
          understandingCheck?: {
            question: string;
            options: string[];
            correctIndex: number;
            explanation: string;
          };
          boardElements: AiGeneratedElement[];
        }>;
      }>({
        capability,
        userId,
        systemInstruction:
          'You are SI-Tutor, an interactive AI teacher. Prioritize pedagogical clarity, progressive visual diagrams, mathematical precision, and accurate comprehension checks.',
        prompt,
        imageUrls,
        jsonSchema: lessonSchema,
        schemaName: 'si_tutor_lesson',
        isLessonCreation: true,
      });

      const parsed = result.data;
      const steps: TeachingStep[] = (parsed.steps || []).slice(0, 6).map((s, index) => ({
        index,
        title: s.title || `Concept ${index + 1}`,
        explanation: s.explanation || '',
        keyTakeaways: Array.isArray(s.keyTakeaways) ? s.keyTakeaways.slice(0, 4) : [],
        understandingCheck: s.understandingCheck,
        boardElements: normalizeAiBoardElements(s.boardElements, `step_${index}_${Date.now()}`),
      }));

      const orchestration = createOrchestrationSession({
        lessonId: `les_${crypto.randomBytes(4).toString('hex')}`,
        topic: parsed.lessonTitle || topic,
        audience,
        experienceLevel,
        sourceType,
        steps,
        exercisePrompt: parsed.exercisePrompt,
      });

      const used = store.monthlyLessonCounts[userId] || 0;
      store.monthlyLessonCounts[userId] = used + 1;

      if (roomId && store.rooms[roomId]) {
        const room = store.rooms[roomId];
        room.topic = orchestration.topic;
        room.orchestration = orchestration;
        if (steps[0]?.boardElements?.length) {
          room.elements = steps[0].boardElements;
          room.replayLog.push({
            seq: room.replayLog.length,
            op: {
              kind: 'replace_all',
              elements: room.elements,
              actorId: 'ai_teacher',
              actorName: 'SI-Tutor AI',
              at: Date.now(),
            },
          });
          broadcastToRoom(room.id, {
            type: 'board:op',
            op: { kind: 'replace_all', elements: room.elements },
            elements: room.elements,
          });
        }
        const msg = {
          id: `msg_${crypto.randomBytes(4).toString('hex')}`,
          senderId: 'ai_teacher',
          senderName: 'SI-Tutor AI Teacher',
          senderRole: 'ai_teacher' as const,
          text: `Starting lesson "${orchestration.topic}" (${steps.length} concepts via ${result.modelId}). ${steps[0]?.title}: ${steps[0]?.explanation}`,
          type: 'ai_lesson' as const,
          timestamp: new Date().toISOString(),
        };
        room.messages.push(msg);
        room.updatedAt = new Date().toISOString();
        broadcastToRoom(room.id, { type: 'orchestration:updated', orchestration });
        broadcastToRoom(room.id, { type: 'chat:message', message: msg });
      }

      persistImmediately();
      return res.json({
        orchestration,
        monthlyLessonsUsed: store.monthlyLessonCounts[userId],
        gatewayMeta: {
          modelId: result.modelId,
          provider: result.provider,
          capability: result.capability,
          totalTokens: result.totalTokens,
          estimatedCostUsd: result.estimatedCostUsd,
          fallbackUsed: result.fallbackUsed,
        },
      });
    } catch (err) {
      if (err instanceof AiGatewayError) {
        return res.status(err.status).json({
          error: err.message,
          code: err.code,
          requiredPlan: err.requiredPlan,
        });
      }
      console.error('OpenRouter lesson generation error:', err);
      const message = err instanceof Error ? err.message : 'Failed to generate lesson via OpenRouter.';
      return res.status(502).json({ error: message });
    }
  });

  app.post('/api/ai/interrupt', async (req, res) => {
    const userId = String(req.body?.userId || 'local_learner');
    const question = String(req.body?.question || '').trim().slice(0, 1200);
    const askedBy = String(req.body?.askedBy || 'Learner').slice(0, 64);
    const topic = String(req.body?.topic || 'Current Lesson').slice(0, 240);
    const currentStepTitle = String(req.body?.currentStepTitle || '').slice(0, 200);
    const currentStepSummary = String(req.body?.currentStepSummary || '').slice(0, 1500);
    const audience = String(req.body?.audience || 'working_professional');
    const experienceLevel = String(req.body?.experienceLevel || 'intermediate');
    const roomId = req.body?.roomId ? String(req.body.roomId) : '';
    const capability: AiCapability =
      req.body?.capability === 'reasoning' ? 'reasoning' : 'tutoring';

    if (!question) {
      return res.status(400).json({ error: 'Question cannot be empty.' });
    }

    const prompt = `You are SI-Tutor teaching a live lesson on "${topic}" to a ${audience.replace(/_/g, ' ')} (${experienceLevel}).
You were currently teaching: "${currentStepTitle}" (${currentStepSummary}).
${askedBy} interrupted with this question: "${question}"

1. Give a clear, direct pedagogical answer tailored to their level.
2. Provide 1-2 whiteboard clarification elements (e.g., a math formula or highlight note placed at x: 520, y: 380 so it complements existing board work).
3. Ask a concise 1-sentence comprehension check question before resuming "${currentStepTitle}".`;

    const interruptSchema = {
      type: 'object',
      properties: {
        answer: { type: 'string' },
        followUpCheck: { type: 'string' },
        clarificationElements: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              type: { type: 'string', enum: ['text', 'math', 'highlight', 'rect'] },
              x: { type: 'number' },
              y: { type: 'number' },
              width: { type: 'number' },
              height: { type: 'number' },
              text: { type: 'string' },
              latex: { type: 'string' },
              label: { type: 'string' },
              color: { type: 'string' },
            },
            required: ['type'],
          },
        },
      },
      required: ['answer', 'followUpCheck', 'clarificationElements'],
    };

    try {
      const result = await aiOrchestrator.executeUnifiedAiRequest<{
        answer: string;
        followUpCheck: string;
        clarificationElements: AiGeneratedElement[];
      }>({
        capability,
        userId,
        systemInstruction:
          'You are SI-Tutor handling a mid-lesson learner question. Answer accurately, clarify on the whiteboard, check understanding, and prepare to resume the exact paused teaching point.',
        prompt,
        jsonSchema: interruptSchema,
        schemaName: 'si_tutor_interruption',
      });

      const parsed = result.data;
      const clarificationBoardElements = normalizeAiBoardElements(
        parsed.clarificationElements,
        `clarify_${Date.now()}`
      );
      const interruption = {
        id: `int_${crypto.randomBytes(4).toString('hex')}`,
        question,
        askedBy,
        answer: parsed.answer,
        clarificationBoardElements,
        followUpCheck: parsed.followUpCheck,
        askedAt: new Date().toISOString(),
      };

      if (roomId && store.rooms[roomId]) {
        const room = store.rooms[roomId];
        room.orchestration = pauseForInterruption(room.orchestration, interruption);
        for (const el of clarificationBoardElements) {
          const op: BoardOperation = {
            kind: 'create',
            element: el,
            actorId: 'ai_teacher',
            actorName: 'SI-Tutor AI',
            at: Date.now(),
          };
          room.elements = applyBoardOperation(room.elements, op);
          room.replayLog.push({ seq: room.replayLog.length, op });
        }
        const qMsg = {
          id: `msg_${crypto.randomBytes(4).toString('hex')}`,
          senderId: askedBy,
          senderName: askedBy,
          senderRole: 'participant' as const,
          text: question,
          type: 'question' as const,
          timestamp: new Date().toISOString(),
        };
        const aMsg = {
          id: `msg_${crypto.randomBytes(4).toString('hex')}`,
          senderId: 'ai_teacher',
          senderName: 'SI-Tutor AI Teacher',
          senderRole: 'ai_teacher' as const,
          text: `${parsed.answer} — Quick check: ${parsed.followUpCheck}`,
          type: 'ai_answer' as const,
          timestamp: new Date().toISOString(),
        };
        room.messages.push(qMsg, aMsg);
        room.updatedAt = new Date().toISOString();
        persistImmediately();

        broadcastToRoom(room.id, { type: 'chat:message', message: qMsg });
        broadcastToRoom(room.id, { type: 'chat:message', message: aMsg });
        broadcastToRoom(room.id, {
          type: 'board:op',
          op: { kind: 'replace_all', elements: room.elements },
          elements: room.elements,
        });
        broadcastToRoom(room.id, { type: 'orchestration:updated', orchestration: room.orchestration });
      }

      return res.json({
        interruption,
        gatewayMeta: {
          modelId: result.modelId,
          provider: result.provider,
          capability: result.capability,
          totalTokens: result.totalTokens,
          estimatedCostUsd: result.estimatedCostUsd,
          fallbackUsed: result.fallbackUsed,
        },
      });
    } catch (err) {
      if (err instanceof AiGatewayError) {
        return res.status(err.status).json({
          error: err.message,
          code: err.code,
          requiredPlan: err.requiredPlan,
        });
      }
      console.error('OpenRouter interruption error:', err);
      const message = err instanceof Error ? err.message : 'Failed to answer question via OpenRouter.';
      return res.status(502).json({ error: message });
    }
  });

  app.post('/api/ai/assess', async (req, res) => {
    const userId = String(req.body?.userId || 'local_learner');
    const topic = String(req.body?.topic || '').trim().slice(0, 240);
    const audience = String(req.body?.audience || 'working_professional');
    const experienceLevel = String(req.body?.experienceLevel || 'intermediate');
    const conceptSummary = String(req.body?.conceptSummary || '').slice(0, 2000);

    if (!topic) {
      return res.status(400).json({ error: 'Provide a topic to generate an assessment.' });
    }

    const assessSchema = {
      type: 'object',
      properties: {
        question: { type: 'string' },
        options: { type: 'array', items: { type: 'string' } },
        correctIndex: { type: 'integer' },
        explanation: { type: 'string' },
        practicePrompt: { type: 'string' },
      },
      required: ['question', 'options', 'correctIndex', 'explanation', 'practicePrompt'],
    };

    try {
      const result = await aiOrchestrator.executeUnifiedAiRequest<{
        question: string;
        options: string[];
        correctIndex: number;
        explanation: string;
        practicePrompt: string;
      }>({
        capability: 'assessments',
        userId,
        systemInstruction:
          'You are SI-Tutor Assessment Engine. Create diagnostic multiple-choice checks and applied practice prompts calibrated to learner proficiency.',
        prompt: `Topic: ${topic}\nAudience: ${audience.replace(/_/g, ' ')} (${experienceLevel})\nContext: ${conceptSummary}\nGenerate 1 diagnostic multiple-choice understanding check with 3 plausible options and 1 applied practice exercise prompt.`,
        jsonSchema: assessSchema,
        schemaName: 'si_tutor_assessment',
      });

      return res.json({
        assessment: result.data,
        gatewayMeta: {
          modelId: result.modelId,
          provider: result.provider,
          capability: result.capability,
          totalTokens: result.totalTokens,
          estimatedCostUsd: result.estimatedCostUsd,
          fallbackUsed: result.fallbackUsed,
        },
      });
    } catch (err) {
      if (err instanceof AiGatewayError) {
        return res.status(err.status).json({
          error: err.message,
          code: err.code,
          requiredPlan: err.requiredPlan,
        });
      }
      console.error('OpenRouter assessment error:', err);
      return res.status(502).json({ error: 'Failed to generate diagnostic assessment.' });
    }
  });

  app.post('/api/ai/summarize', async (req, res) => {
    const userId = String(req.body?.userId || 'local_learner');
    const topic = String(req.body?.topic || 'Teaching Session');
    const transcript = Array.isArray(req.body?.messages)
      ? req.body.messages
          .slice(-20)
          .map((m: { senderName?: string; text?: string }) => `${m.senderName || 'User'}: ${m.text || ''}`)
          .join('\n')
      : '';
    const roomId = req.body?.roomId ? String(req.body.roomId) : '';

    try {
      const result = await aiOrchestrator.executeUnifiedAiRequest<string>({
        capability: 'tutoring',
        userId,
        systemInstruction:
          'You summarize interactive SI-Tutor sessions clearly in 3 concise bullet points covering concepts taught, questions resolved, and recommended practice.',
        prompt: `Summarize this SI-Tutor teaching session on "${topic}":\n\nTranscript:\n${transcript}`,
      });

      const summary = result.rawText?.trim() || 'Session summary generated.';
      if (roomId && store.rooms[roomId]) {
        store.rooms[roomId].sessionSummary = summary;
        store.rooms[roomId].updatedAt = new Date().toISOString();
        persistImmediately();
      }
      return res.json({
        summary,
        gatewayMeta: {
          modelId: result.modelId,
          provider: result.provider,
          capability: result.capability,
          totalTokens: result.totalTokens,
          estimatedCostUsd: result.estimatedCostUsd,
        },
      });
    } catch (err) {
      if (err instanceof AiGatewayError) {
        return res.status(err.status).json({
          error: err.message,
          code: err.code,
          requiredPlan: err.requiredPlan,
        });
      }
      console.error('OpenRouter summarize error:', err);
      return res.status(502).json({ error: 'Failed to generate session summary.' });
    }
  });

  // Vite dev middleware or static dist serving
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`SI-Tutor server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
