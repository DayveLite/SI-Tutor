import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyBoardOperation,
  buildReplayStateAt,
  mergeElementsIdempotently,
} from './whiteboard';
import type { BoardReplayEntry, TextElement } from '../shared/types';

function makeText(id: string, text: string, version = 1, timestamp = 1000): TextElement {
  return {
    id,
    type: 'text',
    x: 100,
    y: 100,
    text,
    fontSize: 16,
    color: '#0f172a',
    authorId: 'u1',
    authorName: 'Tunde',
    version,
    timestamp,
  };
}

test('create operation is idempotent and prevents duplicate elements on reconnect', () => {
  const el = makeText('el_1', 'Energy Conservation');
  let board = applyBoardOperation([], {
    kind: 'create',
    element: el,
    actorId: 'u1',
    actorName: 'Tunde',
    at: 1000,
  });
  board = applyBoardOperation(board, {
    kind: 'create',
    element: el,
    actorId: 'u1',
    actorName: 'Tunde',
    at: 1001,
  });

  assert.equal(board.length, 1);
});

test('update resolves conflicts via monotonic version and timestamp', () => {
  const v1 = makeText('el_1', 'Draft', 1, 1000);
  const v2 = makeText('el_1', 'Refined Formula', 2, 1200);
  const staleV1 = makeText('el_1', 'Stale Overwrite', 1, 1500);

  let board = applyBoardOperation([], {
    kind: 'create',
    element: v1,
    actorId: 'u1',
    actorName: 'Tunde',
    at: 1000,
  });
  board = applyBoardOperation(board, {
    kind: 'update',
    element: v2,
    actorId: 'u2',
    actorName: 'Chidi',
    at: 1200,
  });
  board = applyBoardOperation(board, {
    kind: 'update',
    element: staleV1,
    actorId: 'u1',
    actorName: 'Tunde',
    at: 1500,
  });

  assert.equal((board[0] as TextElement).text, 'Refined Formula');
  assert.equal(board[0].version, 2);
});

test('buildReplayStateAt reconstructs exact historical board state', () => {
  const log: BoardReplayEntry[] = [
    {
      seq: 0,
      op: { kind: 'create', element: makeText('a', 'Step 1', 1, 10), actorId: 'ai', actorName: 'SI-Tutor', at: 10 },
    },
    {
      seq: 1,
      op: { kind: 'create', element: makeText('b', 'Step 2', 1, 20), actorId: 'ai', actorName: 'SI-Tutor', at: 20 },
    },
    {
      seq: 2,
      op: { kind: 'delete', elementId: 'a', actorId: 'u1', actorName: 'Host', at: 30 },
    },
  ];

  assert.equal(buildReplayStateAt(log, 0).length, 1);
  assert.equal(buildReplayStateAt(log, 1).length, 2);
  const finalFrame = buildReplayStateAt(log, 2);
  assert.equal(finalFrame.length, 1);
  assert.equal(finalFrame[0].id, 'b');

  const merged = mergeElementsIdempotently(finalFrame, [makeText('b', 'Step 2'), makeText('c', 'Step 3')]);
  assert.equal(merged.length, 2);
});
