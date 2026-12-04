import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const execFileAsync = promisify(execFile);
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
const MAX_FILES = 80;

const TOOL_DEFS = [
  {
    id: 'dsh',
    name: 'DSH / DeepSeek Harness',
    short: 'DSH',
    hints: [
      '%USERPROFILE%\\.dsh\\sessions\\<项目编码>\\session-*\\session.v*.jsonl.zstd',
      '选择项目对应的会话目录，或直接选择 .dsh\\sessions 根目录自动匹配。',
    ],
  },
  {
    id: 'claude',
    name: 'Claude Code',
    short: 'Claude Code',
    hints: [
      '%USERPROFILE%\\.claude\\projects\\<项目目录>\\*.jsonl',
      '通常按项目路径编码成目录名；选择包含该项目 .jsonl 的目录或文件。',
    ],
  },
  {
    id: 'codex',
    name: 'Codex CLI',
    short: 'Codex',
    hints: [
      '%USERPROFILE%\\.codex\\sessions\\...\\*.jsonl',
      '选择包含该项目会话的目录或单个 .jsonl 文件。',
    ],
  },
  {
    id: 'generic',
    name: '其他 / 已有 JSON',
    short: '其他',
    hints: [
      '可以是 .sessiongit\\sessions.json，或包含 role/content 的 .json/.jsonl 对话文件。',
      '也可以让 AI 帮你找到工具的会话日志，然后把完整路径粘贴到这里。',
    ],
  },
];

function toolById(id) {
  return TOOL_DEFS.find((tool) => tool.id === id) || TOOL_DEFS[TOOL_DEFS.length - 1];
}

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function truncate(text, length = 44) {
  const value = cleanText(text).replace(/\s+/g, ' ');
  return value.length > length ? `${value.slice(0, length)}…` : value;
}

function parseTime(value) {
  if (Number.isFinite(value)) {
    return value > 1e12 ? value : value * 1000;
  }
  if (typeof value === 'string' && value) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function extractContentText(content) {
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const block of content) {
    if (!block || typeof block !== 'object') continue;
    if (['text', 'input_text', 'output_text'].includes(block.type) && typeof block.text === 'string') {
      parts.push(block.text);
    }
  }
  return parts.join('\n').trim();
}

function isSystemishUserText(text) {
  const value = cleanText(text);
  if (!value) return true;
  return /^(<system-reminder>|<available_skills>|Time sampled while preparing|Current working directory:|A skill is a reusable)/i.test(value);
}

function isRealUserSource(source) {
  if (!source || typeof source !== 'object') return true;
  if (!source.kind) return true;
  return source.kind === 'user';
}

/* -------------------------------------------------------------------------- */
/* zstd frames                                                                */
/* -------------------------------------------------------------------------- */

function zstdFrameOffsets(buffer) {
  const offsets = [];
  let cursor = 0;
  while (cursor < buffer.length) {
    const found = buffer.indexOf(ZSTD_MAGIC, cursor);
    if (found < 0) break;
    offsets.push(found);
    cursor = found + 1;
  }
  return offsets;
}

