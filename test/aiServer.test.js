'use strict';

process.env.PORT = '0';
process.env.RECONNECT_WINDOW_MS = '30000';

const test = require('node:test');
const assert = require('node:assert/strict');
const { WebSocket } = require('ws');

const gomoku = require('../server');
const aiEngine = require('../src/engine/ai');

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class Client {
  constructor(url) {
    this.url = url;
    this.queue = [];
    this.ws = null;
  }

  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.url);
      this.ws.on('open', () => resolve());
      this.ws.on('error', reject);
      this.ws.on('message', (raw) => this.queue.push(JSON.parse(raw.toString())));
    });
  }

  send(obj) {
    this.ws.send(JSON.stringify(obj));
  }

  close() {
    this.ws.close();
  }
}

function waitFor(client, type, timeout = 3000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const timer = setInterval(() => {
      const i = client.queue.findIndex((d) => d.type === type);
      if (i >= 0) {
        clearInterval(timer);
        resolve(client.queue.splice(i, 1)[0]);
        return;
      }
      if (Date.now() - start > timeout) {
        clearInterval(timer);
        reject(new Error(`timeout ${type}`));
      }
    }, 5);
  });
}

let url;

test.before(async () => {
  await new Promise((resolve) => gomoku.server.listen(0, resolve));
  url = `ws://127.0.0.1:${gomoku.server.address().port}/ws`;
});

test.after(() => {
  gomoku.stop();
});

test('人机重开与切换难度会重置状态', async () => {
  const client = new Client(url);
  await client.connect();
  client.send({ type: 'ai_start', difficulty: 'easy' });
  const first = await waitFor(client, 'ai_state');
  assert.equal(first.difficulty, 'easy');
  assert.equal(first.turn, 1);
  assert.equal(first.board.filter((v) => v !== 0).length, 0);

  client.send({ type: 'ai_place', x: 7, y: 7 });
  await waitFor(client, 'move_made');
  await waitFor(client, 'ai_move');

  client.send({ type: 'ai_restart', difficulty: 'hard' });
  const restarted = await waitFor(client, 'ai_state');
  assert.equal(restarted.difficulty, 'hard');
  assert.equal(restarted.turn, 1);
  assert.equal(restarted.status, 'playing');
  assert.equal(restarted.board.filter((v) => v !== 0).length, 0);
  assert.equal(restarted.moves.length, 0);
  assert.equal(restarted.undoLeft[1], 3);

  client.send({ type: 'ai_place', x: 0, y: 0 });
  await waitFor(client, 'move_made');
  const move = await waitFor(client, 'ai_move');
  assert.ok(move.elapsed <= 1000, `AI step ${move.elapsed}ms exceeds 1s`);
  assert.equal(move.color, 2);

  client.close();
});

test('AI 思考期间重开，旧局结果不得写入新局', async () => {
  const original = aiEngine.chooseMove;
  aiEngine.chooseMove = () => new Promise((resolve) => {
    setTimeout(() => resolve({ x: 6, y: 6, depth: 1, elapsed: 1 }), 250);
  });
  const client = new Client(url);
  try {
    await client.connect();
    client.send({ type: 'ai_start', difficulty: 'hard' });
    await waitFor(client, 'ai_state');

    client.send({ type: 'ai_place', x: 7, y: 7 });
    await waitFor(client, 'move_made');
    client.send({ type: 'ai_restart', difficulty: 'hard' });
    const restarted = await waitFor(client, 'ai_state');
    assert.equal(restarted.board.filter((v) => v !== 0).length, 0);
    assert.equal(restarted.moves.length, 0);

    await wait(500);
    assert.equal(client.queue.some((d) => d.type === 'ai_move'), false);
  } finally {
    aiEngine.chooseMove = original;
    client.close();
  }
});

test('AI 思考期间认输，旧局结果不得写入', async () => {
  const original = aiEngine.chooseMove;
  aiEngine.chooseMove = () => new Promise((resolve) => {
    setTimeout(() => resolve({ x: 6, y: 6, depth: 1, elapsed: 1 }), 250);
  });
  const client = new Client(url);
  try {
    await client.connect();
    client.send({ type: 'ai_start', difficulty: 'hard' });
    await waitFor(client, 'ai_state');

    client.send({ type: 'ai_place', x: 7, y: 7 });
    await waitFor(client, 'move_made');
    client.send({ type: 'ai_resign' });
    const over = await waitFor(client, 'game_over');
    assert.equal(over.result.type, 'resign');
    assert.equal(over.winner, 2);

    await wait(500);
    assert.equal(client.queue.some((d) => d.type === 'ai_move'), false);
  } finally {
    aiEngine.chooseMove = original;
    client.close();
  }
});

test('人机悔棋同时撤销玩家与 AI 应手', async () => {
  const client = new Client(url);
  await client.connect();
  client.send({ type: 'ai_start', difficulty: 'easy' });
  await waitFor(client, 'ai_state');
  client.send({ type: 'ai_place', x: 7, y: 7 });
  await waitFor(client, 'move_made');
  await waitFor(client, 'ai_move');

  client.send({ type: 'ai_undo' });
  const accepted = await waitFor(client, 'undo_accepted');
  assert.equal(accepted.by, 1);
  assert.equal(accepted.turn, 1);
  assert.equal(accepted.board.filter((v) => v !== 0).length, 0);
  assert.equal(accepted.moves.length, 0);
  assert.equal(accepted.undoLeft[1], 2);

  client.close();
});
