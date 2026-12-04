#!/usr/bin/env node
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Repo, GitError } from './lib/git.mjs';
import { loadSessions } from './lib/sessions.mjs';
import { buildCommitGraph, attachSessions, buildMeta } from './lib/graph.mjs';
import { dialogueHints, importDialogue } from './lib/dialogue-import.mjs';

let moduleDir = process.cwd();
try {
  moduleDir = path.dirname(fileURLToPath(import.meta.url));
} catch {
  // In a bundled CommonJS/SEA build import.meta.url is not available.
}
const PUBLIC_DIR = process.env.SESSION_GIT_PUBLIC
  ? path.resolve(process.env.SESSION_GIT_PUBLIC)
  : path.join(moduleDir, 'public');
const APP_VERSION = '0.1.0';
const DESKTOP = process.env.SESSION_GIT_DESKTOP === '1';

function parseArgs(argv) {
  const expanded = [];
  for (const arg of argv) {
    const match = /^--(repo|sessions|port|host|max-commits)=(.+)$/.exec(arg);
    if (match) expanded.push(`--${match[1]}`, match[2]);
    else expanded.push(arg);
  }
  argv = expanded;
  const envPortRaw = process.env.PORT;
  const envPort = envPortRaw === undefined || envPortRaw === '' ? 4318 : Number(envPortRaw);
  const options = {
    repo: process.env.SESSION_GIT_REPO || path.join(moduleDir, 'demo-repo'),
    sessions: process.env.SESSION_GIT_SESSIONS || null,
    readOnly: false,
    port: Number.isFinite(envPort) ? envPort : 4318,
    host: process.env.HOST || '127.0.0.1',
    maxCommits: 2500,
    open: process.env.SESSION_GIT_OPEN === '1',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      const value = argv[i + 1];
      if (value === undefined) throw new Error(`参数 ${arg} 需要一个值`);
      i += 1;
      return value;
    };
    switch (arg) {
      case '--repo':
        options.repo = next();
        break;
      case '--sessions':
        options.sessions = next();
        break;
      case '--read-only':
        options.readOnly = true;
        break;
      case '--port':
        options.port = Number(next());
        break;
      case '--host':
        options.host = next();
        break;
      case '--max-commits':
        options.maxCommits = Number(next());
        break;
      case '--open':
        options.open = true;
        break;
      case '--no-open':
        options.open = false;
        break;
      case '--help':
      case '-h':
        printHelp();
        process.exit(0);
        break;
      default:
        if (arg.startsWith('-')) {
          throw new Error(`未知参数：${arg}`);
        }
    }
  }
  if (!Number.isFinite(options.port) || options.port < 0 || options.port > 65535) {
    throw new Error('端口不合法');
  }
  if (!Number.isFinite(options.maxCommits) || options.maxCommits < 50) {
    throw new Error('--max-commits 至少为 50');
  }
  return options;
}

function printHelp() {
  console.log(`年轮 SessionGit v${APP_VERSION}

用法:
  node server.mjs [options]

选项:
  --repo <path>          要打开的 git 仓库（默认 ./demo-repo）
  --sessions <path>      对话元数据 JSON（默认 <repo>/.sessiongit/sessions.json）
  --read-only            只读模式：禁用一切 git 写操作
  --port <number>        HTTP 端口（默认 4318；0 表示自动选择）
  --host <host>          监听地址（默认 127.0.0.1）
  --max-commits <n>      最多载入的提交数（默认 2500）
  --open                 启动后打开默认浏览器
  --no-open              不打开浏览器
  -h, --help             显示帮助
`);
}

class ActionError extends Error {
  constructor(message, { status = 400, code = 'ACTION_FAILED', detail = null } = {}) {
    super(message);
    this.name = 'ActionError';
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function readJsonBody(req, limit = 512 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new ActionError('请求体过大', { status: 413, code: 'PAYLOAD_TOO_LARGE' }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new ActionError('请求体不是合法 JSON', { status: 400, code: 'BAD_JSON' }));
      }
    });
    req.on('error', reject);
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

const options = parseArgs(process.argv.slice(2));

let repo = null;

async function initRepo() {
  const probe = new Repo(options.repo);
  let root;
  try {
    root = await probe.verify();
  } catch (error) {
    throw new Error(`无法打开仓库：${error.message}`);
  }
  if (!root) {
    throw new Error(`${path.resolve(options.repo)} 不是一个 git 仓库。先运行 npm run demo 生成演示仓库，或用 --repo 指向一个 git 仓库。`);
  }
  repo = new Repo(root, { maxCommits: options.maxCommits });
  repo.dir = root;
}

