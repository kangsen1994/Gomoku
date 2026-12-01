'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const { BLACK, WHITE, createGame, place, applyUndo, serializeGame } = require('./src/engine/rules');
const ai = require('./src/engine/ai');
const { RoomManager } = require('./src/rooms/roomManager');
const { createLanDiscovery, getLocalAddress } = require('./src/net/lan');
const {
  sanitizeName,
  isValidDifficulty,
  isValidMode,
  isValidCode,
  normalizeCode,
  parseMessage,
  parseCoord,
} = require('./src/net/protocol');

const PORT = Number.isFinite(Number(process.env.PORT)) ? Number(process.env.PORT) : 8080;
const LAN_PORT = Number.isFinite(Number(process.env.LAN_PORT)) ? Number(process.env.LAN_PORT) : 41235;
const RECONNECT_WINDOW_MS = Number.isFinite(Number(process.env.RECONNECT_WINDOW_MS))
  ? Number(process.env.RECONNECT_WINDOW_MS)
  : 30000;
const AI_TIME_LIMIT = 800;

const PUBLIC_DIR = path.join(__dirname, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function serveStatic(req, res) {
  let urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  if (urlPath === '/') {
    urlPath = '/index.html';
  }
  const safePath = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(PUBLIC_DIR, safePath);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  if (req.url === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.rooms.size }));
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405);
    res.end('Method Not Allowed');
    return;
  }
  serveStatic(req, res);
});

const rooms = new RoomManager({ reconnectWindowMs: RECONNECT_WINDOW_MS });
const sessions = new Map();

const lan = createLanDiscovery({
  port: LAN_PORT,
  getRooms: () => rooms.listRooms(),
  address: getLocalAddress(process.env.LAN_ADDRESS),
  onError: (err) => {
    if (process.env.NODE_ENV !== 'test') {
      console.error('[lan] udp error:', err.message);
    }
  },
});

function send(session, obj) {
  if (!session || !session.ws || session.ws.readyState !== 1) {
    return;
  }
  try {
    session.ws.send(JSON.stringify(obj));
  } catch (err) {
    // ignore send failures; the socket will close and be cleaned up
  }
}

function sendError(session, message) {
  send(session, { type: 'error', message });
}

function sendRoomState(room, seat) {
  const snap = rooms.snapshot(room);
  snap.seat = seat;
  for (const s of [BLACK, WHITE]) {
    if (room.players[s]) {
      const sess = sessions.get(room.players[s].clientId);
      if (sess && sess.roomId === room.id) {
        const targeted = rooms.snapshot(room);
        targeted.seat = s;
        send(sess, { type: 'room_state', ...targeted });
      }
    }
  }
  return snap;
}

function broadcastRoom(room, msg, opts = {}) {
  for (const s of [BLACK, WHITE]) {
    if (opts.toSeat && opts.toSeat !== s) {
      continue;
    }
    if (opts.exceptSeat === s) {
      continue;
    }
    const player = room.players[s];
    if (!player || !player.connected) {
      continue;
    }
    const sess = sessions.get(player.clientId);
    if (sess && sess.roomId === room.id) {
      send(sess, msg);
    }
  }
}

rooms.hooks.broadcast = (room, msg, opts) => broadcastRoom(room, msg, opts);

function gameOverPayload(room) {
  return {
    type: 'game_over',
    result: room.game.result,
    winner: room.game.winner,
    board: room.game.board ? Array.from(room.game.board) : [],
  };
}

function aiStatePayload(session) {
  const game = session.ai;
  return {
    type: 'ai_state',
    difficulty: session.aiDifficulty,
    board: game ? Array.from(game.board) : [],
    turn: game ? game.turn : BLACK,
    status: game ? game.status : 'playing',
    winner: game ? game.winner : 0,
    result: game ? game.result : null,
    undoLeft: game ? { [BLACK]: game.undoLeft[BLACK], [WHITE]: game.undoLeft[WHITE] } : { [BLACK]: 3, [WHITE]: 3 },
    moves: game ? game.moves.map((m) => ({ x: m.x, y: m.y, color: m.color, index: m.index })) : [],
    players: {
      [BLACK]: { name: '你', connected: true, ready: true },
      [WHITE]: { name: `AI（${session.aiDifficulty}）`, connected: true, ready: true },
    },
  };
}

