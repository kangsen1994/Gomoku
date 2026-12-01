'use strict';

process.env.PORT = '0';
process.env.RECONNECT_WINDOW_MS = '400';

const test = require('node:test');
const assert = require('node:assert/strict');
const { WebSocket } = require('ws');

const gomoku = require('../server');

const allClients = new Set();

class Client {
  constructor(url) {
    this.url = url;
    this.queue = [];
    this.token = null;
    this.clientId = null;
    this.ws = null;
    allClients.add(this);
  }

  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.url);
      this.ws.on('open', () => resolve());
      this.ws.on('error', reject);
      this.ws.on('message', (raw) => {
        let data;
        try {
          data = JSON.parse(raw);
        } catch (err) {
          return;
        }
        if (data.type === 'init') {
          this.token = data.token;
          this.clientId = data.clientId;
        }
        this.queue.push(data);
      });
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
        reject(new Error(`timeout waiting for ${type} (queue: ${client.queue.map((d) => d.type).join(',')})`));
      }
    }, 5);
  });
}

function waitNone(client, type, ms) {
  return new Promise((resolve) => {
    setTimeout(() => {
      const i = client.queue.findIndex((d) => d.type === type);
      resolve(i >= 0);
    }, ms);
  });
}

let url;

test.before(async () => {
  await new Promise((resolve) => gomoku.server.listen(0, resolve));
  const port = gomoku.server.address().port;
  url = `ws://127.0.0.1:${port}/ws`;
});

test.after(() => {
  allClients.forEach((client) => {
    try {
      client.ws.close();
    } catch (err) {
      // ignore
    }
  });
  gomoku.stop();
});

test('建房得 6 位房间码，加入、就绪后开局', async () => {
  const host = new Client(url);
  const guest = new Client(url);
  await host.connect();
  await guest.connect();

  host.send({ type: 'room_create', mode: 'online', name: '房主' });
  const created = await waitFor(host, 'room_created');
  assert.match(created.code, /^\d{6}$/);
  await waitFor(host, 'room_state');

  guest.send({ type: 'room_join', mode: 'online', name: '客人', code: created.code });
  const joined = await waitFor(guest, 'room_joined');
  assert.equal(joined.code, created.code);
  assert.equal(joined.seat, 2);
  await waitFor(guest, 'room_state');
  await waitFor(host, 'peer_joined');

  host.send({ type: 'room_ready' });
  guest.send({ type: 'room_ready' });
  const start = await waitFor(host, 'game_start');
  assert.equal(start.turn, 1);
  await waitFor(guest, 'game_start');
});

test('错误房间码加入失败', async () => {
  const client = new Client(url);
  await client.connect();
  client.send({ type: 'room_join', mode: 'online', name: '路人', code: '000000' });
  const err = await waitFor(client, 'error');
  assert.match(err.message, /房间不存在/);
});

test('落子实时同步、先后手一致、非法落子被拒、胜负一致', async () => {
  const host = new Client(url);
  const guest = new Client(url);
  await host.connect();
  await guest.connect();

  host.send({ type: 'room_create', mode: 'online', name: '黑' });
  const created = await waitFor(host, 'room_created');
  await waitFor(host, 'room_state');
  guest.send({ type: 'room_join', mode: 'online', name: '白', code: created.code });
  await waitFor(guest, 'room_joined');
  await waitFor(guest, 'room_state');
  await waitFor(host, 'peer_joined');
  host.send({ type: 'room_ready' });
  guest.send({ type: 'room_ready' });
  await waitFor(host, 'game_start');
  await waitFor(guest, 'game_start');

  // 黑方先手
  host.send({ type: 'place', x: 7, y: 7 });
  await waitFor(host, 'move_made');
  await waitFor(guest, 'move_made');

  // 非法：白方重复落子
  guest.send({ type: 'place', x: 7, y: 7 });
  let rejected = await waitFor(guest, 'move_rejected');
  assert.equal(rejected.reason, 'occupied');

  // 非法：越界
  guest.send({ type: 'place', x: 15, y: 15 });
  rejected = await waitFor(guest, 'move_rejected');
  assert.equal(rejected.reason, 'out_of_bounds');

  // 非法：非本方回合（此时是白方回合，黑方抢先）
  host.send({ type: 'place', x: 0, y: 4 });
  rejected = await waitFor(host, 'move_rejected');
  assert.equal(rejected.reason, 'not_your_turn');

  const seq = [
    [0, 0, guest],
    [7, 8, host], [0, 1, guest],
    [7, 9, host], [0, 2, guest],
    [7, 10, host], [0, 3, guest],
  ];

  for (const [x, y, client] of seq) {
    client.send({ type: 'place', x, y });
    const m1 = await waitFor(host, 'move_made');
    const m2 = await waitFor(guest, 'move_made');
    assert.deepEqual(
      { x: m1.x, y: m1.y, color: m1.color, index: m1.index },
      { x: m2.x, y: m2.y, color: m2.color, index: m2.index },
    );
  }

  host.send({ type: 'place', x: 7, y: 11 });
  const over1 = await waitFor(host, 'game_over');
  const over2 = await waitFor(guest, 'game_over');
  assert.equal(over1.result.type, 'win');
  assert.equal(over1.winner, 1);
  assert.equal(over2.winner, 1);
  assert.equal(over2.result.type, 'win');

  // 终局后落子被拒
  guest.send({ type: 'place', x: 1, y: 1 });
  rejected = await waitFor(guest, 'move_rejected');
  assert.equal(rejected.reason, 'not_playing');
});

