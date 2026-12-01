'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { BLACK, WHITE, createGame, place } = require('../src/engine/rules');
const { chooseMoveCore, DIFFICULTY } = require('../src/engine/aiCore');
const ai = require('../src/engine/ai');

function boardWith(moves) {
  const game = createGame();
  game.board.fill(0);
  for (const [x, y, color] of moves) {
    game.board[y * 15 + x] = color;
  }
  return Array.from(game.board);
}

test('三档难度配置存在', () => {
  assert.equal(DIFFICULTY.easy.depth, 1);
  assert.equal(DIFFICULTY.normal.depth, 2);
  assert.equal(DIFFICULTY.hard.depth, 3);
});

test('AI 直接走出五连获胜点', () => {
  const board = boardWith([
    [3, 7, WHITE], [4, 7, WHITE], [5, 7, WHITE], [6, 7, WHITE],
  ]);
  const move = chooseMoveCore(board, WHITE, 'hard', 500);
  assert.ok(move);
  assert.equal(move.y, 7);
  assert.ok(move.x === 2 || move.x === 7, `expected winning end, got ${move.x},${move.y}`);
});

test('AI 封堵对手的四连', () => {
  const board = boardWith([
    [3, 7, BLACK], [4, 7, BLACK], [5, 7, BLACK], [6, 7, BLACK],
  ]);
  const move = chooseMoveCore(board, WHITE, 'hard', 500);
  assert.ok(move);
  assert.equal(move.y, 7);
  assert.ok(move.x === 2 || move.x === 7, `expected block, got ${move.x},${move.y}`);
});

test('三档难度均可完整对局至终局', () => {
  for (const difficulty of ['easy', 'normal', 'hard']) {
    const game = createGame();
    let maxElapsed = 0;
    let plies = 0;
    while (game.status === 'playing' && plies < 225) {
      const isBlack = game.turn === BLACK;
      const color = isBlack ? BLACK : WHITE;
      const started = Date.now();
      const move = chooseMoveCore(Array.from(game.board), color, isBlack ? 'easy' : difficulty, 30);
      const elapsed = Date.now() - started;
      if (!isBlack) {
        maxElapsed = Math.max(maxElapsed, elapsed);
      }
      assert.ok(move && move.x >= 0 && move.y >= 0, `${difficulty}: invalid move`);
      const res = place(game, move.x, move.y, color);
      assert.equal(res.ok, true, `${difficulty}: move rejected ${res.reason}`);
      plies += 1;
    }
    assert.equal(game.status, 'finished', `${difficulty}: game did not finish`);
    assert.ok(game.result, `${difficulty}: missing result`);
    assert.ok(maxElapsed <= 1000, `${difficulty}: AI step ${maxElapsed}ms exceeds 1s`);
  }
});

test('worker 路径单步响应不超过 1 秒', async () => {
  const board = boardWith([
    [7, 7, BLACK], [7, 8, WHITE], [8, 8, BLACK], [6, 6, WHITE],
  ]);
  for (let i = 0; i < 3; i += 1) {
    const started = Date.now();
    const move = await ai.chooseMove(board, WHITE, 'hard', 800);
    const elapsed = Date.now() - started;
    assert.ok(move && move.x >= 0 && move.y >= 0);
    assert.ok(elapsed <= 1000, `AI worker step ${elapsed}ms exceeds 1s`);
  }
});
