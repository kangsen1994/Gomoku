'use strict';

const SIZE = 15;
const EMPTY = 0;
const BLACK = 1;
const WHITE = 2;

function createBoard() {
  return new Uint8Array(SIZE * SIZE);
}

function idx(x, y) {
  return y * SIZE + x;
}

function inBounds(x, y) {
  return x >= 0 && x < SIZE && y >= 0 && y < SIZE;
}

function cloneBoard(board) {
  return new Uint8Array(board);
}

function boardToArray(board) {
  return Array.from(board);
}

function boardFromArray(arr) {
  const board = createBoard();
  const len = Math.min(arr.length, board.length);
  for (let i = 0; i < len; i++) {
    const v = arr[i];
    board[i] = v === BLACK || v === WHITE ? v : EMPTY;
  }
  return board;
}

function opponent(color) {
  return color === BLACK ? WHITE : BLACK;
}

module.exports = {
  SIZE,
  EMPTY,
  BLACK,
  WHITE,
  createBoard,
  idx,
  inBounds,
  cloneBoard,
  boardToArray,
  boardFromArray,
  opponent,
};
