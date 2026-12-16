import { useEffect, useMemo, useRef, useState } from 'react';
import Konva from 'konva';
import katex from 'katex';
import { jsPDF } from 'jspdf';
import {
  ArrowRight,
  BookmarkPlus,
  Camera,
  Circle as CircleIcon,
  Download,
  Eraser,
  FileDown,
  Highlighter,
  History,
  MousePointer2,
  Pencil,
  Play,
  Pause,
  Redo2,
  Sigma,
  Square,
  Trash2,
  Type,
  Undo2,
} from 'lucide-react';
import type {
  BoardOperation,
  BoardReplayEntry,
  BoardSnapshot,
  GraphElement,
  MathElement,
  WhiteboardElement,
  WhiteboardTool,
} from '../shared/types';
import { buildReplayStateAt } from '../utils/whiteboard';

export interface RemoteCursor {
  participantId: string;
  name: string;
  color: string;
  x: number;
  y: number;
}

interface Props {
  elements: WhiteboardElement[];
  replayLog: BoardReplayEntry[];
  snapshots: BoardSnapshot[];
  canDraw: boolean;
  allowPdfExport: boolean;
  allowReplay: boolean;
  actorId: string;
  actorName: string;
  remoteCursors?: RemoteCursor[];
  onOperation: (op: BoardOperation) => void;
  onCursorMove?: (x: number, y: number) => void;
  onSaveSnapshot?: (title: string) => void;
  onRestoreSnapshot?: (snapshot: BoardSnapshot) => void;
  onRequestUpgrade?: (reason: string) => void;
}

const LOGICAL_WIDTH = 960;
const LOGICAL_HEIGHT = 560;

const STROKE_COLORS = ['#059669', '#0f172a', '#0284c7', '#d97706', '#dc2626'];

function renderGraphToGroup(group: Konva.Group, el: GraphElement) {
  const padL = 44;
  const padR = 16;
  const padT = 34;
  const padB = 34;
  const plotW = Math.max(80, el.width - padL - padR);
  const plotH = Math.max(60, el.height - padT - padB);

  // Card surface
  group.add(
    new Konva.Rect({
      x: 0,
      y: 0,
      width: el.width,
      height: el.height,
      fill: '#ffffff',
      stroke: '#cbd5e1',
      strokeWidth: 1.5,
      cornerRadius: 10,
    })
  );

  // Title
  group.add(
    new Konva.Text({
      x: 14,
      y: 10,
      text: el.title,
      fontSize: 13,
      fontStyle: 'bold',
      fill: '#0f172a',
      width: el.width - 28,
    })
  );

  const allPoints = el.series.flatMap((s) => s.points);
  const xs = allPoints.map((p) => p.x);
  const ys = allPoints.map((p) => p.y);
  const minX = xs.length ? Math.min(...xs) : 0;
  const maxX = xs.length ? Math.max(...xs) : 10;
  const minY = ys.length ? Math.min(...ys, 0) : 0;
  const maxY = ys.length ? Math.max(...ys) : 10;
  const spanX = maxX - minX || 1;
  const spanY = maxY - minY || 1;

  // Gridlines
  for (let i = 0; i <= 4; i += 1) {
    const gy = padT + (plotH * i) / 4;
    group.add(
      new Konva.Line({
        points: [padL, gy, padL + plotW, gy],
        stroke: '#e2e8f0',
        strokeWidth: 1,
      })
    );
    const valY = (maxY - (spanY * i) / 4).toFixed(1).replace(/\.0$/, '');
    group.add(
      new Konva.Text({
        x: 4,
        y: gy - 6,
        width: padL - 8,
        align: 'right',
        text: valY,
        fontSize: 10,
        fill: '#64748b',
      })
    );
  }

  // Axes
  group.add(
    new Konva.Line({
      points: [padL, padT, padL, padT + plotH, padL + plotW, padT + plotH],
      stroke: '#334155',
      strokeWidth: 1.5,
    })
  );

  // Axis labels
  group.add(
    new Konva.Text({
      x: padL,
      y: padT + plotH + 10,
      width: plotW,
      align: 'center',
      text: `${el.xLabel} (${minX} to ${maxX})`,
      fontSize: 10,
      fill: '#475569',
    })
  );

  // Series lines & dots
  el.series.forEach((s, sIdx) => {
    const flat: number[] = [];
    const mapped: Array<{ px: number; py: number }> = [];
    for (const pt of s.points) {
      const px = padL + ((pt.x - minX) / spanX) * plotW;
      const py = padT + plotH - ((pt.y - minY) / spanY) * plotH;
      flat.push(px, py);
      mapped.push({ px, py });
    }
    if (flat.length >= 4) {
      group.add(
        new Konva.Line({
          points: flat,
          stroke: s.color || '#059669',
          strokeWidth: 2.5,
          tension: 0.2,
        })
      );
    }
    for (const m of mapped) {
      group.add(
        new Konva.Circle({
          x: m.px,
          y: m.py,
          radius: 3.5,
          fill: s.color || '#059669',
        })
      );
    }
    // Legend label
    group.add(
      new Konva.Text({
        x: padL + sIdx * 130,
        y: padT - 14,
        text: `— ${s.label}`,
        fontSize: 10,
        fontStyle: 'bold',
        fill: s.color || '#059669',
      })
    );
  });
}

