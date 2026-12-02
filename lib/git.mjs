import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const execFileAsync = promisify(execFile);

const RS = '\x1e';
const FS = '\x1f';
const FIELD_SEP = '%x1f';

export class GitError extends Error {
  constructor(message, { code = 1, stdout = '', stderr = '', args = [] } = {}) {
    super(message);
    this.name = 'GitError';
    this.code = code;
    this.stdout = stdout;
    this.stderr = stderr;
    this.args = args;
  }
}

function firstLine(text) {
  return String(text || '').trim().split(/\r?\n/)[0] || '';
}

function parseNumstatEntries(raw, { hasHeader = false } = {}) {
  const files = [];
  let body = raw;
  if (hasHeader) {
    const nul = raw.indexOf('\0');
    body = raw.slice(nul + 1);
  }
  for (const token of body.split('\0')) {
    if (!token) continue;
    const t1 = token.indexOf('\t');
    if (t1 === -1) continue;
    const t2 = token.indexOf('\t', t1 + 1);
    if (t2 === -1) continue;
    const addRaw = token.slice(0, t1);
    const delRaw = token.slice(t1 + 1, t2);
    const filePath = token.slice(t2 + 1);
    if (!filePath) continue;
    const additions = addRaw === '-' ? 0 : Number(addRaw) || 0;
    const deletions = delRaw === '-' ? 0 : Number(delRaw) || 0;
    files.push({ path: filePath, additions, deletions, binary: addRaw === '-' || delRaw === '-' });
  }
  return files;
}

function parseNameStatusEntries(raw, { hasHeader = false } = {}) {
  let body = raw;
  if (hasHeader) {
    const nul = raw.indexOf('\0');
    body = raw.slice(nul + 1);
  }
  const tokens = body.split('\0');
  const entries = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const status = tokens[i];
    if (!status || !/^[A-Z][0-9]*$/.test(status)) continue;
    const filePath = tokens[i + 1];
    if (!filePath) continue;
    i += 1;
    entries.push({ path: filePath, status });
  }
  return entries;
}

function normalizeStatus(status) {
  switch (status) {
    case 'A':
      return 'A';
    case 'D':
      return 'D';
    case 'R':
    case 'C':
      return 'M';
    case 'T':
      return 'M';
    default:
      return 'M';
  }
}

export class Repo {
  constructor(dir, { maxCommits = 2500 } = {}) {
    this.dir = path.resolve(dir);
    this.maxCommits = maxCommits;
  }

  async run(args, opts = {}) {
    const {
      allowFail = false,
      input,
      maxBuffer = 48 * 1024 * 1024,
      env = {},
      encoding = 'utf8',
    } = opts;
    try {
      const result = await execFileAsync(
        'git',
        ['-C', this.dir, '-c', 'core.quotepath=false', ...args],
        {
          cwd: this.dir,
          windowsHide: true,
          maxBuffer,
          encoding,
          input,
          env: {
            ...process.env,
            GIT_TERMINAL_PROMPT: '0',
            GIT_PAGER: 'cat',
            GIT_OPTIONAL_LOCKS: '1',
            ...env,
          },
        },
      );
      return { code: 0, stdout: result.stdout, stderr: result.stderr };
    } catch (error) {
      const code = typeof error.code === 'number' ? error.code : 1;
      const stdout = error.stdout || (encoding === 'buffer' ? Buffer.alloc(0) : '');
      const stderr = error.stderr || '';
      if (allowFail) {
        return { code, stdout, stderr, error };
      }
      const detail = firstLine(stderr) || firstLine(String(error.message || ''));
      throw new GitError(detail || 'git 命令执行失败', { code, stdout, stderr, args });
    }
  }

  async text(args, opts = {}) {
    const res = await this.run(args, opts);
    return String(res.stdout).replace(/\s+$/, '');
  }

  async verify() {
    const res = await this.run(['rev-parse', '--show-toplevel'], { allowFail: true });
    if (res.code !== 0) return null;
    return path.resolve(String(res.stdout).trim());
  }

  async hasCommits() {
    const res = await this.run(['rev-parse', '--verify', '-q', 'HEAD'], { allowFail: true });
    return res.code === 0;
  }

