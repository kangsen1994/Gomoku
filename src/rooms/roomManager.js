'use strict';

const crypto = require('crypto');
const {
  BLACK,
  WHITE,
  createGame,
  place,
  applyUndo,
  serializeGame,
} = require('../engine/rules');

function randomCode(existing) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const code = String(Math.floor(100000 + Math.random() * 900000));
    if (!existing.has(code)) {
      return code;
    }
  }
  return crypto.randomBytes(4).toString('hex').toUpperCase().slice(0, 6);
}

function publicPlayer(player) {
  if (!player) {
    return null;
  }
  return {
    name: player.name,
    connected: player.connected,
    ready: !!player.ready,
  };
}

class RoomManager {
  constructor(opts = {}) {
    this.rooms = new Map();
    this.byCode = new Map();
    this.byToken = new Map();
    this.reconnectWindowMs = Number.isFinite(opts.reconnectWindowMs)
      ? opts.reconnectWindowMs
      : 30000;
    this.hooks = {
      broadcast: () => {},
      onRoomEmpty: () => {},
    };
  }

  createRoom({ mode, name, clientId, token }) {
    const code = randomCode(this.byCode);
    const roomId = crypto.randomBytes(10).toString('hex');
    const room = {
      id: roomId,
      code,
      mode,
      status: 'waiting',
      players: {
        [BLACK]: { clientId, name, token, connected: true, disconnectedAt: null, ready: false },
        [WHITE]: null,
      },
      ready: { [BLACK]: false, [WHITE]: false },
      game: null,
      timers: { [BLACK]: null, [WHITE]: null },
      createdAt: Date.now(),
    };
    this.rooms.set(roomId, room);
    this.byCode.set(code, room);
    if (token) {
      this.byToken.set(token, { roomId, seat: BLACK });
    }
    return { room, seat: BLACK };
  }

  joinRoom({ mode, name, clientId, token, code }) {
    const room = this.byCode.get(code);
    if (!room) {
      return { ok: false, reason: 'room_not_found' };
    }
    if (mode && room.mode !== mode) {
      return { ok: false, reason: 'mode_mismatch' };
    }
    if (room.players[WHITE]) {
      return { ok: false, reason: 'room_full' };
    }
    if (room.game && room.game.status === 'finished') {
      return { ok: false, reason: 'room_finished' };
    }
    room.players[WHITE] = { clientId, name, token, connected: true, disconnectedAt: null, ready: false };
    if (token) {
      this.byToken.set(token, { roomId: room.id, seat: WHITE });
    }
    return { ok: true, room, seat: WHITE };
  }

  getRoom(roomId) {
    return this.rooms.get(roomId) || null;
  }

  getRoomByCode(code) {
    return this.byCode.get(code) || null;
  }

  setReady(roomId, seat) {
    const room = this.getRoom(roomId);
    if (!room) {
      return { ok: false, reason: 'room_not_found' };
    }
    const player = room.players[seat];
    if (!player) {
      return { ok: false, reason: 'no_seat' };
    }
    player.ready = true;
    room.ready[seat] = true;
    if (room.status === 'waiting' && room.ready[BLACK] && room.ready[WHITE]) {
      room.game = createGame();
      room.status = 'playing';
      return { ok: true, started: true, room };
    }
    return { ok: true, started: false, room };
  }

  place(room, seat, x, y) {
    if (room.status !== 'playing' || !room.game) {
      return { ok: false, reason: 'not_playing' };
    }
    const result = place(room.game, x, y, seat);
    return result;
  }

  requestUndo(room, seat) {
    if (room.status !== 'playing' || !room.game) {
      return { ok: false, reason: 'not_playing' };
    }
    if (room.game.undoLeft[seat] <= 0) {
      return { ok: false, reason: 'no_undo_left' };
    }
    if (!room.game.moves.some((move) => move.color === seat)) {
      return { ok: false, reason: 'no_moves' };
    }
    if (room.game.pending.undoBy) {
      return { ok: false, reason: 'pending_undo' };
    }
    room.game.pending.undoBy = seat;
    return { ok: true };
  }

  respondUndo(room, seat, accept) {
    if (!room.game || !room.game.pending.undoBy) {
      return { ok: false, reason: 'no_request' };
    }
    const by = room.game.pending.undoBy;
    if (seat === by) {
      return { ok: false, reason: 'cannot_answer_own' };
    }
    if (accept) {
      const res = applyUndo(room.game, by);
      if (!res.ok) {
        room.game.pending.undoBy = 0;
        return res;
      }
      room.game.pending.undoBy = 0;
      return { ok: true, by, undone: res.undone };
    }
    room.game.pending.undoBy = 0;
    return { ok: true, by, rejected: true };
  }

  requestDraw(room, seat) {
    if (room.status !== 'playing' || !room.game) {
      return { ok: false, reason: 'not_playing' };
    }
    if (room.game.pending.drawBy) {
      return { ok: false, reason: 'pending_draw' };
    }
    room.game.pending.drawBy = seat;
    return { ok: true };
  }