function resetSessionRoom(session) {
  session.roomId = null;
  session.seat = 0;
  session.mode = null;
}

async function handleAiPlace(session, x, y) {
  const game = session.ai;
  if (!game) {
    sendError(session, '尚未开始人机对局');
    return;
  }
  const epoch = session.aiEpoch;
  const res = place(game, x, y, BLACK);
  if (!res.ok) {
    send(session, { type: 'move_rejected', reason: res.reason });
    return;
  }
  send(session, { type: 'move_made', x, y, color: BLACK, index: res.move.index });
  if (game.status === 'finished') {
    send(session, { type: 'game_over', result: game.result, winner: game.winner, board: Array.from(game.board) });
    return;
  }

  const started = Date.now();
  let move;
  try {
    move = await ai.chooseMove(game.board, WHITE, session.aiDifficulty, AI_TIME_LIMIT);
  } catch (err) {
    try {
      move = ai.chooseMoveCore(game.board, WHITE, session.aiDifficulty, AI_TIME_LIMIT);
    } catch (err2) {
      move = null;
    }
  }
  if (session.ai !== game || session.aiEpoch !== epoch) {
    return;
  }
  const elapsed = Date.now() - started;
  if (!move || move.x < 0 || move.y < 0) {
    sendError(session, 'AI 计算失败，请重试');
    return;
  }
  const aiRes = place(game, move.x, move.y, WHITE);
  if (!aiRes.ok) {
    sendError(session, 'AI 落子失败');
    return;
  }
  send(session, {
    type: 'ai_move',
    x: move.x,
    y: move.y,
    color: WHITE,
    index: aiRes.move.index,
    elapsed,
    depth: move.depth,
  });
  if (game.status === 'finished') {
    send(session, { type: 'game_over', result: game.result, winner: game.winner, board: Array.from(game.board) });
  }
}

