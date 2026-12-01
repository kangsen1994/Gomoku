(function () {
  'use strict';

  const SIZE = 15;
  const EMPTY = 0;
  const BLACK = 1;
  const WHITE = 2;
  const STAR_POINTS = [
    [3, 3],
    [3, 11],
    [11, 3],
    [11, 11],
    [7, 7],
  ];

  class BoardView {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.board = new Array(SIZE * SIZE).fill(EMPTY);
      this.lastMove = -1;
      this.onMove = null;
      this.enabled = false;
      this.cssSize = 0;
      this.margin = 0;
      this.cell = 0;
      this.resize();
      canvas.addEventListener('pointerdown', (e) => this.handlePointer(e));
      window.addEventListener('resize', () => {
        this.resize();
      });
    }

    resize() {
      const rect = this.canvas.getBoundingClientRect();
      const cssSize = Math.floor(rect.width) || Math.min(window.innerWidth * 0.92, 520);
      const dpr = window.devicePixelRatio || 1;
      this.cssSize = cssSize;
      this.canvas.width = Math.round(cssSize * dpr);
      this.canvas.height = Math.round(cssSize * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.margin = cssSize / SIZE / 2;
      this.cell = (cssSize - this.margin * 2) / (SIZE - 1);
      this.render();
    }

    setBoard(board) {
      if (Array.isArray(board)) {
        for (let i = 0; i < SIZE * SIZE; i += 1) {
          const v = board[i];
          this.board[i] = v === BLACK || v === WHITE ? v : EMPTY;
        }
      }
    }

    setLastMove(index) {
      this.lastMove = Number.isInteger(index) ? index : -1;
    }

    setEnabled(enabled) {
      this.enabled = !!enabled;
    }

    clear() {
      this.board = new Array(SIZE * SIZE).fill(EMPTY);
      this.lastMove = -1;
      this.render();
    }

    coordsFromEvent(e) {
      const rect = this.canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const x = Math.round((px - this.margin) / this.cell);
      const y = Math.round((py - this.margin) / this.cell);
      if (x < 0 || x >= SIZE || y < 0 || y >= SIZE) {
        return null;
      }
      return { x, y };
    }

    handlePointer(e) {
      if (!this.enabled || !this.onMove) {
        return;
      }
      e.preventDefault();
      const coord = this.coordsFromEvent(e);
      if (coord) {
        this.onMove(coord.x, coord.y);
      }
    }

    render() {
      const ctx = this.ctx;
      const size = this.cssSize;
      const margin = this.margin;
      const cell = this.cell;

      ctx.clearRect(0, 0, size, size);
      ctx.fillStyle = '#e3b96b';
      ctx.fillRect(0, 0, size, size);

      ctx.strokeStyle = '#7c5a2b';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0; i < SIZE; i += 1) {
        const p = margin + i * cell;
        ctx.moveTo(margin, p);
        ctx.lineTo(size - margin, p);
        ctx.moveTo(p, margin);
        ctx.lineTo(p, size - margin);
      }
      ctx.stroke();

      ctx.fillStyle = '#7c5a2b';
      for (const [x, y] of STAR_POINTS) {
        ctx.beginPath();
        ctx.arc(margin + x * cell, margin + y * cell, Math.max(2.5, cell * 0.12), 0, Math.PI * 2);
        ctx.fill();
      }

      const radius = cell * 0.42;
      for (let y = 0; y < SIZE; y += 1) {
        for (let x = 0; x < SIZE; x += 1) {
          const v = this.board[y * SIZE + x];
          if (v === EMPTY) {
            continue;
          }
          const cx = margin + x * cell;
          const cy = margin + y * cell;
          const grad = ctx.createRadialGradient(cx - radius * 0.35, cy - radius * 0.35, radius * 0.15, cx, cy, radius);
          if (v === BLACK) {
            grad.addColorStop(0, '#4b5563');
            grad.addColorStop(1, '#0b0f17');
          } else {
            grad.addColorStop(0, '#ffffff');
            grad.addColorStop(1, '#c7d0dc');
          }
          ctx.beginPath();
          ctx.fillStyle = grad;
          ctx.arc(cx, cy, radius, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = v === BLACK ? '#000000' : '#9aa7b8';
          ctx.lineWidth = 1;
          ctx.stroke();

          if (y * SIZE + x === this.lastMove) {
            ctx.beginPath();
            ctx.fillStyle = v === BLACK ? '#f59e0b' : '#ef4444';
            ctx.arc(cx, cy, Math.max(3, radius * 0.28), 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }
  }

  window.BoardView = BoardView;
})();
