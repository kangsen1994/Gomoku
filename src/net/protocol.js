'use strict';

const DIFFICULTIES = ['easy', 'normal', 'hard'];
const MODES = ['lan', 'online'];

function sanitizeName(name) {
  if (typeof name !== 'string') {
    return '';
  }
  const trimmed = name.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return trimmed.slice(0, 16);
}

function isValidDifficulty(d) {
  return DIFFICULTIES.includes(d);
}

function isValidMode(m) {
  return MODES.includes(m);
}

function isValidCode(code) {
  return typeof code === 'string' && /^[0-9A-Za-z]{6}$/.test(code);
}

function normalizeCode(code) {
  return typeof code === 'string' ? code.trim().toUpperCase() : '';
}

function parseMessage(raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    return null;
  }
  if (!data || typeof data !== 'object' || typeof data.type !== 'string') {
    return null;
  }
  return data;
}

function parseCoord(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 14) {
    return null;
  }
  return n;
}

module.exports = {
  DIFFICULTIES,
  MODES,
  sanitizeName,
  isValidDifficulty,
  isValidMode,
  isValidCode,
  normalizeCode,
  parseMessage,
  parseCoord,
};