function handleMessage(session, raw) {
  const data = parseMessage(raw);
  if (!data) {
    sendError(session, '消息格式错误');
    return;
  }
  const type = data.type;

  if (type === 'ai_start') {
    const difficulty = isValidDifficulty(data.difficulty) ? data.difficulty : 'normal';
    session.mode = 'ai';
    session.aiDifficulty = difficulty;
    session.aiEpoch += 1;
    session.ai = createGame();
    send(session, aiStatePayload(session));
    return;
  }

  if (type === 'ai_restart') {
    const difficulty = isValidDifficulty(data.difficulty) ? data.difficulty : session.aiDifficulty || 'normal';
    session.mode = 'ai';
    session.aiDifficulty = difficulty;
    session.aiEpoch += 1;
    session.ai = createGame();
    send(session, aiStatePayload(session));
    return;
  }

  if (type === 'ai_place') {
    const x = parseCoord(data.x);
    const y = parseCoord(data.y);
    if (x === null || y === null) {
      send(session, { type: 'move_rejected', reason: 'out_of_bounds' });
      return;
    }
    handleAiPlace(session, x, y);
    return;
  }

  if (type === 'ai_undo') {
    if (session.mode !== 'ai' || !session.ai) {
      sendError(session, '尚未开始人机对局');
      return;
    }
    const res = applyUndo(session.ai, BLACK);
    if (!res.ok) {
      send(session, { type: 'undo_rejected', reason: res.reason, by: BLACK });
      return;
    }
    session.aiEpoch += 1;
    send(session, { ...aiStatePayload(session), type: 'undo_accepted', by: BLACK });
    return;
  }

  if (type === 'ai_resign') {
    if (session.mode !== 'ai' || !session.ai) {
      sendError(session, '尚未开始人机对局');
      return;
    }
    session.aiEpoch += 1;
    session.ai.status = 'finished';
    session.ai.winner = WHITE;
    session.ai.result = { type: 'resign', winner: WHITE };
    send(session, { type: 'game_over', result: session.ai.result, winner: WHITE, board: Array.from(session.ai.board) });
    return;
  }

  if (type === 'ai_draw') {
    if (session.mode !== 'ai' || !session.ai) {
      sendError(session, '尚未开始人机对局');
      return;
    }
    session.aiEpoch += 1;
    session.ai.status = 'finished';
    session.ai.winner = 0;
    session.ai.result = { type: 'draw' };
    send(session, { type: 'game_over', result: session.ai.result, winner: 0, board: Array.from(session.ai.board) });
    return;
  }

  if (type === 'room_create') {
    const mode = isValidMode(data.mode) ? data.mode : 'online';
    const name = sanitizeName(data.name) || '玩家';
    if (session.roomId) {
      const oldRoom = rooms.getRoom(session.roomId);
      if (oldRoom) {
        broadcastRoom(oldRoom, { type: 'peer_left', seat: session.seat, name }, { exceptSeat: session.seat });
        rooms.leave(oldRoom.id, session.seat);
      }
      resetSessionRoom(session);
    }
    const { room, seat } = rooms.createRoom({ mode, name, clientId: session.clientId, token: session.token });
    session.roomId = room.id;
    session.seat = seat;
    session.mode = mode;
    session.aiEpoch += 1;
    session.ai = null;
    send(session, { type: 'room_created', roomId: room.id, code: room.code, mode, seat });
    sendRoomState(room, seat);
    return;
  }

  if (type === 'room_join') {
    const mode = isValidMode(data.mode) ? data.mode : 'online';
    const name = sanitizeName(data.name) || '玩家';
    const code = normalizeCode(data.code);
    if (!isValidCode(code)) {
      sendError(session, '房间码为 6 位字符');
      return;
    }
    if (session.roomId) {
      const oldRoom = rooms.getRoom(session.roomId);
      if (oldRoom) {
        broadcastRoom(oldRoom, { type: 'peer_left', seat: session.seat, name }, { exceptSeat: session.seat });
        rooms.leave(oldRoom.id, session.seat);
      }
      resetSessionRoom(session);
    }
    const res = rooms.joinRoom({ mode, name, clientId: session.clientId, token: session.token, code });
    if (!res.ok) {
      const messages = {
        room_not_found: '房间不存在',
        room_full: '房间已满',
        room_finished: '房间已结束',
        mode_mismatch: '房间模式不匹配',
      };
      sendError(session, messages[res.reason] || '加入房间失败');
      return;
    }
    const { room, seat } = res;
    session.roomId = room.id;
    session.seat = seat;
    session.mode = mode;
    session.aiEpoch += 1;
    session.ai = null;
    send(session, { type: 'room_joined', roomId: room.id, code: room.code, mode, seat });
    sendRoomState(room, seat);
    broadcastRoom(room, { type: 'peer_joined', seat, name }, { exceptSeat: seat });
    return;
  }

  if (type === 'room_ready') {
    if (!session.roomId || !session.seat) {
      sendError(session, '尚未加入房间');
      return;
    }
    const room = rooms.getRoom(session.roomId);
    if (!room) {
      sendError(session, '房间不存在');
      return;
    }
    const res = rooms.setReady(room.id, session.seat);
    if (!res.ok) {
      sendError(session, '就绪失败');
      return;
    }
    sendRoomState(room, session.seat);
    broadcastRoom(room, { type: 'peer_ready', seat: session.seat }, { exceptSeat: session.seat });
    if (res.started) {
      broadcastRoom(room, {
        type: 'game_start',
        board: Array.from(room.game.board),
        turn: room.game.turn,
        mode: room.mode,
        players: rooms.snapshot(room).players,
      });
    }
    return;
  }

  if (type === 'lan_discover') {
    lan.collectRooms(800).then((discovered) => {
      const own = rooms.listRooms().map((r) => ({ ...r, address: lan.address }));
      const seen = new Set(own.map((r) => `${r.address}:${r.code}`));
      const merged = own.slice();
      for (const room of discovered) {
        const key = `${room.address}:${room.code}`;
        if (!seen.has(key)) {
          seen.add(key);
          merged.push(room);
        }
      }
      send(session, { type: 'lan_rooms', rooms: merged });
    }).catch(() => {
      send(session, {
        type: 'lan_rooms',
        rooms: rooms.listRooms().map((r) => ({ ...r, address: lan.address })),
      });
    });
    return;
  }

  if (type === 'place') {
    if (!session.roomId || !session.seat) {
      sendError(session, '尚未加入房间');
      return;
    }
    const x = parseCoord(data.x);
    const y = parseCoord(data.y);
    if (x === null || y === null) {
      send(session, { type: 'move_rejected', reason: 'out_of_bounds' });
      return;
    }
    const room = rooms.getRoom(session.roomId);
    if (!room) {
      sendError(session, '房间不存在');
      return;
    }
    const res = rooms.place(room, session.seat, x, y);
    if (!res.ok) {
      send(session, { type: 'move_rejected', reason: res.reason });
      return;
    }
    broadcastRoom(room, { type: 'move_made', x, y, color: session.seat, index: res.move.index });
    if (room.game.status === 'finished') {
      broadcastRoom(room, gameOverPayload(room));
      rooms.clearTimers(room);
    }
    return;
  }

  if (type === 'undo_request') {
    if (!session.roomId || !session.seat) {
      sendError(session, '尚未加入房间');
      return;
    }
    const room = rooms.getRoom(session.roomId);
    if (!room) {
      sendError(session, '房间不存在');
      return;
    }
    const res = rooms.requestUndo(room, session.seat);
    if (!res.ok) {
      send(session, { type: 'undo_rejected', reason: res.reason, by: session.seat });
      return;
    }
    broadcastRoom(room, { type: 'undo_request', by: session.seat });
    return;
  }

  if (type === 'undo_response') {
    if (!session.roomId || !session.seat) {
      sendError(session, '尚未加入房间');
      return;
    }
    const room = rooms.getRoom(session.roomId);
    if (!room) {
      sendError(session, '房间不存在');
      return;
    }
    const res = rooms.respondUndo(room, session.seat, data.accept === true);
    if (!res.ok) {
      send(session, { type: 'undo_rejected', reason: res.reason, by: session.seat });
      return;
    }
    if (res.rejected) {
      broadcastRoom(room, { type: 'undo_rejected', by: res.by });
    } else {
      broadcastRoom(room, {
        type: 'undo_accepted',
        by: res.by,
        board: Array.from(room.game.board),
        turn: room.game.turn,
        undoLeft: { [BLACK]: room.game.undoLeft[BLACK], [WHITE]: room.game.undoLeft[WHITE] },
      });
    }
    return;
  }

  if (type === 'draw_request') {
    if (!session.roomId || !session.seat) {
      sendError(session, '尚未加入房间');
      return;
    }
    const room = rooms.getRoom(session.roomId);
    if (!room) {
      sendError(session, '房间不存在');
      return;
    }
    const res = rooms.requestDraw(room, session.seat);
    if (!res.ok) {
      send(session, { type: 'draw_rejected', reason: res.reason, by: session.seat });
      return;
    }
    broadcastRoom(room, { type: 'draw_request', by: session.seat });
    return;
  }

  if (type === 'draw_response') {
    if (!session.roomId || !session.seat) {
      sendError(session, '尚未加入房间');
      return;
    }
    const room = rooms.getRoom(session.roomId);
    if (!room) {
      sendError(session, '房间不存在');
      return;
    }
    const res = rooms.respondDraw(room, session.seat, data.accept === true);
    if (!res.ok) {
      send(session, { type: 'draw_rejected', reason: res.reason, by: session.seat });
      return;
    }
    if (res.rejected) {
      broadcastRoom(room, { type: 'draw_rejected', by: res.by });
    } else {
      broadcastRoom(room, gameOverPayload(room));
      rooms.clearTimers(room);
    }
    return;
  }

  if (type === 'resign') {
    if (!session.roomId || !session.seat) {
      sendError(session, '尚未加入房间');
      return;
    }
    const room = rooms.getRoom(session.roomId);
    if (!room) {
      sendError(session, '房间不存在');
      return;
    }
    const res = rooms.resign(room, session.seat);
    if (!res.ok) {
      sendError(session, '认输失败');
      return;
    }
    broadcastRoom(room, gameOverPayload(room));
    rooms.clearTimers(room);
    return;
  }

  if (type === 'reconnect') {
    const roomId = typeof data.roomId === 'string' ? data.roomId : '';
    const token = typeof data.token === 'string' ? data.token : '';
    if (!roomId || !token) {
      sendError(session, '缺少房间或令牌');
      return;
    }
    const res = rooms.reconnect(roomId, token, session.clientId, session.token);
    if (!res) {
      sendError(session, '重连失败：房间不存在或已失效');
      return;
    }
    const { room, seat } = res;
    session.roomId = room.id;
    session.seat = seat;
    session.mode = room.mode;
    sendRoomState(room, seat);
    if (!res.finished) {
      broadcastRoom(room, { type: 'peer_reconnected', seat, name: room.players[seat].name }, { exceptSeat: seat });
    }
    return;
  }

  if (type === 'leave_room') {
    if (session.roomId && session.seat) {
      const room = rooms.getRoom(session.roomId);
      if (room) {
        broadcastRoom(room, { type: 'peer_left', seat: session.seat, name: '' }, { exceptSeat: session.seat });
        rooms.leave(room.id, session.seat);
      }
    }
    resetSessionRoom(session);
    send(session, { type: 'left_room' });
    return;
  }

  sendError(session, `未知消息类型: ${type}`);
}

