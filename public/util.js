export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'html') node.innerHTML = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key === 'style') Object.assign(node.style, value);
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key === 'value') node.value = value;
    else if (key === 'checked') node.checked = Boolean(value);
    else if (key === 'disabled') node.disabled = Boolean(value);
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

export function icon(name, className = 'icon') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}

export function clear(node) {
  if (!node) return node;
  node.replaceChildren();
  return node;
}

const DATE_FMT = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit' });
const TIME_FMT = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
const DATE_TIME_FMT = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

export function formatDate(ts) {
  if (!ts) return '—';
  return DATE_FMT.format(new Date(ts * 1000));
}

export function formatTime(ts) {
  if (!ts) return '—';
  return TIME_FMT.format(new Date(ts * 1000));
}

export function formatDateTime(ts) {
  if (!ts) return '—';
  return DATE_TIME_FMT.format(new Date(ts * 1000)).replace(',', '');
}

export function formatDayLabel(ts) {
  if (!ts) return '';
  const date = new Date(ts * 1000);
  return new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', weekday: 'short' }).format(date);
}

export function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

export function shortSha(sha) {
  return String(sha || '').slice(0, 7);
}

export function debounce(fn, wait = 150) {
  let timer = null;
  const wrapped = (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
  wrapped.cancel = () => clearTimeout(timer);
  return wrapped;
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function smoothstep(value) {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
}

export function escapeHtml(text) {
  return String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function parseDiff(patch) {
  const lines = String(patch || '').replace(/\n$/, '').split('\n');
  const output = [];
  let oldNo = 0;
  let newNo = 0;
  let inHunk = false;
  for (const line of lines) {
    if (line.startsWith('diff --git') || line.startsWith('index ') || line.startsWith('--- ')
      || line.startsWith('+++ ') || line.startsWith('new file mode') || line.startsWith('deleted file mode')
      || line.startsWith('similarity index') || line.startsWith('rename from') || line.startsWith('rename to')
      || line.startsWith('old mode') || line.startsWith('new mode')) {
      output.push({ type: 'meta', text: line });
      inHunk = false;
      continue;
    }
    const hunk = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/);
    if (hunk) {
      oldNo = Number(hunk[1]);
      newNo = Number(hunk[2]);
      inHunk = true;
      output.push({ type: 'hunk', text: line, oldNo: null, newNo: null });
      continue;
    }
    if (!inHunk) {
      output.push({ type: 'meta', text: line });
      continue;
    }
    if (line.startsWith('+')) {
      output.push({ type: 'add', text: line.slice(1), oldNo: null, newNo });
      newNo += 1;
    } else if (line.startsWith('-')) {
      output.push({ type: 'del', text: line.slice(1), oldNo, newNo: null });
      oldNo += 1;
    } else if (line.startsWith(' ')) {
      output.push({ type: 'ctx', text: line.slice(1), oldNo, newNo });
      oldNo += 1;
      newNo += 1;
    } else if (line.startsWith('\\')) {
      output.push({ type: 'meta', text: line });
    } else {
      output.push({ type: 'meta', text: line });
    }
  }
  return output;
}

export function actorMeta(actor) {
  if (actor === 'human') return { label: '人类', className: 'human', color: '#ffb86b' };
  if (actor === 'merge' || actor === 'mixed') return { label: '合并', className: 'merge', color: '#b9a4ff' };
  return { label: 'AI', className: 'ai', color: '#43e6c6' };
}

export function statusLabel(status) {
  return status === 'A' ? '新增' : status === 'D' ? '删除' : '修改';
}

export function fileStatusClass(status) {
  return ['A', 'D'].includes(status) ? status : 'M';
}

export function copyText(text) {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text);
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.append(area);
  area.select();
  document.execCommand('copy');
  area.remove();
  return Promise.resolve();
}

export function formatDelta(stats = {}) {
  return `+${stats.additions || 0} −${stats.deletions || 0}`;
}

export function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function plural(count, unit) {
  return `${count} ${unit}`;
}

export function safeMessage(error) {
  if (!error) return '未知错误';
  return String(error.message || error).replace(/\s+/g, ' ').slice(0, 600);
}
