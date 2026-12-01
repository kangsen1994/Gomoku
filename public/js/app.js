(function () {
  'use strict';

  const SIZE = 15;
  const EMPTY = 0;
  const BLACK = 1;
  const WHITE = 2;
  const DIFFICULTY_LABEL = { easy: '简单', normal: '普通', hard: '困难' };

  const $ = (id) => document.getElementById(id);
  const screens = {
    home: $('screen-home'),
    ai: $('screen-ai'),
    room: $('screen-room'),
    lobby: $('screen-lobby'),
    game: $('screen-game'),
  };

  const state = {
    mode: null,
    difficulty: 'normal',
    seat: 0,
    roomId: null,
    code: null,
    board: new Array(SIZE * SIZE).fill(EMPTY),
    turn: BLACK,
    status: 'idle',
    result: null,
    winner: 0,
    undoLeft: { [BLACK]: 3, [WHITE]: 3 },
    players: { [BLACK]: null, [WHITE]: null },
    moves: [],
    lastMove: -1,
    pendingJoin: null,
    net: null,
    serverUrl: null,
    token: null,
  };

  const board = new BoardView($('board'));
  let toastTimer = null;

  function showScreen(name) {
    Object.keys(screens).forEach((key) => {
      screens[key].classList.toggle('hidden', key !== name);
    });
  }

  function toast(message, ms) {
    const el = $('toast');
    el.textContent = message;
    el.classList.remove('hidden');
    if (toastTimer) {
      clearTimeout(toastTimer);
    }
    toastTimer = setTimeout(() => {
      el.classList.add('hidden');
    }, ms || 2600);
  }

  function showModal(text) {
    return new Promise((resolve) => {
      $('modal-text').textContent = text;
      $('modal').classList.remove('hidden');
      const ok = $('modal-ok');
      const cancel = $('modal-cancel');
      const cleanup = (value) => {
        ok.removeEventListener('click', onOk);
        cancel.removeEventListener('click', onCancel);
        $('modal').classList.add('hidden');
        resolve(value);
      };
      const onOk = () => cleanup(true);
      const onCancel = () => cleanup(false);
      ok.addEventListener('click', onOk);
      cancel.addEventListener('click', onCancel);
    });
  }

  function defaultServerUrl() {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws`;
  }

  function resolveServerUrl(addr) {
    const value = (addr || '').trim();
    if (!value) {
      return defaultServerUrl();
    }
    if (/^wss?:\/\//i.test(value)) {
      return value.replace(/\/+$/, '') + '/ws';
    }
    return `ws://${value.replace(/\/+$/, '')}/ws`;
  }

  function saveRoom() {
    try {
      window.localStorage.setItem('gomoku_room_id', state.roomId || '');
      window.localStorage.setItem('gomoku_mode', state.mode || '');
    } catch (err) {
      // ignore
    }
  }

  function clearSavedRoom() {
    try {
      window.localStorage.removeItem('gomoku_room_id');
      window.localStorage.removeItem('gomoku_mode');
    } catch (err) {
      // ignore
    }
  }

  function savedRoom() {
    try {
      const roomId = window.localStorage.getItem('gomoku_room_id');
      const mode = window.localStorage.getItem('gomoku_mode');
      return roomId ? { roomId, mode } : null;
    } catch (err) {
      return null;
    }
  }

  function ensureNet(url) {
    if (state.net && state.serverUrl === url && (state.net.connected || state.net.ws)) {
      return state.net;
    }
    if (state.net) {
      state.net.close();
    }
    const net = new Net();
    state.net = net;
    state.serverUrl = url;
    attachNetHandlers(net);
    net.connect(url);
    return net;
  }

  function attachNetHandlers(net) {
    net.on('open', () => {
      const saved = savedRoom();
      if (state.token && state.roomId && state.mode) {
        net.send({ type: 'reconnect', roomId: state.roomId, token: state.token });
      } else if (state.token && saved) {
        state.roomId = saved.roomId;
        state.mode = saved.mode;
        net.send({ type: 'reconnect', roomId: saved.roomId, token: state.token });
      } else if (state.pendingJoin) {
        const join = state.pendingJoin;
        state.pendingJoin = null;
        net.send({ type: 'room_join', mode: join.mode, name: join.name, code: join.code });
      }
    });
    net.on('init', (data) => {
      state.token = data.token;
      try {
        window.localStorage.setItem('gomoku_token', data.token);
      } catch (err) {
        // ignore
      }
      if (data.clientId) {
        try {
          window.localStorage.setItem('gomoku_client_id', data.clientId);
        } catch (err) {
          // ignore
        }
      }
    });
    net.on('close', () => {
      if (state.mode && state.status === 'playing') {
        toast('连接断开，正在重连…');
      }
    });
    net.on('error', (data) => {
      toast(data.message || '出错了');
    });
    net.on('room_created', (data) => {
      state.roomId = data.roomId;
      state.code = data.code;
      state.mode = data.mode;
      state.seat = data.seat;
      saveRoom();
      showScreen('lobby');
      renderLobby();
      toast(`房间已创建，房间码 ${data.code}`);
    });
    net.on('room_joined', (data) => {
      state.roomId = data.roomId;
      state.code = data.code;
      state.mode = data.mode;
      state.seat = data.seat;
      saveRoom();
      showScreen('lobby');
      renderLobby();
      toast('已加入房间');
    });
    net.on('room_state', (data) => {
      applySnapshot(data);
      if (state.roomId) {
        saveRoom();
      }
      if (data.status === 'waiting') {
        showScreen('lobby');
        renderLobby();
      } else if (data.status === 'playing') {
        showScreen('game');
        renderGame();
      }
    });
    net.on('peer_joined', (data) => {
      toast(`${data.name || '对手'} 加入房间`);
    });
    net.on('peer_left', () => {
      toast('对手离开房间');
    });
    net.on('peer_reconnected', (data) => {
      toast(`${data.name || '对手'} 已重连`);
    });
    net.on('peer_ready', () => {
      toast('对手已就绪');
    });
    net.on('opponent_disconnected', (data) => {
      toast(`对手断线，${data.remainSeconds || 30} 秒内重连，否则判负`, 4000);
    });
    net.on('game_start', (data) => {
      state.board = normalizeBoard(data.board);
      state.turn = data.turn || BLACK;
      state.status = 'playing';
      state.result = null;
      state.winner = 0;
      state.moves = [];
      state.lastMove = -1;
      state.players = data.players || state.players;
      showScreen('game');
      renderGame();
      toast('对局开始，黑方先行');
    });
    net.on('move_made', (data) => {
      applyMove(data);
      renderGame();
    });
    net.on('ai_move', (data) => {
      applyMove(data);
      renderGame();
    });
    net.on('ai_state', (data) => {
      applySnapshot({
        seat: BLACK,
        status: data.status,
        players: data.players,
        game: {
          board: data.board,
          turn: data.turn,
          status: data.status,
          winner: data.winner,
          result: data.result,
          moves: data.moves,
          undoLeft: data.undoLeft,
        },
      });
      showScreen('game');
      renderGame();
    });
    net.on('move_rejected', (data) => {
      const reasons = {
        out_of_bounds: '落子越界',
        occupied: '该位置已有棋子',
        not_your_turn: '还没轮到你',
        not_playing: '对局未在进行中',
      };
      toast(reasons[data.reason] || '落子被拒绝');
    });
    net.on('undo_request', async (data) => {
      const accept = await showModal('对手请求悔棋，是否同意？');
      net.send({ type: 'undo_response', accept });
    });
    net.on('undo_accepted', (data) => {
      state.board = normalizeBoard(data.board);
      state.turn = data.turn;
      state.undoLeft = normalizeUndo(data.undoLeft);
      state.lastMove = -1;
      renderGame();
      toast('悔棋已生效');
    });
    net.on('undo_rejected', (data) => {
      const reasons = {
        no_undo_left: '悔棋次数已用完',
        no_moves: '没有可撤销的棋',
        not_playing: '对局未在进行中',
      };
      toast(reasons[data.reason] || '悔棋被拒绝');
    });
    net.on('draw_request', async () => {
      const accept = await showModal('对手请求求和，是否同意？');
      net.send({ type: 'draw_response', accept });
    });
    net.on('draw_rejected', () => {
      toast('对手拒绝了求和');
    });
    net.on('game_over', (data) => {
      state.status = 'finished';
      state.result = data.result;
      state.winner = data.winner || 0;
      if (Array.isArray(data.board)) {
        state.board = normalizeBoard(data.board);
      }
      state.lastMove = -1;
      renderGame();
      toast(resultText(data.result, data.winner), 5000);
    });
    net.on('lan_rooms', (data) => {
      renderLanRooms(data.rooms || []);
    });
    net.on('left_room', () => {
      resetRoomState();
      clearSavedRoom();
      showScreen('home');
    });
  }

  function normalizeBoard(boardArr) {
    const arr = new Array(SIZE * SIZE).fill(EMPTY);
    if (Array.isArray(boardArr)) {
      for (let i = 0; i < SIZE * SIZE; i += 1) {
        const v = boardArr[i];
        arr[i] = v === BLACK || v === WHITE ? v : EMPTY;
      }
    }
    return arr;
  }

  function normalizeUndo(undo) {
    const res = { [BLACK]: 3, [WHITE]: 3 };
    if (undo && Number.isInteger(undo[BLACK])) {
      res[BLACK] = undo[BLACK];
    }
    if (undo && Number.isInteger(undo[WHITE])) {
      res[WHITE] = undo[WHITE];
    }
    return res;
  }

  function applySnapshot(data) {
    if (data.seat) {
      state.seat = data.seat;
    }
    if (data.roomId) {
      state.roomId = data.roomId;
    }
    if (data.code) {
      state.code = data.code;
    }
    if (data.mode) {
      state.mode = data.mode;
    }
    if (data.players) {
      state.players = data.players;
    }
    const game = data.game;
    if (game) {
      state.board = normalizeBoard(game.board);
      state.turn = game.turn || BLACK;
      state.status = game.status || 'playing';
      state.result = game.result || null;
      state.winner = game.winner || 0;
      state.undoLeft = normalizeUndo(game.undoLeft);
      state.moves = Array.isArray(game.moves) ? game.moves : [];
      const last = state.moves.length > 0 ? state.moves[state.moves.length - 1] : null;
      state.lastMove = last ? last.y * SIZE + last.x : -1;
      if (state.status === 'waiting') {
        state.status = 'idle';
      }
    }
  }

  function applyMove(data) {
    if (!data || !Number.isInteger(data.x) || !Number.isInteger(data.y)) {
      return;
    }
    const i = data.y * SIZE + data.x;
    if (data.color === BLACK || data.color === WHITE) {
      state.board[i] = data.color;
    }
    state.lastMove = i;
    if (Array.isArray(state.moves)) {
      state.moves.push({ x: data.x, y: data.y, color: data.color, index: data.index });
    }
    state.turn = data.color === BLACK ? WHITE : BLACK;
    renderGame();
  }

  function resultText(result, winner) {
    const type = result && result.type ? result.type : 'win';
    if (type === 'draw') {
      return '和棋';
    }
    if (type === 'resign') {
      if (state.mode === 'ai') {
        return winner === BLACK ? '你认输了，AI 获胜' : 'AI 认输，你获胜';
      }
      return winner === BLACK ? '黑方获胜（对手认输）' : '白方获胜（对手认输）';
    }
    if (type === 'timeout') {
      return winner === BLACK ? '黑方获胜（对手超时）' : '白方获胜（对手超时）';
    }
    if (state.mode === 'ai') {
      return winner === BLACK ? '你赢了！' : 'AI 获胜';
    }
    if (state.seat) {
      return winner === state.seat ? '你赢了！' : '对手获胜';
    }
    return winner === BLACK ? '黑方获胜' : '白方获胜';
  }

  function renderLobby() {
    const info = $('lobby-info');
    const black = state.players && state.players[BLACK];
    const white = state.players && state.players[WHITE];
    const code = state.code || '-';
    const myReady = state.seat && state.players[state.seat] && state.players[state.seat].ready;
    info.innerHTML = '';
    const codeEl = document.createElement('div');
    codeEl.className = 'code';
    codeEl.textContent = code;
    const modeEl = document.createElement('div');
    modeEl.textContent = `模式：${state.mode === 'lan' ? '局域网' : '联网'}`;
    const blackEl = document.createElement('div');
    blackEl.textContent = `黑方：${black && black.name ? black.name : '等待加入'}${state.seat === BLACK ? '（你）' : ''}`;
    const whiteEl = document.createElement('div');
    whiteEl.textContent = `白方：${white && white.name ? white.name : '等待加入'}${state.seat === WHITE ? '（你）' : ''}`;
    const readyEl = document.createElement('div');
    readyEl.textContent = myReady ? '你已就绪，等待对方就绪' : '点击“就绪”准备开局';
    info.appendChild(codeEl);
    info.appendChild(modeEl);
    info.appendChild(blackEl);
    info.appendChild(whiteEl);
    info.appendChild(readyEl);
    $('room-ready').disabled = !!myReady;
  }

  function renderLanRooms(rooms) {
    const list = $('lan-list');
    list.innerHTML = '';
    if (!rooms.length) {
      const li = document.createElement('li');
      li.textContent = '未发现房间，可手动输入 IP:端口 或房间码';
      list.appendChild(li);
      return;
    }
    rooms.forEach((room) => {
      const li = document.createElement('li');
      const info = document.createElement('div');
      const name = document.createElement('div');
      name.textContent = `${room.name || '匿名房主'} 的房间`;
      const code = document.createElement('div');
      code.textContent = `${room.code}${room.address ? ` · ${room.address}` : ''}`;
      info.appendChild(name);
      info.appendChild(code);
      const btn = document.createElement('button');
      btn.textContent = '加入';
      btn.addEventListener('click', () => {
        $('room-code').value = room.code;
        if (room.address) {
          $('server-addr').value = room.address;
        }
        joinRoom(room.address ? resolveServerUrl(room.address) : null, room.code);
      });
      li.appendChild(info);
      li.appendChild(btn);
      list.appendChild(li);
    });
  }

  function renderGame() {
    board.setBoard(state.board);
    board.setLastMove(state.lastMove);
    const playing = state.status === 'playing';
    const myTurn = playing && (state.mode === 'ai' ? state.turn === BLACK : state.turn === state.seat);
    board.setEnabled(!!myTurn);

    const blackName = playerName(BLACK);
    const whiteName = playerName(WHITE);
    $('game-players').innerHTML = '';
    const b = document.createElement('span');
    b.textContent = `● ${blackName}`;
    if (state.seat === BLACK && state.mode !== 'ai') {
      b.className = 'me';
    }
    const w = document.createElement('span');
    w.textContent = `○ ${whiteName}`;
    if (state.seat === WHITE) {
      w.className = 'me';
    }
    $('game-players').appendChild(b);
    $('game-players').appendChild(w);

    let status = '';
    if (state.status === 'finished') {
      status = resultText(state.result, state.winner);
    } else if (state.status === 'playing') {
      status = myTurn ? '轮到你落子' : '等待对方落子…';
    } else {
      status = '准备中…';
    }
    $('game-status').textContent = status;

    const isAi = state.mode === 'ai';
    $('btn-restart').classList.toggle('hidden', !isAi);
    $('btn-undo').disabled = !playing;
    $('btn-draw').disabled = !playing;
    $('btn-resign').disabled = !playing;
  }

  function playerName(seat) {
    if (state.mode === 'ai') {
      return seat === BLACK ? '你' : `AI（${DIFFICULTY_LABEL[state.difficulty] || '普通'}）`;
    }
    const p = state.players && state.players[seat];
    if (p && p.name) {
      return p.name;
    }
    return seat === BLACK ? '黑方' : '白方';
  }

  function resetRoomState() {
    state.mode = null;
    state.roomId = null;
    state.code = null;
    state.seat = 0;
    state.status = 'idle';
    state.result = null;
    state.winner = 0;
    state.players = { [BLACK]: null, [WHITE]: null };
    state.moves = [];
    state.lastMove = -1;
    state.board = new Array(SIZE * SIZE).fill(EMPTY);
  }

  function startAi() {
    const difficulty = document.querySelector('input[name="difficulty"]:checked');
    state.difficulty = difficulty ? difficulty.value : 'normal';
    if (state.roomId && state.net) {
      state.net.send({ type: 'leave_room' });
    }
    resetRoomState();
    clearSavedRoom();
    state.difficulty = difficulty ? difficulty.value : 'normal';
    state.mode = 'ai';
    state.seat = BLACK;
    state.players = {
      [BLACK]: { name: '你', connected: true, ready: true },
      [WHITE]: { name: `AI（${DIFFICULTY_LABEL[state.difficulty]}）`, connected: true, ready: true },
    };
    const net = ensureNet(defaultServerUrl());
    if (net.connected) {
      net.send({ type: 'ai_start', difficulty: state.difficulty });
      showScreen('game');
    } else {
      const onOpen = () => {
        net.send({ type: 'ai_start', difficulty: state.difficulty });
        showScreen('game');
      };
      net.on('open', onOpen);
      setTimeout(() => {
        if (!net.connected) {
          toast('正在连接服务器…');
        }
      }, 200);
    }
  }

  function createRoom() {
    const name = $('nickname').value.trim() || '玩家';
    const mode = state.pendingMode || 'online';
    const addr = $('server-addr').value.trim();
    const url = resolveServerUrl(addr);
    const net = ensureNet(url);
    state.mode = mode;
    const sendCreate = () => net.send({ type: 'room_create', mode, name });
    if (net.connected) {
      sendCreate();
    } else {
      net.on('open', sendCreate);
    }
  }

  function joinRoom(url, code) {
    const name = $('nickname').value.trim() || '玩家';
    const mode = state.pendingMode || 'online';
    const roomCode = (code || $('room-code').value.trim()).toUpperCase();
    if (!/^[0-9A-Z]{6}$/.test(roomCode)) {
      toast('请输入 6 位房间码');
      return;
    }
    const serverUrl = url || resolveServerUrl($('server-addr').value.trim());
    const net = ensureNet(serverUrl);
    if (net.connected) {
      net.send({ type: 'room_join', mode, name, code: roomCode });
    } else {
      state.pendingJoin = { mode, name, code: roomCode };
    }
  }

  function goHome() {
    if (state.roomId && state.net) {
      state.net.send({ type: 'leave_room' });
    }
    resetRoomState();
    clearSavedRoom();
    if (state.net) {
      state.net.close();
      state.net = null;
      state.serverUrl = null;
    }
    showScreen('home');
  }

  function bindEvents() {
    document.querySelectorAll('.menu-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-mode');
        if (mode === 'ai') {
          showScreen('ai');
        } else {
          state.pendingMode = mode;
          $('room-title').textContent = mode === 'lan' ? '局域网对战' : '联网对战';
          $('server-field').classList.toggle('hidden', mode !== 'lan');
          $('lan-actions').classList.toggle('hidden', mode !== 'lan');
          $('nickname').value = $('nickname').value || '玩家';
          showScreen('room');
        }
      });
    });

    document.querySelectorAll('.back').forEach((btn) => {
      btn.addEventListener('click', () => {
        showScreen('home');
      });
    });

    $('ai-start').addEventListener('click', startAi);
    $('room-create').addEventListener('click', createRoom);
    $('room-join').addEventListener('click', () => joinRoom());
    $('lan-discover').addEventListener('click', () => {
      const net = ensureNet(resolveServerUrl($('server-addr').value.trim()));
      if (net.connected) {
        net.send({ type: 'lan_discover' });
      } else {
        net.on('open', () => net.send({ type: 'lan_discover' }));
        toast('正在连接服务器…');
      }
    });

    $('room-ready').addEventListener('click', () => {
      if (state.net) {
        state.net.send({ type: 'room_ready' });
      }
    });
    $('room-leave').addEventListener('click', () => {
      if (state.net) {
        state.net.send({ type: 'leave_room' });
      }
      resetRoomState();
      clearSavedRoom();
      showScreen('home');
    });

    board.onMove = (x, y) => {
      if (state.mode === 'ai') {
        if (state.net) {
          state.net.send({ type: 'ai_place', x, y });
        }
      } else if (state.roomId && state.seat) {
        if (state.net) {
          state.net.send({ type: 'place', x, y });
        }
      }
    };

    $('btn-undo').addEventListener('click', () => {
      if (!state.net) {
        return;
      }
      if (state.mode === 'ai') {
        state.net.send({ type: 'ai_undo' });
      } else {
        state.net.send({ type: 'undo_request' });
      }
    });
    $('btn-draw').addEventListener('click', async () => {
      if (!state.net) {
        return;
      }
      if (state.mode === 'ai') {
        state.net.send({ type: 'ai_draw' });
      } else {
        const ok = await showModal('确定要求对方求和？');
        if (ok) {
          state.net.send({ type: 'draw_request' });
        }
      }
    });
    $('btn-resign').addEventListener('click', async () => {
      if (!state.net) {
        return;
      }
      const ok = await showModal('确定认输？');
      if (!ok) {
        return;
      }
      if (state.mode === 'ai') {
        state.net.send({ type: 'ai_resign' });
      } else {
        state.net.send({ type: 'resign' });
      }
    });
    $('btn-restart').addEventListener('click', () => {
      if (!state.net) {
        return;
      }
      const difficulty = document.querySelector('input[name="difficulty"]:checked');
      state.difficulty = difficulty ? difficulty.value : state.difficulty;
      state.net.send({ type: 'ai_restart', difficulty: state.difficulty });
    });
    $('btn-home').addEventListener('click', goHome);
  }

  bindEvents();
  showScreen('home');
})();