let sessionsCache = null;
let sessionsCacheTime = 0;
let stateCache = null;
let stateCacheTime = 0;
let actionChain = Promise.resolve();

function withActionLock(task) {
  const run = actionChain.then(task, task);
  actionChain = run.catch(() => {});
  return run;
}

async function getSessions() {
  if (sessionsCache && Date.now() - sessionsCacheTime < 1000) return sessionsCache;
  sessionsCache = await loadSessions({ repoDir: repo.dir, sessionsPath: options.sessions });
  sessionsCacheTime = Date.now();
  return sessionsCache;
}

async function buildState() {
  const [head, headBranch, rawBranches, tags, dirty, history, sessionsDoc] = await Promise.all([
    repo.head(),
    repo.headBranch(),
    repo.branches(),
    repo.tags(),
    repo.dirty(),
    repo.history(),
    getSessions(),
  ]);

  const branches = rawBranches.map((branch) => ({
    ...branch,
    isHead: branch.name === headBranch,
  }));

  const warnings = [
    ...(sessionsDoc.warnings || []),
    ...(history.warning ? [history.warning] : []),
  ];

  const commits = history.commits;
  const graph = buildCommitGraph({ commits, branches, tags, head, headBranch });
  warnings.push(...graph.warnings);

  const { sessions, turns } = attachSessions(commits, sessionsDoc.sessions, warnings);
  const meta = buildMeta({ commits, sessions, turns, repoPath: repo.dir });

  return {
    ok: true,
    version: APP_VERSION,
    readOnly: options.readOnly,
    repo: {
      name: path.basename(repo.dir),
      path: repo.dir,
      head,
      headBranch,
      detached: Boolean(head && !headBranch),
      hasCommits: Boolean(head),
      branches,
      tags,
      dirty: {
        clean: dirty.clean,
        staged: dirty.staged,
        unstaged: dirty.unstaged,
        untracked: dirty.untracked,
        entryCount: dirty.entryCount,
        entries: dirty.entries,
      },
      merge: {
        inProgress: dirty.mergeInProgress,
        conflicts: dirty.conflicts,
      },
      sessionSource: sessionsDoc.source,
    },
    commits,
    sessions,
    turns,
    laneCount: graph.laneCount,
    warnings: [...new Set(warnings)],
    meta,
    serverTime: new Date().toISOString(),
  };
}

async function getState(force = false) {
  if (!force && stateCache && Date.now() - stateCacheTime < 700) return stateCache;
  stateCache = await buildState();
  stateCacheTime = Date.now();
  return stateCache;
}

function invalidateState() {
  stateCache = null;
  stateCacheTime = 0;
  sessionsCache = null;
  sessionsCacheTime = 0;
}

function assertSha(value) {
  if (typeof value !== 'string' || !/^[0-9a-f]{4,64}$/i.test(value)) {
    throw new ActionError('提交哈希不合法', { status: 400, code: 'BAD_SHA' });
  }
  return value.toLowerCase();
}

function assertGitPath(value) {
  if (typeof value !== 'string' || !value || value.length > 4096 || value.includes('\0')) {
    throw new ActionError('文件路径不合法', { status: 400, code: 'BAD_PATH' });
  }
  if (path.isAbsolute(value) || value.startsWith('/') || value.startsWith('\\')) {
    throw new ActionError('文件路径必须是仓库内的相对路径', { status: 400, code: 'BAD_PATH' });
  }
  const segments = value.split('/');
  if (segments.some((segment) => segment === '..' || segment === '')) {
    throw new ActionError('文件路径不合法', { status: 400, code: 'BAD_PATH' });
  }
  return value;
}

async function resolveSha(value) {
  const sha = assertSha(value);
  const res = await repo.run(['rev-parse', '--verify', '-q', `${sha}^{commit}`], { allowFail: true });
  if (res.code !== 0) {
    throw new ActionError('找不到该提交', { status: 404, code: 'COMMIT_NOT_FOUND' });
  }
  return String(res.stdout).trim();
}

async function firstParent(sha) {
  const res = await repo.run(['rev-parse', '--verify', '-q', `${sha}^`], { allowFail: true });
  return res.code === 0 ? String(res.stdout).trim() : null;
}

