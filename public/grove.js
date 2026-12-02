const TAU = Math.PI * 2;
const COLORS = {
  ai: { rgb: '67, 230, 198', solid: '#43e6c6' },
  human: { rgb: '255, 184, 107', solid: '#ffb86b' },
  merge: { rgb: '185, 164, 255', solid: '#b9a4ff' },
};

const FONT_MONO = '"Cascadia Code", "JetBrains Mono", Consolas, monospace';

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function smoothstep(value) {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
}

function hashPath(path) {
  let hash = 2166136261;
  for (let index = 0; index < path.length; index += 1) {
    hash ^= path.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash);
}

export class GroveRenderer {
  constructor(canvas, callbacks = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.callbacks = callbacks;
    this.commits = [];
    this.files = [];
    this.dirs = [];
    this.root = null;
    this.maxDepth = 1;
    this.rotation = -Math.PI / 2 + 0.35;
    this.zoom = 1;
    this.width = 0;
    this.height = 0;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.cx = 0;
    this.cy = 0;
    this.coreR = 40;
    this.outerR = 200;
    this.rimR = 240;
    this.ring = 30;
    this.stateMap = new Map();
    this.renderFiles = [];
    this.hoverFile = null;
    this.pointer = null;
    this.dragging = null;
    this.lastTimestamp = performance.now();
    this.lastActiveIndex = -1;
    this.particles = [];
    this.playing = false;
    this.autoRotate = true;
    this.stars = this.createStars(110);
    this.hoverRaf = 0;
    this.bind();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas.parentElement);
    this.resize();
  }

  createStars(count) {
    const stars = [];
    let seed = 1337;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let index = 0; index < count; index += 1) {
      stars.push({
        x: random(),
        y: random(),
        r: 0.35 + random() * 0.9,
        o: 0.08 + random() * 0.22,
        phase: random() * TAU,
      });
    }
    return stars;
  }

  setData(commits) {
    this.commits = Array.isArray(commits) ? commits : [];
    this.hoverFile = null;
    this.lastActiveIndex = -1;
    this.particles = [];
    this.buildTree();
  }

  buildTree() {
    const fileMap = new Map();
    this.commits.forEach((commit, index) => {
      const actorKey = commit.parents?.length > 1
        ? 'merge'
        : (commit.session?.actor === 'human' || commit.actor === 'human' ? 'human' : 'ai');
      for (const change of commit.files || []) {
        let file = fileMap.get(change.path);
        if (!file) {
          file = {
            path: change.path,
            name: '',
            depth: 1,
            parent: null,
            changes: [],
            additions: 0,
            deletions: 0,
            sector: 0.01,
          };
          fileMap.set(change.path, file);
        }
        file.changes.push({
          index,
          status: change.status,
          additions: change.additions || 0,
          deletions: change.deletions || 0,
          actor: actorKey,
          merge: commit.parents?.length > 1,
          sha: commit.short,
          subject: commit.subject,
        });
        file.additions += change.additions || 0;
        file.deletions += change.deletions || 0;
      }
    });

    const root = {
      name: '',
      path: '',
      depth: 0,
      children: new Map(),
      files: [],
      parent: null,
      angleStart: -Math.PI / 2,
      angleEnd: Math.PI * 1.5,
      angleMid: Math.PI / 2,
    };

    for (const file of fileMap.values()) {
      const parts = file.path.split('/');
      file.name = parts.pop() || file.path;
      file.depth = parts.length + 1;
      let node = root;
      let prefix = '';
      for (const part of parts) {
        prefix = prefix ? `${prefix}/${part}` : part;
        let child = node.children.get(part);
        if (!child) {
          child = {
            name: part,
            path: prefix,
            depth: node.depth + 1,
            children: new Map(),
            files: [],
            parent: node,
          };
          node.children.set(part, child);
        }
        node = child;
      }
      file.parent = node;
      node.files.push(file);
    }

    const dirs = [];
    const collect = (node) => {
      let count = node.files.length;
      for (const child of node.children.values()) {
        count += collect(child);
      }
      node.leafCount = count;
      dirs.push(node);
      return count;
    };
    collect(root);

    for (const node of dirs) {
      const units = [];
      for (const child of [...node.children.values()].sort((a, b) => a.name.localeCompare(b.name))) {
        units.push({ isDir: true, name: child.name, weight: Math.max(1, child.leafCount), dir: child });
      }
      for (const file of [...node.files].sort((a, b) => a.name.localeCompare(b.name))) {
        units.push({ isDir: false, name: file.name, weight: 1, file });
      }
      units.sort((a, b) => {
        if (a.isDir === b.isDir) return a.name.localeCompare(b.name);
        return a.isDir ? -1 : 1;
      });
      node.units = units;
    }

    const assign = (node, start, span) => {
      node.angleStart = start;
      node.angleEnd = start + span;
      node.angleMid = start + span / 2;
      const units = node.units;
      if (!units.length) return;
      const gap = units.length > 1 ? Math.min(0.012, (span / units.length) * 0.18) : 0;
      const totalWeight = units.reduce((sum, unit) => sum + unit.weight, 0);
      const available = Math.max(span * 0.15, span - gap * (units.length - 1));
      let cursor = start;
      for (const unit of units) {
        const width = available * (unit.weight / totalWeight);
        if (unit.isDir) {
          assign(unit.dir, cursor, width);
        } else {
          unit.file.angle = cursor + width / 2;
          unit.file.sector = width;
        }
        cursor += width + gap;
      }
    };
    assign(root, -Math.PI / 2, TAU);

    this.root = root;
    this.files = [...fileMap.values()];
    this.dirs = dirs;
    this.maxDepth = Math.max(1, ...this.files.map((file) => file.depth));
    this.computeProjection();
  }

  computeProjection() {
    if (!this.width || !this.height) return;
    const min = Math.min(this.width, this.height);
    this.cx = this.width / 2;
    this.cy = this.height / 2 + Math.min(34, min * 0.02);
    this.coreR = Math.max(26, min * 0.085);
    this.outerR = min * 0.405;
    this.ring = (this.outerR - this.coreR) / Math.max(1, this.maxDepth);
    this.rimR = this.outerR + Math.max(20, Math.min(42, min * 0.055));
  }

  resize() {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const width = parent.clientWidth;
    const height = parent.clientHeight;
    if (!width || !height) return;
    this.width = width;
    this.height = height;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(width * this.dpr);
    this.canvas.height = Math.round(height * this.dpr);
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
    this.computeProjection();
  }

  setAutoRotate(value) {
    this.autoRotate = Boolean(value);
  }

  resetView() {
    this.rotation = -Math.PI / 2 + 0.35;
    this.zoom = 1;
  }

  screen(angle, radius) {
    const a = angle + this.rotation;
    const r = radius * this.zoom;
    return {
      x: this.cx + Math.cos(a) * r,
      y: this.cy + Math.sin(a) * r,
    };
  }

  fileRadius(file) {
    const jitter = (hashPath(file.path) % 17) / 17 - 0.5;
    return this.coreR + file.depth * this.ring + jitter * Math.min(4, this.ring * 0.18);
  }

  dirRadius(dir) {
    return this.coreR + dir.depth * this.ring;
  }

  fileState(file, t) {
    let last = null;
    for (const change of file.changes) {
      if (change.index <= t + 1e-7) last = change;
      else break;
    }
    if (!last) return null;
    const age = Math.max(0, t - last.index);
    const color = COLORS[last.actor] || COLORS.ai;
    if (last.status === 'D') {
      if (age > 1.5) return null;
      return {
        last,
        opacity: 1 - age / 1.5,
        scale: 0.8,
        glow: Math.max(0, 1 - age / 1.5),
        color: COLORS.merge,
        deleting: true,
      };
    }
    const birth = last.status === 'A' ? last.index : null;
    let scale = 1;
    if (birth !== null) {
      const grow = smoothstep(clamp((t - birth + 0.05) / 1.35, 0, 1));
      scale = 0.4 + 0.6 * grow;
    }
    return {
      last,
      opacity: 1,
      scale,
      glow: Math.exp(-age / 1.9),
      color,
      deleting: false,
    };
  }

  render(options = {}) {
    const now = performance.now();
    const dt = Math.min(0.06, (now - this.lastTimestamp) / 1000);
    this.lastTimestamp = now;
    this.playing = Boolean(options.playing);
    this.autoRotate = options.autoRotate !== false;
    const n = this.commits.length;
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);
    if (!n || !this.width || !this.height) {
      if (this.width && this.height) this.drawAmbient(dt);
      return;
    }
    if (this.autoRotate && !this.dragging) {
      this.rotation += dt * (this.playing ? 0.038 : 0.018);
    }

    const playhead = clamp(Number(options.playhead) || 0, 0, n - 1);
    const activeIndex = Math.floor(playhead + 1e-7);
    const t = playhead;
    const progress = n > 1 ? playhead / (n - 1) : 1;

    this.drawAmbient(dt);
    this.drawDepthRings();

    const stateMap = new Map();
    const dirVisible = new Map();
    for (const file of this.files) {
      const state = this.fileState(file, t);
      if (!state) continue;
      stateMap.set(file, state);
      let node = file.parent;
      while (node) {
        const record = dirVisible.get(node) || { count: 0, glow: 0, lastIndex: -1 };
        record.count += 1;
        record.glow = Math.max(record.glow, state.glow);
        record.lastIndex = Math.max(record.lastIndex, state.last.index);
        dirVisible.set(node, record);
        node = node.parent;
      }
    }
    this.stateMap = stateMap;
    this.dirVisible = dirVisible;

    const renderFiles = [];
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Branches from directories to files.
    for (const [file, state] of stateMap) {
      const parent = file.parent;
      const from = parent ? this.screen(parent.angleMid, parent.depth === 0 ? 0 : this.dirRadius(parent)) : { x: this.cx, y: this.cy };
      const to = this.screen(file.angle, this.fileRadius(file));
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.strokeStyle = `rgba(${state.color.rgb}, ${0.06 + state.glow * 0.2})`;
      ctx.lineWidth = state.glow > 0.3 ? 1.1 : 0.7;
      ctx.stroke();
      renderFiles.push({ file, state, x: to.x, y: to.y });
    }

    this.drawDirectories(dirVisible);
    this.drawFiles(renderFiles, activeIndex, t);
    this.drawCenter(progress, activeIndex);
    this.spawnParticles(activeIndex, renderFiles, dt);
    this.updateParticles(dt);
    this.drawRim(progress, activeIndex);
    this.renderFiles = renderFiles;
  }

  drawAmbient(dt) {
    const ctx = this.ctx;
    const width = this.width;
    const height = this.height;
    if (!width || !height) return;

    const aura = ctx.createRadialGradient(this.cx, this.cy, 0, this.cx, this.cy, Math.max(width, height) * 0.62);
    aura.addColorStop(0, 'rgba(27, 74, 83, 0.13)');
    aura.addColorStop(0.45, 'rgba(10, 24, 40, 0.06)');
    aura.addColorStop(1, 'rgba(4, 8, 15, 0)');
    ctx.fillStyle = aura;
    ctx.fillRect(0, 0, width, height);

    const time = performance.now() / 1000;
    ctx.save();
    for (const star of this.stars) {
      const twinkle = 0.72 + Math.sin(time * 0.7 + star.phase) * 0.28;
      ctx.beginPath();
      ctx.arc(star.x * width, star.y * height, star.r, 0, TAU);
      ctx.fillStyle = `rgba(180, 214, 240, ${star.o * twinkle})`;
      ctx.fill();
    }
    ctx.restore();
  }

  drawDepthRings() {
    if (!this.maxDepth) return;
    const ctx = this.ctx;
    ctx.save();
    for (let depth = 1; depth <= this.maxDepth; depth += 1) {
      const radius = (this.coreR + depth * this.ring) * this.zoom;
      if (radius > Math.min(this.width, this.height) * 0.62) continue;
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, radius, 0, TAU);
      ctx.strokeStyle = depth === this.maxDepth ? 'rgba(150, 180, 220, 0.065)' : 'rgba(150, 180, 220, 0.038)';
      ctx.lineWidth = 1;
      if (depth < this.maxDepth) ctx.setLineDash([2, 7]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  drawDirectories(dirVisible) {
    const ctx = this.ctx;
    for (const dir of this.dirs) {
      if (dir.depth === 0) continue;
      const stats = dirVisible.get(dir);
      if (!stats) continue;
      const radius = this.dirRadius(dir);
      const start = dir.angleStart + this.rotation;
      const end = dir.angleEnd + this.rotation;
      if (end - start < 0.006) continue;
      const alpha = 0.06 + Math.min(0.16, stats.count * 0.004) + stats.glow * 0.05;
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, radius * this.zoom, start, end);
      ctx.strokeStyle = `rgba(150, 180, 220, ${alpha})`;
      ctx.lineWidth = 1;
      ctx.stroke();

      const parent = dir.parent;
      if (parent) {
        const from = this.screen(parent.angleMid, parent.depth === 0 ? 0 : this.dirRadius(parent));
        const to = this.screen(dir.angleMid, radius);
        ctx.beginPath();
        ctx.moveTo(from.x, from.y);
        ctx.lineTo(to.x, to.y);
        ctx.strokeStyle = `rgba(150, 180, 220, ${alpha * 0.8})`;
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }

      if (dir.depth <= 2) {
        const arcLength = (dir.angleEnd - dir.angleStart) * radius * this.zoom;
        const threshold = dir.depth === 1 ? 46 : 96;
        if (arcLength > threshold) {
          const labelPos = this.screen(dir.angleMid, radius - Math.min(10, this.ring * 0.22));
          ctx.save();
          ctx.fillStyle = dir.depth === 1 ? 'rgba(162, 184, 211, 0.5)' : 'rgba(140, 161, 187, 0.34)';
          ctx.font = `500 ${dir.depth === 1 ? 9 : 8}px ${FONT_MONO}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(dir.name.toUpperCase(), labelPos.x, labelPos.y);
          ctx.restore();
        }
      }
    }
  }

  drawFiles(renderFiles, activeIndex, t) {
    const ctx = this.ctx;
    const hover = this.hoverFile;
    for (const entry of renderFiles) {
      const { file, state, x, y } = entry;
      const baseRadius = clamp(1.9 + Math.log1p(file.additions + file.deletions) * 0.52, 2.1, 5.4);
      const radius = baseRadius * state.scale;
      const glow = state.glow * (state.deleting ? 0.4 : 1);

      if (glow > 0.02) {
        const haloRadius = radius + 7 + glow * 13;
        const halo = ctx.createRadialGradient(x, y, radius * 0.4, x, y, haloRadius);
        halo.addColorStop(0, `rgba(${state.color.rgb}, ${0.2 * glow})`);
        halo.addColorStop(0.5, `rgba(${state.color.rgb}, ${0.07 * glow})`);
        halo.addColorStop(1, `rgba(${state.color.rgb}, 0)`);
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(x, y, haloRadius, 0, TAU);
        ctx.fill();
      }

      const age = Math.max(0, t - state.last.index);
      if (!state.deleting && age < 1.2) {
        const pulse = 1 - age / 1.2;
        ctx.beginPath();
        ctx.arc(x, y, radius + 3 + age * 12, 0, TAU);
        ctx.strokeStyle = `rgba(${state.color.rgb}, ${pulse * 0.34})`;
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.arc(x, y, radius, 0, TAU);
      ctx.fillStyle = state.deleting
        ? `rgba(185, 164, 255, ${0.35 * state.opacity})`
        : `rgba(${state.color.rgb}, ${0.72 + glow * 0.25})`;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(x, y, radius + 1.4, 0, TAU);
      ctx.strokeStyle = `rgba(${state.color.rgb}, ${(0.18 + glow * 0.4) * state.opacity})`;
      ctx.lineWidth = 0.8;
      ctx.stroke();

      if (hover === file) {
        ctx.beginPath();
        ctx.arc(x, y, radius + 5.5, 0, TAU);
        ctx.strokeStyle = 'rgba(240, 250, 255, 0.85)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      if (state.last.index === activeIndex && !state.deleting) {
        const flash = 1 - clamp(t - activeIndex, 0, 1);
        ctx.beginPath();
        ctx.arc(x, y, radius + 3, 0, TAU);
        ctx.strokeStyle = `rgba(255, 255, 255, ${0.35 + flash * 0.35})`;
        ctx.lineWidth = 0.9;
        ctx.stroke();
      }
    }
  }

  drawCenter(progress, activeIndex) {
    const ctx = this.ctx;
    const base = Math.max(20, this.coreR * 0.62);
    const aura = ctx.createRadialGradient(this.cx, this.cy, 0, this.cx, this.cy, base * 3.2);
    aura.addColorStop(0, 'rgba(67, 230, 198, 0.18)');
    aura.addColorStop(0.45, 'rgba(67, 230, 198, 0.05)');
    aura.addColorStop(1, 'rgba(67, 230, 198, 0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(this.cx, this.cy, base * 3.2, 0, TAU);
    ctx.fill();

    ctx.beginPath();
    ctx.arc(this.cx, this.cy, base, 0, TAU);
    ctx.strokeStyle = 'rgba(67, 230, 198, 0.16)';
    ctx.lineWidth = 1;
    ctx.stroke();

    const active = this.commits[activeIndex];
    const activeColor = active?.session?.actor === 'human' ? COLORS.human : COLORS.ai;
    ctx.beginPath();
    ctx.arc(this.cx, this.cy, Math.max(3.4, base * 0.14), 0, TAU);
    ctx.fillStyle = `rgba(${activeColor.rgb}, 0.9)`;
    ctx.shadowColor = activeColor.solid;
    ctx.shadowBlur = 18;
    ctx.fill();
    ctx.shadowBlur = 0;

    const angle = -Math.PI / 2 + progress * TAU;
    const orbitR = base + 7;
    const ox = this.cx + Math.cos(angle) * orbitR;
    const oy = this.cy + Math.sin(angle) * orbitR;
    ctx.beginPath();
    ctx.arc(ox, oy, 2.2, 0, TAU);
    ctx.fillStyle = activeColor.solid;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(this.cx, this.cy, base + 7, 0, TAU);
    ctx.strokeStyle = 'rgba(150, 180, 220, 0.09)';
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }

  spawnParticles(activeIndex, renderFiles, dt) {
    if (this.lastActiveIndex === activeIndex) return;
    this.lastActiveIndex = activeIndex;
    const touched = this.commits[activeIndex]?.files?.map((file) => file.path) || [];
    const touchedSet = new Set(touched);
    for (const entry of renderFiles) {
      if (!touchedSet.has(entry.file.path)) continue;
      const color = entry.state.color.rgb;
      const count = 3;
      for (let index = 0; index < count; index += 1) {
        const angle = Math.atan2(entry.y - this.cy, entry.x - this.cx) + (Math.random() - 0.5) * 0.8;
        const speed = 12 + Math.random() * 26;
        this.particles.push({
          x: entry.x,
          y: entry.y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          age: 0,
          life: 0.7 + Math.random() * 0.6,
          size: 0.8 + Math.random() * 1.8,
          color,
        });
      }
    }
    if (this.particles.length > 220) {
      this.particles.splice(0, this.particles.length - 220);
    }
  }

  updateParticles(dt) {
    const ctx = this.ctx;
    if (!this.particles.length) return;
    for (let index = this.particles.length - 1; index >= 0; index -= 1) {
      const particle = this.particles[index];
      particle.age += dt;
      if (particle.age >= particle.life) {
        this.particles.splice(index, 1);
        continue;
      }
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vx *= 0.985;
      particle.vy *= 0.985;
      const alpha = (1 - particle.age / particle.life) * 0.55;
      ctx.beginPath();
      ctx.arc(particle.x, particle.y, particle.size, 0, TAU);
      ctx.fillStyle = `rgba(${particle.color}, ${alpha})`;
      ctx.fill();
    }
  }

  drawRim(progress, activeIndex) {
    const ctx = this.ctx;
    const n = this.commits.length;
    const radius = this.rimR * this.zoom;
    if (radius > Math.min(this.width, this.height) * 0.62) return;
    const start = -Math.PI / 2;

    ctx.beginPath();
    ctx.arc(this.cx, this.cy, radius, 0, TAU);
    ctx.strokeStyle = 'rgba(150, 180, 220, 0.1)';
    ctx.lineWidth = 1;
    ctx.stroke();

    const head = start + progress * TAU;
    if (progress > 0.001) {
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, radius, start, head);
      ctx.strokeStyle = 'rgba(67, 230, 198, 0.42)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }

    const step = Math.max(1, Math.ceil(n / 160));
    for (let index = 0; index < n; index += step) {
      const angle = start + (n === 1 ? 0.5 : index / (n - 1)) * TAU;
      const inner = radius - 3;
      const outer = radius + 1;
      ctx.beginPath();
      ctx.moveTo(this.cx + Math.cos(angle) * inner, this.cy + Math.sin(angle) * inner);
      ctx.lineTo(this.cx + Math.cos(angle) * outer, this.cy + Math.sin(angle) * outer);
      ctx.strokeStyle = 'rgba(150, 180, 220, 0.16)';
      ctx.lineWidth = 0.7;
      ctx.stroke();
    }

    const turnCommits = [];
    this.commits.forEach((commit, index) => {
      if (!commit.session) return;
      turnCommits.push({ index, commit });
      const angle = start + (n === 1 ? 0.5 : index / (n - 1)) * TAU;
      const color = commit.session.actor === 'human' ? COLORS.human : COLORS.ai;
      const cx = this.cx + Math.cos(angle) * radius;
      const cy = this.cy + Math.sin(angle) * radius;
      const current = index === activeIndex;
      ctx.beginPath();
      ctx.arc(cx, cy, current ? 4 : 2.4, 0, TAU);
      ctx.fillStyle = `rgba(${color.rgb}, ${current ? 0.95 : 0.62})`;
      ctx.fill();
      if (current) {
        ctx.beginPath();
        ctx.arc(cx, cy, 7.5, 0, TAU);
        ctx.strokeStyle = `rgba(${color.rgb}, 0.4)`;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    });

    const headAngle = start + progress * TAU;
    const hx = this.cx + Math.cos(headAngle) * radius;
    const hy = this.cy + Math.sin(headAngle) * radius;
    ctx.beginPath();
    ctx.arc(hx, hy, 6, 0, TAU);
    ctx.fillStyle = 'rgba(67, 230, 198, 0.16)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(hx, hy, 2.3, 0, TAU);
    ctx.fillStyle = '#b9fff2';
    ctx.shadowColor = '#43e6c6';
    ctx.shadowBlur = 12;
    ctx.fill();
    ctx.shadowBlur = 0;

    if (n <= 40) {
      ctx.save();
      ctx.font = `7.5px ${FONT_MONO}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(140, 161, 187, 0.42)';
      const first = this.commits[0];
      const last = this.commits[n - 1];
      const labelAngle = start + Math.PI / 2;
      if (first) {
        ctx.fillText(first.short, this.cx + Math.cos(labelAngle) * (radius + 14), this.cy + Math.sin(labelAngle) * (radius + 14));
      }
      if (last && n > 1) {
        const opposite = labelAngle + Math.PI;
        ctx.fillText(last.short, this.cx + Math.cos(opposite) * (radius + 14), this.cy + Math.sin(opposite) * (radius + 14));
      }
      ctx.restore();
    }
  }

  nearestFile(x, y) {
    let best = null;
    let bestDistance = 13 * 13;
    for (const entry of this.renderFiles) {
      const dx = entry.x - x;
      const dy = entry.y - y;
      const distance = dx * dx + dy * dy;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = entry;
      }
    }
    return best;
  }

  onPointerMove(event) {
    const rect = this.canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    if (this.dragging) return;
    const entry = this.nearestFile(x, y);
    const nextHover = entry ? entry.file : null;
    if (nextHover !== this.hoverFile) {
      this.hoverFile = nextHover;
      this.canvas.classList.toggle('pointer', Boolean(nextHover));
      if (nextHover && entry) {
        this.callbacks.onHover?.(nextHover, entry.state, { x, y });
      } else {
        this.callbacks.onLeave?.();
      }
    } else if (nextHover && entry) {
      this.callbacks.onHoverMove?.(entry.file, entry.state, { x, y });
    }
  }

  bind() {
    this.canvas.addEventListener('pointermove', (event) => this.onPointerMove(event));
    this.canvas.addEventListener('pointerleave', () => {
      if (!this.dragging) {
        this.hoverFile = null;
        this.canvas.classList.remove('pointer');
        this.callbacks.onLeave?.();
      }
    });

    this.canvas.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      this.dragging = {
        startX: event.clientX,
        startY: event.clientY,
        rotation: this.rotation,
        moved: false,
        pointerId: event.pointerId,
      };
      this.canvas.setPointerCapture?.(event.pointerId);
      this.canvas.classList.add('is-dragging');
      this.callbacks.onLeave?.();
    });

    this.canvas.addEventListener('pointermove', (event) => {
      if (!this.dragging) return;
      const dx = event.clientX - this.dragging.startX;
      const dy = event.clientY - this.dragging.startY;
      if (!this.dragging.moved && Math.hypot(dx, dy) > 3) this.dragging.moved = true;
      if (this.dragging.moved) {
        this.rotation = this.dragging.rotation + dx * 0.0065;
        this.canvas.classList.remove('pointer');
      }
    });

    const release = (event) => {
      if (!this.dragging) return;
      const wasMoved = this.dragging.moved;
      const pointerId = this.dragging.pointerId;
      this.dragging = null;
      this.canvas.classList.remove('is-dragging');
      try {
        this.canvas.releasePointerCapture?.(pointerId);
      } catch {
        /* pointer capture may already be released */
      }
      if (!wasMoved) {
        const rect = this.canvas.getBoundingClientRect();
        const entry = this.nearestFile(event.clientX - rect.left, event.clientY - rect.top);
        if (entry) {
          this.callbacks.onPick?.(entry.file, entry.state);
        }
      }
    };
    this.canvas.addEventListener('pointerup', release);
    this.canvas.addEventListener('pointercancel', release);

    this.canvas.addEventListener('wheel', (event) => {
      event.preventDefault();
      const factor = Math.exp(-event.deltaY * 0.0012);
      this.zoom = clamp(this.zoom * factor, 0.55, 2.3);
      this.callbacks.onLeave?.();
    }, { passive: false });

    this.canvas.addEventListener('dblclick', () => {
      this.resetView();
    });
  }

  destroy() {
    this.resizeObserver?.disconnect();
  }
}
