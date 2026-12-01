'use strict';

const { parentPort } = require('worker_threads');
const { chooseMoveCore } = require('./aiCore');

parentPort.on('message', (msg) => {
  try {
    const result = chooseMoveCore(msg.board, msg.color, msg.difficulty, msg.timeLimit);
    parentPort.postMessage({ ok: true, result });
  } catch (err) {
    parentPort.postMessage({ ok: false, error: String(err && err.message ? err.message : err) });
  }
});