test('求和需对方同意，拒绝则继续', async () => {
  const a = new Client(url);
  const b = new Client(url);
  await a.connect();
  await b.connect();
  a.send({ type: 'room_create', mode: 'online', name: 'A' });
  const created = await waitFor(a, 'room_created');
  await waitFor(a, 'room_state');
  b.send({ type: 'room_join', mode: 'online', name: 'B', code: created.code });
  await waitFor(b, 'room_joined');
  await waitFor(b, 'room_state');
  await waitFor(a, 'peer_joined');
  a.send({ type: 'room_ready' });
  b.send({ type: 'room_ready' });
  await waitFor(a, 'game_start');
  await waitFor(b, 'game_start');

  a.send({ type: 'draw_request' });
  await waitFor(b, 'draw_request');
  b.send({ type: 'draw_response', accept: false });
  await waitFor(a, 'draw_rejected');

  a.send({ type: 'draw_request' });
  await waitFor(b, 'draw_request');
  b.send({ type: 'draw_response', accept: true });
  const over = await waitFor(a, 'game_over');
  assert.equal(over.result.type, 'draw');
  await waitFor(b, 'game_over');
});

test('悔棋需对方同意，接受后棋盘回退且扣减次数', async () => {
  const a = new Client(url);
  const b = new Client(url);
  await a.connect();
  await b.connect();
  a.send({ type: 'room_create', mode: 'online', name: 'A' });
  const created = await waitFor(a, 'room_created');
  await waitFor(a, 'room_state');
  b.send({ type: 'room_join', mode: 'online', name: 'B', code: created.code });
  await waitFor(b, 'room_joined');
  await waitFor(b, 'room_state');
  await waitFor(a, 'peer_joined');
  a.send({ type: 'room_ready' });
  b.send({ type: 'room_ready' });
  await waitFor(a, 'game_start');
  await waitFor(b, 'game_start');

  a.send({ type: 'place', x: 7, y: 7 });
  await waitFor(a, 'move_made');
  await waitFor(b, 'move_made');
  b.send({ type: 'place', x: 8, y: 8 });
  await waitFor(a, 'move_made');
  await waitFor(b, 'move_made');

  a.send({ type: 'undo_request' });
  await waitFor(b, 'undo_request');
  b.send({ type: 'undo_response', accept: true });
  const accepted = await waitFor(a, 'undo_accepted');
  assert.equal(accepted.by, 1);
  assert.equal(accepted.turn, 1);
  assert.equal(accepted.board[7 * 15 + 7], 0);
  assert.equal(accepted.board[8 * 15 + 8], 0);
  assert.equal(accepted.undoLeft[1], 2);
  await waitFor(b, 'undo_accepted');

  const room = gomoku.rooms.getRoom(created.roomId);
  assert.equal(room.game.moves.length, 0);
  assert.equal(room.game.turn, 1);
});