function decompressZstdFrames(buffer) {
  if (typeof zlib.zstdDecompressSync !== 'function') {
    throw new Error('当前 Node.js 不支持 zstd。请使用 Node.js 24+ 或在桌面版中导入。');
  }
  const offsets = zstdFrameOffsets(buffer);
  if (!offsets.length) return buffer.toString('utf8');
  const chunks = [];
  for (let index = 0; index < offsets.length; index += 1) {
    const start = offsets[index];
    const end = index + 1 < offsets.length ? offsets[index + 1] : buffer.length;
    try {
      chunks.push(zlib.zstdDecompressSync(buffer.subarray(start, end)));
    } catch {
      // A magic byte sequence can occur inside compressed data; skip a bad
      // candidate instead of failing the whole session log.
    }
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function readDshText(filePath) {
  const buffer = await fsp.readFile(filePath);
  if (filePath.endsWith('.zstd')) return decompressZstdFrames(buffer);
  return buffer.toString('utf8');
}

async function readDshHeader(filePath) {
  try {
    const buffer = await fsp.readFile(filePath);
    if (!filePath.endsWith('.zstd')) {
      const first = buffer.toString('utf8').split(/\r?\n/, 1)[0];
      return first ? JSON.parse(first) : null;
    }
    const offsets = zstdFrameOffsets(buffer);
    if (!offsets.length) return null;
    const end = offsets.length > 1 ? offsets[1] : buffer.length;
    const text = zlib.zstdDecompressSync(buffer.subarray(0, end)).toString('utf8');
    return JSON.parse(text.split(/\r?\n/, 1)[0]);
  } catch {
    return null;
  }
}

/* -------------------------------------------------------------------------- */
/* candidate discovery                                                        */
/* -------------------------------------------------------------------------- */

async function exists(target) {
  try { await fsp.access(target); return true; } catch { return false; }
}

async function listFiles(root, extensions, { recursive = true, limit = MAX_FILES } = {}) {
  const results = [];
  async function walk(directory, depth) {
    if (results.length >= limit || depth > 6) return;
    let entries;
    try { entries = await fsp.readdir(directory, { withFileTypes: true }); }
    catch { return; }
    for (const entry of entries) {
      if (results.length >= limit) return;
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (recursive) await walk(full, depth + 1);
      } else if (extensions.some((extension) => entry.name.toLowerCase().endsWith(extension))) {
        results.push(full);
      }
    }
  }
  if (await exists(root)) await walk(root, 0);
  return results;
}

async function findDshSessionFiles(sourcePath, repoDir) {
  const root = sourcePath || path.join(os.homedir(), '.dsh', 'sessions');
  const stat = await fsp.stat(root).catch(() => null);
  if (!stat) return [];
  if (stat.isFile()) return [root];
  const files = await listFiles(root, ['.zstd', '.jsonl'], { recursive: true, limit: 160 });
  const selected = [];
  for (const file of files) {
    const header = await readDshHeader(file);
    if (!header) continue;
    if (repoDir && header.cwd && path.resolve(header.cwd) !== path.resolve(repoDir)) continue;
    selected.push(file);
  }
  return selected;
}

async function findJsonlFiles(sourcePath, extensions = ['.jsonl']) {
  const root = sourcePath;
  const stat = await fsp.stat(root).catch(() => null);
  if (!stat) return [];
  if (stat.isFile()) return extensions.some((extension) => root.toLowerCase().endsWith(extension)) ? [root] : [];
  return listFiles(root, extensions, { recursive: true, limit: MAX_FILES });
}

export async function dialogueHints(repoDir) {
  const home = os.homedir();
  const tools = [];
  const dshRoot = path.join(home, '.dsh', 'sessions');
  const dshCandidates = [];
  if (await exists(dshRoot)) {
    const projectDirs = await fsp.readdir(dshRoot, { withFileTypes: true }).catch(() => []);
    for (const entry of projectDirs.slice(0, 80)) {
      if (!entry.isDirectory()) continue;
      const directory = path.join(dshRoot, entry.name);
      const files = await listFiles(directory, ['.zstd', '.jsonl'], { recursive: true, limit: 4 });
      let matched = false;
      for (const file of files) {
        const header = await readDshHeader(file);
        if (header?.cwd && path.resolve(header.cwd) === path.resolve(repoDir)) {
          matched = true;
          break;
        }
      }
      if (matched) {
        dshCandidates.push({
          path: directory,
          label: `${entry.name}（匹配当前仓库）`,
          exists: true,
          preferred: true,
        });
      }
    }
    dshCandidates.push({ path: dshRoot, label: 'DSH 全部会话根目录', exists: true, preferred: false });
  }
  tools.push({
    ...TOOL_DEFS.find((tool) => tool.id === 'dsh'),
    hints: TOOL_DEFS.find((tool) => tool.id === 'dsh').hints.map((hint) => hint.replace('%USERPROFILE%', home)),
    candidates: dshCandidates,
  });

  const claudeRoot = path.join(home, '.claude', 'projects');
  const claudeCandidates = [];
  if (await exists(claudeRoot)) {
    const entries = await fsp.readdir(claudeRoot, { withFileTypes: true }).catch(() => []);
    for (const entry of entries.slice(0, 40)) {
      if (!entry.isDirectory()) continue;
      const directory = path.join(claudeRoot, entry.name);
      const files = await listFiles(directory, ['.jsonl'], { recursive: true, limit: 1 });
      if (files.length) claudeCandidates.push({ path: directory, label: entry.name, exists: true, preferred: false });
    }
    claudeCandidates.push({ path: claudeRoot, label: 'Claude Code 全部项目目录', exists: true, preferred: false });
  }
  tools.push({
    ...TOOL_DEFS.find((tool) => tool.id === 'claude'),
    hints: TOOL_DEFS.find((tool) => tool.id === 'claude').hints.map((hint) => hint.replace('%USERPROFILE%', home)),
    candidates: claudeCandidates,
  });

  const codexRoot = path.join(home, '.codex', 'sessions');
  const codexCandidates = [];
  if (await exists(codexRoot)) {
    codexCandidates.push({ path: codexRoot, label: 'Codex 会话根目录', exists: true, preferred: false });
    const files = await listFiles(codexRoot, ['.jsonl'], { recursive: true, limit: 12 });
    for (const file of files) {
      codexCandidates.push({ path: file, label: path.relative(codexRoot, file), exists: true, preferred: false });
    }
  }
  tools.push({
    ...TOOL_DEFS.find((tool) => tool.id === 'codex'),
    hints: TOOL_DEFS.find((tool) => tool.id === 'codex').hints.map((hint) => hint.replace('%USERPROFILE%', home)),
    candidates: codexCandidates,
  });

  tools.push({
    ...TOOL_DEFS.find((tool) => tool.id === 'generic'),
    hints: TOOL_DEFS.find((tool) => tool.id === 'generic').hints,
    candidates: [],
  });

  return { tools, repo: repoDir, home };
}

/* -------------------------------------------------------------------------- */
/* parsers                                                                    */
/* -------------------------------------------------------------------------- */

function pushTurn(turns, prompt, response, time, model) {
  if (!prompt) return;
  turns.push({
    prompt,
    response: response || '',
    time,
    model: model || '',
  });
}

function parseDshText(text, filePath) {
  const lines = text.split(/\r?\n/).filter(Boolean);
  const events = [];
  let header = null;
  for (const line of lines) {
    try {
      const event = JSON.parse(line);
      if (event.type === 'session') header = event;
      events.push(event);
    } catch {
      // ignore partial/corrupt lines
    }
  }

  const turns = [];
  let current = null;
  let model = header?.model || '';
  const seenUsers = new Set();

  const startTurn = (prompt, time) => {
    if (!prompt) return;
    if (current) {
      if (current.prompt) pushTurn(turns, current.prompt, current.response.join('\n\n').trim(), current.time, model);
    }
    current = { prompt, time, response: [] };
  };

  for (const event of events) {
    const data = event.data || {};
    if (event.type === 'user/message') {
      const role = data.role || data.message?.role;
      if (role !== 'user') continue;
      if (!isRealUserSource(data.source)) continue;
      const prompt = extractContentText(data.content || data.message?.content);
      if (isSystemishUserText(prompt)) continue;
      const key = data.id || `${event.time}:${prompt.slice(0, 80)}`;
      if (seenUsers.has(key)) continue;
      seenUsers.add(key);
      startTurn(prompt, parseTime(event.time));
    } else if (event.type === 'agent/inbox/spliced') {
      const inserted = Array.isArray(data.inserted) ? data.inserted : [];
      for (const item of inserted) {
        if (!item || item.role !== 'user' || !isRealUserSource(item.source)) continue;
        const prompt = extractContentText(item.content);
        if (isSystemishUserText(prompt)) continue;
        const key = item.id || `${event.time}:${prompt.slice(0, 80)}`;
        if (seenUsers.has(key)) continue;
        seenUsers.add(key);
        startTurn(prompt, parseTime(event.time));
      }
    } else if (event.type === 'assistant/message') {
      const message = data.message || {};
      if (message.role !== 'assistant') continue;
      if (message.source?.model) model = message.source.model;
      const reply = extractContentText(message.content);
      if (reply && current) current.response.push(reply);
    }
  }
  if (current && current.prompt) {
    pushTurn(turns, current.prompt, current.response.join('\n\n').trim(), current.time, model);
  }

  const titleEvent = lines
    .map((line) => { try { return JSON.parse(line); } catch { return null; } })
    .find((event) => event?.type === 'session/title' && event.data?.title);
  const id = header?.id || path.basename(path.dirname(filePath)) || path.basename(filePath);
  return {
    id: `dsh-${id}`,
    title: titleEvent?.data?.title || truncate(turns[0]?.prompt || 'DSH 会话'),
    turns,
    model,
  };
}

function parseRoleJsonl(text, filePath, tool) {
  const lines = text.split(/\r?\n/).filter(Boolean);
  const records = [];
  for (const line of lines) {
    try { records.push(JSON.parse(line)); } catch { /* ignore */ }
  }
  const turns = [];
  let current = null;
  let model = '';
  let sessionId = path.basename(filePath, path.extname(filePath));

  const start = (prompt, time) => {
    if (!prompt) return;
    if (current) pushTurn(turns, current.prompt, current.response.join('\n\n').trim(), current.time, model);
    current = { prompt, time, response: [] };
  };

  for (const record of records) {
    if (record.type === 'session_meta' || record.type === 'session') {
      sessionId = record.payload?.id || record.id || sessionId;
      continue;
    }
    const payload = record.payload && typeof record.payload === 'object' ? record.payload : record;
    const role = record.role || payload.role || record.message?.role;
    const content = record.content || payload.content || record.message?.content;
    const text = extractContentText(content);
    if (!text) continue;
    const time = parseTime(record.timestamp || record.time || payload.timestamp);
    if (role === 'user') {
      if (isSystemishUserText(text)) continue;
      start(text, time);
    } else if (role === 'assistant') {
      if (record.message?.model) model = record.message.model;
      if (current) current.response.push(text);
    }
  }
  if (current) pushTurn(turns, current.prompt, current.response.join('\n\n').trim(), current.time, model);
  return {
    id: `${tool}-${sessionId}`,
    title: truncate(turns[0]?.prompt || path.basename(filePath)),
    turns,
    model,
  };
}

function parseGenericDocument(doc, filePath) {
  if (doc && Array.isArray(doc.sessions)) {
    return doc.sessions.map((session, index) => ({
      ...session,
      id: session.id || `imported-${index + 1}`,
      turns: Array.isArray(session.turns) ? session.turns : [],
    })).filter((session) => session.turns.length);
  }
  if (Array.isArray(doc)) {
    return [parseRoleJsonl(JSON.stringify(doc), filePath, 'json')];
  }
  return [];
}

/* -------------------------------------------------------------------------- */
/* git commits / mapping                                                      */
/* -------------------------------------------------------------------------- */

async function loadCommits(repoDir) {
  const { stdout } = await execFileAsync('git', [
    '-C', repoDir, 'log', '--all', '--date-order', '--format=%H%x1f%ct%x1f%cI',
  ], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, windowsHide: true });
  return String(stdout || '')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [sha, seconds, iso] = line.split('\x1f');
      const time = Number(seconds) * 1000;
      return { sha, time: Number.isFinite(time) ? time : Date.parse(iso) };
    })
    .filter((commit) => commit.sha && Number.isFinite(commit.time))
    .sort((a, b) => a.time - b.time);
}

