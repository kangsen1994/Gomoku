'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  BLACK,
  WHITE,
  createGame,
  place,
  applyUndo,
  isWinningMove,
  isFull,
  serializeGame,
  deserializeGame,
} = require('../src/engine/rules');
const { idx } = require('../src/engine/board');

function playSequence(state, moves) {
  for (const [x, y, color] of moves) {
    const res = place(state, x, y, color);
    assert.equal(res.ok, true, `move ${x},${y} should be accepted`);
    if (!res.ok) {
      return res;
    }
  }
  return null;
}

test('黑先，落子后交换回合', () => {
  const state = createGame();
  assert.equal(state.turn, BLACK);
  const res = place(state, 7, 7, BLACK);
  assert.equal(res.ok, true);
  assert.equal(state.turn, WHITE);
  assert.equal(state.moves.length, 1);
  assert.equal(state.moves[0].index, 0);
});

test('横向五连判胜', () => {
  const state = createGame();
  playSequence(state, [
    [0, 0, BLACK], [0, 1, WHITE],
    [1, 0, BLACK], [1, 1, WHITE],
    [2, 0, BLACK], [2, 1, WHITE],
    [3, 0, BLACK], [3, 1, WHITE],
  ]);
  const res = place(state, 4, 0, BLACK);
  assert.equal(res.ok, true);
  assert.equal(state.status, 'finished');
  assert.equal(state.winner, BLACK);
  assert.equal(state.result.type, 'win');
  assert.equal(state.result.winner, BLACK);
});

test('竖向五连判胜', () => {
  const state = createGame();
  playSequence(state, [
    [5, 5, BLACK], [6, 5, WHITE],
    [5, 6, BLACK], [6, 6, WHITE],
    [5, 7, BLACK], [6, 7, WHITE],
    [5, 8, BLACK], [6, 8, WHITE],
  ]);
  place(state, 5, 9, BLACK);
  assert.equal(state.status, 'finished');
  assert.equal(state.winner, BLACK);
});

test('主对角五连判胜', () => {
  const state = createGame();
  playSequence(state, [
    [0, 0, BLACK], [0, 1, WHITE],
    [1, 1, BLACK], [1, 2, WHITE],
    [2, 2, BLACK], [2, 3, WHITE],
    [3, 3, BLACK], [3, 4, WHITE],
  ]);
  place(state, 4, 4, BLACK);
  assert.equal(state.status, 'finished');
  assert.equal(state.winner, BLACK);
});

test('副对角五连判胜', () => {
  const state = createGame();
  playSequence(state, [
    [9, 0, BLACK], [0, 1, WHITE],
    [8, 1, BLACK], [1, 2, WHITE],
    [7, 2, BLACK], [2, 3, WHITE],
    [6, 3, BLACK], [3, 4, WHITE],
  ]);
  place(state, 5, 4, BLACK);
  assert.equal(state.status, 'finished');
  assert.equal(state.winner, BLACK);
});

test('四连不误判，断五不误判', () => {
  const state = createGame();
  playSequence(state, [
    [0, 0, BLACK], [0, 1, WHITE],
    [1, 0, BLACK], [1, 1, WHITE],
    [2, 0, BLACK], [2, 1, WHITE],
  ]);
  const res = place(state, 3, 0, BLACK);
  assert.equal(res.ok, true);
  assert.equal(state.status, 'playing');
  assert.equal(isWinningMove(state.board, 3, 0, BLACK), false);

  const state2 = createGame();
  playSequence(state2, [
    [0, 0, BLACK], [1, 0, WHITE],
    [2, 0, BLACK], [4, 0, WHITE],
    [3, 0, BLACK], [5, 0, WHITE],
  ]);
  assert.equal(isWinningMove(state2.board, 3, 0, BLACK), false);
});

test('越界落子被拒绝且棋盘不变', () => {
  const state = createGame();
  const before = Array.from(state.board);
  assert.equal(place(state, -1, 0, BLACK).reason, 'out_of_bounds');
  assert.equal(place(state, 0, 15, BLACK).reason, 'out_of_bounds');
  assert.equal(place(state, 15, 15, BLACK).reason, 'out_of_bounds');
  assert.deepEqual(Array.from(state.board), before);
  assert.equal(state.moves.length, 0);
});

