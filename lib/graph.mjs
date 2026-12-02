import { looksLikeAiAuthor } from './sessions.mjs';

export function buildCommitGraph({ commits, branches, tags, head, headBranch }) {
  const bySha = new Map(commits.map((commit) => [commit.sha, commit]));
  const warnings = [];

  const short = (sha) => (sha ? sha.slice(0, 7) : '');
  for (const commit of commits) {
    commit.short = short(commit.sha);
    commit.iso = commit.ts ? new Date(commit.ts * 1000).toISOString() : null;
    commit.actor = looksLikeAiAuthor(commit.author, commit.email) ? 'ai' : 'human';
    commit.containedBy = [];
    commit.refs = [];
    commit.isHead = commit.sha === head;
    commit.onHead = false;
  }

  // Which branches contain each commit (walk ancestors from each branch tip).
  for (const branch of branches) {
    const tip = bySha.get(branch.sha);
    if (!tip) {
      if (commits.length) warnings.push(`分支 ${branch.name} 的最新提交不在载入的历史范围内`);
      continue;
    }
    const seen = new Set();
    const stack = [branch.sha];
    while (stack.length) {
      const sha = stack.pop();
      if (seen.has(sha)) continue;
      seen.add(sha);
      const commit = bySha.get(sha);
      if (!commit) continue;
      commit.containedBy.push(branch.name);
      for (const parent of commit.parents) {
        if (bySha.has(parent)) stack.push(parent);
      }
    }
  }
  const branchOrder = new Map();
  branches.forEach((branch, index) => branchOrder.set(branch.name, branch.name === headBranch ? -1 : index));
  for (const commit of commits) {
    commit.containedBy = [...new Set(commit.containedBy)].sort((a, b) => {
      const av = branchOrder.has(a) ? branchOrder.get(a) : 999;
      const bv = branchOrder.has(b) ? branchOrder.get(b) : 999;
      if (av !== bv) return av - bv;
      return a.localeCompare(b);
    });
  }

  // Which commits sit on HEAD (useful to disable no-op merges).
  if (head) {
    const seen = new Set();
    const stack = [head];
    while (stack.length) {
      const sha = stack.pop();
      if (seen.has(sha)) continue;
      seen.add(sha);
      const commit = bySha.get(sha);
      if (!commit) continue;
      commit.onHead = true;
      for (const parent of commit.parents) {
        if (bySha.has(parent)) stack.push(parent);
      }
    }
  }

  // Refs attached to commits.
  for (const branch of branches) {
    const commit = bySha.get(branch.sha);
    if (!commit) continue;
    commit.refs.push({ type: 'branch', name: branch.name, isHead: branch.name === headBranch });
  }
  for (const tag of tags) {
    const commit = bySha.get(tag.sha);
    if (!commit) continue;
    commit.refs.push({ type: 'tag', name: tag.name });
  }
  if (head && !headBranch && bySha.has(head)) {
    bySha.get(head).refs.push({ type: 'head', name: 'HEAD' });
  }
  for (const commit of commits) {
    commit.refs.sort((a, b) => {
      const rank = { head: 0, branch: 1, tag: 2 };
      if (rank[a.type] !== rank[b.type]) return rank[a.type] - rank[b.type];
      return a.name.localeCompare(b.name);
    });
  }

  // Lane layout (standard git-graph lane assignment, newest first).
  const newestFirst = [...commits].reverse();
  const lanes = [];
  for (const commit of newestFirst) {
    let lane = lanes.indexOf(commit.sha);
    if (lane === -1) {
      lane = lanes.indexOf(null);
      if (lane === -1) lane = lanes.length;
      lanes[lane] = commit.sha;
    }
    commit.lane = lane;
    const knownParents = commit.parents.filter((parent) => bySha.has(parent));
    if (knownParents.length === 0) {
      lanes[lane] = null;
      continue;
    }
    lanes[lane] = knownParents[0];
    for (const parent of knownParents.slice(1)) {
      if (lanes.includes(parent)) continue;
      let free = lanes.indexOf(null);
      if (free === -1) free = lanes.length;
      lanes[free] = parent;
    }
  }
  const laneCount = Math.max(1, lanes.length, ...commits.map((c) => (c.lane ?? 0) + 1));

  return { laneCount, warnings };
}