test('悔棋只撤销请求方上一手并回退对方应手', async () => {
  const a = new Client(url);
  const b = new Client(url);
  await a.connect();
  await b.connect();
  a.send({ type: 'room_create', mode: 'online', name: 'A' });
  const created = await waitFor(a, 'room_created');
  await waitFor(a, 'room_state');
  b.send({ type: 'room_join', mode: 'online', name: 'B', code: created.code });
  await waitFor(b, 'room_joined');
  await waitFor(b, 'room_state');
  await waitFor(a, 'peer_joined');
  a.send({ type: 'room_ready' });
  b.send({ type: 'room_ready' });
  await waitFor(a, 'game_start');
  await waitFor(b, 'game_start');

  a.send({ type: 'place', x: 7, y: 7 });
  await waitFor(a, 'move_made');
  b.send({ type: 'place', x: 7, y: 8 });
  await waitFor(a, 'move_made');
  a.send({ type: 'place', x: 8, y: 8 });
  await waitFor(a, 'move_made');
  b.send({ type: 'place', x: 8, y: 9 });
  await waitFor(a, 'move_made');

  b.send({ type: 'undo_request' });
  await waitFor(a, 'undo_request');
  a.send({ type: 'undo_response', accept: true });
  const accepted = await waitFor(b, 'undo_accepted');
  assert.equal(accepted.by, 2);
  assert.equal(accepted.turn, 2);
  assert.equal(accepted.board[8 * 15 + 9], 0);
  assert.equal(accepted.board[8 * 15 + 8], 1);
  assert.equal(accepted.board[7 * 15 + 7], 1);
  assert.equal(accepted.undoLeft[2], 2);
  await waitFor(a, 'undo_accepted');
});

test('终局后断线定时器不得覆盖已有赛果', async () => {
  const a = new Client(url);
  const b = new Client(url);
  await a.connect();
  await b.connect();
  a.send({ type: 'room_create', mode: 'online', name: 'A' });
  const created = await waitFor(a, 'room_created');
  await waitFor(a, 'room_state');
  b.send({ type: 'room_join', mode: 'online', name: 'B', code: created.code });
  await waitFor(b, 'room_joined');
  await waitFor(b, 'room_state');
  await waitFor(a, 'peer_joined');
  a.send({ type: 'room_ready' });
  b.send({ type: 'room_ready' });
  await waitFor(a, 'game_start');
  await waitFor(b, 'game_start');

  const seq = [
    [7, 7, a],
    [0, 0, b],
    [7, 8, a],
    [0, 1, b],
    [7, 9, a],
    [0, 2, b],
    [7, 10, a],
    [0, 3, b],
  ];
  for (const [x, y, client] of seq) {
    client.send({ type: 'place', x, y });
    await waitFor(a, 'move_made');
    await waitFor(b, 'move_made');
  }
  a.send({ type: 'place', x: 7, y: 11 });
  const overA = await waitFor(a, 'game_over');
  const overB = await waitFor(b, 'game_over');
  assert.equal(overA.result.type, 'win');
  assert.equal(overA.winner, 1);
  assert.equal(overB.result.type, 'win');

  b.close();
  const extra = await waitNone(a, 'game_over', 700);
  assert.equal(extra, false);
  const room = gomoku.rooms.getRoom(created.roomId);
  assert.equal(room.game.result.type, 'win');
  assert.equal(room.game.result.winner, 1);
});

test('结束后的房间不能再被加入', async () => {
  const a = new Client(url);
  const b = new Client(url);
  const c = new Client(url);
  await a.connect();
  await b.connect();
  await c.connect();
  a.send({ type: 'room_create', mode: 'online', name: 'A' });
  const created = await waitFor(a, 'room_created');
  await waitFor(a, 'room_state');
  b.send({ type: 'room_join', mode: 'online', name: 'B', code: created.code });
  await waitFor(b, 'room_joined');
  await waitFor(b, 'room_state');
  await waitFor(a, 'peer_joined');
  a.send({ type: 'room_ready' });
  b.send({ type: 'room_ready' });
  await waitFor(a, 'game_start');
  await waitFor(b, 'game_start');

  a.send({ type: 'resign' });
  await waitFor(a, 'game_over');
  await waitFor(b, 'game_over');

  b.send({ type: 'leave_room' });
  await waitFor(b, 'left_room');

  c.send({ type: 'room_join', mode: 'online', name: 'C', code: created.code });
  const err = await waitFor(c, 'error');
  assert.match(err.message, /已结束/);
});

test('认输立即判负', async () => {
  const a = new Client(url);
  const b = new Client(url);
  await a.connect();
  await b.connect();
  a.send({ type: 'room_create', mode: 'online', name: 'A' });
  const created = await waitFor(a, 'room_created');
  await waitFor(a, 'room_state');
  b.send({ type: 'room_join', mode: 'online', name: 'B', code: created.code });
  await waitFor(b, 'room_joined');
  await waitFor(b, 'room_state');
  await waitFor(a, 'peer_joined');
  a.send({ type: 'room_ready' });
  b.send({ type: 'room_ready' });
  await waitFor(a, 'game_start');
  await waitFor(b, 'game_start');

  a.send({ type: 'resign' });
  const over = await waitFor(b, 'game_over');
  assert.equal(over.result.type, 'resign');
  assert.equal(over.winner, 2);
  await waitFor(a, 'game_over');
});

