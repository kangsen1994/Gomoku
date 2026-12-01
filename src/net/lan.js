'use strict';

const dgram = require('dgram');
const os = require('os');

function getLocalAddress(preferred) {
  if (preferred) {
    return preferred;
  }
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const iface of ifaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return '127.0.0.1';
}

function createLanDiscovery(opts = {}) {
  const port = Number.isFinite(opts.port) ? opts.port : 41235;
  const bindAddress = opts.bindAddress || '0.0.0.0';
  const broadcastAddress = opts.broadcastAddress || '255.255.255.255';
  const broadcastPorts = Array.isArray(opts.broadcastPorts) ? opts.broadcastPorts : [port];
  const intervalMs = Number.isFinite(opts.broadcastIntervalMs) ? opts.broadcastIntervalMs : 2000;
  const getRooms = typeof opts.getRooms === 'function' ? opts.getRooms : () => [];
  const address = opts.address || getLocalAddress(opts.preferredAddress);
  const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  let timer = null;
  let started = false;
  let bound = false;
  let collectUntil = 0;
  let collected = [];

  socket.on('error', (err) => {
    if (typeof opts.onError === 'function') {
      opts.onError(err);
    }
  });

  socket.on('message', (msg, rinfo) => {
    let data;
    try {
      data = JSON.parse(msg.toString());
    } catch (err) {
      return;
    }
    if (data && data.type === 'discover') {
      const payload = JSON.stringify({ type: 'rooms', rooms: decorate(getRooms()), address });
      socket.send(payload, rinfo.port, rinfo.address, () => {});
    } else if (data && data.type === 'rooms' && Date.now() < collectUntil) {
      collected.push({
        address: data.address || rinfo.address,
        rooms: Array.isArray(data.rooms) ? data.rooms : [],
      });
    }
  });

  function decorate(rooms) {
    return rooms.map((r) => ({ ...r, address }));
  }

  function sendToBroadcastPorts(payload) {
    for (const p of broadcastPorts) {
      socket.send(payload, p, broadcastAddress, () => {});
    }
  }

  function broadcastNow() {
    if (!bound) {
      return;
    }
    const payload = JSON.stringify({ type: 'rooms', rooms: decorate(getRooms()), address });
    sendToBroadcastPorts(payload);
  }

  function broadcastProbe() {
    if (!bound) {
      return;
    }
    sendToBroadcastPorts(JSON.stringify({ type: 'discover', address }));
  }

  function collectRooms(timeoutMs) {
    const window = Number.isFinite(timeoutMs) ? timeoutMs : 800;
    collected = [];
    collectUntil = Date.now() + window;
    broadcastProbe();
    return new Promise((resolve) => {
      setTimeout(() => {
        collectUntil = 0;
        const byAddress = new Map();
        for (const item of collected) {
          if (!byAddress.has(item.address)) {
            byAddress.set(item.address, []);
          }
          byAddress.get(item.address).push(...item.rooms);
        }
        const result = [];
        for (const [addr, roomList] of byAddress.entries()) {
          const seen = new Set();
          for (const room of roomList) {
            if (room && room.code && !seen.has(`${addr}:${room.code}`)) {
              seen.add(`${addr}:${room.code}`);
              result.push({ ...room, address: room.address || addr });
            }
          }
        }
        resolve(result);
      }, window);
    });
  }

  return {
    address,
    port,
    start() {
      if (started) {
        return;
      }
      started = true;
      socket.bind(port, bindAddress, () => {
        bound = true;
        try {
          socket.setBroadcast(true);
        } catch (err) {
          if (typeof opts.onError === 'function') {
            opts.onError(err);
          }
        }
        broadcastNow();
      });
      timer = setInterval(broadcastNow, intervalMs);
      if (timer.unref) {
        timer.unref();
      }
    },
    stop() {
      if (timer) {
        clearInterval(timer);
      }
      timer = null;
      started = false;
      bound = false;
      try {
        socket.close();
      } catch (err) {
        // ignore
      }
    },
    broadcastNow,
    collectRooms,
    getRooms,
  };
}

module.exports = { createLanDiscovery, getLocalAddress };
