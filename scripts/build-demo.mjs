#!/usr/bin/env node
/**
 * 生成演示仓库 demo-repo：
 *  - 20 个提交、4 条分支、2 次合并（其中一次制造 store.js 冲突并由 AI 解决）
 *  - 11 段人类 ↔ AI 对话，逐轮映射到提交
 *  - 对话元数据写入 demo-repo/.sessiongit/sessions.json（不纳入版本控制）
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const demoDir = path.join(rootDir, 'demo-repo');

const rs = String.raw;

// ---------------------------------------------------------------------------
// 演示用文件内容
// ---------------------------------------------------------------------------

const BASE_CSS_C1 = rs`:root {
  color-scheme: light;
  --bg: #f4f5f7;
  --surface: #ffffff;
  --ink: #1d2632;
  --muted: #667586;
  --line: #e2e6ec;
  --accent: #2f6f5e;
  --radius: 12px;
  font-family: "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
}

* {
  box-sizing: border-box;
}

html,
body,
#app {
  height: 100%;
}

body {
  margin: 0;
  background: var(--bg);
  color: var(--ink);
}

button,
input,
textarea {
  font: inherit;
}

.shell {
  display: grid;
  grid-template-columns: 280px minmax(0, 1fr);
  height: 100vh;
}

.workspace {
  padding: 34px 48px;
  overflow: auto;
}

.boot-error {
  max-width: 560px;
  padding: 18px 20px;
  border: 1px solid #f2c2c2;
  border-radius: var(--radius);
  background: #fff6f6;
  color: #9f1f1f;
}
`;

const EDITOR_CSS_C1 = rs`.editor {
  max-width: 860px;
  margin: 0 auto;
}

.editor-head {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 18px;
}

.note-title {
  width: 100%;
  border: 0;
  background: transparent;
  font-size: 30px;
  font-weight: 650;
  letter-spacing: -0.02em;
  outline: none;
}

.note-body {
  width: 100%;
  min-height: 62vh;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--ink);
  font-size: 16px;
  line-height: 1.85;
  outline: none;
  resize: none;
}

.editor-foot {
  display: flex;
  justify-content: space-between;
  margin-top: 24px;
  padding-top: 14px;
  border-top: 1px solid var(--line);
  color: var(--muted);
  font-size: 12px;
}

.save-state {
  font-variant-numeric: tabular-nums;
}
`;

const MAIN_C1 = rs`import './styles/base.css';
import './styles/editor.css';
import { createEditor } from './components/editor.js';

const app = document.querySelector('#app');
const notes = [
  {
    id: 'welcome',
    title: '欢迎来到极光笔记',
    body: '# 极光笔记\n\n所有数据都留在本地，不上传云端。\n\n- Markdown 实时预览\n- 后续接入 IndexedDB',
    updatedAt: Date.now(),
  },
  {
    id: 'ideas',
    title: '灵感清单',
    body: '- 深色极光主题\n- 标签筛选\n- 搜索快捷键',
    updatedAt: Date.now() - 60000,
  },
];
const state = { notes, activeId: 'welcome' };
let editor;

app.innerHTML = [
  '<div class="shell">',
  '  <aside class="sidebar">',
  '    <header class="sidebar-head"><div class="brand"><span class="brand-mark">◐</span><span>极光笔记</span></div><span class="note-count"></span></header>',
  '    <div class="note-list" id="noteList"></div>',
  '    <button class="new-note" id="newNote" type="button">＋ 新建笔记</button>',
  '  </aside>',
  '  <main class="workspace" id="workspace"></main>',
  '</div>',
].join('\n');

const noteList = app.querySelector('#noteList');
const workspace = app.querySelector('#workspace');

function renderList() {
  noteList.replaceChildren(...state.notes.map((note) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'note-item' + (note.id === state.activeId ? ' is-active' : '');
    button.innerHTML = '<strong></strong><span></span>';
    button.querySelector('strong').textContent = note.title;
    button.querySelector('span').textContent = note.body.replace(/[#*>-]/g, '').slice(0, 56);
    button.addEventListener('click', () => open(note.id));
    return button;
  }));
  app.querySelector('.note-count').textContent = state.notes.length + ' 篇';
}

function open(id) {
  state.activeId = id;
  const note = state.notes.find((item) => item.id === id);
  if (!note) return;
  if (!editor) {
    editor = createEditor({ note, onChange: (patch) => update(id, patch) });
    workspace.append(editor.root);
  } else {
    editor.setNote(note);
  }
  renderList();
}

function update(id, patch) {
  const note = state.notes.find((item) => item.id === id);
  Object.assign(note, patch, { updatedAt: Date.now() });
  renderList();
}

app.querySelector('#newNote').addEventListener('click', () => {
  const note = { id: crypto.randomUUID(), title: '无标题笔记', body: '', updatedAt: Date.now() };
  state.notes.unshift(note);
  open(note.id);
  editor.focusTitle();
});

renderList();
open(state.activeId);
`;

const EDITOR_JS_C1 = rs`export function createEditor({ note, onChange }) {
  const root = document.createElement('section');
  root.className = 'editor';
  root.innerHTML = [
    '<div class="editor-head">',
    '  <input class="note-title" aria-label="笔记标题" />',
    '</div>',
    '<textarea class="note-body" spellcheck="false" placeholder="开始写点什么…"></textarea>',
    '<footer class="editor-foot"><span class="save-state">内存模式</span><span class="hint">Markdown</span></footer>',
  ].join('');
  const title = root.querySelector('.note-title');
  const body = root.querySelector('.note-body');
  const status = root.querySelector('.save-state');

  function setNote(next) {
    title.value = next.title;
    body.value = next.body;
    setStatus('内存模式');
  }

  function setStatus(text) {
    status.textContent = text;
  }

  title.addEventListener('input', () => onChange({ title: title.value }));
  body.addEventListener('input', () => onChange({ body: body.value }));

  setNote(note);

  return {
    root,
    setNote,
    setStatus,
    focusTitle() {
      title.focus();
      title.select();
    },
  };
}
`;

const EDITOR_JS_C2 = rs`import { renderMarkdown } from '../markdown.js';

export function createEditor({ note, onChange }) {
  const root = document.createElement('section');
  root.className = 'editor';
  root.innerHTML = [
    '<div class="editor-head">',
    '  <input class="note-title" aria-label="笔记标题" />',
    '  <span class="word-count">0 字</span>',
    '</div>',
    '<div class="editor-grid">',
    '  <textarea class="note-body" spellcheck="false" placeholder="开始写点什么…"></textarea>',
    '  <article class="preview markdown-body" aria-label="预览"></article>',
    '</div>',
    '<footer class="editor-foot"><span class="save-state">内存模式</span><span class="hint">Markdown · 实时预览</span></footer>',
  ].join('');
  const title = root.querySelector('.note-title');
  const body = root.querySelector('.note-body');
  const preview = root.querySelector('.preview');
  const status = root.querySelector('.save-state');
  const wordCount = root.querySelector('.word-count');

  function paint() {
    preview.innerHTML = renderMarkdown(body.value);
    wordCount.textContent = body.value.replace(/\s/g, '').length + ' 字';
  }

  function setNote(next) {
    title.value = next.title;
    body.value = next.body;
    paint();
    setStatus('内存模式');
  }

  function setStatus(text, tone) {
    status.textContent = text;
    status.dataset.tone = tone || '';
  }

  title.addEventListener('input', () => onChange({ title: title.value }));
  body.addEventListener('input', () => {
    paint();
    onChange({ body: body.value });
  });

  setNote(note);

  return {
    root,
    setNote,
    setStatus,
    focusTitle() {
      title.focus();
      title.select();
    },
  };
}
`;

const MARKDOWN_JS_C2 = rs`const ESCAPES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(text) {
  return text.replace(/[&<>"']/g, (char) => ESCAPES[char]);
}

function inline(text) {
  return text
    .replace(/\x60([^\x60]+)\x60/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>');
}

export function renderMarkdown(source) {
  const lines = escapeHtml(String(source || '')).split('\n');
  const html = [];
  let listOpen = false;

  function closeList() {
    if (listOpen) {
      html.push('</ul>');
      listOpen = false;
    }
  }

  for (const line of lines) {
    const heading = line.match(/^(#{1,3})\s+(.*)$/);
    if (heading) {
      closeList();
      const level = heading[1].length;
      html.push('<h' + level + '>' + inline(heading[2]) + '</h' + level + '>');
      continue;
    }
    if (/^\s*[-*]\s+/.test(line)) {
      if (!listOpen) {
        html.push('<ul>');
        listOpen = true;
      }
      html.push('<li>' + inline(line.replace(/^\s*[-*]\s+/, '')) + '</li>');
      continue;
    }
    closeList();
    if (!line.trim()) {
      html.push('');
      continue;
    }
    html.push('<p>' + inline(line) + '</p>');
  }

  closeList();
  return html.join('\n');
}
`;

const EDITOR_CSS_C2 = rs`.editor {
  max-width: 1180px;
  margin: 0 auto;
}

.editor-head {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 18px;
}

.note-title {
  flex: 1;
  border: 0;
  background: transparent;
  font-size: 30px;
  font-weight: 650;
  letter-spacing: -0.02em;
  outline: none;
}

.word-count {
  color: var(--muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.editor-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 28px;
  min-height: 62vh;
}

.note-body {
  width: 100%;
  min-height: 62vh;
  padding: 4px 20px 4px 0;
  border: 0;
  border-right: 1px solid var(--line);
  background: transparent;
  color: var(--ink);
  font-size: 16px;
  line-height: 1.85;
  outline: none;
  resize: none;
}

.preview {
  padding: 4px 0 40px 8px;
  overflow-wrap: anywhere;
}

.preview h1,
.preview h2,
.preview h3 {
  margin: 0.4em 0 0.5em;
  line-height: 1.3;
}

.preview p {
  margin: 0.75em 0;
}

.preview code {
  padding: 2px 5px;
  border-radius: 5px;
  background: #eef1f4;
  font-family: "Cascadia Code", Consolas, monospace;
  font-size: 0.9em;
}

.preview ul {
  padding-left: 1.25em;
}

.editor-foot {
  display: flex;
  justify-content: space-between;
  margin-top: 24px;
  padding-top: 14px;
  border-top: 1px solid var(--line);
  color: var(--muted);
  font-size: 12px;
}

.save-state[data-tone="saved"] {
  color: var(--accent);
}

.save-state[data-tone="error"] {
  color: #b42318;
}

@media (max-width: 900px) {
  .editor-grid {
    grid-template-columns: 1fr;
    gap: 12px;
  }

  .note-body {
    min-height: 38vh;
    border-right: 0;
    border-bottom: 1px solid var(--line);
  }
}
`;

const STORE_JS_C3 = rs`const DB_NAME = 'aurora-notes';
const DB_VERSION = 1;

let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('notes')) {
        const store = db.createObjectStore('notes', { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt');
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return dbPromise;
}

export async function listNotes() {
  const db = await openDB();
  const notes = await new Promise((resolve, reject) => {
    const request = db.transaction('notes', 'readonly').objectStore('notes').getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
  return notes.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveNote(note) {
  const db = await openDB();
  const record = { ...note, updatedAt: Date.now() };
  await new Promise((resolve, reject) => {
    const request = db.transaction('notes', 'readwrite').objectStore('notes').put(record);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return record;
}

export async function deleteNote(id) {
  const db = await openDB();
  await new Promise((resolve, reject) => {
    const request = db.transaction('notes', 'readwrite').objectStore('notes').delete(id);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}
`;

const SIDEBAR_JS_C3 = rs`export function createSidebar({ notes, activeId, onSelect, onCreate }) {
  const root = document.createElement('aside');
  root.className = 'sidebar';
  root.innerHTML = [
    '<header class="sidebar-head">',
    '  <div class="brand"><span class="brand-mark">◐</span><span>极光笔记</span></div>',
    '  <span class="note-count"></span>',
    '</header>',
    '<div class="note-list" role="list"></div>',
    '<button class="new-note" type="button">＋ 新建笔记</button>',
  ].join('');
  const list = root.querySelector('.note-list');
  const count = root.querySelector('.note-count');

  function excerpt(text) {
    return String(text || '').replace(/[#*>-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 64);
  }

  function render() {
    list.replaceChildren(...notes.map((note) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'note-item' + (note.id === activeId ? ' is-active' : '');
      button.innerHTML = '<strong></strong><span></span>';
      button.querySelector('strong').textContent = note.title || '无标题笔记';
      button.querySelector('span').textContent = excerpt(note.body);
      button.addEventListener('click', () => onSelect(note.id));
      return button;
    }));
    count.textContent = notes.length + ' 篇';
  }

  root.querySelector('.new-note').addEventListener('click', onCreate);
  render();

  return {
    root,
    setNotes(nextNotes, nextActiveId) {
      notes = nextNotes;
      activeId = nextActiveId;
      render();
    },
    focusSearch() {},
  };
}
`;

const SIDEBAR_CSS_C3 = rs`.sidebar {
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding: 22px 16px 18px;
  border-right: 1px solid var(--line);
  background: var(--surface);
}

.sidebar-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 6px 18px;
}

.brand {
  display: flex;
  align-items: center;
  gap: 9px;
  font-size: 15px;
  font-weight: 650;
  letter-spacing: 0.01em;
}

.brand-mark {
  color: var(--accent);
  font-size: 16px;
}

.note-count {
  color: var(--muted);
  font-size: 11px;
}

.note-list {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 4px;
  overflow: auto;
  padding: 2px;
}

.note-item {
  display: flex;
  flex-direction: column;
  gap: 5px;
  width: 100%;
  padding: 11px 12px;
  border: 1px solid transparent;
  border-radius: 9px;
  background: transparent;
  color: var(--ink);
  text-align: left;
  cursor: pointer;
}

.note-item strong {
  overflow: hidden;
  font-size: 13px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.note-item span {
  overflow: hidden;
  color: var(--muted);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.note-item:hover {
  background: #f2f4f6;
}

.note-item.is-active {
  border-color: #d8e5df;
  background: #eef5f1;
}

.note-item.is-active strong {
  color: var(--accent);
}

.new-note {
  margin-top: 12px;
  padding: 11px 12px;
  border: 1px solid var(--line);
  border-radius: 9px;
  background: var(--surface);
  color: var(--accent);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.new-note:hover {
  border-color: #bcd5c9;
  background: #f3f8f5;
}
`;

const MAIN_C3 = rs`import './styles/base.css';
import './styles/editor.css';
import './styles/sidebar.css';
import { createSidebar } from './components/sidebar.js';
import { createEditor } from './components/editor.js';
import { listNotes, saveNote } from './store.js';

const app = document.querySelector('#app');
const state = { notes: [], activeId: null };
let sidebar;
let editor;

app.innerHTML = '<div class="shell"><div class="sidebar-slot"></div><main class="workspace"></main></div>';
const workspace = app.querySelector('.workspace');

const WELCOME = {
  title: '欢迎来到极光笔记',
  body: '# 极光笔记\n\n所有数据都留在本地。\n\n- 支持 Markdown\n- 离线可用\n- 数据只存在 IndexedDB',
};

async function boot() {
  state.notes = await listNotes();
  if (!state.notes.length) {
    const welcome = { id: crypto.randomUUID(), ...WELCOME, updatedAt: Date.now() };
    await saveNote(welcome);
    state.notes = [welcome];
  }
  state.activeId = state.notes[0].id;
  mountSidebar();
  openNote(state.activeId);
}

function mountSidebar() {
  sidebar = createSidebar({
    notes: state.notes,
    activeId: state.activeId,
    onSelect: openNote,
    onCreate: createNote,
  });
  app.querySelector('.sidebar-slot').replaceWith(sidebar.root);
}

function openNote(id) {
  const note = state.notes.find((item) => item.id === id);
  if (!note) return;
  state.activeId = id;
  if (editor) {
    editor.setNote(note);
  } else {
    editor = createEditor({ note, onChange: (patch) => updateNote(id, patch) });
    workspace.append(editor.root);
  }
  sidebar.setNotes(state.notes, id);
}

function createNote() {
  const note = { id: crypto.randomUUID(), title: '无标题笔记', body: '', updatedAt: Date.now() };
  state.notes = [note, ...state.notes];
  saveNote(note).then(() => {
    state.activeId = note.id;
    sidebar.setNotes(state.notes, note.id);
    openNote(note.id);
    editor.focusTitle();
  });
}

async function updateNote(id, patch) {
  const index = state.notes.findIndex((item) => item.id === id);
  if (index === -1) return;
  const updated = { ...state.notes[index], ...patch, updatedAt: Date.now() };
  state.notes[index] = updated;
  sidebar.setNotes(state.notes, state.activeId);
  await saveNote(updated);
}

boot().catch((error) => {
  workspace.innerHTML = '<p class="boot-error">无法打开本地数据库：' + error.message + '</p>';
});
`;

const SEARCH_JS_C5 = rs`export function scoreNote(note, query) {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const title = String(note.title || '').toLowerCase();
  const body = String(note.body || '').toLowerCase();
  let score = 0;
  if (title === q) score += 12;
  if (title.startsWith(q)) score += 6;
  if (title.includes(q)) score += 4;
  const hits = body.split(q).length - 1;
  score += Math.min(hits, 5);
  return score;
}

export function searchNotes(notes, query) {
  const q = query.trim();
  if (!q) return notes;
  return notes
    .map((note) => ({ note, score: scoreNote(note, q) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || b.note.updatedAt - a.note.updatedAt)
    .map((item) => item.note);
}
`;

const SEARCHBOX_JS_C5 = rs`import '../styles/search.css';

export function createSearchBox({ onInput }) {
  const root = document.createElement('div');
  root.className = 'search-box';
  root.innerHTML = [
    '<span class="search-icon">⌕</span>',
    '<input class="search-input" type="search" placeholder="搜索标题与正文…" aria-label="搜索笔记" />',
    '<kbd class="search-kbd">⌘K</kbd>',
  ].join('');
  const input = root.querySelector('.search-input');

  input.addEventListener('input', () => onInput(input.value));

  root.querySelector('.search-icon').addEventListener('click', () => input.focus());

  function focus() {
    input.focus();
    input.select();
  }

  function clear() {
    input.value = '';
    onInput('');
    input.blur();
  }

  return { root, focus, clear };
}
`;

const SIDEBAR_JS_C5 = rs`import { createSearchBox } from './searchBox.js';
import { searchNotes } from '../search.js';

export function createSidebar({ notes, activeId, onSelect, onCreate }) {
  const root = document.createElement('aside');
  root.className = 'sidebar';
  root.innerHTML = [
    '<header class="sidebar-head">',
    '  <div class="brand"><span class="brand-mark">◐</span><span>极光笔记</span></div>',
    '  <span class="note-count"></span>',
    '</header>',
    '<div class="search-slot"></div>',
    '<div class="note-list" role="list"></div>',
    '<button class="new-note" type="button">＋ 新建笔记</button>',
  ].join('');
  const list = root.querySelector('.note-list');
  const count = root.querySelector('.note-count');
  let query = '';

  const searchBox = createSearchBox({
    onInput(value) {
      query = value;
      render();
    },
  });
  root.querySelector('.search-slot').replaceWith(searchBox.root);

  function excerpt(text) {
    return String(text || '').replace(/[#*>-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 64);
  }

  function visibleNotes() {
    return query.trim() ? searchNotes(notes, query) : notes;
  }

  function render() {
    const visible = visibleNotes();
    list.replaceChildren(...visible.map((note) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'note-item' + (note.id === activeId ? ' is-active' : '');
      button.innerHTML = '<strong></strong><span></span>';
      button.querySelector('strong').textContent = note.title || '无标题笔记';
      button.querySelector('span').textContent = excerpt(note.body);
      button.addEventListener('click', () => onSelect(note.id));
      return button;
    }));
    count.textContent = query.trim()
      ? visible.length + ' 条结果'
      : notes.length + ' 篇';
    if (query.trim() && !visible.length) {
      const empty = document.createElement('p');
      empty.className = 'search-empty';
      empty.textContent = '没有找到匹配的笔记';
      list.append(empty);
    }
  }

  root.querySelector('.new-note').addEventListener('click', onCreate);
  render();

  return {
    root,
    setNotes(nextNotes, nextActiveId) {
      notes = nextNotes;
      activeId = nextActiveId;
      render();
    },
    focusSearch() {
      searchBox.focus();
    },
  };
}
`;

const SEARCH_CSS_C5 = rs`.search-box {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 2px 12px;
  padding: 8px 10px;
  border: 1px solid var(--line);
  border-radius: 9px;
  background: #fafbfc;
}

.search-box:focus-within {
  border-color: #bcd5c9;
  background: #ffffff;
}

.search-icon {
  color: var(--muted);
  font-size: 15px;
  line-height: 1;
  cursor: text;
}

.search-input {
  flex: 1;
  min-width: 0;
  border: 0;
  background: transparent;
  color: var(--ink);
  font-size: 12px;
  outline: none;
}

.search-kbd {
  padding: 1px 5px;
  border: 1px solid var(--line);
  border-radius: 4px;
  color: var(--muted);
  font-family: inherit;
  font-size: 10px;
}

.search-empty {
  padding: 18px 12px;
  color: var(--muted);
  font-size: 12px;
  text-align: center;
}
`;

const SEARCHBOX_JS_C6 = rs`import '../styles/search.css';

export function createSearchBox({ onInput }) {
  const root = document.createElement('div');
  root.className = 'search-box';
  root.innerHTML = [
    '<span class="search-icon">⌕</span>',
    '<input class="search-input" type="search" placeholder="搜索标题与正文…" aria-label="搜索笔记" />',
    '<kbd class="search-kbd">⌘K</kbd>',
  ].join('');
  const input = root.querySelector('.search-input');

  input.addEventListener('input', () => onInput(input.value));

  root.querySelector('.search-icon').addEventListener('click', () => input.focus());

  function focus() {
    input.focus();
    input.select();
  }

  function clear() {
    input.value = '';
    onInput('');
    input.blur();
  }

  document.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      focus();
      return;
    }
    if (event.key === 'Escape' && document.activeElement === input) {
      clear();
    }
  });

  return { root, focus, clear };
}
`;

const SEARCH_JS_C7_ADD = rs`export function highlightSegments(text, query) {
  const source = String(text || '');
  const needle = String(query || '').trim();
  if (!needle) return [{ text: source, match: false }];
  const lowerSource = source.toLowerCase();
  const lowerNeedle = needle.toLowerCase();
  const segments = [];
  let cursor = 0;
  while (cursor < source.length) {
    const index = lowerSource.indexOf(lowerNeedle, cursor);
    if (index === -1) break;
    if (index > cursor) segments.push({ text: source.slice(cursor, index), match: false });
    segments.push({ text: source.slice(index, index + needle.length), match: true });
    cursor = index + needle.length;
  }
  if (cursor < source.length) segments.push({ text: source.slice(cursor), match: false });
  return segments.length ? segments : [{ text: source, match: false }];
}
`;

const SEARCH_CSS_C7_ADD = rs`.search-hit {
  border-radius: 3px;
  background: #f8e7b4;
  color: #6b4b00;
}
`;

const TAGS_JS_C8 = rs`export const TAG_COLORS = ['#3f8f7b', '#a97a44', '#7d76c4', '#4f87b8', '#b05c78'];

export function normalizeTags(input) {
  if (!Array.isArray(input)) return [];
  const seen = new Set();
  const tags = [];
  for (const raw of input) {
    const tag = String(raw || '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '-');
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    tags.push(tag.slice(0, 24));
    if (tags.length >= 8) break;
  }
  return tags;
}

export function colorForTag(tag) {
  return TAG_COLORS[String(tag).length % TAG_COLORS.length];
}

export function collectTags(notes) {
  const counts = new Map();
  for (const note of notes) {
    for (const tag of normalizeTags(note.tags)) {
      counts.set(tag, (counts.get(tag) || 0) + 1);
    }
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}
`;

const TAGS_JS_C9 = rs`export const TAG_COLORS = ['#3f8f7b', '#a97a44', '#7d76c4', '#4f87b8', '#b05c78'];

export function normalizeTags(input) {
  if (!Array.isArray(input)) return [];
  const seen = new Set();
  const tags = [];
  for (const raw of input) {
    const tag = String(raw || '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '-');
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    tags.push(tag.slice(0, 24));
    if (tags.length >= 8) break;
  }
  return tags;
}

export function colorForTag(tag) {
  const value = String(tag);
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) % 997;
  }
  return TAG_COLORS[hash % TAG_COLORS.length];
}

export function collectTags(notes) {
  const counts = new Map();
  for (const note of notes) {
    for (const tag of normalizeTags(note.tags)) {
      counts.set(tag, (counts.get(tag) || 0) + 1);
    }
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}
`;

const TAGCHIP_JS_C8 = rs`export function createTagChip(tag, options = {}) {
  const chip = document.createElement('span');
  chip.className = 'tag-chip';
  chip.textContent = tag;
  if (options.color) {
    chip.style.setProperty('--tag-color', options.color);
  }
  if (options.onRemove) {
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'tag-remove';
    remove.setAttribute('aria-label', '移除标签 ' + tag);
    remove.textContent = '×';
    remove.addEventListener('click', (event) => {
      event.stopPropagation();
      options.onRemove();
    });
    chip.append(remove);
  }
  return chip;
}
`;

const TAGBAR_JS_C8 = rs`import { collectTags, colorForTag, normalizeTags } from '../tags.js';
import { createTagChip } from './tagChip.js';
import '../styles/tags.css';

export function createTagBar({ notes, activeNote, activeTag, onFilter, onChangeTags }) {
  const root = document.createElement('section');
  root.className = 'tag-bar';
  root.innerHTML = [
    '<div class="tag-bar-head"><span>标签</span><button class="tag-all" type="button">全部</button></div>',
    '<div class="tag-cloud"></div>',
    '<div class="tag-current"></div>',
  ].join('');

  const cloud = root.querySelector('.tag-cloud');
  const current = root.querySelector('.tag-current');
  const allButton = root.querySelector('.tag-all');

  allButton.addEventListener('click', () => onFilter(null));

  function addTag(tag) {
    if (!activeNote) return;
    onChangeTags(normalizeTags([...(activeNote.tags || []), tag]));
  }

  function render() {
    const tags = collectTags(notes);
    cloud.replaceChildren();
    if (!tags.length) {
      const empty = document.createElement('p');
      empty.className = 'tag-empty';
      empty.textContent = '给笔记加个标签吧';
      cloud.append(empty);
    } else {
      for (const [tag, count] of tags) {
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'tag-pill' + (tag === activeTag ? ' is-active' : '');
        pill.style.setProperty('--tag-color', colorForTag(tag));
        pill.textContent = tag + ' · ' + count;
        pill.addEventListener('click', () => onFilter(tag === activeTag ? null : tag));
        cloud.append(pill);
      }
    }

    current.replaceChildren();
    if (!activeNote) {
      allButton.classList.remove('is-muted');
      return;
    }
    const label = document.createElement('span');
    label.className = 'tag-current-label';
    label.textContent = '当前笔记';
    current.append(label);
    for (const tag of normalizeTags(activeNote.tags)) {
      current.append(createTagChip(tag, {
        color: colorForTag(tag),
        onRemove: () => {
          onChangeTags(normalizeTags(activeNote.tags).filter((item) => item !== tag));
        },
      }));
    }
    const form = document.createElement('form');
    form.className = 'tag-add';
    const input = document.createElement('input');
    input.type = 'text';
    input.placeholder = '＋ 添加标签';
    input.setAttribute('aria-label', '添加标签');
    form.append(input);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const value = input.value.trim();
      if (!value) return;
      addTag(value);
      input.value = '';
    });
    current.append(form);
  }

  render();

  return {
    root,
    setData(next) {
      notes = next.notes;
      activeNote = next.activeNote;
      activeTag = next.activeTag;
      render();
    },
  };
}
`;

const TAGS_CSS_C8 = rs`.tag-bar {
  padding: 10px 2px 4px;
  border-top: 1px solid var(--line);
}

.tag-bar-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
  color: var(--muted);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}

.tag-all {
  border: 0;
  background: transparent;
  color: var(--accent);
  font-size: 10px;
  cursor: pointer;
}

.tag-cloud {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-bottom: 10px;
}

.tag-pill {
  padding: 3px 7px;
  border: 1px solid color-mix(in srgb, var(--tag-color) 30%, transparent);
  border-radius: 999px;
  background: color-mix(in srgb, var(--tag-color) 9%, transparent);
  color: var(--tag-color);
  font-size: 10px;
  cursor: pointer;
}

.tag-pill.is-active {
  background: color-mix(in srgb, var(--tag-color) 22%, transparent);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--tag-color) 45%, transparent);
}

.tag-empty {
  margin: 0;
  color: var(--muted);
  font-size: 11px;
}

.tag-current {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
}

.tag-current-label {
  margin-right: 2px;
  color: var(--muted);
  font-size: 10px;
}

.tag-chip {
  --tag-color: #3f8f7b;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2px 6px 2px 7px;
  border: 1px solid color-mix(in srgb, var(--tag-color) 36%, transparent);
  border-radius: 999px;
  background: color-mix(in srgb, var(--tag-color) 10%, transparent);
  color: var(--tag-color);
  font-size: 10px;
}

.tag-remove {
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font-size: 11px;
  line-height: 1;
  opacity: 0.65;
  cursor: pointer;
}

.tag-remove:hover {
  opacity: 1;
}

.tag-add input {
  width: 78px;
  padding: 2px 4px;
  border: 0;
  border-bottom: 1px dashed var(--line);
  background: transparent;
  color: var(--muted);
  font-size: 10px;
  outline: none;
}

.tag-add input:focus {
  border-color: var(--accent);
  color: var(--ink);
}
`;

const STORE_SCHEDULE_BLOCK = rs`const SAVE_DELAY = 400;
let pendingNote = null;
let pendingDone = null;
let saveTimer = null;

export function scheduleSave(note, onDone) {
  pendingNote = note;
  pendingDone = onDone;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    flushPending().catch(() => {});
  }, SAVE_DELAY);
}

export async function flushPending() {
  if (!pendingNote) return null;
  const note = pendingNote;
  const done = pendingDone;
  pendingNote = null;
  pendingDone = null;
  clearTimeout(saveTimer);
  try {
    const saved = await saveNote(note);
    if (done) done(true);
    return saved;
  } catch (error) {
    if (done) done(false, error);
    throw error;
  }
}

export function hasPendingChanges() {
  return pendingNote !== null;
}
`;

const MAIN_C8 = rs`import './styles/base.css';
import './styles/editor.css';
import './styles/sidebar.css';
import { createSidebar } from './components/sidebar.js';
import { createTagBar } from './components/tagBar.js';
import { createEditor } from './components/editor.js';
import { normalizeTags } from './tags.js';
import { listNotes, saveNote, scheduleSave, flushPending } from './store.js';

const app = document.querySelector('#app');
const state = { notes: [], activeId: null, tagFilter: null };
let sidebar;
let tagBar;
let editor;

app.innerHTML = '<div class="shell"><div class="sidebar-slot"></div><main class="workspace"></main></div>';
const workspace = app.querySelector('.workspace');

const WELCOME = {
  title: '欢迎来到极光笔记',
  body: '# 极光笔记\n\n所有数据都留在本地。\n\n- 支持 Markdown\n- 离线可用\n- 数据只存在 IndexedDB',
};

async function boot() {
  state.notes = await listNotes();
  if (!state.notes.length) {
    const welcome = { id: crypto.randomUUID(), ...WELCOME, tags: [], updatedAt: Date.now() };
    await saveNote(welcome);
    state.notes = [welcome];
  }
  state.activeId = state.notes[0].id;
  mountSidebar();
  mountTagBar();
  openNote(state.activeId);
}

function mountSidebar() {
  sidebar = createSidebar({
    notes: state.notes,
    activeId: state.activeId,
    onSelect: openNote,
    onCreate: createNote,
  });
  app.querySelector('.sidebar-slot').replaceWith(sidebar.root);
}

function mountTagBar() {
  tagBar = createTagBar({
    notes: state.notes,
    activeNote: activeNote(),
    activeTag: state.tagFilter,
    onFilter(tag) {
      state.tagFilter = tag;
      refreshChrome();
    },
    onChangeTags(tags) {
      if (!state.activeId) return;
      updateNote(state.activeId, { tags });
    },
  });
  sidebar.root.querySelector('.note-list').before(tagBar.root);
}

function activeNote() {
  return state.notes.find((note) => note.id === state.activeId) || null;
}

function visibleNotes() {
  if (!state.tagFilter) return state.notes;
  return state.notes.filter((note) => normalizeTags(note.tags).includes(state.tagFilter));
}

function refreshChrome() {
  if (state.tagFilter && !state.notes.some((note) => normalizeTags(note.tags).includes(state.tagFilter))) {
    state.tagFilter = null;
  }
  sidebar.setNotes(visibleNotes(), state.activeId);
  tagBar.setData({ notes: state.notes, activeNote: activeNote(), activeTag: state.tagFilter });
}

function openNote(id) {
  const note = state.notes.find((item) => item.id === id);
  if (!note) return;
  state.activeId = id;
  if (editor) {
    editor.setNote(note);
  } else {
    editor = createEditor({ note, onChange: (patch) => updateNote(id, patch) });
    workspace.append(editor.root);
  }
  refreshChrome();
}

async function createNote() {
  const note = { id: crypto.randomUUID(), title: '无标题笔记', body: '', tags: [], updatedAt: Date.now() };
  state.notes = [note, ...state.notes];
  saveNote(note).then(() => {
    state.activeId = note.id;
    refreshChrome();
    openNote(note.id);
    editor.focusTitle();
  });
}

function updateNote(id, patch) {
  const index = state.notes.findIndex((item) => item.id === id);
  if (index === -1) return;
  const updated = { ...state.notes[index], ...patch, dirty: true, updatedAt: Date.now() };
  state.notes[index] = updated;
  refreshChrome();
  editor.setStatus('保存中…', 'saving');
  scheduleSave(updated, (ok, error) => {
    if (ok) {
      editor.setStatus('已保存', 'saved');
    } else {
      editor.setStatus('保存失败', 'error');
      console.error('自动保存失败', error);
    }
  });
}

window.addEventListener('pagehide', () => {
  flushPending().catch(() => {});
});

boot().catch((error) => {
  workspace.innerHTML = '<p class="boot-error">无法打开本地数据库：' + error.message + '</p>';
});
`;

const THEME_JS = rs`const THEMES = ['aurora'];

export function applyTheme(name = 'aurora') {
  const theme = THEMES.includes(name) ? name : 'aurora';
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = 'dark';
  return theme;
}
`;

const BASE_CSS_AURORA = rs`:root {
  color-scheme: dark;
  --bg: #060a12;
  --bg-soft: #0a1220;
  --surface: rgba(13, 23, 40, 0.72);
  --surface-solid: #0f1a2b;
  --ink: #eaf2ff;
  --muted: #93a7bf;
  --line: rgba(150, 181, 220, 0.15);
  --accent: #5eead4;
  --accent-strong: #2dd4bf;
  --accent-soft: rgba(94, 234, 212, 0.1);
  --danger: #fb7185;
  --warning: #fbbf24;
  --radius: 16px;
  font-family: "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
}

* {
  box-sizing: border-box;
}

html,
body,
#app {
  height: 100%;
}

body {
  margin: 0;
  background:
    radial-gradient(1100px 700px at 16% -12%, rgba(21, 83, 106, 0.55), transparent 62%),
    radial-gradient(900px 620px at 108% 14%, rgba(88, 40, 120, 0.35), transparent 58%),
    radial-gradient(700px 500px at 50% 120%, rgba(45, 212, 191, 0.08), transparent 60%),
    var(--bg);
  color: var(--ink);
}

body::before {
  position: fixed;
  inset: 0;
  z-index: -1;
  background-image:
    linear-gradient(rgba(150, 181, 220, 0.035) 1px, transparent 1px),
    linear-gradient(90deg, rgba(150, 181, 220, 0.035) 1px, transparent 1px);
  background-size: 46px 46px;
  mask-image: radial-gradient(80% 70% at 50% 30%, black, transparent 80%);
  content: "";
  pointer-events: none;
}

button,
input,
textarea {
  font: inherit;
}

.shell {
  display: grid;
  grid-template-columns: 300px minmax(0, 1fr);
  height: 100vh;
}

.workspace {
  padding: 38px 56px 64px;
  overflow: auto;
}

.boot-error {
  max-width: 560px;
  padding: 18px 20px;
  border: 1px solid rgba(251, 113, 133, 0.35);
  border-radius: var(--radius);
  background: rgba(251, 113, 133, 0.08);
  color: #fecdd3;
}

::selection {
  background: rgba(94, 234, 212, 0.28);
}

::-webkit-scrollbar {
  width: 10px;
  height: 10px;
}

::-webkit-scrollbar-thumb {
  border: 3px solid transparent;
  border-radius: 999px;
  background: rgba(147, 167, 191, 0.28);
  background-clip: content-box;
}

@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    scroll-behavior: auto !important;
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
  }
}
`;

const SIDEBAR_CSS_AURORA = rs`.sidebar {
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding: 24px 18px 18px;
  border-right: 1px solid var(--line);
  background: linear-gradient(180deg, rgba(11, 20, 35, 0.86), rgba(7, 13, 24, 0.78));
  backdrop-filter: blur(22px);
}

.sidebar-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 4px 16px;
}

.brand {
  display: flex;
  align-items: center;
  gap: 9px;
  font-size: 14px;
  font-weight: 650;
  letter-spacing: 0.02em;
}

.brand-mark {
  color: var(--accent);
  font-size: 18px;
  text-shadow: 0 0 18px rgba(94, 234, 212, 0.65);
}

.note-count {
  color: var(--muted);
  font-size: 10px;
}

.note-list {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 4px;
  overflow: auto;
  padding: 2px;
}

.note-item {
  display: flex;
  flex-direction: column;
  gap: 5px;
  width: 100%;
  padding: 11px 12px;
  border: 1px solid transparent;
  border-radius: 10px;
  background: transparent;
  color: var(--ink);
  text-align: left;
  cursor: pointer;
  transition: border-color 160ms ease, background 160ms ease;
}

.note-item strong {
  overflow: hidden;
  font-size: 12.5px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.note-item span {
  overflow: hidden;
  color: var(--muted);
  font-size: 10.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.note-item:hover {
  background: rgba(148, 180, 220, 0.06);
}

.note-item.is-active {
  border-color: rgba(94, 234, 212, 0.24);
  background: rgba(94, 234, 212, 0.08);
}

.note-item.is-active strong {
  color: var(--accent);
}

.new-note {
  margin-top: 12px;
  padding: 10px 12px;
  border: 1px dashed rgba(94, 234, 212, 0.3);
  border-radius: 10px;
  background: transparent;
  color: var(--accent);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  transition: background 160ms ease;
}

.new-note:hover {
  background: var(--accent-soft);
}

.search-box {
  border-color: var(--line);
  background: rgba(148, 180, 220, 0.05);
}

.search-box:focus-within {
  border-color: rgba(94, 234, 212, 0.4);
  background: rgba(148, 180, 220, 0.08);
}

.search-input {
  color: var(--ink);
}

.search-kbd {
  border-color: var(--line);
  color: var(--muted);
}

.sidebar-tools {
  display: flex;
  gap: 6px;
  margin-top: 10px;
  padding-top: 12px;
  border-top: 1px solid var(--line);
}

.sidebar-tools button {
  flex: 1;
  padding: 7px 6px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: transparent;
  color: var(--muted);
  font-size: 10px;
  cursor: pointer;
}

.sidebar-tools button:hover {
  border-color: rgba(94, 234, 212, 0.3);
  color: var(--accent);
}
`;

const EDITOR_CSS_AURORA = rs`.editor {
  max-width: 1180px;
  margin: 0 auto;
}

.editor-head {
  display: flex;
  align-items: baseline;
  gap: 14px;
  margin-bottom: 22px;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--line);
}

.note-title {
  flex: 1;
  border: 0;
  background: transparent;
  color: var(--ink);
  font-size: 31px;
  font-weight: 650;
  letter-spacing: -0.025em;
  outline: none;
}

.word-count {
  color: var(--muted);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.08em;
}

.editor-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 38px;
  min-height: 64vh;
}

.note-body {
  width: 100%;
  min-height: 64vh;
  padding: 4px 26px 4px 0;
  border: 0;
  border-right: 1px solid var(--line);
  background: transparent;
  color: rgba(234, 242, 255, 0.92);
  font-family: "Cascadia Code", Consolas, "Microsoft YaHei", monospace;
  font-size: 13.5px;
  line-height: 1.95;
  outline: none;
  resize: none;
}

.preview {
  max-width: 68ch;
  padding: 4px 0 40px 8px;
  color: rgba(234, 242, 255, 0.88);
  font-size: 15px;
  line-height: 1.9;
  overflow-wrap: anywhere;
}

.preview h1,
.preview h2,
.preview h3 {
  margin: 0.5em 0;
  color: #f7fbff;
  font-weight: 650;
  line-height: 1.35;
}

.preview h1 {
  margin-top: 0.2em;
  font-size: 26px;
}

.preview p {
  margin: 0.8em 0;
}

.preview code {
  padding: 2px 6px;
  border: 1px solid rgba(94, 234, 212, 0.14);
  border-radius: 5px;
  background: rgba(94, 234, 212, 0.07);
  color: var(--accent);
  font-family: "Cascadia Code", Consolas, monospace;
  font-size: 0.88em;
}

.preview ul {
  padding-left: 1.25em;
}

.preview li {
  margin: 0.3em 0;
}

.editor-foot {
  display: flex;
  justify-content: space-between;
  margin-top: 26px;
  padding-top: 14px;
  border-top: 1px solid var(--line);
  color: var(--muted);
  font-size: 10px;
  letter-spacing: 0.04em;
}

.save-state[data-tone="saved"] {
  color: var(--accent);
}

.save-state[data-tone="saving"] {
  color: var(--warning);
}

.save-state[data-tone="error"] {
  color: var(--danger);
}

@media (max-width: 960px) {
  .editor-grid {
    grid-template-columns: 1fr;
    gap: 14px;
  }

  .note-body {
    min-height: 36vh;
    border-right: 0;
    border-bottom: 1px solid var(--line);
  }
}
`;

const SIDEBAR_CSS_C13 = rs`.sidebar {
  padding: 18px 14px 14px;
}

.sidebar-head {
  padding-bottom: 12px;
}

.note-item {
  padding: 9px 10px;
}

.new-note {
  margin-top: 8px;
  padding: 8px 10px;
}

.sidebar-tools {
  margin-top: 8px;
  padding-top: 10px;
}
`;

const EDITOR_CSS_C13 = rs`.workspace {
  padding: 30px 44px 56px;
}

.editor-head {
  margin-bottom: 16px;
  padding-bottom: 12px;
}

.note-title {
  font-size: 28px;
}

.editor-grid {
  gap: 28px;
}
`;

const TAGS_CSS_C13 = rs`.tag-chip {
  padding: 1px 5px 1px 6px;
  font-size: 9.5px;
}

.tag-bar {
  padding-top: 8px;
}

.tag-cloud {
  margin-bottom: 7px;
}
`;

const TRANSFER_JS_C14 = rs`function download(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}

function safeName(title) {
  return String(title || '无标题')
    .replace(/[\\/:*?"<>|\s]+/g, '-')
    .slice(0, 40) || '无标题';
}

export function exportNote(note) {
  const date = new Date().toISOString().slice(0, 10);
  download(safeName(note.title) + '-' + date + '.md', note.body || '', 'text/markdown;charset=utf-8');
}

export function exportAll(notes) {
  const payload = {
    app: 'aurora-notes',
    version: 1,
    exportedAt: new Date().toISOString(),
    notes,
  };
  download('aurora-notes-backup-' + Date.now() + '.json', JSON.stringify(payload, null, 2), 'application/json');
}
`;

const TRANSFER_JS_C15 = rs`function download(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}

function safeName(title) {
  return String(title || '无标题')
    .replace(/[\\/:*?"<>|\s]+/g, '-')
    .slice(0, 40) || '无标题';
}

export function exportNote(note) {
  const date = new Date().toISOString().slice(0, 10);
  download(safeName(note.title) + '-' + date + '.md', note.body || '', 'text/markdown;charset=utf-8');
}

export function exportAll(notes) {
  const payload = {
    app: 'aurora-notes',
    version: 1,
    exportedAt: new Date().toISOString(),
    notes,
  };
  download('aurora-notes-backup-' + Date.now() + '.json', JSON.stringify(payload, null, 2), 'application/json');
}

export function parseMarkdown(text, filename = '导入笔记.md') {
  const body = String(text || '');
  const heading = body.match(/^#\s+(.+)$/m);
  const title = heading
    ? heading[1].trim()
    : filename.replace(/\.md$/i, '');
  return { title, body, tags: [] };
}

export function parseBackup(text) {
  const data = JSON.parse(text);
  if (!data || !Array.isArray(data.notes)) {
    throw new Error('不是有效的备份文件');
  }
  return data.notes.filter((note) => (
    note
    && typeof note.title === 'string'
    && typeof note.body === 'string'
  ));
}

export async function readFiles(fileList) {
  const notes = [];
  for (const file of Array.from(fileList || [])) {
    const text = await file.text();
    if (/\.json$/i.test(file.name)) {
      notes.push(...parseBackup(text));
    } else {
      notes.push(parseMarkdown(text, file.name));
    }
  }
  return notes;
}

export function importNotes(notes, existing) {
  const ids = new Set(existing.map((note) => note.id));
  return notes.map((note) => {
    const next = { ...note };
    if (!next.id || ids.has(next.id)) {
      next.id = crypto.randomUUID();
      next.title = (next.title || '无标题') + '（导入副本）';
    }
    ids.add(next.id);
    next.tags = Array.isArray(next.tags) ? next.tags : [];
    next.updatedAt = Number(next.updatedAt) || Date.now();
    return next;
  });
}
`;

const TESTS_SEARCH_C7 = rs`import test from 'node:test';
import assert from 'node:assert/strict';
import { searchNotes, highlightSegments } from '../src/search.js';

const notes = [
  { id: '1', title: '极光观察笔记', body: '今晚的极光很亮，绿色居多。', updatedAt: 3 },
  { id: '2', title: '普通记录', body: '没有现象。', updatedAt: 2 },
  { id: '3', title: '观测计划', body: '准备相机，极光出现时连拍。', updatedAt: 1 },
];

test('空查询返回原列表', () => {
  assert.equal(searchNotes(notes, '   ').length, 3);
});

test('标题命中优先于正文命中', () => {
  const result = searchNotes(notes, '极光');
  assert.equal(result[0].id, '1');
  assert.ok(result.some((note) => note.id === '3'));
});

test('没有命中时返回空数组', () => {
  assert.deepEqual(searchNotes(notes, '银河'), []);
});

test('highlightSegments 不区分大小写且保留原文', () => {
  const segments = highlightSegments('Aurora 极光 aurora', 'AURORA');
  assert.equal(segments.filter((item) => item.match).length, 2);
  assert.equal(segments.map((item) => item.text).join(''), 'Aurora 极光 aurora');
});
`;

const TESTS_STORE_C10 = rs`import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTags, collectTags } from '../src/tags.js';

test('normalizeTags 去重、转小写并保留顺序', () => {
  assert.deepEqual(normalizeTags(['极光', '极光', 'Astro']), ['极光', 'astro']);
});

test('旧笔记没有 tags 字段时视为空数组', () => {
  const legacy = { title: '旧笔记', body: 'v1 数据' };
  assert.deepEqual(normalizeTags(legacy.tags), []);
});

test('collectTags 按使用次数排序', () => {
  const counts = collectTags([
    { tags: ['astro', 'aurora'] },
    { tags: ['astro'] },
    { tags: ['journal'] },
  ]);
  assert.deepEqual(counts, [['astro', 2], ['aurora', 1], ['journal', 1]]);
});
`;

const TESTS_TRANSFER_C15 = rs`import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMarkdown, parseBackup, importNotes } from '../src/transfer.js';

test('parseMarkdown 从一级标题推导标题', () => {
  const note = parseMarkdown('# 极光记录\n\n今晚有极光。', 'fallback.md');
  assert.equal(note.title, '极光记录');
  assert.match(note.body, /今晚有极光/);
});

test('没有标题时使用文件名', () => {
  const note = parseMarkdown('只有正文', '观测-0312.md');
  assert.equal(note.title, '观测-0312');
});

test('parseBackup 拒绝无效 JSON 结构', () => {
  assert.throws(() => parseBackup('{"foo": 1}'), /备份/);
});

test('importNotes 不覆盖同 id 的旧笔记', () => {
  const existing = [{ id: 'a', title: '旧' }];
  const imported = importNotes([{ id: 'a', title: '新', body: '', tags: [] }], existing);
  assert.notEqual(imported[0].id, 'a');
  assert.equal(imported[0].title, '新（导入副本）');
});
`;

// ---------------------------------------------------------------------------
// 版本之间的增量补丁
// ---------------------------------------------------------------------------

const replace = (search, replacement) => (input) => {
  if (!input.includes(search)) {
    throw new Error('演示补丁找不到锚点：' + JSON.stringify(search.slice(0, 90)));
  }
  return input.replace(search, replacement);
};

const appendText = (suffix) => (input) => input.replace(/\s*$/, '') + '\n\n' + suffix + '\n';

const patch = (...edits) => (input) => edits.reduce((value, edit) => edit(value), input);

const STORE_C4 = appendText(STORE_SCHEDULE_BLOCK)(STORE_JS_C3);

const STORE_C8 = patch(
  replace(
    "const DB_NAME = 'aurora-notes';",
    "import { normalizeTags } from './tags.js';\n\nconst DB_NAME = 'aurora-notes';",
  ),
  replace(
    '  const record = { ...note, updatedAt: Date.now() };',
    '  const record = { ...note, tags: normalizeTags(note.tags), updatedAt: Date.now() };',
  ),
)(STORE_C4);

const STORE_C10 = patch(
  replace('const DB_VERSION = 1;', 'const DB_VERSION = 2;'),
  replace(
    `    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('notes')) {
        const store = db.createObjectStore('notes', { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt');
      }
    };`,
    `    request.onupgradeneeded = (event) => {
      const db = request.result;
      const store = event.oldVersion < 1
        ? db.createObjectStore('notes', { keyPath: 'id' })
        : request.transaction.objectStore('notes');
      if (!store.indexNames.contains('updatedAt')) {
        store.createIndex('updatedAt', 'updatedAt');
      }
      if (event.oldVersion < 2) {
        store.openCursor().onsuccess = (cursorEvent) => {
          const cursor = cursorEvent.target.result;
          if (!cursor) return;
          const value = cursor.value;
          if (!Array.isArray(value.tags)) {
            value.tags = [];
            cursor.update(value);
          }
          cursor.continue();
        };
      }
    };`,
  ),
)(STORE_C8);

const STORE_C11 = patch(
  replace('const SAVE_DELAY = 400;', 'const SAVE_DELAY = 600;'),
  replace(
    '  const record = { ...note, updatedAt: Date.now() };',
    '  const record = { ...note, dirty: false, updatedAt: Date.now() };',
  ),
  replace(
    `export function scheduleSave(note, onDone) {
  pendingNote = note;
  pendingDone = onDone;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    flushPending().catch(() => {});
  }, SAVE_DELAY);
}

export async function flushPending() {
  if (!pendingNote) return null;
  const note = pendingNote;
  const done = pendingDone;
  pendingNote = null;
  pendingDone = null;
  clearTimeout(saveTimer);
  try {
    const saved = await saveNote(note);
    if (done) done(true);
    return saved;
  } catch (error) {
    if (done) done(false, error);
    throw error;
  }
}`,
    `let flushing = null;

export function scheduleSave(note, onDone) {
  if (!note.dirty) {
    if (onDone) onDone(true);
    return;
  }
  pendingNote = note;
  pendingDone = onDone;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    flushPending().catch(() => {});
  }, SAVE_DELAY);
}

export async function flushPending() {
  if (!pendingNote) return null;
  if (flushing) return flushing;
  const note = pendingNote;
  const done = pendingDone;
  pendingNote = null;
  pendingDone = null;
  clearTimeout(saveTimer);
  flushing = saveNote(note)
    .then((saved) => {
      if (done) done(true);
      return saved;
    })
    .catch((error) => {
      if (done) done(false, error);
      throw error;
    })
    .finally(() => {
      flushing = null;
    });
  return flushing;
}`,
  ),
)(STORE_C4);

const STORE_C_M2 = rs`import { normalizeTags } from './tags.js';

const DB_NAME = 'aurora-notes';
const DB_VERSION = 2;
const SAVE_DELAY = 600;

let dbPromise = null;
let pendingNote = null;
let pendingDone = null;
let saveTimer = null;
let flushing = null;

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = request.result;
      const store = event.oldVersion < 1
        ? db.createObjectStore('notes', { keyPath: 'id' })
        : request.transaction.objectStore('notes');
      if (!store.indexNames.contains('updatedAt')) {
        store.createIndex('updatedAt', 'updatedAt');
      }
      if (event.oldVersion < 2) {
        store.openCursor().onsuccess = (cursorEvent) => {
          const cursor = cursorEvent.target.result;
          if (!cursor) return;
          const value = cursor.value;
          if (!Array.isArray(value.tags)) {
            value.tags = [];
            cursor.update(value);
          }
          cursor.continue();
        };
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return dbPromise;
}

export async function listNotes() {
  const db = await openDB();
  const notes = await new Promise((resolve, reject) => {
    const request = db.transaction('notes', 'readonly').objectStore('notes').getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
  return notes.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveNote(note) {
  const db = await openDB();
  const record = { ...note, tags: normalizeTags(note.tags), dirty: false, updatedAt: Date.now() };
  await new Promise((resolve, reject) => {
    const request = db.transaction('notes', 'readwrite').objectStore('notes').put(record);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return record;
}

export async function deleteNote(id) {
  const db = await openDB();
  await new Promise((resolve, reject) => {
    const request = db.transaction('notes', 'readwrite').objectStore('notes').delete(id);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

export function scheduleSave(note, onDone) {
  if (!note.dirty) {
    if (onDone) onDone(true);
    return;
  }
  pendingNote = note;
  pendingDone = onDone;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    flushPending().catch(() => {});
  }, SAVE_DELAY);
}

export async function flushPending() {
  if (!pendingNote) return null;
  if (flushing) return flushing;
  const note = pendingNote;
  const done = pendingDone;
  pendingNote = null;
  pendingDone = null;
  clearTimeout(saveTimer);
  flushing = saveNote(note)
    .then((saved) => {
      if (done) done(true);
      return saved;
    })
    .catch((error) => {
      if (done) done(false, error);
      throw error;
    })
    .finally(() => {
      flushing = null;
    });
  return flushing;
}

export function hasPendingChanges() {
  return pendingNote !== null;
}
`;

const MAIN_C4 = patch(
  replace(
    "import { listNotes, saveNote } from './store.js';",
    "import { listNotes, saveNote, scheduleSave, flushPending } from './store.js';",
  ),
  replace(
    `async function updateNote(id, patch) {
  const index = state.notes.findIndex((item) => item.id === id);
  if (index === -1) return;
  const updated = { ...state.notes[index], ...patch, updatedAt: Date.now() };
  state.notes[index] = updated;
  sidebar.setNotes(state.notes, state.activeId);
  await saveNote(updated);
}`,
    `function updateNote(id, patch) {
  const index = state.notes.findIndex((item) => item.id === id);
  if (index === -1) return;
  const updated = { ...state.notes[index], ...patch, dirty: true, updatedAt: Date.now() };
  state.notes[index] = updated;
  sidebar.setNotes(state.notes, state.activeId);
  editor.setStatus('保存中…', 'saving');
  scheduleSave(updated, (ok, error) => {
    if (ok) {
      editor.setStatus('已保存', 'saved');
    } else {
      editor.setStatus('保存失败', 'error');
      console.error('自动保存失败', error);
    }
  });
}`,
  ),
  replace(
    'boot().catch((error) => {',
    `window.addEventListener('pagehide', () => {
  flushPending().catch(() => {});
});

boot().catch((error) => {`,
  ),
)(MAIN_C3);

const SIDEBAR_JS_C7 = patch(
  replace(
    "import { searchNotes } from '../search.js';",
    "import { searchNotes, highlightSegments } from '../search.js';",
  ),
  replace(
    '  function excerpt(text) {',
    `  function paintHighlight(target, text) {
    target.replaceChildren(...highlightSegments(text, query).map((segment) => {
      if (!segment.match) return document.createTextNode(segment.text);
      const mark = document.createElement('mark');
      mark.className = 'search-hit';
      mark.textContent = segment.text;
      return mark;
    }));
  }

  function excerpt(text) {`,
  ),
  replace(
    "      button.querySelector('strong').textContent = note.title || '无标题笔记';",
    "      paintHighlight(button.querySelector('strong'), note.title || '无标题笔记');",
  ),
  replace(
    "      button.querySelector('span').textContent = excerpt(note.body);",
    "      paintHighlight(button.querySelector('span'), excerpt(note.body));",
  ),
)(SIDEBAR_JS_C5);

const MAIN_C12 = patch(
  replace(
    "import './styles/sidebar.css';",
    "import './styles/sidebar.css';\nimport { applyTheme } from './theme.js';",
  ),
  replace(
    "const app = document.querySelector('#app');",
    "applyTheme('aurora');\n\nconst app = document.querySelector('#app');",
  ),
)(MAIN_C8);

const MAIN_C14 = patch(
  replace(
    "import { normalizeTags } from './tags.js';",
    "import { normalizeTags } from './tags.js';\nimport { exportNote, exportAll } from './transfer.js';",
  ),
  replace(
    '  mountTagBar();\n  openNote(state.activeId);',
    '  mountTagBar();\n  mountTools();\n  openNote(state.activeId);',
  ),
  replace(
    'function openNote(id) {',
    `function mountTools() {
  const tools = document.createElement('div');
  tools.className = 'sidebar-tools';
  tools.innerHTML = [
    '<button type="button" data-export-note>导出 .md</button>',
    '<button type="button" data-export-all>导出全部</button>',
  ].join('');
  sidebar.root.append(tools);
  tools.querySelector('[data-export-note]').addEventListener('click', () => {
    const note = activeNote();
    if (note) exportNote(note);
  });
  tools.querySelector('[data-export-all]').addEventListener('click', () => {
    exportAll(state.notes);
  });
}

function openNote(id) {`,
  ),
)(MAIN_C12);

const MAIN_C15 = patch(
  replace(
    "import { exportNote, exportAll } from './transfer.js';",
    "import { exportNote, exportAll, readFiles, importNotes } from './transfer.js';",
  ),
  replace(
    `  tools.innerHTML = [
    '<button type="button" data-export-note>导出 .md</button>',
    '<button type="button" data-export-all>导出全部</button>',
  ].join('');`,
    `  tools.innerHTML = [
    '<button type="button" data-export-note>导出 .md</button>',
    '<button type="button" data-export-all>导出全部</button>',
    '<button type="button" data-import>导入</button>',
  ].join('');`,
  ),
  replace(
    `  tools.querySelector('[data-export-all]').addEventListener('click', () => {
    exportAll(state.notes);
  });
}`,
    `  tools.querySelector('[data-export-all]').addEventListener('click', () => {
    exportAll(state.notes);
  });
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.multiple = true;
  fileInput.accept = '.md,.json,text/markdown,application/json';
  fileInput.hidden = true;
  tools.append(fileInput);
  tools.querySelector('[data-import]').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const imported = await readFiles(fileInput.files);
    const prepared = importNotes(imported, state.notes);
    for (const note of prepared) {
      await saveNote(note);
    }
    state.notes = [...prepared, ...state.notes];
    refreshChrome();
    fileInput.value = '';
  });
}`,
  ),
)(MAIN_C14);

// ---------------------------------------------------------------------------
// 文档、说明与实验分支
// ---------------------------------------------------------------------------

const ARCHITECTURE_DOC = rs`# 极光笔记：架构说明

## 一句话

极光笔记是纯前端的本地笔记应用：没有账号、没有同步服务，所有数据都在浏览器的 IndexedDB 里。

## 模块边界

    main.js
      ├─ components/sidebar.js    笔记列表与选择
      ├─ components/editor.js     标题 / 正文 / 预览
      ├─ components/tagBar.js     标签筛选与当前笔记的标签编辑
      ├─ search.js                查询打分与命中片段
      ├─ tags.js                  标签归一化、配色与统计
      ├─ transfer.js              导入 / 导出
      └─ store.js                 IndexedDB 持久化

组件不直接读写 IndexedDB。main.js 持有唯一的内存状态，组件通过回调上报意图，写操作统一走 store.js。

## 数据流

1. 启动时 listNotes() 读出全部笔记，按 updatedAt 倒序。
2. 当前笔记由 activeId 决定，editor 接收整篇笔记，不持有数据库引用。
3. 编辑触发 updateNote()：先更新内存状态，再通过 scheduleSave() 进入 600ms 防抖队列。
4. flushPending() 做单飞检查，写入成功后回调状态栏。
5. 标签筛选只改变 sidebar 接收的笔记子集，不修改底层数据。

## IndexedDB Schema

数据库名：aurora-notes

v1：
- notes (keyPath: id)
- index: updatedAt

v2：
- notes 增加 tags: string[]
- 迁移时给旧数据补 tags: []
- 保留 updatedAt 索引

## 搜索与标签

搜索是纯函数：输入笔记数组与查询，输出排序后的数组。标题命中权重更高，正文按出现次数累计；高亮由 highlightSegments() 返回片段，DOM 层负责组装。

标签在写入前统一 normalizeTags()：转小写、空格转连字符、去重、最多 8 个。颜色由标签名的稳定哈希决定，刷新不会变化。

## 已知边界

- 单设备单浏览器，跨设备同步不在当前范围。
- 没有富文本，Markdown 子集是有意为之。
- 导入不做合并策略提示，冲突时生成副本。
`;

const ROADMAP_DOC = rs`# 路线图

## 近期

- 编辑器内快捷指令（插入日期、清单）
- 笔记软删除与回收站
- 导出为带目录的 Markdown 合集

## 中期

- 标签层级（用路径表达，如 field/astro）
- 本地全文索引，支持附件 OCR
- 可选的端到端加密同步

## 实验

- 标签关系图视图（见 experiments/graph-view.html）
- 把 store 抽成适配层，尝试 SQLite WASM
`;

const GRAPH_HTML = rs`<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>极光笔记 · 标签关系图实验</title>
  <style>
    html, body { height: 100%; margin: 0; background: #070b14; color: #eaf2ff; }
    body { display: grid; place-items: center; font-family: system-ui, sans-serif; }
    canvas { width: min(92vw, 900px); height: min(84vh, 760px); }
    p { position: fixed; left: 24px; bottom: 20px; margin: 0; color: #93a7bf; font-size: 12px; }
  </style>
</head>
<body>
  <canvas id="graph"></canvas>
  <p>实验性标签关系图 · 点击节点高亮相邻边</p>
  <script type="module" src="../src/experiments/graph.js"></script>
</body>
</html>
`;

const GRAPH_JS = rs`const canvas = document.querySelector('#graph');
const context = canvas.getContext('2d');

const tags = ['astro', 'aurora', 'journal', 'photo', 'travel', 'study'];
const notes = [
  { title: '极光观察笔记', tags: ['astro', 'aurora'] },
  { title: '三月观测计划', tags: ['astro', 'journal'] },
  { title: '相机参数', tags: ['photo', 'aurora'] },
  { title: '冰岛行前清单', tags: ['travel', 'photo'] },
  { title: '论文摘要', tags: ['study', 'astro'] },
  { title: '每日记录', tags: ['journal'] },
];

const width = 900;
const height = 760;
const ratio = window.devicePixelRatio || 1;
canvas.width = width * ratio;
canvas.height = height * ratio;
context.scale(ratio, ratio);

const center = { x: width / 2, y: height / 2 };
const tagNodes = tags.map((tag, index) => {
  const angle = (index / tags.length) * Math.PI * 2 - Math.PI / 2;
  return { label: tag, x: center.x + Math.cos(angle) * 180, y: center.y + Math.sin(angle) * 180, kind: 'tag' };
});

const noteNodes = notes.map((note, index) => {
  const angle = (index / notes.length) * Math.PI * 2 - Math.PI / 2 + 0.24;
  return { label: note.title, x: center.x + Math.cos(angle) * 320, y: center.y + Math.sin(angle) * 320, kind: 'note', tags: note.tags };
});

const edges = [];
for (const note of noteNodes) {
  for (const tag of note.tags) {
    const target = tagNodes.find((node) => node.label === tag);
    if (target) edges.push({ from: note, to: target });
  }
}

let selected = null;

function draw() {
  context.clearRect(0, 0, width, height);
  context.fillStyle = '#070b14';
  context.fillRect(0, 0, width, height);

  for (const edge of edges) {
    const active = !selected || selected === edge.from || selected === edge.to;
    context.beginPath();
    context.moveTo(edge.from.x, edge.from.y);
    context.lineTo(edge.to.x, edge.to.y);
    context.strokeStyle = active ? 'rgba(94, 234, 212, 0.28)' : 'rgba(147, 167, 191, 0.08)';
    context.lineWidth = active ? 1.2 : 0.8;
    context.stroke();
  }

  for (const node of [...noteNodes, ...tagNodes]) {
    const active = !selected || selected === node || (selected.kind === 'note' && selected.tags.includes(node.label));
    const radius = node.kind === 'tag' ? 7 : 4.5;
    context.beginPath();
    context.arc(node.x, node.y, radius, 0, Math.PI * 2);
    context.fillStyle = node.kind === 'tag'
      ? (active ? '#5eead4' : 'rgba(94, 234, 212, 0.28)')
      : (active ? '#eaf2ff' : 'rgba(234, 242, 255, 0.3)');
    context.fill();
    context.font = node.kind === 'tag' ? '12px system-ui' : '11px system-ui';
    context.fillStyle = active ? 'rgba(234, 242, 255, 0.9)' : 'rgba(147, 167, 191, 0.5)';
    context.textAlign = 'center';
    context.fillText(node.label, node.x, node.y - 14);
  }
}

canvas.addEventListener('click', (event) => {
  const rect = canvas.getBoundingClientRect();
  const x = ((event.clientX - rect.left) / rect.width) * width;
  const y = ((event.clientY - rect.top) / rect.height) * height;
  const hit = [...noteNodes, ...tagNodes].find((node) => Math.hypot(node.x - x, node.y - y) < 18);
  selected = selected === hit ? null : hit;
  draw();
});

draw();
`;

const README_C1 = rs`# 极光笔记

本地优先的 Markdown 笔记应用。当前处于早期开发阶段。

## 开发

    npm install
    npm run dev

## 计划

- 实时 Markdown 预览
- IndexedDB 存储
- 搜索、标签、导出
`;

const README_C18 = rs`# 极光笔记

一个本地优先的 Markdown 笔记应用。没有账号，没有云同步，数据只存在你自己的浏览器里。

## 为什么做这个

大多数笔记应用要求登录、联网、信任第三方服务器。极光笔记想证明：一个专注写作的编辑器，可以完全离线、数据自持，同时保留搜索、标签、导入导出这些必要能力。

## 运行

需要 Node.js 18+。

    npm install
    npm run dev

然后打开终端提示的本地地址。

构建生产版本：

    npm run build

## 数据与隐私

- 所有笔记保存在浏览器的 IndexedDB（数据库名 aurora-notes）。
- 没有网络请求，没有统计脚本，没有账号系统。
- 清除浏览器站点数据会删除笔记，请定期导出备份。

## 快捷键

| 快捷键 | 操作 |
| --- | --- |
| Ctrl/Cmd + K | 聚焦搜索 |
| Esc | 清空搜索并退出 |
| Ctrl/Cmd + S | 立即保存（自动保存已在后台运行） |

## 搜索与标签

搜索会同时匹配标题和正文，标题命中权重更高，命中词会高亮。标签支持多选、筛选和稳定配色，同一标签在不同设备上颜色一致。

## 导入导出

- 导出当前笔记：下载为 .md 文件。
- 导出全部：下载带版本号的 JSON 备份。
- 导入：支持 .md 和备份 JSON。同 id 的笔记不会被覆盖，会生成导入副本。

## 目录结构

    src/
      components/   编辑器、侧栏、标签栏
      styles/       基础、编辑器、侧栏、搜索、标签样式
      main.js       应用装配与状态
      store.js      IndexedDB 持久化
      search.js     搜索评分与高亮
      tags.js       标签归一化与配色
      transfer.js   导入导出

## 测试

    npm test

## 版本

0.2.0
`;

const CHANGELOG = rs`# 更新日志

## 0.2.0

- 极光深色主题，重做侧栏与编辑器布局
- 标签筛选、稳定配色与 v1 → v2 数据迁移
- 单篇 Markdown 导出、JSON 备份与导入
- 自动保存加入脏检查与单飞锁

## 0.1.0

- 首个可用版本：Markdown 编辑与预览、IndexedDB 存储、搜索
`;

const PACKAGE_JSON_C1 = rs`{
  "name": "aurora-notes",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "description": "本地优先的 Markdown 笔记应用",
  "scripts": {
    "dev": "vite",
    "build": "vite build",
    "test": "node --test"
  },
  "devDependencies": {
    "vite": "^6.0.0"
  }
}
`;

const PACKAGE_JSON_C18 = PACKAGE_JSON_C1
  .replace('"version": "0.1.0"', '"version": "0.2.0"')
  .replace('"description": "本地优先的 Markdown 笔记应用"', '"description": "本地优先、离线可用的 Markdown 笔记应用"');

const INDEX_HTML = rs`<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="theme-color" content="#060a12" />
  <title>极光笔记 · Aurora Notes</title>
</head>
<body>
  <div id="app"></div>
  <script type="module" src="/src/main.js"></script>
</body>
</html>
`;

// ---------------------------------------------------------------------------
// 对话元数据
// ---------------------------------------------------------------------------

const SESSION_DEFS = [
  {
    id: 'scaffold',
    title: '从零搭起极光笔记',
    summary: '在空目录里用原生 JS 与 Vite 建立最小可用的 Markdown 笔记应用。',
    turns: [
      {
        label: 'scaffold',
        prompt: '我想做一个本地优先的 Markdown 笔记应用，叫极光笔记。先用原生 JS 搭个能跑起来的骨架，不要框架。',
        response: '先立一个最小骨架：Vite 只当开发服务器，界面是原生 DOM。左侧笔记列表、右侧标题和正文编辑区，数据先放内存。样式做了浅色纸感，后面再谈持久化。',
        summary: '初始化项目结构、编辑器组件和基础样式。',
      },
      {
        label: 'preview',
        prompt: '编辑器要有实时预览：左边写 Markdown，右边看渲染结果，标题、列表和粗体先支持起来。',
        response: '把编辑区拆成左右两栏，markdown.js 负责渲染标题、列表、粗体与行内代码。预览随输入更新，并补了窄屏下的上下布局。',
        summary: '新增 Markdown 渲染器与双栏实时预览。',
      },
    ],
  },
  {
    id: 'persistence',
    title: '把笔记放进 IndexedDB',
    summary: '移除内存存储，接入 IndexedDB 与自动保存。',
    turns: [
      {
        label: 'store',
        prompt: '笔记现在只存在内存里，刷新就没了。换成 IndexedDB，离线也必须能用。',
        response: '用 IndexedDB 建了 notes store，封装 openDB、listNotes、saveNote、deleteNote。启动时按 updatedAt 载入列表，新建和切换笔记都会落库，没有引入任何数据库依赖。',
        summary: '笔记数据迁移到 IndexedDB。',
      },
      {
        label: 'autosave',
        prompt: '每次按键都写库有点浪费。输入停下再自动保存，保存状态也显示出来。',
        response: '新增 400ms 防抖的 scheduleSave 与 flushPending，编辑器底部会显示“保存中/已保存”。关闭页面前再尝试 flush 一次，避免丢最后一笔。',
        summary: '加入自动保存、状态提示与卸载前 flush。',
      },
    ],
  },
  {
    id: 'search',
    title: '搜索分支',
    summary: '在 feature/search 分支上完成搜索、快捷键和命中高亮。',
    turns: [
      {
        label: 'search-core',
        prompt: '拉一个搜索分支。侧栏顶部加搜索框，标题和正文都能搜，结果按匹配度排。',
        response: '新建 feature/search 分支。search.js 做分词与打分：标题命中权重更高，正文按出现次数累计；侧栏接上搜索框，输入即过滤。',
        summary: '新增搜索评分、搜索框与侧栏过滤。',
      },
      {
        label: 'search-shortcut',
        actor: 'human',
        prompt: '快捷键这块我自己来吧：Cmd/Ctrl+K 聚焦搜索，Esc 退出。',
        response: '（小林手动提交）快捷键监听加在 searchBox 里，Esc 会清空查询并退出输入框。顺便把 ⌘K 提示补上了。',
        summary: '手动补上搜索快捷键。',
      },
      {
        label: 'search-highlight',
        prompt: '搜索结果里把命中的词高亮，别用 innerHTML 拼坏了。再补一个搜索的单元测试。',
        response: '高亮改成 highlightSegments 返回片段，由 DOM 节点组装，不走 innerHTML。补了 tests/search.test.js，覆盖大小写、空查询和多次命中。',
        summary: '搜索命中高亮与单元测试。',
      },
    ],
  },
  {
    id: 'tags',
    title: '标签分支',
    summary: '在 feature/tags 分支上加入多标签筛选、稳定配色与 v1 → v2 数据迁移。',
    turns: [
      {
        label: 'tags-core',
        prompt: '从 main 拉一个标签分支。笔记支持多个标签，侧栏按标签筛选，标签存在 IndexedDB 里。',
        response: 'feature/tags 分支已建好。tags.js 负责去重、归一化和统计；tagBar 展示筛选与当前笔记的标签编辑；store 的 note 结构加了 tags 字段。',
        summary: '标签数据模型、标签栏与筛选。',
      },
      {
        label: 'tags-colors',
        prompt: '标签颜色别太刺眼，同一个标签每次刷新都要一样。',
        response: '改成标签名的稳定哈希映射到低饱和色板，标签 chip 只保留细边框与浅底，对比度保持在 4.5:1 以上。',
        summary: '标签稳定配色与低饱和视觉。',
      },
      {
        label: 'tags-migrate',
        prompt: 'store 结构变了，老数据不能丢。加一个 v1→v2 的迁移。',
        response: 'DB_VERSION 升到 2，在 upgrade 里给旧笔记补 tags: []，同时校验 updatedAt 索引。补了迁移和去重的测试。',
        summary: 'IndexedDB v1 → v2 迁移。',
      },
    ],
  },
  {
    id: 'merge-search',
    title: '合入搜索分支',
    summary: '把 feature/search 合回 main，保留合并节点。',
    turns: [
      {
        label: 'merge-search',
        actor: 'human',
        prompt: '搜索分支差不多了，合回 main，用 --no-ff 留一个合并节点。',
        response: '（小林手动合并）feature/search 已合入 main，没有冲突。搜索、快捷键与高亮都保留，合并节点留下了分支拓扑。',
        summary: '合并 feature/search。',
      },
    ],
  },
  {
    id: 'throttle',
    title: '自动保存节流',
    summary: '修复自动保存重复触发的问题。',
    turns: [
      {
        label: 'autosave-throttle',
        prompt: '自动保存偶尔连续触发好几次，查一下，加节流和脏检查。',
        response: '问题在于 flush 之后没有清掉 pending 标记。现在 scheduleSave 只接受 dirty 的笔记，flushPending 加了单飞锁，保存延迟也合并成 600ms。',
        summary: '自动保存加入单飞锁与脏检查。',
      },
    ],
  },
  {
    id: 'merge-tags',
    title: '合入标签并解决冲突',
    summary: '把 feature/tags 合入 main，解决 store.js 冲突。',
    turns: [
      {
        label: 'merge-tags',
        prompt: '把标签分支也合进来。store.js 有冲突的话，迁移和节流逻辑都要保留。',
        response: '合并时 store.js 的 saveNote 冲突了。我保留了标签归一化，也保留了 dirty 检查；DB_VERSION 2 的迁移完整保留。跑过测试后提交了合并节点。',
        summary: '解决合并冲突并保留迁移与节流逻辑。',
      },
    ],
  },
  {
    id: 'theme',
    title: '极光视觉',
    summary: '把浅色后台风重做成深色极光玻璃质感，并收紧间距。',
    turns: [
      {
        label: 'theme',
        prompt: '视觉太像后台管理系统了。想要极光玻璃的感觉，背景深一点，但正文必须清晰，别为了好看牺牲可读性。',
        response: '重做主题：深蓝黑底、极光渐变光斑、半透明面板。正文换成高对比暖白，编辑行宽限制在 68ch；所有动画都尊重 prefers-reduced-motion。',
        summary: '深色极光主题与可读性调整。',
      },
      {
        label: 'polish',
        prompt: '侧栏和按钮的间距再收一点，现在有点散。标签 chip 可以更小。',
        response: '收紧了侧栏节奏与控件高度，新建按钮移到列表上方；标签 chip 改为更紧凑的尺寸，整体密度更像写作工具而不是后台。',
        summary: '收紧密度与控件尺寸。',
      },
    ],
  },
  {
    id: 'transfer',
    title: '导出与导入',
    summary: '支持单篇 Markdown 导出、JSON 备份与重新导入。',
    turns: [
      {
        label: 'export',
        prompt: '加导出功能：当前笔记导出成 .md，再提供“导出全部”的 JSON 备份。',
        response: '新增 transfer.js：单篇用 Blob 下载 .md，全部导出成带版本号的 JSON 备份。文件名做了去重和日期后缀。',
        summary: '单篇导出与全量备份。',
      },
      {
        label: 'import',
        prompt: '还要能导入回来。支持 Markdown 和之前的 JSON 备份，导入时不要覆盖同 id 的笔记。',
        response: '导入支持 .md 与 backup.json：Markdown 从一级标题推导标题；JSON 保留原 id，冲突时生成副本。补了 transfer 的测试。',
        summary: 'Markdown / JSON 导入与冲突副本。',
      },
    ],
  },
  {
    id: 'experiment',
    title: '实验分支：架构与图视图',
    summary: '在 experiment/graph 分支写架构文档和标签关系图原型。',
    turns: [
      {
        label: 'experiment-docs',
        prompt: '在实验分支写一份架构说明，把 store、editor、search、tags 的边界讲清楚，方便以后接手。',
        response: '新建 experiment/graph 分支。architecture.md 画了模块图和数据流，重点解释 IndexedDB schema 与 UI 状态的分层，以及搜索和标签如何各走各的索引。',
        summary: '架构文档与路线图。',
      },
      {
        label: 'experiment-graph',
        prompt: '再做个极小的图视图原型，把笔记之间的标签关系画出来，只求能看，不进主分支。',
        response: 'experiments/graph-view.html 配 graph.js，用 canvas 画标签-笔记二分图，径向布局，点节点会高亮相邻边。还没接入主应用。',
        summary: '标签关系图 canvas 原型。',
      },
    ],
  },
  {
    id: 'release',
    title: 'README 与 0.2.0',
    summary: '整理对外文档、更新版本并打标签。',
    turns: [
      {
        label: 'release',
        prompt: '写一版正式的 README，说明怎么跑、数据存哪、快捷键和导出导入，顺便把版本号升到 0.2.0。',
        response: 'README 重写为“为什么做 / 怎么跑 / 数据与隐私 / 快捷键 / 导出导入”五部分，明确数据只在本地。package.json 升到 0.2.0，补了 CHANGELOG，打了 v0.2.0 标签。',
        summary: 'README、CHANGELOG 与 0.2.0 版本。',
      },
    ],
  },
];

// ---------------------------------------------------------------------------
// 提交序列
// ---------------------------------------------------------------------------

const STEPS = [
  {
    label: 'scaffold',
    branch: 'main',
    at: '2026-11-18T09:02:00+08:00',
    actor: 'ai',
    message: 'feat: 初始化极光笔记骨架与编辑器',
    files: {
      '.gitignore': 'node_modules/\n.sessiongit/\ndist/\n.DS_Store\n',
      'README.md': README_C1,
      'package.json': PACKAGE_JSON_C1,
      'index.html': INDEX_HTML,
      'src/main.js': MAIN_C1,
      'src/components/editor.js': EDITOR_JS_C1,
      'src/styles/base.css': BASE_CSS_C1,
      'src/styles/editor.css': EDITOR_CSS_C1,
    },
  },
  {
    label: 'preview',
    branch: 'main',
    at: '2026-11-18T09:31:00+08:00',
    actor: 'ai',
    message: 'feat: 加入 Markdown 实时预览',
    files: {
      'src/markdown.js': MARKDOWN_JS_C2,
      'src/components/editor.js': EDITOR_JS_C2,
      'src/styles/editor.css': EDITOR_CSS_C2,
    },
  },
  {
    label: 'store',
    branch: 'main',
    at: '2026-11-18T10:18:00+08:00',
    actor: 'ai',
    message: 'feat: 使用 IndexedDB 持久化笔记',
    files: {
      'src/store.js': STORE_JS_C3,
      'src/components/sidebar.js': SIDEBAR_JS_C3,
      'src/styles/sidebar.css': SIDEBAR_CSS_C3,
      'src/main.js': MAIN_C3,
    },
  },
  {
    label: 'autosave',
    branch: 'main',
    at: '2026-11-18T10:56:00+08:00',
    actor: 'ai',
    message: 'feat: 自动保存与保存状态',
    files: {
      'src/store.js': STORE_C4,
      'src/main.js': MAIN_C4,
    },
    tags: ['v0.1.0'],
  },
  {
    label: 'search-core',
    branch: 'feature/search',
    from: 'autosave',
    at: '2026-11-18T11:10:00+08:00',
    actor: 'ai',
    message: 'feat(search): 标题与正文搜索',
    files: {
      'src/search.js': SEARCH_JS_C5,
      'src/components/searchBox.js': SEARCHBOX_JS_C5,
      'src/components/sidebar.js': SIDEBAR_JS_C5,
      'src/styles/search.css': SEARCH_CSS_C5,
    },
  },
  {
    label: 'search-shortcut',
    branch: 'feature/search',
    at: '2026-11-18T11:22:00+08:00',
    actor: 'human',
    message: 'feat(search): 支持 Cmd/Ctrl+K 聚焦',
    files: {
      'src/components/searchBox.js': SEARCHBOX_JS_C6,
    },
  },
  {
    label: 'search-highlight',
    branch: 'feature/search',
    at: '2026-11-18T11:41:00+08:00',
    actor: 'ai',
    message: 'feat(search): 命中高亮与测试',
    files: {
      'src/search.js': appendText(SEARCH_JS_C7_ADD)(SEARCH_JS_C5),
      'src/components/sidebar.js': SIDEBAR_JS_C7,
      'src/styles/search.css': appendText(SEARCH_CSS_C7_ADD)(SEARCH_CSS_C5),
      'tests/search.test.js': TESTS_SEARCH_C7,
    },
  },
  {
    label: 'tags-core',
    branch: 'feature/tags',
    from: 'autosave',
    at: '2026-11-18T11:19:00+08:00',
    actor: 'ai',
    message: 'feat(tags): 多标签筛选与标签编辑',
    files: {
      'src/tags.js': TAGS_JS_C8,
      'src/components/tagChip.js': TAGCHIP_JS_C8,
      'src/components/tagBar.js': TAGBAR_JS_C8,
      'src/styles/tags.css': TAGS_CSS_C8,
      'src/store.js': STORE_C8,
      'src/main.js': MAIN_C8,
    },
  },
  {
    label: 'tags-colors',
    branch: 'feature/tags',
    at: '2026-11-18T11:33:00+08:00',
    actor: 'ai',
    message: 'feat(tags): 稳定低饱和配色',
    files: {
      'src/tags.js': TAGS_JS_C9,
    },
  },
  {
    label: 'tags-migrate',
    branch: 'feature/tags',
    at: '2026-11-18T11:52:00+08:00',
    actor: 'ai',
    message: 'feat(tags): IndexedDB v1 到 v2 迁移',
    files: {
      'src/store.js': STORE_C10,
      'tests/store.test.js': TESTS_STORE_C10,
    },
  },
  {
    label: 'merge-search',
    branch: 'main',
    type: 'merge',
    at: '2026-11-18T12:04:00+08:00',
    actor: 'human',
    sourceBranch: 'feature/search',
    message: 'merge: 合入搜索分支 feature/search',
    files: {},
  },
  {
    label: 'autosave-throttle',
    branch: 'main',
    at: '2026-11-18T12:21:00+08:00',
    actor: 'ai',
    message: 'fix(store): 自动保存单飞与脏检查',
    files: {
      'src/store.js': STORE_C11,
    },
  },
  {
    label: 'merge-tags',
    branch: 'main',
    type: 'merge',
    at: '2026-11-18T12:38:00+08:00',
    actor: 'ai',
    sourceBranch: 'feature/tags',
    expectConflict: true,
    message: 'merge: 合入标签分支并解决 store.js 冲突',
    files: {
      'src/store.js': STORE_C_M2,
    },
  },
  {
    label: 'theme',
    branch: 'main',
    at: '2026-11-18T14:05:00+08:00',
    actor: 'ai',
    message: 'feat(ui): 极光深色主题',
    files: {
      'src/styles/base.css': BASE_CSS_AURORA,
      'src/styles/sidebar.css': SIDEBAR_CSS_AURORA,
      'src/styles/editor.css': EDITOR_CSS_AURORA,
      'src/theme.js': THEME_JS,
      'src/main.js': MAIN_C12,
    },
  },
  {
    label: 'polish',
    branch: 'main',
    at: '2026-11-18T14:27:00+08:00',
    actor: 'ai',
    message: 'style: 收紧密度与标签尺寸',
    files: {
      'src/styles/sidebar.css': appendText(SIDEBAR_CSS_C13)(SIDEBAR_CSS_AURORA),
      'src/styles/editor.css': appendText(EDITOR_CSS_C13)(EDITOR_CSS_AURORA),
      'src/styles/tags.css': appendText(TAGS_CSS_C13)(TAGS_CSS_C8),
    },
  },
  {
    label: 'export',
    branch: 'main',
    at: '2026-11-18T15:10:00+08:00',
    actor: 'ai',
    message: 'feat(transfer): 导出 Markdown 与 JSON 备份',
    files: {
      'src/transfer.js': TRANSFER_JS_C14,
      'src/main.js': MAIN_C14,
    },
  },
  {
    label: 'import',
    branch: 'main',
    at: '2026-11-18T15:42:00+08:00',
    actor: 'ai',
    message: 'feat(transfer): 导入 Markdown 与备份',
    files: {
      'src/transfer.js': TRANSFER_JS_C15,
      'src/main.js': MAIN_C15,
      'tests/transfer.test.js': TESTS_TRANSFER_C15,
    },
  },
  {
    label: 'experiment-docs',
    branch: 'experiment/graph',
    from: 'import',
    at: '2026-11-18T16:08:00+08:00',
    actor: 'ai',
    message: 'docs: 架构说明与路线图',
    files: {
      'docs/architecture.md': ARCHITECTURE_DOC,
      'docs/roadmap.md': ROADMAP_DOC,
    },
  },
  {
    label: 'experiment-graph',
    branch: 'experiment/graph',
    at: '2026-11-18T16:31:00+08:00',
    actor: 'ai',
    message: 'experiment: 标签关系图原型',
    files: {
      'experiments/graph-view.html': GRAPH_HTML,
      'src/experiments/graph.js': GRAPH_JS,
    },
  },
  {
    label: 'release',
    branch: 'main',
    at: '2026-11-18T17:02:00+08:00',
    actor: 'ai',
    message: 'docs: README 重写并发布 0.2.0',
    files: {
      'README.md': README_C18,
      'CHANGELOG.md': CHANGELOG,
      'package.json': PACKAGE_JSON_C18,
    },
    tags: ['v0.2.0'],
  },
];

// ---------------------------------------------------------------------------
// 执行
// ---------------------------------------------------------------------------

const IDENTITIES = {
  ai: { name: 'Nova (AI)', email: 'nova@aurora.local' },
  human: { name: '小林', email: 'lin@aurora.local' },
};

const shas = new Map();

function identityEnv(actor, at) {
  const identity = IDENTITIES[actor] || IDENTITIES.ai;
  const date = new Date(at).toISOString();
  return {
    ...process.env,
    GIT_AUTHOR_NAME: identity.name,
    GIT_AUTHOR_EMAIL: identity.email,
    GIT_COMMITTER_NAME: identity.name,
    GIT_COMMITTER_EMAIL: identity.email,
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_DATE: date,
  };
}

async function git(args, { allowFail = false, actor = 'ai', at = null } = {}) {
  const options = {
    cwd: demoDir,
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
    encoding: 'utf8',
  };
  if (at) options.env = identityEnv(actor, at);
  try {
    const result = await execFileAsync('git', args, options);
    return { code: 0, stdout: result.stdout || '', stderr: result.stderr || '' };
  } catch (error) {
    if (allowFail) {
      return {
        code: typeof error.code === 'number' ? error.code : 1,
        stdout: error.stdout || '',
        stderr: error.stderr || '',
      };
    }
    throw new Error('git ' + args.join(' ') + ' 失败：' + (error.stderr || error.message));
  }
}

async function readIfExists(filePath) {
  try {
    return await fs.readFile(filePath, 'utf8');
  } catch {
    return null;
  }
}

async function writeFiles(files) {
  for (const [relative, value] of Object.entries(files || {})) {
    const target = path.join(demoDir, relative);
    await fs.mkdir(path.dirname(target), { recursive: true });
    if (value === null) {
      await fs.rm(target, { force: true });
      continue;
    }
    let content = value;
    if (typeof value === 'function') {
      const previous = await readIfExists(target);
      content = value(previous);
      if (typeof content !== 'string') {
        throw new Error('文件内容变换失败：' + relative);
      }
    }
    await fs.writeFile(target, content, 'utf8');
  }
}

async function ensureBranch(step) {
  const current = (await git(['branch', '--show-current'])).stdout.trim();
  if (current === step.branch) return;
  const exists = await git(['rev-parse', '--verify', '-q', 'refs/heads/' + step.branch], { allowFail: true });
  if (exists.code === 0) {
    await git(['checkout', step.branch]);
    return;
  }
  if (!step.from) {
    throw new Error('分支 ' + step.branch + ' 不存在，且没有 from 字段');
  }
  const base = shas.get(step.from);
  if (!base) {
    throw new Error('找不到分支基准提交：' + step.from);
  }
  await git(['checkout', '-b', step.branch, base]);
}

async function recordCommit(step, sha) {
  shas.set(step.label, sha);
  for (const tag of step.tags || []) {
    await git(['tag', '-f', tag, sha]);
  }
}

async function runStep(step) {
  await ensureBranch(step);

  if (step.type === 'merge') {
    const result = await git(
      ['merge', '--no-ff', '--no-edit', '-m', step.message, step.sourceBranch],
      { allowFail: true, actor: step.actor || 'ai', at: step.at },
    );
    let sha;
    if (result.code === 0) {
      sha = (await git(['rev-parse', 'HEAD'])).stdout.trim();
      if (step.expectConflict) {
        throw new Error('预期产生冲突，但 ' + step.label + ' 是干净合并');
      }
      console.log('  ✓ 合并 ' + step.sourceBranch + '（无冲突）');
    } else {
      const unmerged = (await git(['diff', '--name-only', '--diff-filter=U'])).stdout
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      if (!step.expectConflict || !unmerged.length) {
        throw new Error('合并 ' + step.label + ' 失败：' + (result.stderr || result.stdout));
      }
      console.log('  ⚔ 冲突文件：' + unmerged.join(', ') + ' → 写入解决后的版本');
      await writeFiles(step.files || {});
      await git(['add', '-A']);
      await git(['commit', '-m', step.message], { actor: step.actor || 'ai', at: step.at });
      sha = (await git(['rev-parse', 'HEAD'])).stdout.trim();
    }
    await recordCommit(step, sha);
    return;
  }

  await writeFiles(step.files);
  await git(['add', '-A']);
  await git(['commit', '-m', step.message], { actor: step.actor || 'ai', at: step.at });
  const sha = (await git(['rev-parse', 'HEAD'])).stdout.trim();
  await recordCommit(step, sha);
  console.log('  ✓ ' + step.label.padEnd(18) + ' ' + sha.slice(0, 7) + '  ' + step.message);
}

async function main() {
  console.log('');
  console.log('  正在生成演示仓库 demo-repo …');

  await fs.rm(demoDir, { recursive: true, force: true });
  await fs.mkdir(demoDir, { recursive: true });

  await git(['init', '-q', '-b', 'main', '.']);
  await git(['config', 'user.name', '小林']);
  await git(['config', 'user.email', 'lin@aurora.local']);
  await git(['config', 'core.autocrlf', 'false']);
  await git(['config', 'core.quotepath', 'false']);
  await git(['config', 'commit.gpgsign', 'false']);
  await git(['config', 'tag.gpgsign', 'false']);
  await git(['config', 'advice.detachedHead', 'false']);

  for (const step of STEPS) {
    await runStep(step);
  }

  await git(['checkout', 'main']);

  const usedLabels = new Set();
  const sessionsDocument = {
    version: 1,
    project: 'aurora-notes',
    human: { name: '小林' },
    ai: { name: 'Nova', model: 'DeepSeek-V3' },
    sessions: SESSION_DEFS.map((session) => ({
      id: session.id,
      title: session.title,
      summary: session.summary,
      turns: session.turns.map((turn, index) => {
        if (usedLabels.has(turn.label)) {
          throw new Error('对话轮次重复引用提交：' + turn.label);
        }
        usedLabels.add(turn.label);
        const commit = shas.get(turn.label);
        if (!commit) {
          throw new Error('对话轮次找不到提交：' + turn.label);
        }
        return {
          commit,
          order: index,
          actor: turn.actor || 'ai',
          prompt: turn.prompt,
          response: turn.response,
          summary: turn.summary || '',
        };
      }),
    })),
  };

  const sessionDir = path.join(demoDir, '.sessiongit');
  await fs.mkdir(sessionDir, { recursive: true });
  await fs.writeFile(
    path.join(sessionDir, 'sessions.json'),
    JSON.stringify(sessionsDocument, null, 2) + '\n',
    'utf8',
  );
  await fs.writeFile(
    path.join(sessionDir, 'README.md'),
    [
      '# 演示对话元数据',
      '',
      '这个目录由 `scripts/build-demo.mjs` 生成，用于把人类与 AI 的对话轮次映射到 git 提交。',
      'SessionGit 读取 `sessions.json`，不会把它纳入版本控制（见 .gitignore）。',
      '',
    ].join('\n'),
    'utf8',
  );

  const log = await git(['log', '--graph', '--oneline', '--all', '--decorate']);
  const status = await git(['status', '--porcelain']);
  const branchList = await git(['branch', '--list']);

  console.log('');
  console.log('  分支：');
  console.log(
    branchList.stdout
      .split('\n')
      .filter(Boolean)
      .map((line) => '    ' + line)
      .join('\n'),
  );
  console.log('');
  console.log(log.stdout.split('\n').map((line) => '  ' + line).join('\n'));
  console.log('');
  console.log('  提交数：' + (await git(['rev-list', '--all', '--count'])).stdout.trim());
  console.log('  会话数：' + SESSION_DEFS.length + '，对话轮次：' + usedLabels.size);
  console.log('  工作区：' + (status.stdout.trim() ? '不干净（请检查）' : '干净'));
  console.log('  对话文件：demo-repo/.sessiongit/sessions.json');
  console.log('');
  console.log('  下一步：npm start');
  console.log('');
}

main().catch((error) => {
  console.error('');
  console.error('  ✖ 生成演示仓库失败');
  console.error(error.stack || error.message);
  process.exit(1);
});



