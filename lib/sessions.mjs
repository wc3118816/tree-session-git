import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

const AI_AUTHOR_PATTERN = /(^|[\s._-])(ai|a\.i\.|bot|gpt|chatgpt|claude|deepseek|copilot|nova|cursor|assistant|agent)([\s._-]|$)/i;

export function looksLikeAiAuthor(name = '', email = '') {
  if (AI_AUTHOR_PATTERN.test(name)) return true;
  if (/\+ai@|ai@|bot@|claude|deepseek|copilot|nova/i.test(email)) return true;
  return /(ai|bot|agent|助手|模型)/i.test(name);
}

function cleanString(value, fallback = '') {
  return typeof value === 'string' ? value.trim() : fallback;
}

function normalizeSession(raw, index, warnings) {
  if (!raw || typeof raw !== 'object') {
    warnings.push(`第 ${index + 1} 个会话格式无效，已跳过`);
    return null;
  }
  const id = cleanString(raw.id) || `session-${index + 1}`;
  const turnsRaw = Array.isArray(raw.turns) ? raw.turns : [];
  const turns = [];
  turnsRaw.forEach((turn, turnIndex) => {
    if (!turn || typeof turn !== 'object') {
      warnings.push(`会话「${cleanString(raw.title, id)}」第 ${turnIndex + 1} 轮格式无效，已跳过`);
      return;
    }
    const commit = cleanString(turn.commit || turn.sha || turn.commitSha);
    if (!commit) {
      warnings.push(`会话「${cleanString(raw.title, id)}」第 ${turnIndex + 1} 轮缺少 commit 字段，已跳过`);
      return;
    }
    turns.push({
      commit,
      prompt: cleanString(turn.prompt || turn.human || turn.request),
      response: cleanString(turn.response || turn.ai || turn.reply),
      summary: cleanString(turn.summary || turn.note),
      title: cleanString(turn.title),
      actor: cleanString(turn.actor, 'ai').toLowerCase() === 'human' ? 'human' : 'ai',
      model: cleanString(turn.model || raw.model),
      files: Array.isArray(turn.files) ? turn.files.filter((f) => typeof f === 'string') : [],
      order: Number.isFinite(turn.order) ? turn.order : turnIndex,
    });
  });
  if (!turns.length) return null;
  return {
    id,
    title: cleanString(raw.title) || `会话 ${index + 1}`,
    summary: cleanString(raw.summary || raw.description),
    human: cleanString(raw.human?.name || raw.humanName, '人类'),
    ai: cleanString(raw.ai?.name || raw.aiName, 'AI'),
    model: cleanString(raw.ai?.model || raw.model),
    startedAt: cleanString(raw.startedAt || raw.date),
    tags: Array.isArray(raw.tags) ? raw.tags.filter((t) => typeof t === 'string') : [],
    turns,
  };
}

export function normalizeSessionsDocument(doc, warnings) {
  const rawSessions = Array.isArray(doc) ? doc : (Array.isArray(doc?.sessions) ? doc.sessions : []);
  const defaults = {
    human: cleanString(doc?.human?.name || doc?.human, '人类'),
    ai: cleanString(doc?.ai?.name || doc?.ai, 'AI'),
    model: cleanString(doc?.ai?.model || doc?.model),
  };
  const sessions = [];
  rawSessions.forEach((raw, index) => {
    const session = normalizeSession(raw, index, warnings);
    if (!session) return;
    if (!session.human || session.human === '人类') session.human = defaults.human || '人类';
    if (!session.ai || session.ai === 'AI') session.ai = defaults.ai || 'AI';
    if (!session.model) session.model = defaults.model;
    sessions.push(session);
  });
  return sessions;
}

export async function resolveSessionsFile(repoDir, explicitPath) {
  if (explicitPath) {
    const resolved = path.resolve(explicitPath);
    try {
      await stat(resolved);
      return resolved;
    } catch {
      return { error: `找不到会话文件：${resolved}` };
    }
  }
  const candidates = [
    path.join(repoDir, '.sessiongit', 'sessions.json'),
    path.join(repoDir, '.sessiongit', 'sessions', 'sessions.json'),
    path.join(repoDir, 'sessions.json'),
  ];
  for (const candidate of candidates) {
    try {
      const info = await stat(candidate);
      if (info.isFile()) return candidate;
    } catch {
      // try next
    }
  }
  return null;
}

export async function loadSessions({ repoDir, sessionsPath } = {}) {
  const warnings = [];
  const resolved = await resolveSessionsFile(repoDir, sessionsPath);
  if (!resolved) {
    return { sessions: [], source: null, warnings };
  }
  if (resolved.error) {
    return { sessions: [], source: null, warnings: [resolved.error] };
  }
  try {
    const raw = await readFile(resolved, 'utf8');
    const doc = JSON.parse(raw);
    const sessions = normalizeSessionsDocument(doc, warnings);
    return { sessions, source: resolved, warnings, document: doc };
  } catch (error) {
    return {
      sessions: [],
      source: resolved,
      warnings: [`会话文件解析失败：${error.message}`],
    };
  }
}

export { AI_AUTHOR_PATTERN };
