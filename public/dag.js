import { formatDate } from './util.js';

export const LANE_COLORS = ['#43e6c6', '#ffb86b', '#b9a4ff', '#6fb7ff', '#ff8faf', '#9fe870', '#f7c66b'];
const ROW_HEIGHT = 24;
const HEADER_HEIGHT = 18;
const MAX_ROWS = 1200;
const FONT_MONO = '"Cascadia Code", "JetBrains Mono", Consolas, monospace';

export class DagRenderer {
  constructor(canvas, scroll, callbacks = {}) {
    this.canvas = canvas;
    this.scroll = scroll;
    this.ctx = canvas.getContext('2d');
    this.callbacks = callbacks;
    this.commits = [];
    this.rows = [];
    this.bySha = new Map();
    this.selectedSha = null;
    this.hoveredSha = null;
    this.laneCount = 1;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.width = 0;
    this.height = 0;
    this.truncated = 0;
    this.raf = 0;
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(scroll);
    this.bind();
    this.resize();
  }

  setData(commits, { laneCount = 1, selectedSha = null, headSha = null } = {}) {
    this.commits = Array.isArray(commits) ? commits : [];
    this.laneCount = Math.max(1, laneCount);
    this.selectedSha = selectedSha;
    this.headSha = headSha;
    const trimmed = this.commits.length > MAX_ROWS ? this.commits.slice(-MAX_ROWS) : this.commits;
    this.truncated = this.commits.length - trimmed.length;
    this.rows = [...trimmed].reverse();
    this.bySha = new Map(this.rows.map((commit) => [commit.sha, commit]));
    this.hoveredSha = null;
    this.resize();
    this.render();
    this.reveal(selectedSha, false);
  }

  setSelected(sha, { reveal = false } = {}) {
    this.selectedSha = sha;
    this.render();
    if (reveal) this.reveal(sha, true);
  }

  resize() {
    const containerWidth = this.scroll.clientWidth;
    if (!containerWidth) return;
    const lanes = Math.max(1, ...this.rows.map((commit) => (commit.lane || 0) + 1));
    this.laneCount = Math.max(this.laneCount, lanes);
    this.labelX = 74 + (this.laneCount - 1) * 22 + 24;
    const maxLabelWidth = this.measureLabels();
    this.width = Math.max(containerWidth - 16, this.labelX + maxLabelWidth + 20);
    this.height = Math.max(ROW_HEIGHT * this.rows.length + HEADER_HEIGHT + 12, 80);
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
    this.render();
  }

  measureLabels() {
    const probe = this.ctx;
    probe.save();
    probe.font = `500 8.5px ${FONT_MONO}`;
    let max = 80;
    for (const commit of this.rows) {
      for (const ref of commit.refs || []) {
        const text = `${ref.type === 'tag' ? '#' : ''}${ref.name}`.slice(0, 28);
        max = Math.max(max, probe.measureText(text).width + 18);
      }
    }
    probe.restore();
    return Math.min(max, 260);
  }

  laneX(lane) {
    return 74 + (lane || 0) * 22;
  }

  rowY(index) {
    return HEADER_HEIGHT + index * ROW_HEIGHT + ROW_HEIGHT / 2;
  }

  laneColor(lane) {
    return LANE_COLORS[(lane || 0) % LANE_COLORS.length];
  }

  actorColor(commit) {
    if (commit.parents?.length > 1) return '#b9a4ff';
    if (commit.session?.actor === 'human' || commit.actor === 'human') return '#ffb86b';
    return '#43e6c6';
  }

  render() {
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(() => this.paint());
  }

  paint() {
    const ctx = this.ctx;
    const width = this.width;
    const height = this.height;
    if (!width || !height) return;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    if (!this.rows.length) {
      ctx.fillStyle = 'rgba(140, 161, 187, 0.55)';
      ctx.font = `11px ${FONT_MONO}`;
      ctx.textAlign = 'center';
      ctx.fillText('没有可显示的提交', width / 2, 48);
      return;
    }

    const positions = new Map();
    this.rows.forEach((commit, index) => {
      positions.set(commit.sha, {
        commit,
        index,
        x: this.laneX(commit.lane),
        y: this.rowY(index),
      });
    });
    this.positions = positions;

    this.drawDates(ctx, positions);
    this.drawEdges(ctx, positions);
    this.drawLabels(ctx, positions);
    this.drawNodes(ctx, positions);
  }

  drawDates(ctx, positions) {
    let lastDate = null;
    this.rows.forEach((commit, index) => {
      const date = formatDate(commit.ts);
      const y = this.rowY(index);
      if (date !== lastDate) {
        lastDate = date;
        ctx.save();
        ctx.fillStyle = 'rgba(140, 161, 187, 0.5)';
        ctx.font = `500 8px ${FONT_MONO}`;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(date, 56, y);
        ctx.beginPath();
        ctx.moveTo(64, y - 0.5);
        ctx.lineTo(this.width - 8, y - 0.5);
        ctx.strokeStyle = 'rgba(150, 180, 220, 0.035)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
      }
    });
  }

  drawEdges(ctx, positions) {
    const rows = this.rows;
    rows.forEach((commit, index) => {
      const from = positions.get(commit.sha);
      if (!from) return;
      const parents = commit.parents || [];
      parents.forEach((parentSha, parentIndex) => {
        const to = positions.get(parentSha);
        if (!to) return;
        const laneColor = parentIndex > 0 ? '#b9a4ff' : this.laneColor(commit.lane);
        const alpha = parentIndex > 0 ? 0.42 : 0.3;
        ctx.beginPath();
        ctx.moveTo(from.x, from.y);
        if (from.x === to.x) {
          ctx.lineTo(to.x, to.y);
        } else {
          const midY = (from.y + to.y) / 2;
          ctx.bezierCurveTo(from.x, midY, to.x, midY, to.x, to.y);
        }
        ctx.strokeStyle = hexToRgba(laneColor, alpha);
        ctx.lineWidth = parentIndex > 0 ? 1.2 : 1.4;
        ctx.stroke();
      });
    });
  }

