import type {
  BoardOperation,
  BoardReplayEntry,
  WhiteboardElement,
} from '../shared/types';

const MAX_ELEMENTS = 1500;

export function sanitizeWhiteboardElement(el: WhiteboardElement): WhiteboardElement {
  const version = typeof el.version === 'number' && el.version >= 1 ? el.version : 1;
  const timestamp = typeof el.timestamp === 'number' ? el.timestamp : Date.now();
  return {
    ...el,
    authorId: String(el.authorId || 'unknown').slice(0, 128),
    authorName: String(el.authorName || 'Participant').slice(0, 64),
    version,
    timestamp,
  };
}

export function applyBoardOperation(
  elements: WhiteboardElement[],
  op: BoardOperation
): WhiteboardElement[] {
  switch (op.kind) {
    case 'create': {
      // Idempotency guard: prevent duplicate elements on reconnect/retry
      if (elements.some((existing) => existing.id === op.element.id)) {
        return elements;
      }
      const next = [...elements, sanitizeWhiteboardElement(op.element)];
      return next.length > MAX_ELEMENTS ? next.slice(next.length - MAX_ELEMENTS) : next;
    }

    case 'update': {
      const idx = elements.findIndex((el) => el.id === op.element.id);
      if (idx === -1) {
        return [...elements, sanitizeWhiteboardElement(op.element)];
      }
      const current = elements[idx];
      const incoming = sanitizeWhiteboardElement(op.element);
      // Last-write-wins conflict resolution by monotonic version, tie-break by timestamp
      if (
        incoming.version < current.version ||
        (incoming.version === current.version && incoming.timestamp < current.timestamp)
      ) {
        return elements;
      }
      const copy = [...elements];
      copy[idx] = incoming;
      return copy;
    }

    case 'delete': {
      return elements.filter((el) => el.id !== op.elementId);
    }

    case 'clear': {
      return [];
    }

    case 'replace_all': {
      return op.elements.slice(0, MAX_ELEMENTS).map(sanitizeWhiteboardElement);
    }

    default:
      return elements;
  }
}

export function buildReplayStateAt(
  replayLog: BoardReplayEntry[],
  upToIndex: number
): WhiteboardElement[] {
  let state: WhiteboardElement[] = [];
  const limit = Math.max(-1, Math.min(upToIndex, replayLog.length - 1));
  for (let i = 0; i <= limit; i += 1) {
    state = applyBoardOperation(state, replayLog[i].op);
  }
  return state;
}

export function mergeElementsIdempotently(
  existing: WhiteboardElement[],
  incoming: WhiteboardElement[]
): WhiteboardElement[] {
  let next = [...existing];
  for (const el of incoming) {
    next = applyBoardOperation(next, {
      kind: 'create',
      element: el,
      actorId: el.authorId,
      actorName: el.authorName,
      at: el.timestamp,
    });
  }
  return next;
}