function mapTurns(turns, commits) {
  if (!commits.length) throw new Error('仓库还没有提交，无法把对话映射到提交。');
  return turns.map((turn, index) => {
    let commit = commits[commits.length - 1];
    if (Number.isFinite(turn.time)) {
      commit = commits.find((item) => item.time >= turn.time) || commits[commits.length - 1];
    } else {
      commit = commits[Math.min(index, commits.length - 1)];
    }
    return {
      commit: commit.sha,
      order: index,
      actor: 'ai',
      prompt: turn.prompt,
      response: turn.response,
      summary: '',
      ...(turn.model ? { model: turn.model } : {}),
    };
  }).filter((turn) => turn.prompt);
}

/* -------------------------------------------------------------------------- */
/* import                                                                     */
/* -------------------------------------------------------------------------- */

async function collectImportedSessions({ tool, sourcePath, repoDir }) {
  const normalizedTool = ['dsh', 'claude', 'codex', 'generic'].includes(tool) ? tool : 'generic';
  let files = [];
  if (normalizedTool === 'dsh') {
    files = await findDshSessionFiles(sourcePath, repoDir);
  } else if (normalizedTool === 'claude' || normalizedTool === 'codex') {
    files = await findJsonlFiles(sourcePath);
  } else {
    const stat = await fsp.stat(sourcePath).catch(() => null);
    if (!stat) throw new Error(`找不到路径：${sourcePath}`);
    if (stat.isFile()) files = [sourcePath];
    else files = await listFiles(sourcePath, ['.json', '.jsonl'], { recursive: true, limit: MAX_FILES });
  }
  if (!files.length) throw new Error('没有在所选路径找到可导入的对话文件。');

  const sessions = [];
  const warnings = [];
  for (const file of files) {
    try {
      if (file.toLowerCase().endsWith('.json')) {
        const doc = JSON.parse(await fsp.readFile(file, 'utf8'));
        sessions.push(...parseGenericDocument(doc, file));
        continue;
      }
      if (normalizedTool === 'dsh' || file.toLowerCase().endsWith('.zstd')) {
        const text = await readDshText(file);
        const session = parseDshText(text, file);
        if (session.turns.length) sessions.push(session);
      } else if (normalizedTool === 'claude' || normalizedTool === 'codex') {
        const text = await fsp.readFile(file, 'utf8');
        const session = parseRoleJsonl(text, file, normalizedTool);
        if (session.turns.length) sessions.push(session);
      } else {
        const text = await fsp.readFile(file, 'utf8');
        if (file.toLowerCase().endsWith('.jsonl')) {
          const session = parseRoleJsonl(text, file, 'jsonl');
          if (session.turns.length) sessions.push(session);
        } else {
          const doc = JSON.parse(text);
          sessions.push(...parseGenericDocument(doc, file));
        }
      }
    } catch (error) {
      warnings.push(`${path.basename(file)}：${error.message}`);
    }
  }
  return { sessions, files, warnings };
}