async function ensureCleanForAction(stash) {
  const dirty = await repo.dirty();
  if (dirty.clean) return { dirty, stashed: false };
  if (!stash) {
    throw new ActionError('工作区有未提交的改动，请先提交/贮藏，或勾选“自动贮藏后继续”', {
      status: 409,
      code: 'DIRTY_WORKTREE',
      detail: {
        staged: dirty.staged,
        unstaged: dirty.unstaged,
        untracked: dirty.untracked,
        entries: dirty.entries.slice(0, 40),
      },
    });
  }
  const stashResult = await repo.stashPush(`SessionGit 自动贮藏 · ${new Date().toLocaleString('zh-CN')}`);
  return { dirty, stashed: stashResult.stashed, stashRef: stashResult.ref };
}

async function handleAction(type, body) {
  if (options.readOnly) {
    throw new ActionError('服务器处于只读模式，已禁用写操作', { status: 403, code: 'READ_ONLY' });
  }

  const requireClean = async () => ensureCleanForAction(Boolean(body.stash));

  switch (type) {
    case 'worktree': {
      const sha = await resolveSha(body.sha);
      const result = await repo.addWorktree(sha);
      return {
        message: '预览工作树已创建，当前工作区未受影响',
        detail: {
          path: result.path,
          sha,
          hint: '可以用编辑器或资源管理器打开该目录查看这一版项目',
        },
      };
    }

    case 'checkout': {
      const sha = await resolveSha(body.sha);
      const cleanState = await requireClean();
      const result = await repo.checkoutDetached(sha);
      return {
        message: `已检出 ${sha.slice(0, 7)}（脱离分支的 HEAD）`,
        detail: { ...result, ...cleanState },
      };
    }

    case 'restore': {
      const sha = await resolveSha(body.sha);
      const cleanState = await requireClean();
      await repo.restoreSnapshot(sha);
      return {
        message: `工作区已恢复为 ${sha.slice(0, 7)} 的快照，分支 HEAD 未移动`,
        detail: {
          ...cleanState,
          hint: '这是一个“未提交的还原”，确认无误后可以把它提交成一个新的还原节点',
        },
      };
    }

    case 'branch': {
      const sha = await resolveSha(body.sha);
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (!name) throw new ActionError('请填写分支名称', { status: 400, code: 'BAD_BRANCH' });
      if (name.length > 120) throw new ActionError('分支名称过长', { status: 400, code: 'BAD_BRANCH' });
      const cleanState = await requireClean();
      const result = await repo.createBranch(name, sha, { switchTo: body.switch !== false });
      return {
        message: result.switched
          ? `已创建并切换到分支 ${name}`
          : `已在 ${sha.slice(0, 7)} 创建分支 ${name}`,
        detail: { ...result, sha, ...cleanState },
      };
    }

    case 'switch': {
      const name = typeof body.branch === 'string' ? body.branch.trim() : '';
      const exists = (await repo.branches()).some((branch) => branch.name === name);
      if (!exists) throw new ActionError('分支不存在', { status: 404, code: 'BRANCH_NOT_FOUND' });
      const cleanState = await requireClean();
      const result = await repo.checkoutBranch(name);
      return { message: `已切换到分支 ${name}`, detail: { ...result, ...cleanState } };
    }

    case 'stash': {
      const result = await repo.stashPush(
        typeof body.message === 'string' && body.message.trim()
          ? body.message.trim()
          : `SessionGit 手动贮藏 · ${new Date().toLocaleString('zh-CN')}`,
      );
      return {
        message: result.stashed ? '当前改动已贮藏' : '没有可贮藏的改动',
        detail: result,
      };
    }

    case 'stash-pop': {
      const result = await repo.stashPop();
      return { message: '已恢复最近一次贮藏', detail: result };
    }

    case 'merge-preview': {
      const source = await resolveSha(body.source);
      const head = await repo.head();
      if (!head) throw new ActionError('当前分支还没有任何提交', { status: 409, code: 'NO_COMMITS' });
      if (source === head) {
        return { message: '来源与当前 HEAD 相同，无需合并', detail: { clean: true, noop: true, conflicts: [] } };
      }
      const result = await repo.mergePreview(source);
      return {
        message: result.clean ? '预检通过：没有冲突' : `预检发现 ${result.conflicts.length || '若干'} 个冲突文件`,
        detail: { ...result, source, target: head },
      };
    }

    case 'merge': {
      const source = await resolveSha(body.source);
      const headBranch = await repo.headBranch();
      if (!headBranch) {
        throw new ActionError('当前处于脱离分支的 HEAD，请先切换回一个分支再合并', { status: 409, code: 'DETACHED_HEAD' });
      }
      const head = await repo.head();
      if (source === head) throw new ActionError('不能把分支合并到它自己', { status: 409, code: 'NOOP_MERGE' });
      const cleanState = await requireClean();
      const mergeMessage = typeof body.message === 'string' && body.message.trim()
        ? body.message.trim().slice(0, 240)
        : '';
      const result = await repo.merge(source, { message: mergeMessage });
      if (result.conflict) {
        return {
          ok: false,
          code: 'CONFLICT',
          message: `合并产生了 ${result.conflicts.length} 个冲突，请解决后完成合并`,
          detail: {
            conflicts: result.conflicts,
            source,
            targetBranch: headBranch,
            ...cleanState,
          },
        };
      }
      return {
        message: result.noop
          ? `当前分支已经包含 ${source.slice(0, 7)}，没有产生新的合并节点`
          : `已把 ${source.slice(0, 7)} 合并进 ${headBranch}`,
        detail: { ...result, ...cleanState, source, targetBranch: headBranch },
      };
    }

    case 'merge-resolve': {
      const filePath = assertGitPath(body.path);
      const side = String(body.side || '');
      if (!['ours', 'theirs', 'delete'].includes(side)) {
        throw new ActionError('未知的冲突解决方式', { status: 400, code: 'BAD_SIDE' });
      }
      const result = await repo.resolveConflict(filePath, side);
      return {
        message: result.remaining.length
          ? `已处理 ${filePath}，还剩 ${result.remaining.length} 个冲突`
          : `已处理 ${filePath}，所有冲突都已解决`,
        detail: result,
      };
    }

    case 'merge-continue': {
      const result = await repo.mergeContinue();
      return {
        message: '合并已完成',
        detail: { ...result },
      };
    }

    case 'merge-abort': {
      const result = await repo.mergeAbort();
      return { message: '合并已中止，仓库回到合并前的状态', detail: result };
    }

    default:
      throw new ActionError('未知的操作', { status: 404, code: 'UNKNOWN_ACTION' });
  }
}

