import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart2,
  Check,
  Copy,
  FileText,
  Hand,
  Loader2,
  LogOut,
  MessageSquare,
  Plus,
  Send,
  Shield,
  Users,
} from 'lucide-react';
import type {
  AiCapability,
  BoardOperation,
  ClassroomMessage,
  ClassroomMode,
  ClassroomParticipant,
  ClassroomPoll,
  ClassroomRoom,
  LearnerProfile,
  SharedMaterial,
} from '../shared/types';
import { CollaborativeWhiteboard, type RemoteCursor } from './CollaborativeWhiteboard';
import { TeachingOrchestratorPanel, type GatewayMetaBadge } from './TeachingOrchestratorPanel';

interface RoomListItem {
  id: string;
  inviteCode: string;
  title: string;
  topic: string;
  mode: ClassroomMode;
  maxParticipants: number;
  hostName: string;
  onlineCount: number;
  elementsCount: number;
  conceptProgress: number;
  updatedAt: string;
}

interface Props {
  profile: LearnerProfile;
  initialRoomId?: string | null;
  allowPdfExport: boolean;
  allowReplay: boolean;
  onRequestUpgrade: (reason: string) => void;
  onSaveSessionToHistory: (session: {
    id: string;
    mode: 'classroom_small' | 'classroom_large';
    title: string;
    topic: string;
    summary: string;
    conceptProgress: number;
    attendanceCount: number;
  }) => Promise<void>;
}

type SideTab = 'ai' | 'chat' | 'people' | 'polls' | 'materials';

