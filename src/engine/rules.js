'use strict';

const {
  SIZE,
  EMPTY,
  BLACK,
  WHITE,
  createBoard,
  idx,
  inBounds,
  boardToArray,
  boardFromArray,
  opponent,
} = require('./board');

const DIRECTIONS = [
  [1, 0],
  [0, 1],
  [1, 1],
  [1, -1],
];

const UNDO_LIMIT = 3;

function createGame() {
  return {
    board: createBoard(),
    turn: BLACK,
    status: 'playing', // 'waiting' | 'playing' | 'finished'
    winner: 0,
    result: null,
    moves: [],
    undoLeft: { [BLACK]: UNDO_LIMIT, [WHITE]: UNDO_LIMIT },
    pending: { undoBy: 0, drawBy: 0 },
    lastMove: -1,
  };
}

function countDirection(board, x, y, color, dx, dy) {
  let count = 1;
  let nx = x + dx;
  let ny = y + dy;
  while (inBounds(nx, ny) && board[idx(nx, ny)] === color) {
    count += 1;
    nx += dx;
    ny += dy;
  }
  nx = x - dx;
  ny = y - dy;
  while (inBounds(nx, ny) && board[idx(nx, ny)] === color) {
    count += 1;
    nx -= dx;
    ny -= dy;
  }
  return count;
}

function isWinningMove(board, x, y, color) {
  for (const [dx, dy] of DIRECTIONS) {
    if (countDirection(board, x, y, color, dx, dy) >= 5) {
      return true;
    }
  }
  return false;
}

function isFull(board) {
  for (let i = 0; i < board.length; i += 1) {
    if (board[i] === EMPTY) {
      return false;
    }
  }
  return true;
}

function place(state, x, y, color) {
  if (state.status !== 'playing') {
    return { ok: false, reason: 'not_playing' };
  }
  if (!inBounds(x, y)) {
    return { ok: false, reason: 'out_of_bounds' };
  }
  const i = idx(x, y);
  if (state.board[i] !== EMPTY) {
    return { ok: false, reason: 'occupied' };
  }
  if (color !== state.turn) {
    return { ok: false, reason: 'not_your_turn' };
  }

  state.board[i] = color;
  const move = { x, y, color, index: state.moves.length };
  state.moves.push(move);
  state.lastMove = i;

  if (isWinningMove(state.board, x, y, color)) {
    state.status = 'finished';
    state.winner = color;
    state.result = { type: 'win', winner: color };
  } else if (isFull(state.board)) {
    state.status = 'finished';
    state.winner = 0;
    state.result = { type: 'draw' };
  } else {
    state.turn = opponent(color);
  }
  return { ok: true, move };
}

function applyUndo(state, byColor) {
  if (state.status !== 'playing') {
    return { ok: false, reason: 'not_playing' };
  }
  if (state.undoLeft[byColor] <= 0) {
    return { ok: false, reason: 'no_undo_left' };
  }
  let cut = -1;
  for (let i = state.moves.length - 1; i >= 0; i -= 1) {
    if (state.moves[i].color === byColor) {
      cut = i;
      break;
    }
  }
  if (cut === -1) {
    return { ok: false, reason: 'no_moves' };
  }
  const removed = state.moves.splice(cut);
  for (const move of removed) {
    state.board[idx(move.x, move.y)] = EMPTY;
  }
  state.undoLeft[byColor] -= 1;
  state.turn = byColor;
  state.status = 'playing';
  state.winner = 0;
  state.result = null;
  state.pending.undoBy = 0;
  state.pending.drawBy = 0;
  state.lastMove = state.moves.length > 0 ? idx(state.moves[state.moves.length - 1].x, state.moves[state.moves.length - 1].y) : -1;
  return { ok: true, undone: removed[0], removed };
}

function serializeGame(game) {
  if (!game) {
    return null;
  }
  return {
    board: boardToArray(game.board),
    turn: game.turn,
    status: game.status,
    winner: game.winner,
    result: game.result,
    moves: game.moves.map((m) => ({ x: m.x, y: m.y, color: m.color, index: m.index })),
    undoLeft: { [BLACK]: game.undoLeft[BLACK], [WHITE]: game.undoLeft[WHITE] },
    pending: { undoBy: game.pending.undoBy, drawBy: game.pending.drawBy },
  };
}

function deserializeGame(data) {
  const game = createGame();
  if (!data) {
    return game;
  }
  game.board = boardFromArray(data.board || []);
  game.turn = data.turn === WHITE ? WHITE : BLACK;
  game.status = data.status === 'finished' ? 'finished' : 'playing';
  game.winner = data.winner || 0;
  game.result = data.result || null;
  game.moves = Array.isArray(data.moves) ? data.moves.map((m) => ({ x: m.x, y: m.y, color: m.color, index: m.index })) : [];
  game.undoLeft = {
    [BLACK]: data.undoLeft && Number.isInteger(data.undoLeft[BLACK]) ? data.undoLeft[BLACK] : UNDO_LIMIT,
    [WHITE]: data.undoLeft && Number.isInteger(data.undoLeft[WHITE]) ? data.undoLeft[WHITE] : UNDO_LIMIT,
  };
  game.pending = {
    undoBy: data.pending && data.pending.undoBy ? data.pending.undoBy : 0,
    drawBy: data.pending && data.pending.drawBy ? data.pending.drawBy : 0,
  };
  game.lastMove = game.moves.length > 0 ? idx(game.moves[game.moves.length - 1].x, game.moves[game.moves.length - 1].y) : -1;
  return game;
}

module.exports = {
  SIZE,
  EMPTY,
  BLACK,
  WHITE,
  UNDO_LIMIT,
  DIRECTIONS,
  createGame,
  countDirection,
  isWinningMove,
  isFull,
  place,
  applyUndo,
  serializeGame,
  deserializeGame,
};