export async function importDialogue({ repoDir, tool, sourcePath, sessionsPath, commits: suppliedCommits }) {
  if (!sourcePath) throw new Error('请填写对话日志文件或目录路径。');
  const resolvedSource = path.resolve(sourcePath.replace(/^"|"$/g, ''));
  const commits = Array.isArray(suppliedCommits) && suppliedCommits.length
    ? suppliedCommits
    : await loadCommits(repoDir);
  const { sessions, files, warnings } = await collectImportedSessions({
    tool,
    sourcePath: resolvedSource,
    repoDir,
  });

  const mappedSessions = sessions.map((session) => ({
    id: session.id,
    title: session.title || '导入的对话',
    summary: session.summary || '',
    human: session.human?.name || '你',
    ai: session.ai?.name || 'AI',
    model: session.model || '',
    turns: mapTurns(session.turns, commits),
  })).filter((session) => session.turns.length);

  if (!mappedSessions.length) {
    throw new Error(`没有解析出可用的对话轮次。${warnings.length ? `\n${warnings.join('\n')}` : ''}`);
  }

  const target = sessionsPath
    ? path.resolve(sessionsPath)
    : path.join(repoDir, '.sessiongit', 'sessions.json');
  await fsp.mkdir(path.dirname(target), { recursive: true });
  let document = null;
  try {
    document = JSON.parse(await fsp.readFile(target, 'utf8'));
  } catch {
    document = null;
  }
  if (!document || typeof document !== 'object') {
    document = {
      version: 1,
      project: path.basename(repoDir),
      human: { name: '你' },
      ai: { name: 'AI' },
      sessions: [],
    };
  }
  if (!Array.isArray(document.sessions)) document.sessions = [];
  const byId = new Map(document.sessions.map((session) => [session.id, session]));
  for (const session of mappedSessions) byId.set(session.id, session);
  document.sessions = [...byId.values()];
  document.version = document.version || 1;
  document.project = document.project || path.basename(repoDir);
  await fsp.writeFile(target, `${JSON.stringify(document, null, 2)}\n`, 'utf8');

  return {
    ok: true,
    tool: toolById(tool).id,
    source: resolvedSource,
    files: files.length,
    sessions: mappedSessions.length,
    turns: mappedSessions.reduce((sum, session) => sum + session.turns.length, 0),
    target,
    warnings,
  };
}

export { TOOL_DEFS };