export function ClassroomView({
  profile,
  initialRoomId,
  allowPdfExport,
  allowReplay,
  onRequestUpgrade,
  onSaveSessionToHistory,
}: Props) {
  const [roomsList, setRoomsList] = useState<RoomListItem[]>([]);
  const [loadingRooms, setLoadingRooms] = useState(true);
  const [activeRoom, setActiveRoom] = useState<ClassroomRoom | null>(null);
  const [remoteCursors, setRemoteCursors] = useState<Record<string, RemoteCursor>>({});
  const [wsConnected, setWsConnected] = useState(false);

  // Create & Join form state
  const [createTitle, setCreateTitle] = useState('');
  const [createTopic, setCreateTopic] = useState('');
  const [createMode, setCreateMode] = useState<ClassroomMode>('classroom_small');
  const [createMaxParticipants, setCreateMaxParticipants] = useState(15);
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [lobbyError, setLobbyError] = useState<string | null>(null);
  const [creatingRoom, setCreatingRoom] = useState(false);

  // Live room controls
  const [sideTab, setSideTab] = useState<SideTab>('ai');
  const [chatInput, setChatInput] = useState('');
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptionsText, setPollOptionsText] = useState('Option A\nOption B\nOption C');
  const [materialTitle, setMaterialTitle] = useState('');
  const [materialContent, setMaterialContent] = useState('');
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [loadingLesson, setLoadingLesson] = useState(false);
  const [loadingInterrupt, setLoadingInterrupt] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [roomGatewayMeta, setRoomGatewayMeta] = useState<GatewayMetaBadge | null>(null);
  const [wsNotice, setWsNotice] = useState<string | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);

  async function fetchRooms() {
    setLoadingRooms(true);
    try {
      const res = await fetch('/api/rooms');
      const data = await res.json();
      if (res.ok && Array.isArray(data.rooms)) {
        setRoomsList(data.rooms);
      }
    } catch {
      // ignore transient errors
    } finally {
      setLoadingRooms(false);
    }
  }

  useEffect(() => {
    void fetchRooms();
  }, []);

  useEffect(() => {
    if (initialRoomId && !activeRoom) {
      void joinRoomByIdOrCode(initialRoomId);
    }
  }, [initialRoomId]);

  async function joinRoomByIdOrCode(idOrCode: string) {
    setLobbyError(null);
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(idOrCode.trim())}`);
      const data = await res.json();
      if (!res.ok || !data.room) {
        setLobbyError(data.error || 'Classroom not found. Check the invite code.');
        return;
      }
      setActiveRoom(data.room as ClassroomRoom);
    } catch {
      setLobbyError('Unable to reach classroom server.');
    }
  }

  // WebSocket lifecycle tied to activeRoom.id
  useEffect(() => {
    if (!activeRoom?.id) return;
    const roomId = activeRoom.id;
    let closedByUser = false;

    function connect() {
      const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
      const role = activeRoom?.hostId === profile.uid ? 'host' : 'participant';
      const url = `${proto}://${window.location.host}/ws?roomId=${encodeURIComponent(roomId)}&participantId=${encodeURIComponent(profile.uid)}&name=${encodeURIComponent(profile.displayName || 'Learner')}&role=${role}`;
      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => {
        setWsConnected(true);
        setWsNotice(null);
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as { type: string; [key: string]: unknown };
          if (msg.type === 'room:init' && msg.room) {
            setActiveRoom(msg.room as ClassroomRoom);
          } else if (msg.type === 'board:op' && Array.isArray(msg.elements)) {
            setActiveRoom((prev) =>
              prev ? { ...prev, elements: msg.elements as ClassroomRoom['elements'] } : prev
            );
          } else if (msg.type === 'cursor:moved') {
            const cursor = msg as unknown as RemoteCursor;
            setRemoteCursors((prev) => ({ ...prev, [cursor.participantId]: cursor }));
          } else if (msg.type === 'participants:updated') {
            setActiveRoom((prev) =>
              prev
                ? {
                    ...prev,
                    participants: msg.participants as ClassroomParticipant[],
                    attendanceLog: msg.attendanceLog as ClassroomRoom['attendanceLog'],
                  }
                : prev
            );
          } else if (msg.type === 'chat:message' && msg.message) {
            const incoming = msg.message as ClassroomMessage;
            setActiveRoom((prev) => {
              if (!prev) return prev;
              if (prev.messages.some((m) => m.id === incoming.id)) return prev;
              return { ...prev, messages: [...prev.messages, incoming] };
            });
          } else if (msg.type === 'polls:updated') {
            setActiveRoom((prev) =>
              prev ? { ...prev, polls: msg.polls as ClassroomPoll[] } : prev
            );
          } else if (msg.type === 'materials:updated') {
            setActiveRoom((prev) =>
              prev ? { ...prev, materials: msg.materials as SharedMaterial[] } : prev
            );
          } else if (msg.type === 'snapshots:updated') {
            setActiveRoom((prev) =>
              prev ? { ...prev, snapshots: msg.snapshots as ClassroomRoom['snapshots'] } : prev
            );
          } else if (msg.type === 'orchestration:updated' && msg.orchestration) {
            setActiveRoom((prev) =>
              prev ? { ...prev, orchestration: msg.orchestration as ClassroomRoom['orchestration'] } : prev
            );
          } else if (msg.type === 'error' && typeof msg.error === 'string') {
            setWsNotice(msg.error);
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (!closedByUser) {
          reconnectTimerRef.current = window.setTimeout(connect, 1800);
        }
      };
    }

    connect();

    return () => {
      closedByUser = true;
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
      }
      wsRef.current?.close();
      wsRef.current = null;
      setRemoteCursors({});
    };
  }, [activeRoom?.id, profile.uid, profile.displayName]);

  function sendWs(payload: Record<string, unknown>) {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
    }
  }

  async function handleCreateRoom(e: React.FormEvent) {
    e.preventDefault();
    if (!createTitle.trim()) {
      setLobbyError('Enter a classroom title.');
      return;
    }
    setCreatingRoom(true);
    setLobbyError(null);
    try {
      const res = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: profile.uid,
          hostName: profile.displayName,
          title: createTitle.trim(),
          topic: createTopic.trim() || createTitle.trim(),
          mode: createMode,
          maxParticipants: createMaxParticipants,
          audience: profile.audience,
          experienceLevel: profile.experienceLevel,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 403 && data.requiredPlan) {
          onRequestUpgrade(data.error);
        }
        setLobbyError(data.error || 'Could not create classroom.');
        return;
      }
      setCreateTitle('');
      setCreateTopic('');
      setActiveRoom(data.room as ClassroomRoom);
      void fetchRooms();
    } catch {
      setLobbyError('Network error creating classroom.');
    } finally {
      setCreatingRoom(false);
    }
  }

  const me = useMemo(
    () => activeRoom?.participants.find((p) => p.id === profile.uid) || null,
    [activeRoom?.participants, profile.uid]
  );
  const isHost = activeRoom?.hostId === profile.uid || me?.role === 'host';
  const canDraw = Boolean(isHost || (me?.canDraw ?? true));
  const onlineHumanCount = useMemo(
    () =>
      activeRoom
        ? activeRoom.participants.filter((p) => p.role !== 'ai_teacher' && p.online).length
        : 0,
    [activeRoom]
  );

  async function handleRoomStartLesson(params: {
    topic: string;
    sourceType: 'topic' | 'course' | 'document';
    documentText?: string;
    capability?: AiCapability;
  }) {
    if (!activeRoom) return;
    setLoadingLesson(true);
    setAiError(null);
    try {
      const res = await fetch('/api/ai/lesson', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: profile.uid,
          roomId: activeRoom.id,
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
        if (res.status === 403 && data.requiredPlan) {
          onRequestUpgrade(data.error);
        }
        setAiError(data.error || 'Failed to generate classroom lesson.');
      } else if (data.gatewayMeta) {
        setRoomGatewayMeta(data.gatewayMeta as GatewayMetaBadge);
      }
    } catch {
      setAiError('Network error generating classroom lesson.');
    } finally {
      setLoadingLesson(false);
    }
  }

  async function handleRoomInterrupt(question: string, capability?: AiCapability) {
    if (!activeRoom) return;
    setLoadingInterrupt(true);
    setAiError(null);
    const step = activeRoom.orchestration.steps[activeRoom.orchestration.currentStepIndex];
    try {
      const res = await fetch('/api/ai/interrupt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: profile.uid,
          roomId: activeRoom.id,
          question,
          askedBy: profile.displayName,
          topic: activeRoom.topic,
          currentStepTitle: step?.title || activeRoom.topic,
          currentStepSummary: step?.explanation || '',
          audience: profile.audience,
          experienceLevel: profile.experienceLevel,
          capability,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 403 && data.requiredPlan) {
          onRequestUpgrade(data.error);
        }
        setAiError(data.error || 'Failed to answer question.');
      } else if (data.gatewayMeta) {
        setRoomGatewayMeta(data.gatewayMeta as GatewayMetaBadge);
      }
    } catch {
      setAiError('Network error answering question.');
    } finally {
      setLoadingInterrupt(false);
    }
  }

  async function handleOrchestrationAction(action: 'next' | 'resume' | 'jump', stepIndex?: number) {
    if (!activeRoom) return;
    await fetch(`/api/rooms/${encodeURIComponent(activeRoom.id)}/orchestration`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, stepIndex }),
    });
  }

  async function handleGenerateSessionSummary() {
    if (!activeRoom) return;
    setSummaryLoading(true);
    try {
      const res = await fetch('/api/ai/summarize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: profile.uid,
          roomId: activeRoom.id,
          topic: activeRoom.topic,
          messages: activeRoom.messages,
        }),
      });
      const data = await res.json();
      if (res.ok && data.summary) {
        setActiveRoom((prev) => (prev ? { ...prev, sessionSummary: data.summary } : prev));
        await onSaveSessionToHistory({
          id: activeRoom.id,
          mode: activeRoom.mode === 'classroom_large' ? 'classroom_large' : 'classroom_small',
          title: activeRoom.title,
          topic: activeRoom.topic,
          summary: data.summary,
          conceptProgress: activeRoom.orchestration.conceptProgress,
          attendanceCount: activeRoom.attendanceLog.length || onlineHumanCount,
        });
        setWsNotice('Session summary generated and saved to History.');
      }
    } finally {
      setSummaryLoading(false);
    }
  }

  // LOBBY VIEW
  if (!activeRoom) {
    return (
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-8 space-y-8">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-6">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
              <Users className="w-4 h-4" />
              SI-Tutor Live Classroom
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
              Collaborative AI-led teaching sessions
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Create a small cohort or large group room, share an invite link, and teach together on one live whiteboard.
            </p>
          </div>

          {/* Join by Invite Code */}
          <div className="flex items-center gap-2">
            <label htmlFor="invite-code-input" className="sr-only">
              Classroom invite code
            </label>
            <input
              id="invite-code-input"
              type="text"
              value={joinCodeInput}
              onChange={(e) => setJoinCodeInput(e.target.value)}
              placeholder="Invite code (e.g. CALC-101)"
              className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
            <button
              type="button"
              onClick={() => joinCodeInput.trim() && void joinRoomByIdOrCode(joinCodeInput)}
              className="px-4 py-2 rounded-lg text-sm font-semibold bg-emerald-600 text-white hover:bg-emerald-700 whitespace-nowrap cursor-pointer"
            >
              Join Code
            </button>
          </div>
        </div>

        {lobbyError && (
          <div
            role="alert"
            className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-sm text-rose-800 dark:text-rose-200"
          >
            {lobbyError}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Create Classroom Form */}
          <form
            onSubmit={handleCreateRoom}
            className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4"
          >
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              Host a New Classroom
            </h2>

            <div className="space-y-1.5">
              <label htmlFor="room-title" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Session Title
              </label>
              <input
                id="room-title"
                type="text"
                value={createTitle}
                onChange={(e) => setCreateTitle(e.target.value)}
                placeholder="e.g. Financial Modeling Cohort #4"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="room-topic" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Teaching Topic
              </label>
              <input
                id="room-topic"
                type="text"
                value={createTopic}
                onChange={(e) => setCreateTopic(e.target.value)}
                placeholder="e.g. Discounted Cash Flow & Sensitivity Analysis"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label htmlFor="room-mode" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Group Scale
                </label>
                <select
                  id="room-mode"
                  value={createMode}
                  onChange={(e) => {
                    const m = e.target.value as ClassroomMode;
                    setCreateMode(m);
                    setCreateMaxParticipants(m === 'classroom_large' ? 50 : 5);
                  }}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  <option value="classroom_small">Small Group (Free up to 5)</option>
                  <option value="classroom_large">Large Group (Pro up to 250)</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="room-cap" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Max Participants
                </label>
                <input
                  id="room-cap"
                  type="number"
                  min={2}
                  max={250}
                  value={createMaxParticipants}
                  onChange={(e) => setCreateMaxParticipants(Number(e.target.value) || 5)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 tabular-nums"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={creatingRoom}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
            >
              {creatingRoom ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              Create & Open Classroom
            </button>
          </form>

          {/* Active Classrooms Directory */}
          <div className="lg:col-span-7 space-y-4">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              Active Live Classrooms
            </h2>

            {loadingRooms ? (
              <div className="p-8 text-center text-sm text-slate-500">Loading classrooms...</div>
            ) : roomsList.length === 0 ? (
              <div className="p-8 text-center bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-sm text-slate-500">
                No active rooms yet. Create one on the left to begin.
              </div>
            ) : (
              <div className="space-y-3">
                {roomsList.map((room) => (
                  <div
                    key={room.id}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4"
                  >
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                          {room.inviteCode}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>Host: {room.hostName}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          {room.onlineCount} / {room.maxParticipants} active
                        </span>
                      </div>
                      <h3 className="text-base font-semibold text-slate-900 dark:text-white truncate">
                        {room.title}
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-slate-300 truncate">
                        Topic: {room.topic}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => void joinRoomByIdOrCode(room.id)}
                      className="px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Join Classroom
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // LIVE ROOM VIEW
  const inviteUrl = `${window.location.origin}/?room=${encodeURIComponent(activeRoom.id)}`;

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-5 space-y-4">
      {/* Live Room Header Strip */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-0.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
              {activeRoom.inviteCode}
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">
              {onlineHumanCount} / {activeRoom.maxParticipants} participants
            </span>
            <span aria-hidden="true">·</span>
            <span>{wsConnected ? 'Live sync connected' : 'Reconnecting...'}</span>
          </div>
          <h1 className="text-lg font-bold text-slate-900 dark:text-white truncate">
            {activeRoom.title}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(inviteUrl);
              setCopiedInvite(true);
              setTimeout(() => setCopiedInvite(false), 2000);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            {copiedInvite ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedInvite ? 'Link Copied' : 'Share Invite'}
          </button>

          <button
            type="button"
            onClick={() => sendWs({ type: 'hand:toggle' })}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border whitespace-nowrap ${
              me?.handRaised
                ? 'bg-amber-500 text-white border-amber-500'
                : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Hand className="w-3.5 h-3.5" />
            {me?.handRaised ? 'Lower Hand' : 'Raise Hand'}
          </button>

          <button
            type="button"
            disabled={summaryLoading}
            onClick={handleGenerateSessionSummary}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            {summaryLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
            Summarize & Save
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveRoom(null);
              void fetchRooms();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-900 hover:bg-rose-50 dark:hover:bg-rose-950/30 whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            Leave
          </button>
        </div>
      </div>

      {wsNotice && (
        <div className="px-4 py-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-900 dark:text-emerald-200">
          {wsNotice}
        </div>
      )}

      {activeRoom.sessionSummary && (
        <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 whitespace-pre-line">
          <strong className="text-slate-900 dark:text-white">Session Summary: </strong>
          {activeRoom.sessionSummary}
        </div>
      )}

      {/* Main Split: Whiteboard + Side Collaboration Deck */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-8">
          <CollaborativeWhiteboard
            elements={activeRoom.elements}
            replayLog={activeRoom.replayLog}
            snapshots={activeRoom.snapshots}
            canDraw={canDraw}
            allowPdfExport={allowPdfExport}
            allowReplay={allowReplay}
            actorId={profile.uid}
            actorName={profile.displayName}
            remoteCursors={Object.values(remoteCursors)}
            onOperation={(op: BoardOperation) => sendWs({ type: 'board:op', op })}
            onCursorMove={(x, y) => sendWs({ type: 'cursor:move', x, y })}
            onSaveSnapshot={(title) => sendWs({ type: 'snapshot:save', title })}
            onRestoreSnapshot={(snap) =>
              sendWs({
                type: 'board:op',
                op: {
                  kind: 'replace_all',
                  elements: snap.elements,
                  actorId: profile.uid,
                  actorName: profile.displayName,
                  at: Date.now(),
                },
              })
            }
            onRequestUpgrade={onRequestUpgrade}
          />
        </div>

        <div className="xl:col-span-4 space-y-3">
          {/* Segmented Collaboration Tabs */}
          <div className="grid grid-cols-5 gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
            {(
              [
                { id: 'ai', label: 'Teacher' },
                { id: 'chat', label: 'Chat' },
                { id: 'people', label: `People` },
                { id: 'polls', label: 'Polls' },
                { id: 'materials', label: 'Files' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSideTab(tab.id)}
                className={`py-1.5 px-1 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  sideTab === tab.id
                    ? 'bg-white dark:bg-slate-800 text-emerald-700 dark:text-emerald-400 shadow-2xs font-semibold'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {sideTab === 'ai' && (
            <TeachingOrchestratorPanel
              orchestration={activeRoom.orchestration}
              audience={profile.audience}
              experienceLevel={profile.experienceLevel}
              loadingLesson={loadingLesson}
              loadingInterrupt={loadingInterrupt}
              errorMessage={aiError}
              gatewayMeta={roomGatewayMeta}
              onStartLesson={handleRoomStartLesson}
              onInterruptQuestion={handleRoomInterrupt}
              onResumeLesson={() => void handleOrchestrationAction('resume')}
              onNextConcept={() => void handleOrchestrationAction('next')}
              onJumpConcept={(idx) => void handleOrchestrationAction('jump', idx)}
            />
          )}

          {sideTab === 'chat' && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col h-[540px]">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-white">
                  <MessageSquare className="w-4 h-4 text-emerald-600" />
                  Live Classroom Feed
                </span>
                <span className="text-xs text-slate-500 tabular-nums">
                  {activeRoom.messages.length} messages
                </span>
              </div>

              <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
                {activeRoom.messages.map((m) => (
                  <div
                    key={m.id}
                    className={`p-2.5 rounded-lg text-xs space-y-1 border ${
                      m.senderRole === 'ai_teacher'
                        ? 'bg-emerald-50/80 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900'
                        : m.type === 'question'
                          ? 'bg-amber-50/70 dark:bg-amber-950/20 border-amber-200 dark:border-amber-900'
                          : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {m.senderName}
                      </span>
                      <span className="text-[11px] text-slate-400 tabular-nums">
                        {new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                    <p className="text-slate-700 dark:text-slate-300 leading-relaxed">{m.text}</p>
                  </div>
                ))}
              </div>

              <div className="p-3 border-t border-slate-200 dark:border-slate-800 flex gap-2">
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && chatInput.trim()) {
                      sendWs({ type: 'chat:send', text: chatInput.trim(), messageType: 'chat' });
                      setChatInput('');
                    }
                  }}
                  placeholder={me?.canChat === false ? 'Chat muted by host' : 'Send message to room...'}
                  disabled={me?.canChat === false && !isHost}
                  className="flex-1 px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  disabled={!chatInput.trim() || (me?.canChat === false && !isHost)}
                  onClick={() => {
                    sendWs({ type: 'chat:send', text: chatInput.trim(), messageType: 'chat' });
                    setChatInput('');
                  }}
                  className="p-2 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40"
                >
                  <Send className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {sideTab === 'people' && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4 max-h-[540px] overflow-y-auto">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white inline-flex items-center gap-1.5">
                  <Shield className="w-4 h-4 text-emerald-600" />
                  Participants & Host Moderation
                </h3>
                <span className="text-xs text-slate-500 tabular-nums">
                  {activeRoom.attendanceLog.length} total attended
                </span>
              </div>

              <div className="space-y-2">
                {activeRoom.participants.map((p) => (
                  <div
                    key={p.id}
                    className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: p.color }}
                        />
                        <span className="truncate">{p.name}</span>
                        {p.handRaised && (
                          <span className="text-amber-600 font-semibold">· Hand Raised</span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 pl-4">
                        {p.role === 'ai_teacher' ? 'AI Instructor' : p.role} ·{' '}
                        {p.online ? 'Online' : 'Offline'}
                      </div>
                    </div>

                    {isHost && p.role === 'participant' && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            sendWs({
                              type: 'host:permission',
                              targetId: p.id,
                              canDraw: !p.canDraw,
                            })
                          }
                          className={`px-2 py-1 rounded text-[11px] font-medium border ${
                            p.canDraw
                              ? 'border-emerald-300 text-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 dark:text-emerald-300'
                              : 'border-slate-300 text-slate-500'
                          }`}
                        >
                          {p.canDraw ? 'Draw On' : 'Draw Off'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            sendWs({
                              type: 'host:permission',
                              targetId: p.id,
                              canChat: !p.canChat,
                            })
                          }
                          className={`px-2 py-1 rounded text-[11px] font-medium border ${
                            p.canChat
                              ? 'border-emerald-300 text-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 dark:text-emerald-300'
                              : 'border-slate-300 text-slate-500'
                          }`}
                        >
                          {p.canChat ? 'Chat On' : 'Muted'}
                        </button>
                        {p.handRaised && (
                          <button
                            type="button"
                            onClick={() =>
                              sendWs({
                                type: 'host:permission',
                                targetId: p.id,
                                handRaised: false,
                              })
                            }
                            className="px-2 py-1 rounded text-[11px] font-medium border border-amber-300 text-amber-800"
                          >
                            Lower
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {sideTab === 'polls' && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4 max-h-[540px] overflow-y-auto">
              <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-white">
                <BarChart2 className="w-4 h-4 text-emerald-600" />
                Live Classroom Polls
              </div>

              {isHost && (
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                  <input
                    type="text"
                    value={pollQuestion}
                    onChange={(e) => setPollQuestion(e.target.value)}
                    placeholder="Poll question..."
                    className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  />
                  <textarea
                    rows={3}
                    value={pollOptionsText}
                    onChange={(e) => setPollOptionsText(e.target.value)}
                    placeholder="One option per line"
                    className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const opts = pollOptionsText
                        .split('\n')
                        .map((s) => s.trim())
                        .filter(Boolean);
                      if (pollQuestion.trim() && opts.length >= 2) {
                        sendWs({ type: 'poll:create', question: pollQuestion.trim(), options: opts });
                        setPollQuestion('');
                      }
                    }}
                    className="px-3 py-1.5 rounded-md text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700"
                  >
                    Launch Poll
                  </button>
                </div>
              )}

              {activeRoom.polls.length === 0 ? (
                <p className="text-xs text-slate-500">No polls launched yet.</p>
              ) : (
                <div className="space-y-3">
                  {activeRoom.polls.map((poll) => {
                    const totalVotes = poll.options.reduce((acc, o) => acc + o.votes, 0);
                    const myVote = poll.voterIds[profile.uid];
                    return (
                      <div
                        key={poll.id}
                        className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {poll.question}
                          </div>
                          {isHost && poll.isOpen && (
                            <button
                              type="button"
                              onClick={() => sendWs({ type: 'poll:close', pollId: poll.id })}
                              className="text-[11px] text-slate-500 hover:text-rose-600 shrink-0"
                            >
                              Close
                            </button>
                          )}
                        </div>
                        <div className="space-y-1.5">
                          {poll.options.map((opt) => {
                            const pct = totalVotes ? Math.round((opt.votes / totalVotes) * 100) : 0;
                            const chosen = myVote === opt.id;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                disabled={!poll.isOpen}
                                onClick={() =>
                                  sendWs({ type: 'poll:vote', pollId: poll.id, optionId: opt.id })
                                }
                                className={`w-full text-left p-2 rounded border text-xs transition-colors ${
                                  chosen
                                    ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/30'
                                    : 'border-slate-200 dark:border-slate-800 hover:border-emerald-400'
                                }`}
                              >
                                <div className="flex justify-between font-medium text-slate-800 dark:text-slate-200">
                                  <span>{opt.text}</span>
                                  <span className="tabular-nums">{pct}% ({opt.votes})</span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {sideTab === 'materials' && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4 max-h-[540px] overflow-y-auto">
              <div className="text-sm font-semibold text-slate-900 dark:text-white">
                Shared Learning Materials
              </div>

              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                <input
                  type="text"
                  value={materialTitle}
                  onChange={(e) => setMaterialTitle(e.target.value)}
                  placeholder="Material title..."
                  className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                />
                <textarea
                  rows={3}
                  value={materialContent}
                  onChange={(e) => setMaterialContent(e.target.value)}
                  placeholder="Paste notes, exercise prompt, or document text..."
                  className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (materialTitle.trim() && materialContent.trim()) {
                      sendWs({
                        type: 'material:add',
                        title: materialTitle.trim(),
                        content: materialContent.trim(),
                        kind: 'document',
                      });
                      setMaterialTitle('');
                      setMaterialContent('');
                    }
                  }}
                  className="px-3 py-1.5 rounded-md text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700"
                >
                  Share with Room
                </button>
              </div>

              <div className="space-y-2.5">
                {activeRoom.materials.map((mat) => (
                  <div
                    key={mat.id}
                    className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {mat.title}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setSideTab('ai');
                          void handleRoomStartLesson({
                            topic: mat.title,
                            sourceType: 'document',
                            documentText: mat.content,
                          });
                        }}
                        className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                      >
                        Teach Document
                      </button>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-3">
                      {mat.content}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