  respondDraw(room, seat, accept) {
    if (!room.game || !room.game.pending.drawBy) {
      return { ok: false, reason: 'no_request' };
    }
    const by = room.game.pending.drawBy;
    if (seat === by) {
      return { ok: false, reason: 'cannot_answer_own' };
    }
    room.game.pending.drawBy = 0;
    if (accept) {
      room.game.status = 'finished';
      room.game.winner = 0;
      room.game.result = { type: 'draw' };
      return { ok: true, by };
    }
    return { ok: true, by, rejected: true };
  }

  resign(room, seat) {
    if (!room.game || room.status !== 'playing') {
      return { ok: false, reason: 'not_playing' };
    }
    room.game.status = 'finished';
    room.game.winner = seat === BLACK ? WHITE : BLACK;
    room.game.result = { type: 'resign', winner: room.game.winner };
    return { ok: true };
  }

  markDisconnected(roomId, seat, clientId) {
    const room = this.getRoom(roomId);
    if (!room) {
      return null;
    }
    const player = room.players[seat];
    if (!player || (clientId && player.clientId !== clientId)) {
      return null;
    }
    player.connected = false;
    player.disconnectedAt = Date.now();
    this.clearTimer(room, seat);
    if (room.game && room.game.status === 'finished') {
      return { room, seat };
    }
    const timer = setTimeout(() => {
      this.handleTimeout(roomId, seat);
    }, this.reconnectWindowMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
    room.timers[seat] = timer;
    return { room, seat };
  }

  handleTimeout(roomId, seat) {
    const room = this.getRoom(roomId);
    if (!room) {
      return;
    }
    const player = room.players[seat];
    if (!player || player.connected) {
      return;
    }
    room.timers[seat] = null;
    if (room.status === 'waiting') {
      const name = player.name;
      this.leave(roomId, seat);
      this.hooks.broadcast(room, { type: 'peer_left', seat, name });
      return;
    }
    if (room.game && room.game.status === 'playing') {
      room.game.status = 'finished';
      room.game.winner = seat === BLACK ? WHITE : BLACK;
      room.game.result = { type: 'timeout', winner: room.game.winner };
      this.hooks.broadcast(room, {
        type: 'game_over',
        result: room.game.result,
        winner: room.game.winner,
      });
    }
  }

  reconnect(roomId, token, newClientId, newToken) {
    const room = this.getRoom(roomId);
    if (!room) {
      return null;
    }
    const entry = token ? this.byToken.get(token) : null;
    if (!entry || entry.roomId !== roomId) {
      return null;
    }
    const seat = entry.seat;
    const player = room.players[seat];
    if (!player || player.token !== token) {
      return null;
    }
    if (room.game && room.game.status === 'finished') {
      return { room, seat, finished: true };
    }
    player.connected = true;
    player.disconnectedAt = null;
    if (newClientId) {
      player.clientId = newClientId;
    }
    if (newToken && newToken !== token) {
      this.byToken.delete(token);
      player.token = newToken;
      this.byToken.set(newToken, { roomId, seat });
    }
    this.clearTimer(room, seat);
    return { room, seat, finished: false };
  }

  leave(roomId, seat) {
    const room = this.getRoom(roomId);
    if (!room) {
      return;
    }
    const player = room.players[seat];
    if (player && player.token) {
      const entry = this.byToken.get(player.token);
      if (entry && entry.roomId === roomId && entry.seat === seat) {
        this.byToken.delete(player.token);
      }
    }
    this.clearTimer(room, seat);
    room.players[seat] = null;
    room.ready[seat] = false;
    if (!room.players[BLACK] && !room.players[WHITE]) {
      this.rooms.delete(roomId);
      this.byCode.delete(room.code);
      this.hooks.onRoomEmpty(room);
    }
  }

  clearTimer(room, seat) {
    if (room.timers[seat]) {
      clearTimeout(room.timers[seat]);
      room.timers[seat] = null;
    }
  }

  clearTimers(room) {
    this.clearTimer(room, BLACK);
    this.clearTimer(room, WHITE);
  }

  snapshot(room) {
    return {
      roomId: room.id,
      code: room.code,
      mode: room.mode,
      status: room.status,
      players: {
        [BLACK]: publicPlayer(room.players[BLACK]),
        [WHITE]: publicPlayer(room.players[WHITE]),
      },
      ready: { [BLACK]: !!room.ready[BLACK], [WHITE]: !!room.ready[WHITE] },
      game: serializeGame(room.game),
    };
  }

  listRooms() {
    const list = [];
    for (const room of this.rooms.values()) {
      if (room.status !== 'waiting') {
        continue;
      }
      list.push({
        code: room.code,
        name: room.players[BLACK] ? room.players[BLACK].name : '',
        mode: room.mode,
        status: room.status,
      });
    }
    return list;
  }
}

module.exports = { RoomManager, randomCode };