async function serveStatic(requestPath, res) {
  let relative;
  try {
    relative = decodeURIComponent(requestPath);
  } catch {
    res.writeHead(400).end('Bad Request');
    return;
  }
  if (relative === '/' || relative === '') relative = '/index.html';
  const target = path.resolve(PUBLIC_DIR, `.${relative}`);
  const publicPrefix = PUBLIC_DIR.endsWith(path.sep) ? PUBLIC_DIR : PUBLIC_DIR + path.sep;
  if (target !== PUBLIC_DIR && !target.startsWith(publicPrefix)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  try {
    const info = await stat(target);
    if (!info.isFile()) throw new Error('not a file');
    const body = await readFile(target);
    const type = MIME[path.extname(target).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': body.length,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not Found');
  }
}

function logRequest(method, url, status, started) {
  const ms = Date.now() - started;
  if (status >= 400 || ms > 1500) {
    console.log(`  ${method} ${url} → ${status} (${ms}ms)`);
  }
}

const server = http.createServer(async (req, res) => {
  const started = Date.now();
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  let status = 200;
  try {
    if (url.pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, version: APP_VERSION, repo: repo.dir });
    }

    if (url.pathname === '/api/state' && req.method === 'GET') {
      const state = await getState(url.searchParams.get('force') === '1');
      return sendJson(res, 200, state);
    }

    if (url.pathname === '/api/snapshot' && req.method === 'GET') {
      const sha = await resolveSha(url.searchParams.get('sha') || '');
      const snapshot = await repo.snapshot(sha);
      return sendJson(res, 200, { ok: true, sha, ...snapshot });
    }

    if (url.pathname === '/api/file' && req.method === 'GET') {
      const sha = await resolveSha(url.searchParams.get('sha') || '');
      const filePath = assertGitPath(url.searchParams.get('path') || '');
      const file = await repo.fileContent(sha, filePath);
      if (file.missing) return sendJson(res, 404, { ok: false, code: 'FILE_NOT_FOUND', message: '该文件在这个版本中不存在' });
      return sendJson(res, 200, { ok: true, sha, path: filePath, ...file });
    }

    if (url.pathname === '/api/file-diff' && req.method === 'GET') {
      const sha = await resolveSha(url.searchParams.get('sha') || '');
      const filePath = assertGitPath(url.searchParams.get('path') || '');
      const parent = await firstParent(sha);
      const diff = await repo.fileDiff(sha, filePath, { parent });
      return sendJson(res, 200, { ok: true, sha, path: filePath, parent, ...diff });
    }

    if (url.pathname === '/api/action' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const type = typeof body.type === 'string' ? body.type : '';
      if (!type) throw new ActionError('缺少操作类型', { status: 400, code: 'MISSING_TYPE' });
      const result = await withActionLock(async () => {
        const actionResult = await handleAction(type, body);
        invalidateState();
        return actionResult;
      });
      return sendJson(res, 200, { ok: true, type, ...result });
    }

    if (url.pathname === '/api/dialogue/hints' && req.method === 'GET') {
      const hints = await dialogueHints(repo.dir);
      return sendJson(res, 200, { ok: true, ...hints });
    }

    if (url.pathname === '/api/dialogue/import' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const tool = typeof body.tool === 'string' ? body.tool : 'generic';
      const sourcePath = typeof body.path === 'string' ? body.path.trim() : '';
      if (!sourcePath) throw new ActionError('请填写对话日志路径', { status: 400, code: 'MISSING_PATH' });
      const result = await withActionLock(async () => {
        const imported = await importDialogue({
          repoDir: repo.dir,
          tool,
          sourcePath,
          sessionsPath: options.sessions,
        });
        invalidateState();
        return imported;
      });
      return sendJson(res, 200, result);
    }

    if (url.pathname.startsWith('/api/')) {
      return sendJson(res, 404, { ok: false, code: 'NOT_FOUND', message: '接口不存在' });
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end('Method Not Allowed');
      return;
    }

    return await serveStatic(url.pathname, res);
  } catch (error) {
    status = error.status || 500;
    if (error instanceof GitError) status = 400;
    const payload = {
      ok: false,
      code: error.code || (error instanceof GitError ? 'GIT_ERROR' : 'INTERNAL_ERROR'),
      message: error.message || '服务器内部错误',
    };
    if (error.detail) payload.detail = error.detail;
    if (error instanceof GitError && error.stderr) {
      payload.stderr = String(error.stderr).split('\n').slice(0, 8).join('\n');
    }
    if (status >= 500) {
      console.error(error);
    }
    if (!res.headersSent) sendJson(res, status, payload);
    else res.end();
  } finally {
    logRequest(req.method, req.url, status, started);
  }
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`\n✖ 端口 ${options.port} 已被占用，换一个 --port 再试。\n`);
  } else {
    console.error(error);
  }
  process.exit(1);
});