export function attachSessions(commits, sessions, warnings = []) {
  const bySha = new Map(commits.map((commit) => [commit.sha, commit]));
  const indexBySha = new Map(commits.map((commit, index) => [commit.sha, index]));
  const claimed = new Map();

  const resolveCommit = (ref) => {
    if (bySha.has(ref)) return bySha.get(ref);
    if (typeof ref !== 'string' || ref.length < 4) return null;
    const matches = commits.filter((commit) => commit.sha.startsWith(ref));
    return matches.length === 1 ? matches[0] : null;
  };

  const prepared = [];
  for (const session of sessions) {
    const turns = [];
    for (const turn of session.turns) {
      const commit = resolveCommit(turn.commit);
      if (!commit) {
        warnings.push(`会话「${session.title}」引用的提交 ${turn.commit} 不存在，已跳过该轮`);
        continue;
      }
      if (claimed.has(commit.sha)) {
        warnings.push(`提交 ${commit.short} 同时出现在多个对话轮次中，仅保留第一次`);
        continue;
      }
      claimed.set(commit.sha, session.id);
      turns.push({
        ...turn,
        commit: commit.sha,
        commitIndex: indexBySha.get(commit.sha),
        short: commit.short,
        subject: commit.subject,
        ts: commit.ts,
        author: commit.author,
        actor: turn.actor === 'human' ? 'human' : 'ai',
        files: commit.files,
        stats: commit.stats,
        human: session.human,
        ai: session.ai,
        model: turn.model || session.model,
      });
    }
    if (!turns.length) continue;
    turns.sort((a, b) => a.commitIndex - b.commitIndex || a.order - b.order);
    turns.forEach((turn, index) => {
      turn.number = index + 1;
      turn.total = turns.length;
    });
    prepared.push({
      ...session,
      turns,
      turnCount: turns.length,
      firstIndex: turns[0].commitIndex,
      lastIndex: turns[turns.length - 1].commitIndex,
      startedAt: session.startedAt || turns[0].ts,
      endedAt: turns[turns.length - 1].ts,
      files: [...new Set(turns.flatMap((turn) => turn.files.map((file) => file.path)))],
    });
  }

  prepared.sort((a, b) => a.firstIndex - b.firstIndex || a.title.localeCompare(b.title));

  prepared.forEach((session, sessionIndex) => {
    session.sessionIndex = sessionIndex;
    for (const turn of session.turns) {
      turn.sessionId = session.id;
      turn.sessionIndex = sessionIndex;
      turn.sessionTitle = session.title;
      turn.sessionSummary = session.summary;
      const commit = bySha.get(turn.commit);
      if (commit && !commit.session) {
        commit.session = {
          id: session.id,
          title: session.title,
          sessionIndex,
          turn: turn.number,
          total: turn.total,
          prompt: turn.prompt,
          response: turn.response,
          summary: turn.summary,
          actor: turn.actor,
          human: session.human,
          ai: session.ai,
          model: turn.model || session.model,
        };
      }
    }
  });

  const allTurns = prepared
    .flatMap((session) => session.turns)
    .sort((a, b) => a.commitIndex - b.commitIndex || a.sessionIndex - b.sessionIndex || a.number - b.number);

  return { sessions: prepared, turns: allTurns };
}

export function buildMeta({ commits, sessions, turns, repoPath }) {
  const files = new Set();
  let additions = 0;
  let deletions = 0;
  for (const commit of commits) {
    additions += commit.stats.additions;
    deletions += commit.stats.deletions;
    for (const file of commit.files) files.add(file.path);
  }
  return {
    commitCount: commits.length,
    fileCount: files.size,
    additions,
    deletions,
    sessionCount: sessions.length,
    turnCount: turns.length,
    firstTs: commits.length ? commits[0].ts : null,
    lastTs: commits.length ? commits[commits.length - 1].ts : null,
    repoPath,
  };
}