  drawNodes(ctx, positions) {
    const rows = this.rows;
    rows.forEach((commit, index) => {
      const point = positions.get(commit.sha);
      if (!point) return;
      const { x, y } = point;
      const isMerge = (commit.parents || []).length > 1;
      const isSelected = commit.sha === this.selectedSha;
      const isHead = commit.sha === this.headSha;
      const isHover = commit.sha === this.hoveredSha;
      const hasTurn = Boolean(commit.session);
      const color = this.actorColor(commit);

      if (isSelected || isHover) {
        ctx.beginPath();
        ctx.arc(x, y, isSelected ? 8.5 : 7, 0, Math.PI * 2);
        ctx.strokeStyle = isSelected ? 'rgba(240, 250, 255, 0.9)' : 'rgba(240, 250, 255, 0.32)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      if (hasTurn) {
        ctx.beginPath();
        ctx.arc(x, y, 6.6, 0, Math.PI * 2);
        ctx.strokeStyle = hexToRgba(color, 0.38);
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      if (isHead) {
        ctx.beginPath();
        ctx.arc(x, y, 9.5, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(67, 230, 198, 0.28)';
        ctx.setLineDash([2, 2]);
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.setLineDash([]);
      }

      ctx.beginPath();
      if (isMerge) {
        ctx.arc(x, y, 4.4, 0, Math.PI * 2);
        ctx.fillStyle = '#0a1320';
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.4;
        ctx.stroke();
      } else {
        ctx.arc(x, y, 3.6, 0, Math.PI * 2);
        ctx.fillStyle = isSelected ? '#f4fcff' : color;
        ctx.fill();
      }

      if (commit.session) {
        const dotColor = commit.session.actor === 'human' ? '#ffb86b' : '#43e6c6';
        ctx.beginPath();
        ctx.arc(x + 6, y - 6, 2.1, 0, Math.PI * 2);
        ctx.fillStyle = dotColor;
        ctx.shadowColor = dotColor;
        ctx.shadowBlur = 6;
        ctx.fill();
        ctx.shadowBlur = 0;
      }
    });
  }

  drawLabels(ctx, positions) {
    for (const commit of this.rows) {
      const point = positions.get(commit.sha);
      if (!point) continue;
      const refs = commit.refs || [];
      if (!refs.length) continue;
      let x = this.labelX;
      const y = point.y;
      for (const ref of refs) {
        const isBranch = ref.type === 'branch';
        const isTag = ref.type === 'tag';
        const isHeadRef = ref.type === 'head' || ref.isHead;
        const color = isTag ? '#b9a4ff' : (isHeadRef ? '#43e6c6' : this.laneColor(commit.lane));
        const label = `${isTag ? '#' : ''}${ref.name}`;
        const text = label.length > 26 ? `${label.slice(0, 25)}…` : label;
        ctx.save();
        ctx.font = `500 8.5px ${FONT_MONO}`;
        const textWidth = ctx.measureText(text).width;
        const pillWidth = textWidth + 12;
        ctx.beginPath();
        roundedRect(ctx, x, y - 8, pillWidth, 16, 8);
        ctx.fillStyle = hexToRgba(color, isHeadRef ? 0.16 : 0.08);
        ctx.fill();
        ctx.strokeStyle = hexToRgba(color, isHeadRef ? 0.45 : 0.24);
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = hexToRgba(color, 0.95);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, x + 6, y + 0.5);
        ctx.restore();
        x += pillWidth + 5;
      }
    }
  }

  nearest(clientX, clientY) {
    if (!this.positions) return null;
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    let best = null;
    let bestScore = 12;
    for (const point of this.positions.values()) {
      const dx = point.x - x;
      const dy = point.y - y;
      const score = Math.hypot(dx, dy);
      if (score < bestScore) {
        bestScore = score;
        best = point;
      }
    }
    return best;
  }

  reveal(sha, smooth = true) {
    if (!sha || !this.positions) return;
    const point = this.positions.get(sha);
    if (!point) return;
    const target = Math.max(0, point.y - this.scroll.clientHeight / 2);
    this.scroll.scrollTo({ top: target, behavior: smooth ? 'smooth' : 'auto' });
  }

  bind() {
    this.canvas.addEventListener('mousemove', (event) => {
      const point = this.nearest(event.clientX, event.clientY);
      const next = point ? point.commit.sha : null;
      if (next !== this.hoveredSha) {
        this.hoveredSha = next;
        this.canvas.style.cursor = next ? 'pointer' : 'default';
        this.render();
        if (point) this.callbacks.onHover?.(point.commit, { clientX: event.clientX, clientY: event.clientY });
        else this.callbacks.onLeave?.();
      } else if (point) {
        this.callbacks.onHoverMove?.(point.commit, { clientX: event.clientX, clientY: event.clientY });
      }
    });

    this.canvas.addEventListener('mouseleave', () => {
      this.hoveredSha = null;
      this.canvas.style.cursor = 'default';
      this.render();
      this.callbacks.onLeave?.();
    });

    this.canvas.addEventListener('click', (event) => {
      const point = this.nearest(event.clientX, event.clientY);
      if (point) this.callbacks.onSelect?.(point.commit);
    });
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
  }
}

function roundedRect(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, height / 2, width / 2);
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function hexToRgba(hex, alpha) {
  const value = hex.replace('#', '');
  const full = value.length === 3 ? value.split('').map((char) => char + char).join('') : value;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
