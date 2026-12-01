'use strict';

const path = require('path');
const { Worker } = require('worker_threads');
const { chooseMoveCore } = require('./aiCore');

function chooseMove(board, color, difficulty, timeLimit) {
  const budget = Number.isFinite(timeLimit) && timeLimit > 0 ? timeLimit : 800;
  return new Promise((resolve, reject) => {
    let worker;
    try {
      worker = new Worker(path.join(__dirname, 'aiWorker.js'));
    } catch (err) {
      reject(err);
      return;
    }
    let settled = false;
    const guard = setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      worker.terminate();
      reject(new Error('ai_timeout'));
    }, budget + 4000);

    worker.once('message', (msg) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(guard);
      worker.terminate();
      if (msg && msg.ok) {
        resolve(msg.result);
      } else {
        reject(new Error((msg && msg.error) || 'ai_error'));
      }
    });
    worker.once('error', (err) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(guard);
      worker.terminate();
      reject(err);
    });
    worker.once('exit', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(guard);
        reject(new Error(`ai_worker_exit_${code}`));
      }
    });
    worker.postMessage({
      board: Array.from(board),
      color,
      difficulty,
      timeLimit: budget,
    });
  });
}

module.exports = { chooseMove, chooseMoveCore };
