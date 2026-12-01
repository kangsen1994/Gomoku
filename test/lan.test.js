'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const dgram = require('dgram');

const { createLanDiscovery } = require('../src/net/lan');
const { RoomManager } = require('../src/rooms/roomManager');

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test('UDP discover 回复房间列表与地址', async () => {
  const rooms = [{ code: '123456', name: '房主A', mode: 'lan', status: 'waiting' }];
  const port = 41239;
  const lan = createLanDiscovery({
    port,
    getRooms: () => rooms,
    address: '127.0.0.1',
    broadcastIntervalMs: 10000,
  });
  lan.start();
  await wait(150);

  const client = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  await new Promise((resolve) => client.bind(0, '0.0.0.0', resolve));

  const received = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no discover response')), 2500);
    client.on('message', (msg) => {
      try {
        const data = JSON.parse(msg.toString());
        clearTimeout(timer);
        resolve(data);
      } catch (err) {
        // ignore malformed
      }
    });
  });

  client.send(JSON.stringify({ type: 'discover' }), port, '127.0.0.1', () => {});
  const data = await received;
  assert.equal(data.type, 'rooms');
  assert.equal(data.address, '127.0.0.1');
  assert.equal(data.rooms.length, 1);
  assert.equal(data.rooms[0].code, '123456');
  assert.equal(data.rooms[0].name, '房主A');
  assert.equal(data.rooms[0].status, 'waiting');

  client.close();
  lan.stop();
});

test('周期性广播包含当前房间', async () => {
  const rooms = [{ code: '654321', name: '房主B', mode: 'lan', status: 'waiting' }];
  const port = 41240;
  const lan = createLanDiscovery({
    port,
    getRooms: () => rooms,
    address: '127.0.0.1',
    broadcastIntervalMs: 100,
  });
  lan.start();
  await wait(150);

  const client = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  await new Promise((resolve, reject) => {
    client.once('error', reject);
    client.bind(port, '0.0.0.0', resolve);
  });

  const received = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no broadcast received')), 2500);
    client.on('message', (msg) => {
      try {
        const data = JSON.parse(msg.toString());
        if (data.type === 'rooms') {
          clearTimeout(timer);
          resolve(data);
        }
      } catch (err) {
        // ignore
      }
    });
  });

  const data = await received;
  assert.equal(data.rooms.length, 1);
  assert.equal(data.rooms[0].code, '654321');

  client.close();
  lan.stop();
});

test('跨服务端 UDP 发现汇总房间', async () => {
  const a = createLanDiscovery({
    port: 41241,
    getRooms: () => [{ code: '111111', name: 'A', mode: 'lan', status: 'waiting' }],
    address: '127.0.0.1',
    broadcastIntervalMs: 10000,
    broadcastPorts: [41242],
  });
  const b = createLanDiscovery({
    port: 41242,
    getRooms: () => [{ code: '222222', name: 'B', mode: 'lan', status: 'waiting' }],
    address: '127.0.0.1',
    broadcastIntervalMs: 10000,
    broadcastPorts: [41241],
  });
  a.start();
  b.start();
  await wait(200);
  const rooms = await b.collectRooms(800);
  const codes = rooms.map((r) => r.code);
  assert.ok(codes.includes('111111'), `expected A room, got ${codes.join(',')}`);
  a.stop();
  b.stop();
});

test('RoomManager 只列出等待中的房间', () => {
  const manager = new RoomManager({ reconnectWindowMs: 30000 });
  const a = { clientId: 'c1', token: 't1', name: '甲' };
  const b = { clientId: 'c2', token: 't2', name: '乙' };
  const { room } = manager.createRoom({ mode: 'lan', ...a });
  manager.joinRoom({ mode: 'lan', ...b, code: room.code });
  assert.equal(manager.listRooms().length, 1);
  manager.setReady(room.id, 1);
  manager.setReady(room.id, 2);
  assert.equal(room.status, 'playing');
  assert.equal(manager.listRooms().length, 0);
});