function openBrowser(url) {
  try {
    const child = process.platform === 'win32'
      ? spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true })
      : spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { detached: true, stdio: 'ignore' });
    child.on('error', (error) => console.warn(`  ! 无法自动打开浏览器：${error.message}`));
    child.unref();
  } catch (error) {
    console.warn(`  ! 无法自动打开浏览器：${error.message}`);
  }
}

async function start() {
  await initRepo();
  server.listen(options.port, options.host, async () => {
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : options.port;
    const urlHost = options.host === '0.0.0.0' || options.host === '::' ? '127.0.0.1' : options.host;
    const formattedHost = urlHost.includes(':') ? `[${urlHost}]` : urlHost;
    const url = `http://${formattedHost}:${port}`;

    console.log('');
    console.log(`  ◉ 年轮 SessionGit v${APP_VERSION}${DESKTOP ? ' · 桌面版' : ''}`);
    console.log('  ─────────────────────────────────────────────');
    console.log(`  仓库    ${repo.dir}`);
    console.log(`  对话    ${options.sessions || path.join(repo.dir, '.sessiongit', 'sessions.json')}`);
    console.log(`  模式    ${options.readOnly ? '只读' : '可写（时间机操作已启用）'}`);
    console.log(`  地址    ${url}`);
    if (DESKTOP) console.log('  退出    关闭此窗口，或按 Ctrl+C');
    console.log('');

    try {
      const warm = await buildState();
      console.log(`  ✓ 已载入 ${warm.meta.commitCount} 个提交 / ${warm.meta.sessionCount} 段对话 / ${warm.meta.fileCount} 个文件`);
      if (warm.warnings.length) {
        for (const warning of warm.warnings.slice(0, 5)) console.log(`  ! ${warning}`);
      }
      console.log('');
    } catch (error) {
      console.error(`  ! 初次读取仓库失败：${error.message}`);
    }

    if (options.open) {
      openBrowser(url);
      console.log('  ↗ 已请求打开默认浏览器。');
      console.log('');
    }
  });
}

start().catch((error) => {
  console.error(`\n  ✖ ${error.message}\n`);
  if (DESKTOP && process.stdin.isTTY) {
    console.error('  按 Enter 退出…');
    process.stdin.resume();
    process.stdin.once('data', () => process.exit(1));
  } else {
    process.exit(1);
  }
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1000).unref();
  });
}
