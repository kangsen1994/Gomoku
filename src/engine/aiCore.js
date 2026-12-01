'use strict';

const {
  SIZE,
  EMPTY,
  BLACK,
  WHITE,
  idx,
  inBounds,
  boardFromArray,
  opponent,
} = require('./board');

const DIRS = [
  [1, 0],
  [0, 1],
  [1, 1],
  [1, -1],
];

const DIFFICULTY = {
  easy: { depth: 1, limit: 12, random: 0.35 },
  normal: { depth: 2, limit: 16, random: 0 },
  hard: { depth: 3, limit: 20, random: 0 },
};

function shapeScore(count, open) {
  if (count >= 5) {
    return 1000000;
  }
  if (open === 0) {
    return 0;
  }
  if (count === 4) {
    return open === 2 ? 100000 : 10000;
  }
  if (count === 3) {
    return open === 2 ? 5000 : 500;
  }
  if (count === 2) {
    return open === 2 ? 500 : 50;
  }
  if (count === 1) {
    return open === 2 ? 50 : 5;
  }
  return 0;
}

function pointScore(board, x, y, color) {
  let total = 0;
  for (const [dx, dy] of DIRS) {
    let count = 1;
    let open = 0;
    let nx = x + dx;
    let ny = y + dy;
    while (inBounds(nx, ny) && board[idx(nx, ny)] === color) {
      count += 1;
      nx += dx;
      ny += dy;
    }
    if (inBounds(nx, ny) && board[idx(nx, ny)] === EMPTY) {
      open += 1;
    }
    nx = x - dx;
    ny = y - dy;
    while (inBounds(nx, ny) && board[idx(nx, ny)] === color) {
      count += 1;
      nx -= dx;
      ny -= dy;
    }
    if (inBounds(nx, ny) && board[idx(nx, ny)] === EMPTY) {
      open += 1;
    }
    total += shapeScore(count, open);
  }
  return total;
}

function candidates(board, limit) {
  const seen = new Set();
  const list = [];
  let hasStone = false;
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      if (board[idx(x, y)] === EMPTY) {
        continue;
      }
      hasStone = true;
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          const nx = x + dx;
          const ny = y + dy;
          if (!inBounds(nx, ny)) {
            continue;
          }
          const i = idx(nx, ny);
          if (board[i] !== EMPTY || seen.has(i)) {
            continue;
          }
          seen.add(i);
          list.push([nx, ny]);
        }
      }
    }
  }
  if (!hasStone) {
    const c = Math.floor(SIZE / 2);
    return [[c, c]];
  }
  const scored = list.map(([x, y]) => ({
    x,
    y,
    s: pointScore(board, x, y, BLACK) + pointScore(board, x, y, WHITE),
  }));
  scored.sort((a, b) => b.s - a.s);
  return scored.slice(0, limit).map((o) => [o.x, o.y]);
}

function orderMoves(board, color, cands) {
  const opp = opponent(color);
  const scored = cands.map(([x, y]) => ({
    x,
    y,
    s: pointScore(board, x, y, color) + pointScore(board, x, y, opp),
  }));
  scored.sort((a, b) => b.s - a.s);
  return scored.map((o) => [o.x, o.y]);
}

function evaluate(board, aiColor, limit) {
  const opp = opponent(aiColor);
  const cands = candidates(board, limit);
  let score = 0;
  for (const [x, y] of cands) {
    score += pointScore(board, x, y, aiColor) - pointScore(board, x, y, opp);
  }
  return score;
}

function minimax(board, turn, depth, alpha, beta, aiColor, limit, deadline, nodes) {
  nodes.n += 1;
  if (depth === 0 || (nodes.n & 1023) === 0 && Date.now() > deadline) {
    return evaluate(board, aiColor, limit);
  }
  const cands = candidates(board, limit);
  if (cands.length === 0) {
    return evaluate(board, aiColor, limit);
  }
  const ordered = orderMoves(board, turn, cands);
  if (turn === aiColor) {
    let best = -Infinity;
    for (const [x, y] of ordered) {
      const i = idx(x, y);
      board[i] = turn;
      const val = minimax(board, opponent(turn), depth - 1, alpha, beta, aiColor, limit, deadline, nodes);
      board[i] = EMPTY;
      if (val > best) {
        best = val;
      }
      if (best > alpha) {
        alpha = best;
      }
      if (alpha >= beta || Date.now() > deadline) {
        break;
      }
    }
    return best;
  }
  let best = Infinity;
  for (const [x, y] of ordered) {
    const i = idx(x, y);
    board[i] = turn;
    const val = minimax(board, opponent(turn), depth - 1, alpha, beta, aiColor, limit, deadline, nodes);
    board[i] = EMPTY;
    if (val < best) {
      best = val;
    }
    if (best < beta) {
      beta = best;
    }
    if (alpha >= beta || Date.now() > deadline) {
      break;
    }
  }
  return best;
}

function chooseMoveCore(boardInput, color, difficulty, timeLimit) {
  const cfg = DIFFICULTY[difficulty] || DIFFICULTY.normal;
  const limit = cfg.limit;
  const maxDepth = cfg.depth;
  const budget = Number.isFinite(timeLimit) && timeLimit > 0 ? timeLimit : 800;
  const start = Date.now();
  const deadline = start + budget;
  const nodes = { n: 0 };

  const board = boardFromArray(boardInput);
  let cands = candidates(board, limit);
  if (cands.length === 0) {
    return { x: -1, y: -1, score: 0, depth: 0, elapsed: 0, nodes: 0 };
  }

  // Immediate winning move takes priority.
  for (const [x, y] of orderMoves(board, color, cands)) {
    const i = idx(x, y);
    board[i] = color;
    let wins = false;
    for (const [dx, dy] of DIRS) {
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
      if (count >= 5) {
        wins = true;
        break;
      }
    }
    board[i] = EMPTY;
    if (wins) {
      return { x, y, score: 1000000, depth: 1, elapsed: Date.now() - start, nodes: nodes.n };
    }
  }

  let bestMove = cands[0];
  let bestScore = -Infinity;
  let reachedDepth = 0;

  for (let depth = 1; depth <= maxDepth; depth += 1) {
    let localBest = null;
    let localScore = -Infinity;
    let alpha = -Infinity;
    const ordered = orderMoves(board, color, cands);
    for (const [x, y] of ordered) {
      const i = idx(x, y);
      board[i] = color;
      const val = minimax(board, opponent(color), depth - 1, alpha, Infinity, color, limit, deadline, nodes);
      board[i] = EMPTY;
      if (val > localScore) {
        localScore = val;
        localBest = [x, y];
      }
      if (val > alpha) {
        alpha = val;
      }
      if (Date.now() > deadline) {
        break;
      }
    }
    if (localBest) {
      bestMove = localBest;
      bestScore = localScore;
      reachedDepth = depth;
    }
    if (Date.now() > deadline) {
      break;
    }
  }

  if (cfg.random && Math.random() < cfg.random) {
    const pool = cands.slice(0, Math.min(cands.length, cfg.limit));
    bestMove = pool[Math.floor(Math.random() * pool.length)];
  }

  return {
    x: bestMove[0],
    y: bestMove[1],
    score: bestScore,
    depth: reachedDepth,
    elapsed: Date.now() - start,
    nodes: nodes.n,
  };
}

module.exports = {
  DIFFICULTY,
  shapeScore,
  pointScore,
  candidates,
  orderMoves,
  evaluate,
  chooseMoveCore,
};