test('断线窗口内重连恢复棋局', async () => {
  const a = new Client(url);
  const b = new Client(url);
  await a.connect();
  await b.connect();
  a.send({ type: 'room_create', mode: 'online', name: 'A' });
  const created = await waitFor(a, 'room_created');
  await waitFor(a, 'room_state');
  b.send({ type: 'room_join', mode: 'online', name: 'B', code: created.code });
  await waitFor(b, 'room_joined');
  await waitFor(b, 'room_state');
  await waitFor(a, 'peer_joined');
  a.send({ type: 'room_ready' });
  b.send({ type: 'room_ready' });
  await waitFor(a, 'game_start');
  await waitFor(b, 'game_start');

  a.send({ type: 'place', x: 7, y: 7 });
  await waitFor(a, 'move_made');
  await waitFor(b, 'move_made');
  b.send({ type: 'place', x: 8, y: 8 });
  await waitFor(a, 'move_made');
  await waitFor(b, 'move_made');

  const whiteToken = b.token;
  b.close();
  const disc = await waitFor(a, 'opponent_disconnected');
  assert.equal(disc.seat, 2);

  const b2 = new Client(url);
  await b2.connect();
  b2.send({ type: 'reconnect', roomId: created.roomId, token: whiteToken });
  const state = await waitFor(b2, 'room_state');
  assert.equal(state.status, 'playing');
  assert.equal(state.game.board[7 * 15 + 7], 1);
  assert.equal(state.game.board[8 * 15 + 8], 2);
  assert.equal(state.game.turn, 1);
  await waitFor(a, 'peer_reconnected');

  a.send({ type: 'place', x: 7, y: 9 });
  await waitFor(b2, 'move_made');
  await waitFor(a, 'move_made');
});

test('超过重连窗口未重连判负', async () => {
  const a = new Client(url);
  const b = new Client(url);
  await a.connect();
  await b.connect();
  a.send({ type: 'room_create', mode: 'online', name: 'A' });
  const created = await waitFor(a, 'room_created');
  await waitFor(a, 'room_state');
  b.send({ type: 'room_join', mode: 'online', name: 'B', code: created.code });
  await waitFor(b, 'room_joined');
  await waitFor(b, 'room_state');
  await waitFor(a, 'peer_joined');
  a.send({ type: 'room_ready' });
  b.send({ type: 'room_ready' });
  await waitFor(a, 'game_start');
  await waitFor(b, 'game_start');

  a.send({ type: 'place', x: 7, y: 7 });
  await waitFor(a, 'move_made');
  await waitFor(b, 'move_made');

  b.close();
  await waitFor(a, 'opponent_disconnected');
  const over = await waitFor(a, 'game_over', 3000);
  assert.equal(over.result.type, 'timeout');
  assert.equal(over.winner, 1);
});

test('终局后可重新建房或加入新房间', async () => {
  const a = new Client(url);
  const b = new Client(url);
  await a.connect();
  await b.connect();
  a.send({ type: 'room_create', mode: 'online', name: 'A' });
  const created = await waitFor(a, 'room_created');
  await waitFor(a, 'room_state');
  b.send({ type: 'room_join', mode: 'online', name: 'B', code: created.code });
  await waitFor(b, 'room_joined');
  await waitFor(b, 'room_state');
  await waitFor(a, 'peer_joined');
  a.send({ type: 'room_ready' });
  b.send({ type: 'room_ready' });
  await waitFor(a, 'game_start');
  await waitFor(b, 'game_start');

  a.send({ type: 'resign' });
  await waitFor(a, 'game_over');
  await waitFor(b, 'game_over');

  a.send({ type: 'room_create', mode: 'online', name: 'A' });
  const created2 = await waitFor(a, 'room_created');
  assert.notEqual(created2.code, created.code);
  await waitFor(a, 'room_state');

  const c = new Client(url);
  await c.connect();
  c.send({ type: 'room_join', mode: 'online', name: 'C', code: created2.code });
  await waitFor(c, 'room_joined');
  await waitFor(c, 'room_state');
});