  async head() {
    const res = await this.run(['rev-parse', '--verify', '-q', 'HEAD'], { allowFail: true });
    return res.code === 0 ? String(res.stdout).trim() : null;
  }

  async headBranch() {
    const res = await this.run(['symbolic-ref', '--short', '-q', 'HEAD'], { allowFail: true });
    return res.code === 0 ? String(res.stdout).trim() : null;
  }

  async branches() {
    const out = await this.text(['for-each-ref', '--format=%(refname:short)\t%(objectname)\t%(upstream:short)', 'refs/heads']);
    if (!out) return [];
    return out.split('\n').map((line) => {
      const [name, sha, upstream] = line.split('\t');
      return { name, sha, upstream: upstream || null };
    }).filter((b) => b.name && b.sha);
  }

  async tags() {
    const out = await this.text(['for-each-ref', '--format=%(refname:short)\t%(objectname)', 'refs/tags']);
    if (!out) return [];
    return out.split('\n').map((line) => {
      const [name, sha] = line.split('\t');
      return { name, sha };
    }).filter((t) => t.name && t.sha);
  }

  async dirty() {
    const out = await this.run(['status', '--porcelain=v1', '-z', '--untracked-files=all'], { allowFail: true });
    const tokens = String(out.stdout || '').split('\0');
    const entries = [];
    let staged = 0;
    let unstaged = 0;
    let untracked = 0;
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i];
      if (!token) continue;
      const x = token[0];
      const y = token[1];
      const filePath = token.slice(3);
      if (x === '?' && y === '?') {
        untracked += 1;
        entries.push({ path: filePath, status: '??' });
      } else if (x === '!') {
        continue;
      } else {
        if (x !== ' ') staged += 1;
        if (y !== ' ') unstaged += 1;
        entries.push({ path: filePath, status: `${x}${y}` });
        if (['R', 'C'].includes(x) || ['R', 'C'].includes(y)) {
          i += 1; // skip original path token
        }
      }
    }
    const mergeHead = await this.run(['rev-parse', '--verify', '-q', 'MERGE_HEAD'], { allowFail: true });
    const conflicts = await this.unmergedFiles();
    return {
      entries: entries.slice(0, 500),
      entryCount: entries.length,
      staged,
      unstaged,
      untracked,
      clean: entries.length === 0,
      mergeInProgress: mergeHead.code === 0,
      conflicts,
    };
  }

  async unmergedFiles() {
    const res = await this.run(['diff', '--name-only', '-z', '--diff-filter=U'], { allowFail: true });
    return String(res.stdout || '').split('\0').filter(Boolean);
  }

  async identityConfig() {
    const name = await this.run(['config', '--get', 'user.name'], { allowFail: true });
    const email = await this.run(['config', '--get', 'user.email'], { allowFail: true });
    return {
      name: name.code === 0 ? String(name.stdout).trim() : '',
      email: email.code === 0 ? String(email.stdout).trim() : '',
    };
  }

  async identityArgs() {
    const { name, email } = await this.identityConfig();
    if (name && email) return [];
    return [
      '-c', `user.name=${name || 'SessionGit'}`,
      '-c', `user.email=${email || 'sessiongit@localhost'}`,
    ];
  }

  async logMeta() {
    const format = [
      '%H', '%P', '%an', '%ae', '%at', '%ct', '%s', '%D', '%b',
    ].join(FIELD_SEP) + RS;
    const res = await this.run([
      'log', '--exclude=refs/stash', '--all', '--date-order', `--max-count=${this.maxCommits}`,
      `--format=${format}`,
    ], { allowFail: true });
    if (res.code !== 0) return { commits: [], error: firstLine(res.stderr) };
    const raw = String(res.stdout || '');
    const commits = [];
    for (const chunk of raw.split(RS)) {
      const body = chunk.replace(/^\r?\n/, '');
      if (!body.trim()) continue;
      const fields = body.split(FS);
      if (fields.length < 9) continue;
      const [sha, parentsRaw, author, email, ts, cts, subject, decoration, ...bodyParts] = fields;
      commits.push({
        sha,
        parents: parentsRaw ? parentsRaw.split(' ').filter(Boolean) : [],
        author,
        email,
        ts: Number(ts) || 0,
        commitTs: Number(cts) || Number(ts) || 0,
        subject,
        decoration: decoration || '',
        body: bodyParts.join(FS).replace(/\s+$/, ''),
      });
    }
    return { commits, error: null };
  }

  async numstatMap() {
    const res = await this.run([
      'log', '--exclude=refs/stash', '--all', '--date-order', `--max-count=${this.maxCommits}`,
      '--no-renames', '--numstat', '-z', `--format=${RS}%H`,
    ], { allowFail: true });
    const map = new Map();
    if (res.code !== 0) return map;
    const raw = String(res.stdout || '');
    for (const chunk of raw.split(RS)) {
      if (!chunk) continue;
      const nul = chunk.indexOf('\0');
      if (nul === -1) continue;
      const sha = chunk.slice(0, nul);
      if (!/^[0-9a-f]{4,64}$/i.test(sha)) continue;
      map.set(sha, parseNumstatEntries(chunk.slice(nul + 1)));
    }
    return map;
  }

  async nameStatusMap() {
    const res = await this.run([
      'log', '--exclude=refs/stash', '--all', '--date-order', `--max-count=${this.maxCommits}`,
      '--no-renames', '--name-status', '-z', `--format=${RS}%H`,
    ], { allowFail: true });
    const map = new Map();
    if (res.code !== 0) return map;
    const raw = String(res.stdout || '');
    for (const chunk of raw.split(RS)) {
      if (!chunk) continue;
      const nul = chunk.indexOf('\0');
      if (nul === -1) continue;
      const sha = chunk.slice(0, nul);
      if (!/^[0-9a-f]{4,64}$/i.test(sha)) continue;
      map.set(sha, parseNameStatusEntries(chunk.slice(nul + 1)));
    }
    return map;
  }

  async diffTreeStats(parent, sha) {
    const nameRes = await this.run(['diff', '--no-renames', '--name-status', '-z', parent, sha], { allowFail: true });
    const numRes = await this.run(['diff', '--no-renames', '--numstat', '-z', parent, sha], { allowFail: true });
    if (nameRes.code !== 0 || numRes.code !== 0) return [];
    const statuses = parseNameStatusEntries(String(nameRes.stdout || ''));
    const numbers = parseNumstatEntries(String(numRes.stdout || ''));
    const statusByPath = new Map(statuses.map((s) => [s.path, s.status]));
    return numbers.map((n) => ({
      ...n,
      status: normalizeStatus(statusByPath.get(n.path) || 'M'),
    }));
  }

  async history() {
    const meta = await this.logMeta();
    if (meta.error) {
      return { commits: [], truncated: false, warning: meta.error };
    }
    const [numstats, statuses] = await Promise.all([this.numstatMap(), this.nameStatusMap()]);
    const commits = meta.commits.map((commit) => {
      const stats = numstats.get(commit.sha) || [];
      const statusList = statuses.get(commit.sha) || [];
      const statusByPath = new Map(statusList.map((s) => [s.path, s.status]));
      let files = stats.map((entry) => ({
        path: entry.path,
        status: normalizeStatus(statusByPath.get(entry.path) || 'M'),
        oldPath: null,
        additions: entry.additions,
        deletions: entry.deletions,
        binary: entry.binary,
      }));
      if (files.length === 0 && statusList.length > 0) {
        files = statusList.map((entry) => ({
          path: entry.path,
          status: normalizeStatus(entry.status),
          oldPath: null,
          additions: 0,
          deletions: 0,
          binary: false,
        }));
      }
      return { ...commit, files };
    });

    // Merge commits have no diff in `git log --numstat`. Diff them against the
    // first parent so the grove can show the changes a merge introduced.
    const merges = commits.filter((c) => c.parents.length > 1 && c.files.length === 0);
    await Promise.all(merges.map(async (commit) => {
      commit.files = await this.diffTreeStats(commit.parents[0], commit.sha);
    }));

    for (const commit of commits) {
      commit.stats = commit.files.reduce((acc, file) => {
        acc.files += 1;
        acc.additions += file.additions;
        acc.deletions += file.deletions;
        return acc;
      }, { files: 0, additions: 0, deletions: 0 });
    }

    commits.reverse(); // oldest first, playback order
    const truncated = meta.commits.length >= this.maxCommits;
    return {
      commits,
      truncated,
      warning: truncated ? `历史较长，仅载入最近 ${this.maxCommits} 个提交` : null,
    };
  }

  async snapshot(sha, { limit = 6000 } = {}) {
    const out = await this.text([
      'ls-tree', '-r', '-l', '-z', sha,
    ]);
    const entries = [];
    let truncated = false;
    for (const token of out.split('\0')) {
      if (!token) continue;
      const tab = token.indexOf('\t');
      if (tab === -1) continue;
      const meta = token.slice(0, tab).split(/\s+/);
      const filePath = token.slice(tab + 1);
      if (meta.length < 4) continue;
      const [mode, type, oid, size] = meta;
      entries.push({
        path: filePath,
        name: filePath.split('/').pop(),
        dir: filePath.includes('/') ? filePath.slice(0, filePath.lastIndexOf('/')) : '',
        mode,
        type,
        oid,
        size: size === '-' ? 0 : Number(size) || 0,
        executable: mode === '100755',
        symlink: mode === '120000',
      });
      if (entries.length >= limit) {
        truncated = true;
        break;
      }
    }
    entries.sort((a, b) => a.path.localeCompare(b.path, 'zh-Hans-CN'));
    return { entries, truncated };
  }

  async fileContent(sha, filePath, { maxBytes = 320 * 1024 } = {}) {
    const spec = `${sha}:${filePath}`;
    const sizeRes = await this.run(['cat-file', '-s', spec], { allowFail: true });
    if (sizeRes.code !== 0) {
      return { missing: true, size: 0, binary: false, tooLarge: false, content: '', truncated: false };
    }
    const size = Number(String(sizeRes.stdout).trim()) || 0;
    if (size > maxBytes) {
      return { size, binary: false, tooLarge: true, content: '', truncated: true, missing: false };
    }
    const blob = await this.run(['cat-file', 'blob', spec], {
      allowFail: true,
      encoding: 'buffer',
      maxBuffer: maxBytes + 1024,
    });
    if (blob.code !== 0) {
      return { missing: true, size, binary: false, tooLarge: false, content: '', truncated: false };
    }
    const buffer = Buffer.isBuffer(blob.stdout) ? blob.stdout : Buffer.from(blob.stdout || '');
    const sample = buffer.subarray(0, Math.min(buffer.length, 8000));
    const binary = sample.includes(0);
    if (binary) {
      return { size, binary: true, tooLarge: false, content: '', truncated: false, missing: false };
    }
    let content;
    try {
      content = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
    } catch {
      content = buffer.toString('utf8');
    }
    return {
      size,
      binary: false,
      tooLarge: false,
      content,
      truncated: false,
      missing: false,
      lines: content ? content.split('\n').length : 0,
    };
  }

  async fileDiff(sha, filePath, { parent = null, context = 3 } = {}) {
    let res;
    if (parent) {
      res = await this.run([
        'diff', '--no-color', '--no-ext-diff', `-U${context}`, '--no-renames',
        parent, sha, '--', filePath,
      ], { allowFail: true });
    } else {
      // Root commits have no parent. `git show` renders their patch against the
      // empty tree without needing to materialise an empty tree object.
      res = await this.run([
        'show', '--no-color', '--no-ext-diff', `-U${context}`, '--no-renames',
        '--format=', sha, '--', filePath,
      ], { allowFail: true });
    }
    if (res.code !== 0) {
      return { patch: '', error: firstLine(res.stderr) || '读取改动失败' };
    }
    return { patch: String(res.stdout || '') };
  }

  async commitDetail(sha) {
    const out = await this.text([
      'show', '-s', '--no-color',
      `--format=%H${RS}%P${RS}%an${RS}%ae${RS}%at${RS}%s${RS}%b`, sha,
    ]);
    const [hash, parents, author, email, ts, subject, ...bodyParts] = out.split(RS);
    return {
      sha: hash || sha,
      parents: parents ? parents.split(' ').filter(Boolean) : [],
      author,
      email,
      ts: Number(ts) || 0,
      subject,
      body: bodyParts.join(RS).trim(),
      diff: '',
    };
  }

  async checkoutDetached(sha) {
    const res = await this.run(['-c', 'advice.detachedHead=false', 'checkout', '--detach', sha], { allowFail: true });
    if (res.code !== 0) {
      throw new GitError(firstLine(res.stderr) || '检出失败', { code: res.code, stderr: res.stderr, stdout: res.stdout });
    }
    return { detached: true, ref: String(await this.head()) };
  }

  async checkoutBranch(name) {
    const res = await this.run(['checkout', name], { allowFail: true });
    if (res.code !== 0) {
      throw new GitError(firstLine(res.stderr) || `切换到分支 ${name} 失败`, { code: res.code, stderr: res.stderr, stdout: res.stdout });
    }
    return { branch: name };
  }

  async createBranch(name, sha, { switchTo = true } = {}) {
    const check = await this.run(['check-ref-format', '--branch', name], { allowFail: true });
    if (check.code !== 0) {
      throw new GitError('分支名不合法', { code: check.code, stderr: check.stderr });
    }
    const exists = await this.run(['rev-parse', '--verify', '-q', `refs/heads/${name}`], { allowFail: true });
    if (exists.code === 0) {
      throw new GitError(`分支 ${name} 已存在`, { code: 409 });
    }
    const args = switchTo ? ['checkout', '-b', name, sha] : ['branch', name, sha];
    const res = await this.run(args, { allowFail: true });
    if (res.code !== 0) {
      throw new GitError(firstLine(res.stderr) || '创建分支失败', { code: res.code, stderr: res.stderr, stdout: res.stdout });
    }
    return { branch: name, switched: switchTo };
  }

  async restoreSnapshot(sha) {
    const res = await this.run(['restore', `--source=${sha}`, '--worktree', '--', ':/'], { allowFail: true });
    if (res.code !== 0) {
      throw new GitError(firstLine(res.stderr) || '恢复工作区失败', { code: res.code, stderr: res.stderr, stdout: res.stdout });
    }
    return { restoredFrom: sha };
  }

  async stashPush(message) {
    const res = await this.run(['stash', 'push', '--include-untracked', '-m', message], { allowFail: true });
    if (res.code !== 0) {
      throw new GitError(firstLine(res.stderr) || '自动贮藏失败', { code: res.code, stderr: res.stderr, stdout: res.stdout });
    }
    const noChanges = /No local changes/i.test(String(res.stdout));
    let ref = null;
    if (!noChanges) {
      const refRes = await this.run(['rev-parse', '--verify', '-q', 'refs/stash'], { allowFail: true });
      if (refRes.code === 0) ref = String(refRes.stdout).trim();
    }
    return { stashed: !noChanges, ref, output: String(res.stdout).trim() };
  }

  async stashList(limit = 10) {
    const res = await this.run(['stash', 'list', '--format=%gd%x1f%gs', '-n', String(limit)], { allowFail: true });
    if (res.code !== 0) return [];
    return String(res.stdout || '').split('\n').filter(Boolean).map((line) => {
      const [ref, message] = line.split(FS);
      return { ref, message };
    });
  }

  async stashPop() {
    const res = await this.run(['stash', 'pop'], { allowFail: true });
    if (res.code !== 0) {
      throw new GitError(firstLine(res.stderr) || '恢复贮藏失败', { code: res.code, stderr: res.stderr, stdout: res.stdout });
    }
    return { output: String(res.stdout).trim() };
  }

  async mergePreview(source) {
    const res = await this.run(['merge-tree', '--write-tree', '--no-messages', '--name-only', '-z', 'HEAD', source], { allowFail: true });
    if (res.code === 0) {
      const stdout = String(res.stdout || '');
      return { clean: true, tree: stdout.split('\0')[0].trim(), conflicts: [] };
    }
    if (res.code === 1) {
      const tokens = String(res.stdout || '').split('\0').map((value) => value.trim()).filter(Boolean);
      return {
        clean: false,
        tree: tokens[0] || null,
        conflicts: [...new Set(tokens.slice(1))].slice(0, 200),
      };
    }
    throw new GitError(firstLine(res.stderr) || '冲突预检失败', { code: res.code, stderr: res.stderr, stdout: res.stdout });
  }

  async merge(source, { message = '' } = {}) {
    const before = await this.head();
    const identity = await this.identityArgs();
    const args = [...identity, 'merge', '--no-ff', '--no-edit'];
    if (message) args.push('-m', message);
    args.push(source);
    const res = await this.run(args, { allowFail: true });
    if (res.code === 0) {
      const head = await this.head();
      const noop = head === before || /Already up to date/i.test(String(res.stdout || ''));
      return { merged: !noop, noop, head, output: String(res.stdout).trim() };
    }
    const conflicts = await this.unmergedFiles();
    if (conflicts.length > 0) {
      return {
        merged: false,
        conflict: true,
        conflicts,
        output: String(res.stdout).trim(),
        stderr: String(res.stderr).trim(),
      };
    }
    throw new GitError(firstLine(res.stderr) || '合并失败', { code: res.code, stderr: res.stderr, stdout: res.stdout });
  }

  async resolveConflict(filePath, side) {
    const conflicts = await this.unmergedFiles();
    if (!conflicts.includes(filePath)) {
      throw new GitError('该文件当前不在冲突列表中，请刷新后重试', { code: 409 });
    }
    let res;
    if (side === 'delete') {
      res = await this.run(['rm', '-f', '--', filePath], { allowFail: true });
    } else if (side === 'ours' || side === 'theirs') {
      res = await this.run(['checkout', `--${side}`, '--', filePath], { allowFail: true });
      if (res.code === 0) {
        await this.run(['add', '--', filePath], { allowFail: true });
      }
    } else {
      throw new GitError('未知的冲突处理方式', { code: 400 });
    }
    if (res.code !== 0) {
      throw new GitError(firstLine(res.stderr) || '解决冲突失败，可能需要手动处理', { code: res.code, stderr: res.stderr });
    }
    return { remaining: await this.unmergedFiles() };
  }

  async mergeContinue() {
    const conflicts = await this.unmergedFiles();
    if (conflicts.length > 0) {
      throw new GitError(`仍有 ${conflicts.length} 个文件未解决`, { code: 409 });
    }
    const mergeHead = await this.run(['rev-parse', '--verify', '-q', 'MERGE_HEAD'], { allowFail: true });
    if (mergeHead.code !== 0) {
      throw new GitError('当前没有进行中的合并', { code: 409 });
    }
    const identity = await this.identityArgs();
    const res = await this.run(['-c', 'core.editor=true', ...identity, 'commit', '--no-edit'], { allowFail: true });
    if (res.code !== 0) {
      throw new GitError(firstLine(res.stderr) || '完成合并失败', { code: res.code, stderr: res.stderr, stdout: res.stdout });
    }
    return { merged: true, head: await this.head() };
  }

  async mergeAbort() {
    const res = await this.run(['merge', '--abort'], { allowFail: true });
    if (res.code !== 0) {
      throw new GitError(firstLine(res.stderr) || '中止合并失败', { code: res.code, stderr: res.stderr, stdout: res.stdout });
    }
    return { aborted: true };
  }

  async addWorktree(sha) {
    const repoName = path.basename(this.dir).replace(/[^\w.-]+/g, '-');
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const suffix = Math.random().toString(36).slice(2, 6);
    const base = path.join(os.tmpdir(), 'sessiongit-worktrees');
    await mkdir(base, { recursive: true });
    const target = path.join(base, `${repoName}-${stamp}-${sha.slice(0, 8)}-${suffix}`);
    const res = await this.run(['worktree', 'add', '--detach', target, sha], { allowFail: true });
    if (res.code !== 0) {
      throw new GitError(firstLine(res.stderr) || '创建工作树失败', { code: res.code, stderr: res.stderr, stdout: res.stdout });
    }
    return { path: target, sha };
  }

  async forwardBranch() {
    return { branch: await this.headBranch(), head: await this.head() };
  }
}

export { RS, FS };
