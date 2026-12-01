(function () {
  'use strict';

  const SIZE = 15;
  const EMPTY = 0;
  const BLACK = 1;
  const WHITE = 2;

  class Net {
    constructor() {
      this.ws = null;
      this.handlers = {};
      this.url = null;
      this.connected = false;
      this.reconnectAttempts = 0;
      this.reconnectTimer = null;
      this.manualClose = false;
    }

    on(type, fn) {
      if (!this.handlers[type]) {
        this.handlers[type] = [];
      }
      this.handlers[type].push(fn);
      return this;
    }

    emit(type, payload) {
      (this.handlers[type] || []).forEach((fn) => {
        try {
          fn(payload);
        } catch (err) {
          // ignore handler errors
        }
      });
    }

    connect(url) {
      this.url = url;
      this.manualClose = false;
      this.open();
    }

    open() {
      if (!this.url) {
        return;
      }
      try {
        this.ws = new WebSocket(this.url);
      } catch (err) {
        this.scheduleReconnect();
        return;
      }
      this.ws.onopen = () => {
        this.connected = true;
        this.reconnectAttempts = 0;
        this.emit('open', {});
      };
      this.ws.onmessage = (ev) => {
        let data;
        try {
          data = JSON.parse(ev.data);
        } catch (err) {
          return;
        }
        this.emit('message', data);
        this.emit(data.type, data);
      };
      this.ws.onclose = () => {
        this.connected = false;
        this.emit('close', {});
        if (!this.manualClose) {
          this.scheduleReconnect();
        }
      };
      this.ws.onerror = () => {};
    }

    scheduleReconnect() {
      if (this.manualClose || this.reconnectTimer) {
        return;
      }
      const delay = Math.min(5000, 500 * Math.pow(2, this.reconnectAttempts));
      this.reconnectAttempts += 1;
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null;
        this.open();
      }, delay);
    }

    send(obj) {
      if (this.ws && this.ws.readyState === 1) {
        this.ws.send(JSON.stringify(obj));
        return true;
      }
      return false;
    }

    close() {
      this.manualClose = true;
      if (this.reconnectTimer) {
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
      }
      if (this.ws) {
        this.ws.close();
      }
    }
  }

  window.Net = Net;
})();