test('重复落子被拒绝且棋盘不变', () => {
  const state = createGame();
  place(state, 7, 7, BLACK);
  const before = Array.from(state.board);
  const res = place(state, 7, 7, WHITE);
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'occupied');
  assert.deepEqual(Array.from(state.board), before);
  assert.equal(state.moves.length, 1);
});

test('非本方回合落子被拒绝且棋盘不变', () => {
  const state = createGame();
  place(state, 7, 7, BLACK);
  const before = Array.from(state.board);
  const res = place(state, 8, 8, BLACK);
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'not_your_turn');
  assert.deepEqual(Array.from(state.board), before);
  assert.equal(state.moves.length, 1);
});

test('满盘无五连判和棋', () => {
  const state = createGame();
  for (let y = 0; y < 15; y += 1) {
    for (let x = 0; x < 15; x += 1) {
      if (x === 0 && y === 0) {
        continue;
      }
      const color = (Math.floor(x / 2) + y) % 2 === 0 ? BLACK : WHITE;
      state.board[idx(x, y)] = color;
    }
  }
  assert.equal(isFull(state.board), false);
  state.moves = [];
  for (let y = 0; y < 15; y += 1) {
    for (let x = 0; x < 15; x += 1) {
      if (x === 0 && y === 0) {
        continue;
      }
      state.moves.push({ x, y, color: state.board[idx(x, y)], index: state.moves.length });
    }
  }
  state.turn = BLACK;
  state.status = 'playing';
  const res = place(state, 0, 0, BLACK);
  assert.equal(res.ok, true);
  assert.equal(state.status, 'finished');
  assert.equal(state.result.type, 'draw');
  assert.equal(state.winner, 0);
  assert.equal(isFull(state.board), true);
});

test('悔棋撤销请求方上一手并回退对方后续应手', () => {
  const state = createGame();
  place(state, 7, 7, BLACK);
  place(state, 7, 8, WHITE);
  place(state, 8, 8, BLACK);
  place(state, 8, 9, WHITE);
  const res = applyUndo(state, BLACK);
  assert.equal(res.ok, true);
  assert.equal(state.board[idx(8, 8)], 0);
  assert.equal(state.board[idx(8, 9)], 0);
  assert.equal(state.board[idx(7, 7)], BLACK);
  assert.equal(state.board[idx(7, 8)], WHITE);
  assert.equal(state.moves.length, 2);
  assert.equal(state.turn, BLACK);
  assert.equal(state.undoLeft[BLACK], 2);
});

test('白方悔棋只撤销白方上一手', () => {
  const state = createGame();
  place(state, 7, 7, BLACK);
  place(state, 7, 8, WHITE);
  place(state, 8, 8, BLACK);
  const res = applyUndo(state, WHITE);
  assert.equal(res.ok, true);
  assert.equal(state.board[idx(7, 8)], 0);
  assert.equal(state.board[idx(8, 8)], 0);
  assert.equal(state.board[idx(7, 7)], BLACK);
  assert.equal(state.moves.length, 1);
  assert.equal(state.turn, WHITE);
  assert.equal(state.undoLeft[WHITE], 2);
});

test('没有本方棋子时悔棋被拒绝', () => {
  const state = createGame();
  place(state, 7, 7, BLACK);
  const res = applyUndo(state, WHITE);
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'no_moves');
  assert.equal(state.moves.length, 1);
  assert.equal(state.undoLeft[WHITE], 3);
});

test('每方每局悔棋超过 3 次后被拒绝', () => {
  const state = createGame();
  place(state, 0, 0, BLACK);
  place(state, 1, 0, WHITE);
  for (let i = 0; i < 3; i += 1) {
    const res = applyUndo(state, BLACK);
    assert.equal(res.ok, true);
    place(state, 0, 0, BLACK);
    place(state, 1, 0, WHITE);
  }
  const res = applyUndo(state, BLACK);
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'no_undo_left');
});

test('序列化与反序列化保持一致', () => {
  const state = createGame();
  place(state, 3, 3, BLACK);
  place(state, 4, 4, WHITE);
  applyUndo(state, BLACK);
  const snap = serializeGame(state);
  const restored = deserializeGame(snap);
  assert.deepEqual(Array.from(restored.board), Array.from(state.board));
  assert.equal(restored.turn, state.turn);
  assert.equal(restored.undoLeft[BLACK], state.undoLeft[BLACK]);
  assert.equal(restored.moves.length, state.moves.length);
});