const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws) => {
  const clientId = crypto.randomBytes(8).toString('hex');
  const token = crypto.randomBytes(16).toString('hex');
  const session = {
    ws,
    clientId,
    token,
    mode: null,
    ai: null,
    aiDifficulty: null,
    aiEpoch: 0,
    roomId: null,
    seat: 0,
  };
  sessions.set(clientId, session);
  send(session, { type: 'init', clientId, token, server: { port: PORT } });

  ws.on('message', (raw) => {
    handleMessage(session, raw);
  });

  ws.on('close', () => {
    sessions.delete(clientId);
    if (session.roomId && session.seat) {
      const room = rooms.getRoom(session.roomId);
      if (room) {
        const marked = rooms.markDisconnected(room.id, session.seat, clientId);
        if (marked) {
          broadcastRoom(room, {
            type: 'opponent_disconnected',
            seat: session.seat,
            remainSeconds: Math.ceil(RECONNECT_WINDOW_MS / 1000),
          }, { exceptSeat: session.seat });
        }
      }
    }
  });

  ws.on('error', () => {
    // close handler performs cleanup
  });
});

function start() {
  lan.start();
  server.listen(PORT, () => {
    console.log(`Gomoku server listening on http://0.0.0.0:${PORT} (ws /ws, udp ${LAN_PORT})`);
    console.log(`LAN address: ${lan.address}`);
  });
}

if (require.main === module) {
  start();
}

module.exports = {
  server,
  wss,
  rooms,
  sessions,
  lan,
  start,
  stop() {
    lan.stop();
    wss.close();
    server.close();
  },
};
