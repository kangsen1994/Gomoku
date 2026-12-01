'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

test('交付必需文件存在且未被 .gitignore 排除', () => {
  const required = ['Dockerfile', '.dockerignore', 'README.md', 'test/rules.test.js', 'package.json'];
  for (const file of required) {
    assert.ok(fs.existsSync(path.join(ROOT, file)), `缺少交付文件 ${file}`);
  }

  const gitignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
  const patterns = gitignore
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));

  for (const file of ['Dockerfile', '.dockerignore', 'test/', 'README.md']) {
    assert.equal(patterns.includes(file), false, `.gitignore 仍排除 ${file}`);
  }
});

test('Dockerfile 复制运行时所需文件', () => {
  const dockerfile = fs.readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8');
  assert.match(dockerfile, /COPY package\.json/);
  assert.match(dockerfile, /COPY server\.js/);
  assert.match(dockerfile, /COPY src/);
  assert.match(dockerfile, /COPY public/);
  assert.match(dockerfile, /CMD \["node", "server\.js"\]/);
});