export function CollaborativeWhiteboard({
  elements,
  replayLog,
  snapshots,
  canDraw,
  allowPdfExport,
  allowReplay,
  actorId,
  actorName,
  remoteCursors = [],
  onOperation,
  onCursorMove,
  onSaveSnapshot,
  onRestoreSnapshot,
  onRequestUpgrade,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<Konva.Stage | null>(null);
  const layerRef = useRef<Konva.Layer | null>(null);
  const draftLayerRef = useRef<Konva.Layer | null>(null);
  const mathGroupsRef = useRef<Konva.Group[]>([]);

  const [tool, setTool] = useState<WhiteboardTool>('pen');
  const [strokeColor, setStrokeColor] = useState<string>('#059669');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [undoStack, setUndoStack] = useState<BoardOperation[]>([]);
  const [redoStack, setRedoStack] = useState<BoardOperation[]>([]);

  // Inline modal states (never window.prompt!)
  const [pendingTextPos, setPendingTextPos] = useState<{ x: number; y: number; mode: 'text' | 'math' } | null>(null);
  const [textDraft, setTextDraft] = useState('');
  const [snapshotDialogOpen, setSnapshotDialogOpen] = useState(false);
  const [snapshotTitle, setSnapshotTitle] = useState('');
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // Replay mode
  const [replayMode, setReplayMode] = useState(false);
  const [replayIndex, setReplayIndex] = useState<number>(0);
  const [replayPlaying, setReplayPlaying] = useState(false);

  const activeElements = useMemo(() => {
    if (!replayMode) return elements;
    return buildReplayStateAt(replayLog, replayIndex);
  }, [elements, replayIndex, replayLog, replayMode]);

  const mathElements = useMemo(
    () => activeElements.filter((e): e is MathElement => e.type === 'math'),
    [activeElements]
  );

  const selectedElement = useMemo(
    () => activeElements.find((e) => e.id === selectedId) || null,
    [activeElements, selectedId]
  );

  // Refs so Konva event listeners always read latest props/state without recreating Stage
  const toolRef = useRef(tool);
  const colorRef = useRef(strokeColor);
  const canDrawRef = useRef(canDraw && !replayMode);
  const actorRef = useRef({ actorId, actorName });
  const onOpRef = useRef(onOperation);
  const onCursorRef = useRef(onCursorMove);

  toolRef.current = tool;
  colorRef.current = strokeColor;
  canDrawRef.current = canDraw && !replayMode;
  actorRef.current = { actorId, actorName };
  onOpRef.current = onOperation;
  onCursorRef.current = onCursorMove;

  function pushAndEmit(op: BoardOperation) {
    setUndoStack((prev) => [...prev.slice(-30), op]);
    setRedoStack([]);
    onOpRef.current(op);
  }

  // Initialize Konva Stage once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const stage = new Konva.Stage({
      container,
      width: LOGICAL_WIDTH,
      height: LOGICAL_HEIGHT,
    });

    const mainLayer = new Konva.Layer();
    const draftLayer = new Konva.Layer();
    stage.add(mainLayer);
    stage.add(draftLayer);

    stageRef.current = stage;
    layerRef.current = mainLayer;
    draftLayerRef.current = draftLayer;

    let isDrawing = false;
    let startPos: { x: number; y: number } | null = null;
    let draftShape: Konva.Shape | null = null;
    let currentPoints: number[] = [];
    let lastCursorEmit = 0;

    const getScaledPointer = () => {
      const pos = stage.getPointerPosition();
      if (!pos) return null;
      return {
        x: Math.round(Math.max(0, Math.min(LOGICAL_WIDTH, pos.x))),
        y: Math.round(Math.max(0, Math.min(LOGICAL_HEIGHT, pos.y))),
      };
    };

    stage.on('mousemove touchmove', () => {
      const pt = getScaledPointer();
      if (!pt) return;

      const now = Date.now();
      if (onCursorRef.current && now - lastCursorEmit > 50) {
        lastCursorEmit = now;
        onCursorRef.current(pt.x, pt.y);
      }

      if (!isDrawing || !startPos || !draftShape) return;

      const activeTool = toolRef.current;
      if (activeTool === 'pen') {
        currentPoints = [...currentPoints, pt.x, pt.y];
        (draftShape as Konva.Line).points(currentPoints);
      } else if (activeTool === 'rect' || activeTool === 'highlight') {
        const x = Math.min(startPos.x, pt.x);
        const y = Math.min(startPos.y, pt.y);
        const w = Math.abs(pt.x - startPos.x);
        const h = Math.abs(pt.y - startPos.y);
        (draftShape as Konva.Rect).setAttrs({ x, y, width: w, height: h });
      } else if (activeTool === 'circle') {
        const r = Math.hypot(pt.x - startPos.x, pt.y - startPos.y);
        (draftShape as Konva.Circle).radius(Math.max(8, r));
      } else if (activeTool === 'arrow') {
        (draftShape as Konva.Arrow).points([startPos.x, startPos.y, pt.x, pt.y]);
      }
      draftLayer.batchDraw();
    });

    stage.on('mousedown touchstart', (evt) => {
      const pt = getScaledPointer();
      if (!pt) return;

      const activeTool = toolRef.current;
      if (activeTool === 'select' || activeTool === 'eraser') {
        if (evt.target === stage) {
          setSelectedId(null);
        }
        return;
      }

      if (!canDrawRef.current) {
        setStatusNotice('Drawing is disabled by the host or while in replay mode.');
        return;
      }

      if (activeTool === 'text' || activeTool === 'math') {
        setPendingTextPos({ x: pt.x, y: pt.y, mode: activeTool });
        setTextDraft('');
        return;
      }

      isDrawing = true;
      startPos = pt;
      const color = colorRef.current;

      if (activeTool === 'pen') {
        currentPoints = [pt.x, pt.y];
        draftShape = new Konva.Line({
          points: currentPoints,
          stroke: color,
          strokeWidth: 2.5,
          lineCap: 'round',
          lineJoin: 'round',
          tension: 0.4,
        });
      } else if (activeTool === 'rect' || activeTool === 'highlight') {
        draftShape = new Konva.Rect({
          x: pt.x,
          y: pt.y,
          width: 1,
          height: 1,
          stroke: activeTool === 'highlight' ? color : color,
          fill: activeTool === 'highlight' ? 'rgba(16, 185, 129, 0.16)' : 'rgba(255,255,255,0.6)',
          strokeWidth: activeTool === 'highlight' ? 1 : 2,
          cornerRadius: 6,
        });
      } else if (activeTool === 'circle') {
        draftShape = new Konva.Circle({
          x: pt.x,
          y: pt.y,
          radius: 8,
          stroke: color,
          fill: 'rgba(16, 185, 129, 0.08)',
          strokeWidth: 2,
        });
      } else if (activeTool === 'arrow') {
        draftShape = new Konva.Arrow({
          points: [pt.x, pt.y, pt.x, pt.y],
          stroke: color,
          fill: color,
          strokeWidth: 2.2,
          pointerLength: 9,
          pointerWidth: 8,
        });
      }

      if (draftShape) {
        draftLayer.add(draftShape);
        draftLayer.batchDraw();
      }
    });

    const finishDrawing = () => {
      if (!isDrawing || !startPos || !draftShape) return;
      isDrawing = false;
      const pt = getScaledPointer() || startPos;
      const activeTool = toolRef.current;
      const color = colorRef.current;
      const { actorId: aId, actorName: aName } = actorRef.current;
      const now = Date.now();
      const id = `wb_${now}_${Math.random().toString(36).slice(2, 7)}`;

      let newElement: WhiteboardElement | null = null;
      if (activeTool === 'pen' && currentPoints.length >= 4) {
        newElement = {
          id,
          type: 'freehand',
          points: currentPoints,
          stroke: color,
          strokeWidth: 2.5,
          authorId: aId,
          authorName: aName,
          timestamp: now,
          version: 1,
        };
      } else if (activeTool === 'rect') {
        const w = Math.abs(pt.x - startPos.x);
        const h = Math.abs(pt.y - startPos.y);
        if (w >= 12 && h >= 12) {
          newElement = {
            id,
            type: 'rect',
            x: Math.min(startPos.x, pt.x),
            y: Math.min(startPos.y, pt.y),
            width: w,
            height: h,
            stroke: color,
            fill: '#ecfdf5',
            authorId: aId,
            authorName: aName,
            timestamp: now,
            version: 1,
          };
        }
      } else if (activeTool === 'highlight') {
        const w = Math.abs(pt.x - startPos.x);
        const h = Math.abs(pt.y - startPos.y);
        if (w >= 16 && h >= 14) {
          newElement = {
            id,
            type: 'highlight',
            x: Math.min(startPos.x, pt.x),
            y: Math.min(startPos.y, pt.y),
            width: w,
            height: h,
            color,
            authorId: aId,
            authorName: aName,
            timestamp: now,
            version: 1,
          };
        }
      } else if (activeTool === 'circle') {
        const radius = Math.round(Math.hypot(pt.x - startPos.x, pt.y - startPos.y));
        if (radius >= 10) {
          newElement = {
            id,
            type: 'circle',
            x: startPos.x,
            y: startPos.y,
            radius,
            stroke: color,
            fill: '#f0fdf4',
            authorId: aId,
            authorName: aName,
            timestamp: now,
            version: 1,
          };
        }
      } else if (activeTool === 'arrow') {
        const dist = Math.hypot(pt.x - startPos.x, pt.y - startPos.y);
        if (dist >= 12) {
          newElement = {
            id,
            type: 'arrow',
            points: [startPos.x, startPos.y, pt.x, pt.y],
            stroke: color,
            authorId: aId,
            authorName: aName,
            timestamp: now,
            version: 1,
          };
        }
      }

      draftLayer.destroyChildren();
      draftLayer.batchDraw();
      draftShape = null;
      startPos = null;
      currentPoints = [];

      if (newElement) {
        pushAndEmit({
          kind: 'create',
          element: newElement,
          actorId: aId,
          actorName: aName,
          at: now,
        });
      }
    };

    stage.on('mouseup touchend', finishDrawing);

    return () => {
      stage.destroy();
      stageRef.current = null;
      layerRef.current = null;
      draftLayerRef.current = null;
    };
  }, []);

  // Reconcile elements onto Konva Layer whenever activeElements change
  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    layer.destroyChildren();
    mathGroupsRef.current = [];

    // Subtle dot/hairline grid backdrop for export fidelity
    const bg = new Konva.Rect({
      x: 0,
      y: 0,
      width: LOGICAL_WIDTH,
      height: LOGICAL_HEIGHT,
      fill: '#ffffff',
      listening: false,
    });
    layer.add(bg);

    for (let gx = 40; gx < LOGICAL_WIDTH; gx += 40) {
      layer.add(
        new Konva.Line({
          points: [gx, 0, gx, LOGICAL_HEIGHT],
          stroke: '#f1f5f9',
          strokeWidth: 1,
          listening: false,
        })
      );
    }
    for (let gy = 40; gy < LOGICAL_HEIGHT; gy += 40) {
      layer.add(
        new Konva.Line({
          points: [0, gy, LOGICAL_WIDTH, gy],
          stroke: '#f1f5f9',
          strokeWidth: 1,
          listening: false,
        })
      );
    }

    for (const el of activeElements) {
      let node: Konva.Group | Konva.Shape | null = null;
      const isSelected = el.id === selectedId;

      if (el.type === 'freehand') {
        node = new Konva.Line({
          points: el.points,
          stroke: el.stroke,
          strokeWidth: el.strokeWidth,
          lineCap: 'round',
          lineJoin: 'round',
          tension: 0.4,
        });
      } else if (el.type === 'rect') {
        const grp = new Konva.Group({ x: el.x, y: el.y, draggable: canDrawRef.current && tool === 'select' });
        grp.add(
          new Konva.Rect({
            width: el.width,
            height: el.height,
            stroke: isSelected ? '#0284c7' : el.stroke,
            fill: el.fill || '#ecfdf5',
            strokeWidth: isSelected ? 2.5 : 1.75,
            cornerRadius: 8,
          })
        );
        if (el.label) {
          grp.add(
            new Konva.Text({
              x: 10,
              y: 10,
              width: el.width - 20,
              height: el.height - 20,
              text: el.label,
              fontSize: 13,
              fill: '#0f172a',
              verticalAlign: 'middle',
              align: 'center',
            })
          );
        }
        node = grp;
      } else if (el.type === 'circle') {
        const grp = new Konva.Group({ x: el.x, y: el.y, draggable: canDrawRef.current && tool === 'select' });
        grp.add(
          new Konva.Circle({
            radius: el.radius,
            stroke: isSelected ? '#0284c7' : el.stroke,
            fill: el.fill || '#f0fdf4',
            strokeWidth: isSelected ? 2.5 : 1.75,
          })
        );
        if (el.label) {
          grp.add(
            new Konva.Text({
              x: -el.radius + 8,
              y: -14,
              width: el.radius * 2 - 16,
              text: el.label,
              fontSize: 12,
              fill: '#0f172a',
              align: 'center',
            })
          );
        }
        node = grp;
      } else if (el.type === 'arrow') {
        const grp = new Konva.Group();
        grp.add(
          new Konva.Arrow({
            points: el.points,
            stroke: isSelected ? '#0284c7' : el.stroke,
            fill: isSelected ? '#0284c7' : el.stroke,
            strokeWidth: 2.2,
            pointerLength: 9,
            pointerWidth: 8,
          })
        );
        if (el.label) {
          const midX = (el.points[0] + el.points[2]) / 2 - 45;
          const midY = (el.points[1] + el.points[3]) / 2 - 18;
          grp.add(
            new Konva.Text({
              x: midX,
              y: midY,
              text: el.label,
              fontSize: 11,
              fontStyle: 'bold',
              fill: '#334155',
            })
          );
        }
        node = grp;
      } else if (el.type === 'text') {
        node = new Konva.Text({
          x: el.x,
          y: el.y,
          text: el.text,
          fontSize: el.fontSize,
          fontStyle: el.fontWeight === 'bold' ? 'bold' : 'normal',
          fill: el.color,
          draggable: canDrawRef.current && tool === 'select',
        });
      } else if (el.type === 'highlight') {
        const grp = new Konva.Group({ x: el.x, y: el.y, draggable: canDrawRef.current && tool === 'select' });
        grp.add(
          new Konva.Rect({
            width: el.width,
            height: el.height,
            fill: 'rgba(16, 185, 129, 0.14)',
            stroke: el.color || '#10b981',
            strokeWidth: 1.5,
            cornerRadius: 8,
          })
        );
        if (el.label) {
          grp.add(
            new Konva.Text({
              x: 12,
              y: 12,
              width: el.width - 24,
              text: el.label,
              fontSize: 13,
              fill: '#064e3b',
            })
          );
        }
        node = grp;
      } else if (el.type === 'math') {
        // Hidden interactively so crisp KaTeX overlay renders cleanly; revealed during PNG/PDF export
        const grp = new Konva.Group({
          x: el.x,
          y: el.y,
          opacity: 0,
          draggable: canDrawRef.current && tool === 'select',
        });
        grp.add(
          new Konva.Rect({
            width: 340,
            height: 54,
            fill: '#ecfdf5',
            stroke: '#a7f3d0',
            strokeWidth: 1,
            cornerRadius: 8,
          })
        );
        grp.add(
          new Konva.Text({
            x: 12,
            y: 16,
            width: 316,
            text: el.latex,
            fontSize: 13,
            fontFamily: 'monospace',
            fill: el.color || '#065f46',
          })
        );
        mathGroupsRef.current.push(grp);
        node = grp;
      } else if (el.type === 'graph') {
        const grp = new Konva.Group({ x: el.x, y: el.y, draggable: canDrawRef.current && tool === 'select' });
        renderGraphToGroup(grp, el);
        node = grp;
      }

      if (node) {
        const kNode = node as Konva.Node;
        kNode.on('click tap', () => {
          if (toolRef.current === 'eraser') {
            if (!canDrawRef.current) return;
            pushAndEmit({
              kind: 'delete',
              elementId: el.id,
              actorId: actorRef.current.actorId,
              actorName: actorRef.current.actorName,
              at: Date.now(),
            });
          } else {
            setSelectedId(el.id);
          }
        });

        kNode.on('dragend', () => {
          if (!canDrawRef.current) return;
          const nx = Math.round(kNode.x());
          const ny = Math.round(kNode.y());
          if ('x' in el && 'y' in el) {
            const updated: WhiteboardElement = {
              ...el,
              x: nx,
              y: ny,
              version: el.version + 1,
              timestamp: Date.now(),
              authorId: actorRef.current.actorId,
              authorName: actorRef.current.actorName,
            };
            pushAndEmit({
              kind: 'update',
              element: updated,
              actorId: actorRef.current.actorId,
              actorName: actorRef.current.actorName,
              at: Date.now(),
            });
          }
        });

        layer.add(node);
      }
    }

    layer.batchDraw();
  }, [activeElements, selectedId, tool]);

  // Replay timer
  useEffect(() => {
    if (!replayMode || !replayPlaying) return;
    const timer = setInterval(() => {
      setReplayIndex((prev) => {
        if (prev >= replayLog.length - 1) {
          setReplayPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, 550);
    return () => clearInterval(timer);
  }, [replayMode, replayPlaying, replayLog.length]);

  function handleUndo() {
    if (!canDraw || undoStack.length === 0) return;
    const last = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setRedoStack((prev) => [...prev, last]);
    if (last.kind === 'create') {
      onOperation({
        kind: 'delete',
        elementId: last.element.id,
        actorId,
        actorName,
        at: Date.now(),
      });
    } else if (last.kind === 'delete') {
      const removed = elements.find((e) => e.id === last.elementId);
      if (!removed && replayLog.length > 0) {
        const createdEntry = replayLog.find(
          (r) => r.op.kind === 'create' && r.op.element.id === last.elementId
        );
        if (createdEntry && createdEntry.op.kind === 'create') {
          onOperation({
            kind: 'create',
            element: createdEntry.op.element,
            actorId,
            actorName,
            at: Date.now(),
          });
        }
      }
    }
  }

  function handleRedo() {
    if (!canDraw || redoStack.length === 0) return;
    const nextOp = redoStack[redoStack.length - 1];
    setRedoStack((prev) => prev.slice(0, -1));
    setUndoStack((prev) => [...prev, nextOp]);
    onOperation(nextOp);
  }

  function handleCommitTextOrMath() {
    if (!pendingTextPos || !textDraft.trim()) {
      setPendingTextPos(null);
      return;
    }
    const now = Date.now();
    const id = `wb_${now}_${Math.random().toString(36).slice(2, 7)}`;
    if (pendingTextPos.mode === 'math') {
      pushAndEmit({
        kind: 'create',
        element: {
          id,
          type: 'math',
          x: pendingTextPos.x,
          y: pendingTextPos.y,
          latex: textDraft.trim(),
          color: strokeColor,
          authorId: actorId,
          authorName: actorName,
          timestamp: now,
          version: 1,
        },
        actorId,
        actorName,
        at: now,
      });
    } else {
      pushAndEmit({
        kind: 'create',
        element: {
          id,
          type: 'text',
          x: pendingTextPos.x,
          y: pendingTextPos.y,
          text: textDraft.trim(),
          fontSize: 16,
          color: strokeColor,
          authorId: actorId,
          authorName: actorName,
          timestamp: now,
          version: 1,
        },
        actorId,
        actorName,
        at: now,
      });
    }
    setPendingTextPos(null);
    setTextDraft('');
  }

  function exportStageDataUrl(): string | null {
    if (!stageRef.current) return null;
    for (const grp of mathGroupsRef.current) {
      grp.opacity(1);
    }
    layerRef.current?.batchDraw();
    try {
      return stageRef.current.toDataURL({ pixelRatio: 2 });
    } finally {
      for (const grp of mathGroupsRef.current) {
        grp.opacity(0);
      }
      layerRef.current?.batchDraw();
    }
  }

  function handleExportPng() {
    const dataUrl = exportStageDataUrl();
    if (!dataUrl) return;
    const link = document.createElement('a');
    link.download = `si-tutor-whiteboard-${Date.now()}.png`;
    link.href = dataUrl;
    link.click();
    setStatusNotice('Whiteboard exported as PNG.');
  }

  function handleExportPdf() {
    if (!allowPdfExport) {
      onRequestUpgrade?.('PDF whiteboard export requires a Pro Monthly or Pro Annual plan.');
      return;
    }
    const dataUrl = exportStageDataUrl();
    if (!dataUrl) return;
    const pdf = new jsPDF({ orientation: 'landscape', unit: 'px', format: [LOGICAL_WIDTH, LOGICAL_HEIGHT] });
    pdf.addImage(dataUrl, 'PNG', 0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);
    pdf.save(`si-tutor-board-${Date.now()}.pdf`);
    setStatusNotice('Whiteboard exported as PDF.');
  }

  function toggleReplay() {
    if (!allowReplay) {
      onRequestUpgrade?.('Interactive session replay requires a Pro Monthly or Pro Annual plan.');
      return;
    }
    if (!replayMode) {
      setReplayIndex(Math.max(0, replayLog.length - 1));
      setReplayMode(true);
      setReplayPlaying(false);
    } else {
      setReplayMode(false);
      setReplayPlaying(false);
    }
  }

  const tools: Array<{ id: WhiteboardTool; label: string; icon: typeof Pencil }> = [
    { id: 'select', label: 'Select / Move', icon: MousePointer2 },
    { id: 'pen', label: 'Freehand Pen', icon: Pencil },
    { id: 'rect', label: 'Rectangle Node', icon: Square },
    { id: 'circle', label: 'Circle Node', icon: CircleIcon },
    { id: 'arrow', label: 'Connector Arrow', icon: ArrowRight },
    { id: 'text', label: 'Text Note', icon: Type },
    { id: 'math', label: 'LaTeX Equation', icon: Sigma },
    { id: 'highlight', label: 'Highlight Box', icon: Highlighter },
    { id: 'eraser', label: 'Erase Element', icon: Eraser },
  ];

  return (
    <div className="flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
      {/* Toolbar */}
      <div className="flex flex-wrap xl:flex-nowrap items-center justify-between gap-2 px-2.5 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-0.5" role="toolbar" aria-label="Whiteboard drawing tools">
          {tools.map((item) => {
            const Icon = item.icon;
            const active = tool === item.id && !replayMode;
            return (
              <button
                key={item.id}
                type="button"
                aria-label={item.label}
                title={item.label}
                onClick={() => {
                  setReplayMode(false);
                  setTool(item.id);
                }}
                className={`p-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-4 h-4" />
              </button>
            );
          })}

          <div className="h-4 w-px bg-slate-200 dark:bg-slate-700 mx-1" />

          <div className="flex items-center gap-1">
            {STROKE_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`Color ${c}`}
                onClick={() => setStrokeColor(c)}
                className={`w-5 h-5 rounded-full border-2 transition-transform cursor-pointer ${
                  strokeColor === c ? 'border-slate-900 dark:border-white scale-110' : 'border-transparent'
                }`}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1 shrink-0">
          <button
            type="button"
            aria-label="Undo board action"
            disabled={!canDraw || undoStack.length === 0}
            onClick={handleUndo}
            className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
          >
            <Undo2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            aria-label="Redo board action"
            disabled={!canDraw || redoStack.length === 0}
            onClick={handleRedo}
            className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
          >
            <Redo2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            aria-label="Clear whiteboard"
            disabled={!canDraw || elements.length === 0}
            onClick={() =>
              pushAndEmit({
                kind: 'clear',
                actorId,
                actorName,
                at: Date.now(),
              })
            }
            className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-rose-50 hover:text-rose-700 dark:hover:bg-rose-950/40 disabled:opacity-40 cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
          </button>

          <div className="h-4 w-px bg-slate-200 dark:bg-slate-700 mx-0.5" />

          {onSaveSnapshot && (
            <button
              type="button"
              onClick={() => {
                setSnapshotTitle(`Board Snapshot ${snapshots.length + 1}`);
                setSnapshotDialogOpen(true);
              }}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5" />
              Snapshot
            </button>
          )}
          <button
            type="button"
            onClick={handleExportPng}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            PNG
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileDown className="w-3.5 h-3.5" />
            PDF
          </button>
          <button
            type="button"
            onClick={toggleReplay}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium border whitespace-nowrap shrink-0 cursor-pointer ${
              replayMode
                ? 'bg-emerald-600 text-white border-emerald-600'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            Replay
          </button>
        </div>
      </div>

      {/* Canvas Viewport */}
      <div className="relative w-full overflow-x-auto bg-slate-100 dark:bg-slate-950 flex justify-center">
        <div
          className="relative bg-white shadow-xs"
          style={{ width: LOGICAL_WIDTH, height: LOGICAL_HEIGHT }}
        >
          <div ref={containerRef} data-testid="whiteboard-canvas" className="w-full h-full" />

          {/* Crisp KaTeX Math Equation Overlays */}
          {mathElements.map((m) => {
            let html = m.latex;
            try {
              html = katex.renderToString(m.latex, { throwOnError: false, displayMode: false });
            } catch {
              html = m.latex;
            }
            return (
              <div
                key={m.id}
                onClick={() => {
                  if (tool === 'eraser' && canDraw && !replayMode) {
                    pushAndEmit({
                      kind: 'delete',
                      elementId: m.id,
                      actorId,
                      actorName,
                      at: Date.now(),
                    });
                  } else {
                    setSelectedId(m.id);
                  }
                }}
                className="absolute px-3 py-2 rounded-lg bg-emerald-50/95 border border-emerald-200 text-emerald-950 shadow-2xs cursor-pointer select-none"
                style={{ left: m.x, top: m.y, minWidth: 240, maxWidth: 420 }}
              >
                {m.label && (
                  <div className="text-[11px] font-medium text-emerald-800 mb-0.5">{m.label}</div>
                )}
                <div
                  className="text-sm overflow-x-auto"
                  dangerouslySetInnerHTML={{ __html: html }}
                />
              </div>
            );
          })}

          {/* Shared Remote Cursors */}
          {remoteCursors.map((cursor) => (
            <div
              key={cursor.participantId}
              className="pointer-events-none absolute z-20 transition-transform duration-75"
              style={{ transform: `translate(${cursor.x}px, ${cursor.y}px)` }}
            >
              <div
                className="w-2.5 h-2.5 rounded-full border border-white"
                style={{ backgroundColor: cursor.color }}
              />
              <span
                className="ml-2 -mt-1 inline-block px-1.5 py-0.5 rounded text-[11px] font-medium text-white whitespace-nowrap"
                style={{ backgroundColor: cursor.color }}
              >
                {cursor.name}
              </span>
            </div>
          ))}

          {/* Text / LaTeX placement popover */}
          {pendingTextPos && (
            <div
              className="absolute z-30 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg p-3 shadow-lg w-72 space-y-2"
              style={{
                left: Math.min(pendingTextPos.x, LOGICAL_WIDTH - 300),
                top: Math.min(pendingTextPos.y, LOGICAL_HEIGHT - 140),
              }}
            >
              <label className="block text-xs font-semibold text-slate-800 dark:text-slate-100">
                {pendingTextPos.mode === 'math' ? 'Enter LaTeX Formula' : 'Enter Whiteboard Note'}
              </label>
              <input
                type="text"
                value={textDraft}
                onChange={(e) => setTextDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleCommitTextOrMath();
                  if (e.key === 'Escape') setPendingTextPos(null);
                }}
                placeholder={
                  pendingTextPos.mode === 'math' ? 'e.g. \\int_a^b f(x)\\,dx' : 'Type annotation...'
                }
                autoFocus
                className="w-full px-2.5 py-1.5 text-sm rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPendingTextPos(null)}
                  className="px-2.5 py-1 text-xs rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleCommitTextOrMath}
                  className="px-3 py-1 text-xs font-medium rounded-md bg-emerald-600 text-white hover:bg-emerald-700"
                >
                  Place
                </button>
              </div>
            </div>
          )}

          {/* Save snapshot popover */}
          {snapshotDialogOpen && (
            <div className="absolute top-3 right-3 z-30 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg p-3 shadow-lg w-72 space-y-2">
              <label className="block text-xs font-semibold text-slate-800 dark:text-slate-100">
                Save Board Snapshot
              </label>
              <input
                type="text"
                value={snapshotTitle}
                onChange={(e) => setSnapshotTitle(e.target.value)}
                placeholder="Snapshot title"
                className="w-full px-2.5 py-1.5 text-sm rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setSnapshotDialogOpen(false)}
                  className="px-2.5 py-1 text-xs rounded-md text-slate-600 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onSaveSnapshot?.(snapshotTitle.trim() || `Snapshot ${snapshots.length + 1}`);
                    setSnapshotDialogOpen(false);
                    setStatusNotice('Snapshot saved.');
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1 text-xs font-medium rounded-md bg-emerald-600 text-white hover:bg-emerald-700"
                >
                  <BookmarkPlus className="w-3.5 h-3.5" />
                  Save
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Replay Bar */}
      {replayMode && (
        <div className="px-4 py-2.5 bg-emerald-50 dark:bg-emerald-950/30 border-t border-emerald-200 dark:border-emerald-900 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => {
              if (replayIndex >= replayLog.length - 1) setReplayIndex(0);
              setReplayPlaying((p) => !p);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 text-white hover:bg-emerald-700"
          >
            {replayPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {replayPlaying ? 'Pause' : 'Play Replay'}
          </button>
          <input
            type="range"
            aria-label="Session replay timeline"
            min={0}
            max={Math.max(0, replayLog.length - 1)}
            value={replayIndex}
            onChange={(e) => {
              setReplayPlaying(false);
              setReplayIndex(Number(e.target.value));
            }}
            className="flex-1 accent-emerald-600"
          />
          <span className="text-xs font-mono tabular-nums text-emerald-900 dark:text-emerald-200">
            Step {Math.min(replayIndex + 1, replayLog.length)} / {replayLog.length}
          </span>
        </div>
      )}

      {/* Footer Info & Snapshots Strip */}
      <div className="px-4 py-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
        <div className="flex items-center gap-3">
          <span className="tabular-nums">{activeElements.length} board items</span>
          {selectedElement && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                Selected contribution by <strong className="text-slate-700 dark:text-slate-200">{selectedElement.authorName}</strong>
              </span>
            </>
          )}
          {!canDraw && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-amber-700 dark:text-amber-400 font-medium">View-only (Host restricted drawing)</span>
            </>
          )}
          {statusNotice && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-emerald-700 dark:text-emerald-400 font-medium">{statusNotice}</span>
            </>
          )}
        </div>

        {snapshots.length > 0 && onRestoreSnapshot && (
          <div className="flex items-center gap-2 overflow-x-auto">
            <span className="font-medium text-slate-600 dark:text-slate-300">Snapshots:</span>
            {snapshots.slice(0, 4).map((snap) => (
              <button
                key={snap.id}
                type="button"
                onClick={() => onRestoreSnapshot(snap)}
                className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:border-emerald-500 text-slate-700 dark:text-slate-200 whitespace-nowrap"
              >
                {snap.title}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
