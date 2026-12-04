import {
  fetchState,
  fetchSnapshot,
  fetchFile,
  fetchFileDiff,
  runAction,
  fetchDialogueHints,
  importDialogue as runDialogueImport,
} from './api.js';
import { GroveRenderer } from './grove.js';
import { DagRenderer, LANE_COLORS } from './dag.js';
import {
  $, el, icon, clear, formatDate, formatDateTime, formatTime, formatBytes,
  shortSha, debounce, clamp, parseDiff, statusLabel, fileStatusClass, copyText,
} from './util.js';

/* --------------------------------------------------------------------------
   DOM
   -------------------------------------------------------------------------- */

const dom = {
  bootScreen: $('#bootScreen'),
  bootStatus: $('#bootStatus'),
  repoName: $('#repoName'),
  repoPath: $('#repoPath'),
  repoDot: $('#repoDot'),
  readOnlyBadge: $('#readOnlyBadge'),
  branchPicker: $('#branchPicker'),
  branchButton: $('#branchButton'),
  branchLabel: $('#branchLabel'),
  branchMenu: $('#branchMenu'),
  refreshBtn: $('#refreshBtn'),
  helpBtn: $('#helpBtn'),
  sessionsToggle: $('#sessionsToggle'),
  sessionsPanel: $('#sessionsPanel'),
  sessionCount: $('#sessionCount'),
  sessionSearch: $('#sessionSearch'),
  followBtn: $('#followBtn'),
  dialogueImportBtn: $('#dialogueImportBtn'),
  sessionsNote: $('#sessionsNote'),
  sessionsScroll: $('#sessionsScroll'),
  sessionsList: $('#sessionsList'),
  sessionsEmpty: $('#sessionsEmpty'),
  sessionsMeta: $('#sessionsMeta'),
  viewToggle: $('#viewToggle'),
  rotateBtn: $('#rotateBtn'),
  statCommits: $('#statCommits'),
  statFiles: $('#statFiles'),
  statTurns: $('#statTurns'),
  groveCanvas: $('#groveCanvas'),
  groveStage: $('#groveStage'),
  groveBubble: $('#groveBubble'),
  groveFooter: $('#groveFooter'),
  groveEmpty: $('#groveEmpty'),
  groveHint: $('#groveHint'),
  groveTooltip: $('#groveTooltip'),
  playBtn: $('#playBtn'),
  playIconUse: $('#playIconUse'),
  stepBackBtn: $('#stepBackBtn'),
  stepFwdBtn: $('#stepFwdBtn'),
  nowIndex: $('#nowIndex'),
  nowTime: $('#nowTime'),
  nowRefs: $('#nowRefs'),
  nowSubject: $('#nowSubject'),
  nowMeta: $('#nowMeta'),
  speedGroup: $('#speedGroup'),
  loopBtn: $('#loopBtn'),
  scrubber: $('#scrubber'),
  scrubTicks: $('#scrubTicks'),
  firstDate: $('#firstDate'),
  lastDate: $('#lastDate'),
  inspectorTitle: $('#inspectorTitle'),
  headBadge: $('#headBadge'),
  mergeBanner: $('#mergeBanner'),
  mergeBannerText: $('#mergeBannerText'),
  resolveMergeBtn: $('#resolveMergeBtn'),
  commitSummary: $('#commitSummary'),
  inspectorTabs: $('#inspectorTabs'),
  tabBody: $('#tabBody'),
  dagCanvas: $('#dagCanvas'),
  dagScroll: $('#dagScroll'),
  dagBranches: $('#dagBranches'),
  dagHint: $('#dagHint'),
  laneLegend: $('#laneLegend'),
  toastRoot: $('#toastRoot'),
  modalRoot: $('#modalRoot'),
};

/* --------------------------------------------------------------------------
   State
   -------------------------------------------------------------------------- */

const state = {
  data: null,
  fullCommits: [],
  commits: [],
  indexBySha: new Map(),
  visibleTurns: [],
  view: 'all',
  tab: 'chat',
  playhead: 0,
  activeIndex: -1,
  selectedSha: null,
  playing: true,
  speed: 1,
  loop: true,
  follow: true,
  autoRotate: true,
  search: '',
  diffFile: null,
  snapshotFile: null,
  snapshots: new Map(),
  diffCache: new Map(),
  fileCache: new Map(),
  inflight: new Map(),
  cardMap: new Map(),
  groupMap: new Map(),
  activeCard: null,
  bubbleKey: '',
  lastInspectorSha: null,
  lastSnapshotSha: null,
  renderToken: 0,
  lastFrame: performance.now(),
  rafStarted: false,
  refreshing: false,
  scrubbing: false,
  modal: null,
};

let grove;
let dag;
let dagTooltip;

const params = new URLSearchParams(location.search);
const prefersReducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/* --------------------------------------------------------------------------
   Small UI helpers
   -------------------------------------------------------------------------- */

function toast(kind, title, message = '', duration = 5200) {
  const tone = kind === 'error' ? 'error' : kind === 'info' ? 'info' : 'success';
  const iconName = tone === 'error' ? 'warning' : tone === 'info' ? 'spark' : 'check';
  const node = el('div', { class: `toast ${tone}` },
    el('div', { class: 'toast-icon' }, icon(iconName)),
    el('div', {},
      el('strong', { text: title }),
      message ? el('p', { text: message }) : null,
    ),
  );
  dom.toastRoot.append(node);
  while (dom.toastRoot.children.length > 3) {
    dom.toastRoot.firstElementChild?.remove();
  }
  setTimeout(() => {
    node.classList.add('is-leaving');
    setTimeout(() => node.remove(), 220);
  }, duration);
}

function currentCommit() {
  return state.commits[state.activeIndex] || null;
}

function updatePlayIcon() {
  dom.playIconUse.setAttribute('href', state.playing ? '#i-pause' : '#i-play');
  dom.playBtn.title = state.playing ? '暂停播放 (空格)' : '开始播放 (空格)';
  dom.playBtn.setAttribute('aria-label', dom.playBtn.title);
  dom.playBtn.classList.toggle('is-playing', state.playing);
}

function setPlaying(value, { refresh = true } = {}) {
  if (!state.data) return;
  const next = Boolean(value);
  const changed = state.playing !== next;
  state.playing = next;
  updatePlayIcon();
  if (changed && !next && refresh) {
    const commit = currentCommit();
    if (commit) renderInspector(commit, { force: true, light: false });
  }
}

function syncUI() {
  updatePlayIcon();
  dom.followBtn.classList.toggle('is-active', state.follow);
  dom.rotateBtn.classList.toggle('is-active', state.autoRotate);
  dom.loopBtn.classList.toggle('is-active', state.loop);
  grove?.setAutoRotate(state.autoRotate);
  updateViewButtons();
  updateTabsUI();
  updateScrubber();
}

function updateScrubber() {
  const max = Math.max(0, state.commits.length - 1);
  if (dom.scrubber.max !== String(max)) dom.scrubber.max = String(max);
  dom.scrubber.value = String(state.playhead);
  const progress = state.commits.length === 0
    ? 0
    : (max > 0 ? clamp((state.playhead / max) * 100, 0, 100) : 100);
  dom.scrubber.style.setProperty('--progress', `${progress.toFixed(2)}%`);
}

function updateViewButtons() {
  dom.viewToggle.querySelectorAll('button').forEach((button) => {
    button.classList.toggle('is-active', button.dataset.view === state.view);
  });
}

function updateTabsUI() {
  dom.inspectorTabs.querySelectorAll('button').forEach((button) => {
    button.classList.toggle('is-active', button.dataset.tab === state.tab);
  });
}

function refLabel(refs) {
  if (!refs?.length) return '—';
  return refs.map((ref) => (ref.type === 'tag' ? ref.name : ref.name)).join(' · ');
}

function copyToClipboard(text, label = '已复制') {
  return copyText(text).then(() => {
    toast('success', label, text);
  }).catch(() => {
    toast('error', '复制失败', '浏览器拒绝了剪贴板访问');
  });
}

function isWritable() {
  if (!state.data) return false;
  if (state.data.readOnly) {
    toast('info', '当前是只读模式', '启动服务器时去掉 --read-only 才能使用时间机写入操作。');
    return false;
  }
  return true;
}

/* --------------------------------------------------------------------------
   Modal system
   -------------------------------------------------------------------------- */

function openModal({ kicker = '', title = '', body = [], actions = [], wide = false } = {}) {
  closeModal();
  const overlay = el('div', { class: 'modal-overlay' });
  const modal = el('div', { class: `modal${wide ? ' wide' : ''}` });
  const bodyEl = el('div', { class: 'modal-body' });
  const errorEl = el('div', { class: 'modal-error hidden' });
  const actionsEl = el('div', { class: 'modal-actions' });
  const closeButton = el('button', {
    class: 'modal-close',
    type: 'button',
    'aria-label': '关闭',
    onClick: () => close(),
  }, icon('close'));

  const head = el('div', { class: 'modal-head' },
    el('div', {},
      kicker ? el('p', { class: 'eyebrow', text: kicker }) : null,
      el('h2', { text: title }),
    ),
    closeButton,
  );

  for (const child of Array.isArray(body) ? body : [body]) {
    if (child === null || child === undefined) continue;
    bodyEl.append(child instanceof Node ? child : el('p', { text: String(child) }));
  }
  bodyEl.append(errorEl);

  const actionButtons = actions.map((spec) => {
    const button = el('button', {
      class: `btn ${spec.kind || 'ghost'}`,
      type: 'button',
      disabled: Boolean(spec.disabled),
    }, spec.label);
    button.addEventListener('click', async () => {
      if (!spec.onClick) {
        close();
        return;
      }
      const original = spec.label;
      button.disabled = true;
      button.replaceChildren(el('span', { class: 'spinner' }), '处理中…');
      errorEl.classList.add('hidden');
      try {
        await spec.onClick({ close, setError: (message) => {
          errorEl.textContent = message;
          errorEl.classList.remove('hidden');
        } });
      } catch (error) {
        errorEl.textContent = error?.message || '操作失败';
        errorEl.classList.remove('hidden');
        modal.scrollTop = 0;
      } finally {
        button.disabled = Boolean(spec.disabled);
        button.textContent = original;
      }
    });
    actionsEl.append(button);
    return button;
  });

  modal.append(head, bodyEl, actionsEl);
  overlay.append(modal);
  overlay.addEventListener('mousedown', (event) => {
    if (event.target === overlay) close();
  });
  dom.modalRoot.append(overlay);
  requestAnimationFrame(() => overlay.classList.add('is-open'));

  const focusTarget = modal.querySelector('input, textarea, button.primary');
  setTimeout(() => focusTarget?.focus(), 60);

  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    overlay.classList.remove('is-open');
    if (state.modal?.overlay === overlay) state.modal = null;
    setTimeout(() => overlay.remove(), 190);
  }

  const api = { overlay, modal, bodyEl, errorEl, close, actionButtons };
  state.modal = api;
  return api;
}

function closeModal() {
  state.modal?.close();
  state.modal = null;
}

function confirmAction({
  kicker = '确认操作',
  title,
  description,
  note = null,
  confirmLabel = '确认',
  kind = 'primary',
  stashOption = false,
  perform,
}) {
  const body = [el('p', { text: description })];
  if (note) body.push(el('div', { class: 'modal-note', text: note }));
  const dirty = state.data?.repo?.dirty;
  let stashInput = null;
  if (stashOption && dirty && !dirty.clean) {
    stashInput = el('input', { type: 'checkbox', checked: true });
    body.push(el('label', { class: 'check-row' },
      stashInput,
      el('div', {},
        el('strong', { text: '先自动贮藏当前改动' }),
        el('span', {
          text: `工作区有 ${dirty.entryCount} 项未提交改动。贮藏后操作才能继续，可以用 git stash 找回。`,
        }),
      ),
    ));
  }
  return openModal({
    kicker,
    title,
    body,
    actions: [
      { label: '取消', kind: 'ghost' },
      {
        label: confirmLabel,
        kind,
        onClick: async ({ close }) => {
          await perform({ stash: Boolean(stashInput?.checked) });
          close();
        },
      },
    ],
  });
}

/* --------------------------------------------------------------------------
   Data loading / timeline
   -------------------------------------------------------------------------- */

function filteredCommits() {
  if (!state.data) return [];
  if (state.view === 'current') {
    return state.fullCommits.filter((commit) => commit.onHead);
  }
  return state.fullCommits;
}

function applyData(data, { initial = false, initialIndex = 0, preferredSha = null } = {}) {
  state.data = data;
  state.fullCommits = data.commits || [];
  state.indexBySha = new Map(state.fullCommits.map((commit, index) => [commit.sha, index]));
  if (initial) {
    state.playhead = 0;
    if (!data.commits?.length) state.playing = false;
  }
  updateHeader();
  updateBranchMenu();
  updateStats();
  updateReadOnly();
  updateMergeBanner();
  renderDagBranches();
  applyTimeline({ initial, initialIndex, preferredSha });
  updateTabsUI();
  updatePlayIcon();
}

function applyTimeline({ initial = false, initialIndex = 0, preferredSha = null } = {}) {
  const previousSha = preferredSha || state.selectedSha;
  const commits = filteredCommits();
  state.commits = commits;
  state.indexBySha = new Map(commits.map((commit, index) => [commit.sha, index]));
  state.lastInspectorSha = null;
  state.lastSnapshotSha = null;
  state.activeCard = null;

  grove?.setData(commits);
  grove?.resize();
  const laneCount = Math.max(1, ...commits.map((commit) => (commit.lane || 0) + 1));
  dag?.setData(commits, {
    laneCount,
    selectedSha: previousSha,
    headSha: state.data?.repo?.head || null,
  });
  dag?.setSelected(previousSha, { reveal: false });

  state.visibleTurns = (state.data?.turns || [])
    .filter((turn) => state.indexBySha.has(turn.commit))
    .map((turn) => ({ ...turn, visibleIndex: state.indexBySha.get(turn.commit) }));

  buildTicks();
  updateDates();
  updateScrubber();
  updateViewButtons();
  updateDagLegend();
  updateDagHint();
  renderSessionList();

  const total = commits.length;
  dom.groveEmpty.classList.toggle('hidden', total > 0);
  dom.groveHint.classList.toggle('hidden', total === 0);
  dom.playBtn.disabled = total === 0;
  dom.stepBackBtn.disabled = total === 0;
  dom.stepFwdBtn.disabled = total === 0;
  dom.scrubber.disabled = total <= 1;

  if (!total) {
    state.activeIndex = -1;
    state.selectedSha = null;
    state.playhead = 0;
    clearTabBody();
    renderCommitSummary(null);
    dom.commitSummary.replaceChildren();
    dom.commitSummary.classList.add('hidden');
    dom.inspectorTabs.classList.add('hidden');
    dom.tabBody.append(
      el('div', { class: 'empty-tab' },
        icon('tree', 'icon'),
        el('strong', { text: '还没有可以展示的节点' }),
        el('span', { text: '创建第一个提交后，节点档案、改动和快照会出现在这里。' }),
      ),
    );
    dom.inspectorTitle.textContent = '节点档案';
    dom.headBadge.classList.add('hidden');
    dom.nowSubject.textContent = '仓库还没有提交';
    dom.nowMeta.textContent = '创建第一个提交后，年轮会从这里开始生长';
    dom.nowIndex.textContent = '#00';
    dom.nowTime.textContent = '—';
    dom.nowRefs.textContent = '—';
    hideBubble();
    updateGroveFooter(null);
    updateMergeBanner();
    updateActiveCard();
    updateScrubber();
    return;
  }

  dom.commitSummary.classList.remove('hidden');
  dom.inspectorTabs.classList.remove('hidden');

  let target = null;
  if (previousSha && state.indexBySha.has(previousSha)) {
    target = state.indexBySha.get(previousSha);
  } else if (initial) {
    target = clamp(Number.isFinite(initialIndex) ? initialIndex : 0, 0, total - 1);
  } else if (state.data.repo.head && state.indexBySha.has(state.data.repo.head)) {
    target = state.indexBySha.get(state.data.repo.head);
  }
  if (target === null || target === undefined || Number.isNaN(target)) {
    target = total - 1;
  }
  target = clamp(Math.round(target), 0, total - 1);
  state.playhead = target;
  state.activeIndex = -1;
  setActiveIndex(target, { force: true, light: Boolean(state.playing), fromPlayback: false });
  state.playhead = target;
  updateScrubber();
}

function updateHeader() {
  if (!state.data) return;
  const repo = state.data.repo;
  dom.repoName.textContent = repo.name || '未命名仓库';
  dom.repoPath.textContent = repo.path;
  dom.repoPath.title = repo.path;
  dom.repoDot.classList.toggle('is-dirty', !repo.dirty.clean);
  dom.repoDot.title = repo.dirty.clean ? '工作区干净' : `${repo.dirty.entryCount} 项未提交改动`;
  dom.readOnlyBadge.classList.toggle('hidden', !state.data.readOnly);
  dom.branchLabel.textContent = repo.detached
    ? `HEAD @ ${shortSha(repo.head)}`
    : (repo.headBranch || '无分支');
  dom.branchButton.title = repo.detached
    ? '当前处于脱离分支的 HEAD'
    : `当前分支 ${repo.headBranch || '—'}`;
}

function updateStats() {
  if (!state.data) return;
  const meta = state.data.meta;
  dom.statCommits.textContent = meta.commitCount.toLocaleString('zh-CN');
  dom.statFiles.textContent = meta.fileCount.toLocaleString('zh-CN');
  dom.statTurns.textContent = meta.turnCount.toLocaleString('zh-CN');
  dom.sessionCount.textContent = meta.sessionCount
    ? `${meta.sessionCount} 段`
    : `${meta.commitCount} 提交`;
  dom.sessionsMeta.textContent = meta.turnCount
    ? `${meta.turnCount} 轮 · ${meta.sessionCount} 段`
    : `${meta.commitCount} 个节点`;
  const source = state.data.repo.sessionSource;
  if (meta.sessionCount) {
    dom.sessionsNote.textContent = source
      ? `对话元数据：${source.split(/[\\/]/).slice(-2).join('/')}`
      : '每一轮对话都映射到一个提交节点。';
  } else {
    dom.sessionsNote.textContent = '这个仓库没有对话元数据，左侧按提交时间线展示。';
  }
}

function updateReadOnly() {
  dom.readOnlyBadge.classList.toggle('hidden', !state.data?.readOnly);
}

function updateScrubTicks() {
  buildTicks();
}

function buildTicks() {
  const commits = state.commits;
  const max = commits.length - 1;
  const tickCount = Math.min(commits.length, 220);
  const step = commits.length > tickCount ? Math.ceil(commits.length / tickCount) : 1;
  const selected = new Set();
  for (const commit of commits) {
    if (!commit.session) continue;
    selected.add(commit.sha);
  }
  const frag = document.createDocumentFragment();
  commits.forEach((commit, index) => {
    if (index % step !== 0 && !selected.has(commit.sha) && index !== max) return;
    const tick = el('i', { class: 'tick', title: `${index + 1}. ${commit.subject}` });
    if (commit.session) {
      tick.classList.add('is-turn');
      if (commit.session.actor === 'human') tick.classList.add('human');
    }
    tick.style.left = `${max > 0 ? (index / max) * 100 : 0}%`;
    frag.append(tick);
  });
  dom.scrubTicks.replaceChildren(frag);
}

function updateDates() {
  const first = state.commits[0];
  const last = state.commits[state.commits.length - 1];
  dom.firstDate.textContent = first ? `${formatDate(first.ts)} ${formatTime(first.ts)}` : '—';
  dom.lastDate.textContent = last ? `${formatDate(last.ts)} ${formatTime(last.ts)}` : '—';
}

function updateDagLegend() {
  const colors = ['#43e6c6', '#ffb86b', '#b9a4ff'];
  const labels = ['AI', '人类', '合并'];
  const frag = document.createDocumentFragment();
  labels.forEach((label, index) => {
    const dot = el('i');
    dot.style.background = colors[index];
    dot.style.boxShadow = `0 0 6px ${colors[index]}`;
    frag.append(el('span', {}, dot, label));
  });
  dom.laneLegend.replaceChildren(frag);
}

function updateDagHint() {
  const total = state.fullCommits.length;
  const visible = state.commits.length;
  if (dag?.truncated) {
    dom.dagHint.textContent = `仅显示最近 ${visible} 个节点`;
    return;
  }
  dom.dagHint.textContent = state.view === 'current'
    ? `当前分支 · ${visible} / ${total} 个节点`
    : `点击节点选中，在右侧查看或操作 · ${total} 个节点`;
}

function branchColor(sha) {
  const commit = state.fullCommits.find((item) => item.sha === sha);
  return LANE_COLORS[(commit?.lane || 0) % LANE_COLORS.length];
}

function renderDagBranches() {
  if (!state.data || !dom.dagBranches) return;
  const repo = state.data.repo;
  clear(dom.dagBranches);
  dom.dagBranches.append(
    el('div', { class: 'dag-branches-head' },
      el('span', { text: '分支节点' }),
      el('span', { text: String(repo.branches.length) }),
    ),
  );

  if (!repo.branches.length) {
    dom.dagBranches.append(el('div', { class: 'dag-branch-hint', text: '这个仓库还没有分支。' }));
  }

  for (const branch of repo.branches) {
    const count = state.fullCommits.filter((commit) => (commit.containedBy || []).includes(branch.name)).length;
    const color = branchColor(branch.sha);
    const dot = el('i', { class: 'branch-dot' });
    dot.style.background = color;
    dot.style.boxShadow = `0 0 7px ${color}88`;
    const row = el('button', {
      class: 'dag-branch',
      type: 'button',
      title: `${branch.name} · ${branch.sha.slice(0, 7)} · ${count} 个提交`,
      dataset: { sha: branch.sha },
      onClick: () => selectCommit(branch.sha, { pause: true }),
    },
    dot,
    el('span', { class: 'branch-name', text: branch.name }),
    branch.isHead ? el('span', { class: 'current-tag', text: 'HEAD' }) : null,
    el('span', { class: 'branch-count', text: String(count) }),
    );
    dom.dagBranches.append(row);
  }

  if (repo.tags.length) {
    dom.dagBranches.append(el('div', { class: 'dag-branch-sep' }));
    dom.dagBranches.append(
      el('div', { class: 'dag-branches-head' }, el('span', { text: '标签节点' }), el('span', { text: String(repo.tags.length) })),
    );
    for (const tag of repo.tags) {
      const dot = el('i', { class: 'branch-dot' });
      dot.style.background = '#b9a4ff';
      dot.style.boxShadow = '0 0 7px #b9a4ff88';
      dom.dagBranches.append(
        el('button', {
          class: 'dag-branch',
          type: 'button',
          title: `${tag.name} · ${tag.sha.slice(0, 7)}`,
          dataset: { sha: tag.sha },
          onClick: () => selectCommit(tag.sha, { pause: true }),
        },
        dot,
        el('span', { class: 'branch-name', text: tag.name }),
        el('span', { class: 'branch-count', text: tag.sha.slice(0, 7) }),
        ),
      );
    }
  }

  dom.dagBranches.append(
    el('div', { class: 'dag-branch-hint', text: '点击任意分支尖或标签，会跳到对应历史节点。' }),
  );
  updateDagBranchActive();
}

function updateDagBranchActive() {
  if (!dom.dagBranches) return;
  for (const row of dom.dagBranches.querySelectorAll('[data-sha]')) {
    row.classList.toggle('is-active', row.dataset.sha === state.selectedSha);
  }
}

/* --------------------------------------------------------------------------
   Sessions panel
   -------------------------------------------------------------------------- */

function turnHaystack(turn, session) {
  return [
    session.title,
    turn.prompt,
    turn.response,
    turn.summary,
    turn.subject,
    ...(turn.files || []).map((file) => file.path),
  ].filter(Boolean).join(' ').toLowerCase();
}

function fileChip(file) {
  return el('span', {
    class: `file-chip status-${fileStatusClass(file.status)}`,
    title: `${statusLabel(file.status)} · ${file.path}`,
  },
  el('span', { class: 'file-status', text: file.status }),
  el('span', { text: file.path.split('/').pop() }),
  );
}

function createTurnCard(turn, session) {
  const card = el('article', {
    class: 'turn-card',
    role: 'button',
    tabindex: '0',
    dataset: {
      sha: turn.commit,
      search: turnHaystack(turn, session),
    },
    'aria-label': `第 ${turn.number} 轮对话：${turn.prompt.slice(0, 40)}`,
  });
  card.append(
    el('div', { class: 'turn-topline' },
      el('span', { class: 'turn-number', text: String(turn.number).padStart(2, '0') }),
      turn.actor === 'human'
        ? el('span', { class: 'turn-actor human' },
          el('i', { class: 'actor-dot' }),
          `${turn.human || '人类'} · 手动提交`,
        )
        : el('span', { class: 'turn-actor ai' },
          el('i', { class: 'actor-dot' }),
          `${turn.human || '人类'} → ${turn.ai || 'AI'}`,
        ),
      el('span', { class: 'turn-time', text: formatDate(turn.ts) }),
    ),
    el('p', { class: 'turn-prompt', text: turn.prompt || '（没有记录提问）' }),
    turn.response
      ? el('p', { class: 'turn-reply' },
        el('span', { class: 'reply-mark', text: turn.actor === 'human' ? 'LOCAL' : 'AI' }),
        turn.response,
      )
      : null,
    el('div', { class: 'turn-foot' },
      el('span', { class: 'turn-sha', text: turn.short }),
      ...(turn.files || []).slice(0, 3).map(fileChip),
      (turn.files || []).length > 3
        ? el('span', { class: 'file-chip more', text: `+${turn.files.length - 3}` })
        : null,
    ),
  );
  const activate = () => selectTurn(turn);
  card.addEventListener('click', activate);
  card.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      activate();
    }
  });
  return card;
}

function renderSessionList() {
  clear(dom.sessionsList);
  state.cardMap = new Map();
  state.groupMap = new Map();
  state.activeCard = null;
  const sessions = state.data?.sessions || [];

  if (!sessions.length) {
    const commits = state.commits;
    if (!commits.length) {
      dom.sessionsEmpty.classList.remove('hidden');
      dom.sessionsEmpty.querySelector('p').textContent = '仓库还没有提交';
      dom.sessionsEmpty.querySelector('span').textContent = '先创建第一个提交，再回到这里。';
      return;
    }
    const group = el('div', { class: 'session-group is-active' },
      el('div', { class: 'session-group-head' },
        el('span', { class: 'session-index', text: 'COMMITS' }),
        el('span', { class: 'session-title', text: '提交时间线' }),
        el('span', { class: 'session-time', text: `${commits.length} 个` }),
      ),
    );
    for (const [index, commit] of commits.entries()) {
      const card = el('article', {
        class: 'turn-card commit-timeline-card',
        role: 'button',
        tabindex: '0',
        dataset: {
          sha: commit.sha,
          search: `${commit.subject} ${commit.author} ${(commit.files || []).map((f) => f.path).join(' ')}`.toLowerCase(),
        },
      },
      el('div', { class: 'turn-topline' },
        el('span', { class: 'turn-number', text: String(index + 1).padStart(2, '0') }),
        el('span', { class: `turn-actor ${commit.actor === 'human' ? 'human' : 'ai'}` },
          el('i', { class: 'actor-dot' }),
          commit.author,
        ),
        el('span', { class: 'turn-time', text: formatDate(commit.ts) }),
      ),
      el('p', { class: 'turn-subject', text: commit.subject }),
      el('div', { class: 'turn-foot' },
        el('span', { class: 'turn-sha', text: commit.short }),
        ...(commit.files || []).slice(0, 3).map(fileChip),
      ),
      );
      const activate = () => selectCommit(commit.sha, { pause: true });
      card.addEventListener('click', activate);
      card.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          activate();
        }
      });
      group.append(card);
      state.cardMap.set(commit.sha, card);
    }
    dom.sessionsList.append(group);
    state.groupMap.set('commits', group);
    applySearch();
    return;
  }

  const frag = document.createDocumentFragment();
  for (const session of sessions) {
    const group = el('div', { class: 'session-group' });
    group.dataset.sessionId = session.id;
    const head = el('div', { class: 'session-group-head' },
      el('span', { class: 'session-index', text: `对话 ${String(session.sessionIndex + 1).padStart(2, '0')}` }),
      el('span', { class: 'session-title', text: session.title }),
      el('span', { class: 'session-time', text: formatDate(session.startedAt) }),
    );
    head.title = `${session.title} · ${session.summary || ''}`;
    group.append(head);
    for (const turn of session.turns) {
      const card = createTurnCard(turn, session);
      group.append(card);
      state.cardMap.set(turn.commit, card);
    }
    state.groupMap.set(session.id, group);
    frag.append(group);
  }
  dom.sessionsList.append(frag);
  applySearch();
}

function applySearch() {
  const query = state.search.trim().toLowerCase();
  let visibleCards = 0;
  for (const [sha, card] of state.cardMap) {
    const match = !query || card.dataset.search.includes(query);
    card.hidden = !match;
    if (match) visibleCards += 1;
  }
  for (const group of state.groupMap.values()) {
    const cards = [...group.querySelectorAll('.turn-card')];
    group.hidden = cards.length > 0 && cards.every((card) => card.hidden);
  }
  dom.sessionsEmpty.classList.toggle('hidden', visibleCards > 0 || !state.cardMap.size);
  if (!state.cardMap.size && !state.commits.length) {
    dom.sessionsEmpty.classList.remove('hidden');
    dom.sessionsEmpty.querySelector('p').textContent = '还没有对话';
    dom.sessionsEmpty.querySelector('span').textContent = '提交或导入会话元数据后，这里会出现对话时间线。';
  }
  dom.sessionsMeta.textContent = query
    ? `${visibleCards} 个匹配`
    : `${state.data?.meta.turnCount || 0} 轮 · ${state.data?.meta.sessionCount || 0} 段`;
}

function updateActiveCard({ scroll = false } = {}) {
  const card = state.selectedSha ? state.cardMap.get(state.selectedSha) : null;
  if (state.activeCard && state.activeCard !== card) {
    state.activeCard.classList.remove('is-active');
  }
  state.activeCard = card || null;
  if (card) {
    card.classList.add('is-active');
    const group = card.closest('.session-group');
    for (const other of dom.sessionsList.querySelectorAll('.session-group.is-active')) {
      if (other !== group) other.classList.remove('is-active');
    }
    group?.classList.add('is-active');
    if (scroll && state.follow) scrollCardIntoView(card);
  } else {
    for (const group of dom.sessionsList.querySelectorAll('.session-group.is-active')) {
      group.classList.remove('is-active');
    }
  }
}

function scrollCardIntoView(card) {
  const container = dom.sessionsScroll;
  if (!container || !card) return;
  const cardRect = card.getBoundingClientRect();
  const viewRect = container.getBoundingClientRect();
  const comfortableTop = viewRect.top + Math.min(120, viewRect.height * 0.18);
  const comfortableBottom = viewRect.bottom - Math.min(120, viewRect.height * 0.18);
  if (cardRect.top < comfortableTop || cardRect.bottom > comfortableBottom) {
    const target = container.scrollTop
      + (cardRect.top - viewRect.top)
      - (viewRect.height - cardRect.height) / 2;
    container.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
  }
}

/* --------------------------------------------------------------------------
   Active commit / transport / bubbles
   -------------------------------------------------------------------------- */

function setActiveIndex(index, { force = false, light = false, fromPlayback = false } = {}) {
  const total = state.commits.length;
  if (!total) return;
  const safeIndex = clamp(index, 0, total - 1);
  const commit = state.commits[safeIndex];
  if (!commit) return;
  if (!force && state.activeIndex === safeIndex && state.selectedSha === commit.sha) {
    updateActiveCard({ scroll: fromPlayback });
    return;
  }
  state.activeIndex = safeIndex;
  state.selectedSha = commit.sha;

  if (state.lastInspectorSha !== commit.sha) {
    state.lastInspectorSha = commit.sha;
    state.diffFile = commit.files?.[0]?.path || null;
    if (state.lastSnapshotSha !== commit.sha) {
      state.snapshotFile = null;
      state.lastSnapshotSha = commit.sha;
    }
    dom.tabBody.scrollTop = 0;
  }

  updateTransport(commit, safeIndex);
  renderCommitSummary(commit, safeIndex);
  updateGroveFooter(commit, safeIndex);
  updateBubble(safeIndex);
  updateActiveCard({ scroll: fromPlayback || !state.playing });
  dag?.setSelected(commit.sha, { reveal: false });
  if (fromPlayback && state.follow) {
    dag?.reveal(commit.sha, state.speed <= 1);
  }
  updateDagBranchActive();
  renderInspector(commit, { light: light || state.playing, force });
  updateHeadBadge(commit);
}

function updateTransport(commit, index) {
  dom.nowIndex.textContent = `#${String(index + 1).padStart(2, '0')}`;
  dom.nowTime.textContent = formatDateTime(commit.ts);
  dom.nowRefs.textContent = refLabel(commit.refs);
  dom.nowSubject.textContent = commit.subject;
  const bits = [commit.author, `${commit.files?.length || 0} 个文件`, `+${commit.stats?.additions || 0}`, `−${commit.stats?.deletions || 0}`];
  if (commit.parents?.length > 1) bits.push('合并提交');
  dom.nowMeta.textContent = bits.join(' · ');
  dom.nowSubject.title = commit.subject;
}

function updateHeadBadge(commit) {
  if (!commit) {
    dom.headBadge.classList.add('hidden');
    return;
  }
  dom.headBadge.classList.remove('hidden');
  if (commit.isHead) {
    dom.headBadge.textContent = state.data?.repo?.detached ? 'HEAD · 脱离' : 'HEAD';
  } else {
    dom.headBadge.textContent = `#${state.activeIndex + 1}`;
  }
  dom.inspectorTitle.textContent = `节点 #${String(state.activeIndex + 1).padStart(2, '0')}`;
}

function updateGroveFooter(commit, index = null) {
  if (!commit) {
    dom.groveFooter.replaceChildren();
    return;
  }
  const bits = [
    `#${String((index ?? state.activeIndex) + 1).padStart(2, '0')}`,
    commit.short,
    commit.refs?.length ? refLabel(commit.refs) : null,
    commit.session ? `${commit.session.ai || 'AI'} 协作` : null,
  ].filter(Boolean);
  dom.groveFooter.replaceChildren(...bits.map((text, idx) => {
    if (idx === 1) return el('span', { class: 'status-sha', text });
    if (idx === 2) return el('span', { class: 'status-ref', text });
    return el('span', { text });
  }));
}

function updateBubble(index) {
  const turns = state.visibleTurns || [];
  let current = null;
  for (const turn of turns) {
    if (turn.visibleIndex <= index) current = turn;
    else break;
  }
  if (!current || index - current.visibleIndex > 2) {
    hideBubble();
    return;
  }
  const key = `${current.commit}:${current.number}:${current.visibleIndex}`;
  if (state.bubbleKey === key && !dom.groveBubble.classList.contains('hidden')) return;
  state.bubbleKey = key;
  const files = (current.files || []).slice(0, 3).map(fileChip);
  const fragment = document.createDocumentFragment();
  fragment.append(
    el('div', { class: 'bubble-head' },
      el('span', { class: 'speaker', text: `会话 ${String(current.sessionIndex + 1).padStart(2, '0')}` }),
      el('span', { text: `第 ${current.number}/${current.total} 轮` }),
      el('span', { class: 'speaker', text: current.actor === 'human' ? '人类提交' : (current.ai || 'AI') }),
    ),
    el('p', { class: 'bubble-prompt', text: current.prompt || '（无提问记录）' }),
    current.response
      ? el('p', { class: 'bubble-reply', text: current.response })
      : null,
    files.length ? el('div', { class: 'bubble-files' }, ...files) : null,
  );
  dom.groveBubble.replaceChildren(fragment);
  dom.groveBubble.classList.remove('hidden');
  requestAnimationFrame(() => dom.groveBubble.classList.add('is-visible'));
}

function hideBubble() {
  dom.groveBubble.classList.remove('is-visible');
  dom.groveBubble.classList.add('hidden');
  state.bubbleKey = '';
}

/* --------------------------------------------------------------------------
   Commit summary
   -------------------------------------------------------------------------- */

function renderCommitSummary(commit, index) {
  clear(dom.commitSummary);
  if (!commit) return;
  const subject = el('p', { class: 'commit-subject', text: commit.subject });
  const shaButton = el('button', {
    class: 'commit-sha',
    type: 'button',
    title: '复制完整提交哈希',
    onClick: () => copyToClipboard(commit.sha, '提交哈希已复制'),
  }, el('span', { text: commit.short }), icon('copy'));
  const meta = el('div', { class: 'commit-meta' },
    shaButton,
    el('span', { text: commit.author }),
    el('span', { text: formatDateTime(commit.ts) }),
  );
  for (const ref of commit.refs || []) {
    meta.append(el('span', {
      class: `ref-badge ${ref.type === 'tag' ? 'tag' : ''} ${ref.isHead ? 'head-ref' : ''}`,
      text: ref.type === 'tag' ? `#${ref.name}` : ref.name,
    }));
  }
  const additions = commit.stats?.additions || 0;
  const deletions = commit.stats?.deletions || 0;
  meta.append(el('span', { class: 'commit-stats' },
    el('span', { class: 'add', text: `+${additions}` }),
    el('span', { class: 'del', text: `−${deletions}` }),
  ));
  dom.commitSummary.append(subject, meta);
}

/* --------------------------------------------------------------------------
   Inspector tabs
   -------------------------------------------------------------------------- */

function setTab(tab) {
  if (!['chat', 'diff', 'snapshot', 'actions'].includes(tab)) return;
  if (state.tab === tab) return;
  state.tab = tab;
  updateTabsUI();
  if (tab === 'diff' || tab === 'snapshot') {
    setPlaying(false, { refresh: false });
  }
  const commit = currentCommit();
  if (commit) renderInspector(commit, { force: true, light: false });
}

function clearTabBody() {
  clear(dom.tabBody);
}

function renderInspector(commit, { light = false, force = false } = {}) {
  const token = ++state.renderToken;
  if (!commit) {
    clearTabBody();
    return;
  }
  if (state.tab === 'chat') {
    renderChatTab(commit);
  } else if (state.tab === 'actions') {
    renderActionsTab(commit);
  } else if (state.tab === 'diff') {
    if (light) renderFlightPlaceholder('改动', '回放中，暂停后加载完整 diff。');
    else renderDiffTab(commit, token);
  } else if (state.tab === 'snapshot') {
    if (light) renderFlightPlaceholder('快照', '回放中，暂停后加载完整文件快照。');
    else renderSnapshotTab(commit, token);
  }
}

function renderFlightPlaceholder(title, message) {
  clearTabBody();
  const commit = currentCommit();
  dom.tabBody.append(el('div', { class: 'empty-tab' },
    icon('clock-machine', 'icon'),
    el('strong', { text: `${title}视图已准备好` }),
    el('span', { text: message }),
    el('button', {
      class: 'action-btn',
      type: 'button',
      onClick: () => setPlaying(false),
    }, icon('pause'), '暂停并查看'),
  ));
  if (commit) {
    dom.tabBody.append(el('div', { class: 'chat-meta-note', text: `当前节点 ${commit.short} · ${commit.files?.length || 0} 个文件有改动` }));
  }
}

/* ---------------------------- Chat tab ---------------------------- */

function renderChatTab(commit) {
  clearTabBody();
  if (!commit.session) {
    dom.tabBody.append(
      el('div', { class: 'empty-tab' },
        icon('chat', 'icon'),
        el('strong', { text: '这个节点没有对话记录' }),
        el('span', { text: '它可能是一次手动提交、自动合并，或者对话元数据没有覆盖到这里。' }),
      ),
    );
    if (commit.body) {
      dom.tabBody.append(el('div', { class: 'chat-bubble human' },
        el('div', { class: 'chat-who' }, icon('user', 'icon'), commit.author),
        el('p', { class: 'chat-text', text: commit.body }),
      ));
    }
    dom.tabBody.append(el('div', { class: 'chat-meta-note' },
      `${commit.author} 提交于 ${formatDateTime(commit.ts)} · ${commit.files?.length || 0} 个文件 · +${commit.stats?.additions || 0} −${commit.stats?.deletions || 0}`,
    ));
    return;
  }

  const session = commit.session;
  dom.tabBody.append(
    el('div', { class: 'chat-session-head' },
      el('span', { text: `会话 ${String(session.sessionIndex + 1).padStart(2, '0')}` }),
      el('strong', { text: session.title }),
      el('span', { text: `${session.turn}/${session.total}` }),
    ),
  );

  dom.tabBody.append(
    el('div', { class: 'chat-bubble human' },
      el('div', { class: 'chat-who' }, icon('user', 'icon'), session.human || '人类', el('span', { class: 'who-model', text: 'YOU' })),
      el('p', { class: 'chat-text', text: session.prompt || '（没有记录提问）' }),
    ),
  );

  if (session.response) {
    dom.tabBody.append(
      el('div', { class: `chat-bubble ${session.actor === 'human' ? 'human' : 'ai'}` },
        el('div', { class: 'chat-who' },
          icon(session.actor === 'human' ? 'user' : 'spark', 'icon'),
          session.actor === 'human' ? (session.human || '人类') : (session.ai || 'AI'),
          el('span', { class: 'who-model', text: session.actor === 'human' ? 'LOCAL COMMIT' : (session.model || 'ASSISTANT') }),
        ),
        el('p', { class: 'chat-text', text: session.response }),
      ),
    );
  }

  if (session.summary) {
    dom.tabBody.append(el('p', { class: 'chat-summary', text: session.summary }));
  }

  const files = commit.files || [];
  if (files.length) {
    const section = el('div', { class: 'chat-files' },
      el('div', { class: 'chat-files-head' },
        el('span', { text: `本轮改动 ${files.length} 个文件` }),
        el('span', { text: `+${commit.stats?.additions || 0} −${commit.stats?.deletions || 0}` }),
      ),
    );
    for (const file of files) {
      const row = el('div', { class: 'chat-file-row', role: 'button', tabindex: '0' },
        el('span', { class: `file-status-mark ${fileStatusClass(file.status)}`, text: file.status }),
        el('span', { class: 'file-name', text: file.path }),
        el('span', { class: 'file-delta' },
          el('span', { class: 'add', text: `+${file.additions || 0}` }),
          ' ',
          el('span', { class: 'del', text: `−${file.deletions || 0}` }),
        ),
      );
      const open = () => openDiffFile(commit, file.path);
      row.addEventListener('click', open);
      row.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          open();
        }
      });
      section.append(row);
    }
    dom.tabBody.append(section);
  }

  dom.tabBody.append(el('div', { class: 'chat-meta-note' },
    `提交 ${commit.short} · ${formatDateTime(commit.ts)} · ${commit.author}`,
  ));
}

/* ---------------------------- Diff tab ---------------------------- */

function renderDiffTab(commit, token) {
  clearTabBody();
  const files = commit.files || [];
  const summary = el('div', { class: 'diff-summary' },
    el('span', { text: `${files.length} 个文件` }),
    el('span', { class: 'add', text: `+${commit.stats?.additions || 0}` }),
    el('span', { class: 'del', text: `−${commit.stats?.deletions || 0}` }),
    commit.parents?.length > 1 ? el('span', { text: '相对第一父提交' }) : null,
  );
  dom.tabBody.append(summary);
  if (!files.length) {
    dom.tabBody.append(el('div', { class: 'empty-tab' }, icon('diff', 'icon'), el('strong', { text: '这个节点没有文件改动' })));
    return;
  }
  if (!state.diffFile || !files.some((file) => file.path === state.diffFile)) {
    state.diffFile = files[0].path;
  }
  const list = el('div', { class: 'diff-files' });
  for (const file of files) {
    const row = el('button', {
      class: `diff-file${state.diffFile === file.path ? ' is-active' : ''}`,
      type: 'button',
      title: file.path,
      onClick: () => {
        setPlaying(false, { refresh: false });
        state.diffFile = file.path;
        renderDiffTab(commit, ++state.renderToken);
      },
    },
    el('span', { class: `file-status-mark ${fileStatusClass(file.status)}`, text: file.status }),
    el('span', { class: 'file-name', text: file.path }),
    el('span', { class: 'file-stats' },
      el('span', { class: 'add', text: `+${file.additions || 0}` }),
      ' ',
      el('span', { class: 'del', text: `−${file.deletions || 0}` }),
    ),
    );
    list.append(row);
  }
  dom.tabBody.append(list);

  const patchHost = el('div', { class: 'diff-view' }, el('div', { class: 'diff-empty', text: '正在读取改动…' }));
  dom.tabBody.append(patchHost);

  const filePath = state.diffFile;
  const key = `${commit.sha}:${filePath}`;
  const inflightKey = `diff:${key}`;
  const cached = state.diffCache.get(key);
  if (cached) {
    renderPatch(patchHost, cached);
    return;
  }
  if (state.inflight.has(inflightKey)) {
    state.inflight.get(inflightKey).then((result) => {
      if (token !== state.renderToken || state.selectedSha !== commit.sha || state.tab !== 'diff') return;
      renderPatch(patchHost, result);
    }).catch((error) => {
      if (token !== state.renderToken) return;
      patchHost.replaceChildren(el('div', { class: 'diff-empty', text: error.message }));
    });
    return;
  }
  const promise = fetchFileDiff(commit.sha, filePath).then((result) => {
    state.diffCache.set(key, result);
    return result;
  }).finally(() => {
    state.inflight.delete(inflightKey);
  });
  state.inflight.set(inflightKey, promise);
  promise.then((result) => {
    if (token !== state.renderToken || state.selectedSha !== commit.sha || state.tab !== 'diff') return;
    renderPatch(patchHost, result);
  }).catch((error) => {
    if (token !== state.renderToken) return;
    patchHost.replaceChildren(el('div', { class: 'diff-empty', text: error.message || '读取改动失败' }));
  });
}

function renderPatch(host, result) {
  host.replaceChildren();
  if (!result || result.error) {
    host.append(el('div', { class: 'diff-empty', text: result?.error || '读取改动失败' }));
    return;
  }
  const parsed = parseDiff(result.patch);
  const lines = parsed.filter((line) => line.type !== 'meta');
  if (!lines.length) {
    host.append(el('div', { class: 'diff-empty', text: '没有可显示的文本差异（可能是二进制文件或纯重命名）。' }));
    return;
  }
  const limit = 900;
  for (const line of lines.slice(0, limit)) {
    const row = el('div', { class: `diff-line ${line.type}` });
    if (line.type === 'hunk') {
      row.append(
        el('span', { class: 'ln' }),
        el('span', { class: 'ln' }),
        el('span', { class: 'code', text: line.text }),
      );
    } else {
      row.append(
        el('span', { class: 'ln', text: line.oldNo === null || line.oldNo === undefined ? '' : String(line.oldNo) }),
        el('span', { class: 'ln', text: line.newNo === null || line.newNo === undefined ? '' : String(line.newNo) }),
        el('span', { class: 'code', text: line.text }),
      );
    }
    host.append(row);
  }
  if (lines.length > limit) {
    host.append(el('div', { class: 'diff-more', text: `改动较大，仅显示前 ${limit} 行（共 ${lines.length} 行）` }));
  }
}

function openDiffFile(commit, path) {
  setPlaying(false, { refresh: false });
  state.diffFile = path;
  state.tab = 'diff';
  updateTabsUI();
  renderInspector(commit, { force: true, light: false });
}

/* ---------------------------- Snapshot tab ---------------------------- */

function renderSnapshotTab(commit, token) {
  clearTabBody();
  const cached = state.snapshots.get(commit.sha);
  if (!cached) {
    if (state.inflight.has(`snapshot:${commit.sha}`)) {
      dom.tabBody.append(el('div', { class: 'empty-tab' }, el('span', { class: 'spinner' }), el('span', { text: '正在读取文件快照…' })));
      state.inflight.get(`snapshot:${commit.sha}`).then(() => {
        if (token === state.renderToken && state.selectedSha === commit.sha && state.tab === 'snapshot') {
          renderSnapshotTab(commit, token);
        }
      }).catch((error) => {
        if (token !== state.renderToken) return;
        clearTabBody();
        dom.tabBody.append(el('div', { class: 'empty-tab' }, el('span', { text: error.message || '读取快照失败' })));
      });
      return;
    }
    dom.tabBody.append(el('div', { class: 'empty-tab' }, el('span', { class: 'spinner' }), el('span', { text: '正在读取文件快照…' })));
    const promise = fetchSnapshot(commit.sha).then((result) => {
      state.snapshots.set(commit.sha, result);
      return result;
    }).finally(() => {
      state.inflight.delete(`snapshot:${commit.sha}`);
    });
    state.inflight.set(`snapshot:${commit.sha}`, promise);
    promise.then(() => {
      if (token === state.renderToken && state.selectedSha === commit.sha && state.tab === 'snapshot') {
        renderSnapshotTab(commit, token);
      }
    }).catch((error) => {
      if (token !== state.renderToken) return;
      clearTabBody();
      dom.tabBody.append(el('div', { class: 'empty-tab' }, el('span', { text: error.message || '读取快照失败' })));
    });
    return;
  }

  const entries = cached.entries || [];
  const totalSize = entries.reduce((sum, entry) => sum + (entry.size || 0), 0);
  const toolbar = el('div', { class: 'snapshot-toolbar' },
    el('span', { text: `${entries.length} 个文件` }),
    el('span', { text: formatBytes(totalSize) }),
    cached.truncated ? el('span', { text: '已截断' }) : null,
    commit.session ? el('span', { text: '对话节点' }) : null,
  );
  dom.tabBody.append(toolbar);

  const tree = el('div', { class: 'snapshot-tree' });
  const groups = new Map();
  for (const entry of entries) {
    const dir = entry.dir || '';
    if (!groups.has(dir)) groups.set(dir, []);
    groups.get(dir).push(entry);
  }
  const sortedDirs = [...groups.keys()].sort((a, b) => a.localeCompare(b));
  for (const dir of sortedDirs) {
    const files = groups.get(dir).sort((a, b) => a.path.localeCompare(b.path));
    const details = el('details', { class: 'snapshot-dir', open: true },
      el('summary', {},
        icon('folder', 'icon'),
        el('span', { text: dir || '. 根目录' }),
        el('span', { class: 'dir-count', text: String(files.length) }),
      ),
    );
    for (const entry of files) {
      const button = el('button', {
        class: `snapshot-file${state.snapshotFile === entry.path ? ' is-active' : ''}`,
        type: 'button',
        title: entry.path,
        onClick: () => {
          setPlaying(false, { refresh: false });
          state.snapshotFile = entry.path;
          renderSnapshotTab(commit, ++state.renderToken);
        },
      },
      icon('file', 'icon'),
      el('span', { text: entry.name }),
      el('span', { class: 'file-size', text: formatBytes(entry.size) }),
      );
      details.append(button);
    }
    tree.append(details);
  }
  dom.tabBody.append(tree);

  const previewHost = el('div', { class: 'file-preview' });
  dom.tabBody.append(previewHost);
  if (state.snapshotFile) {
    loadFilePreview(commit, state.snapshotFile, previewHost, token);
  } else {
    previewHost.append(
      el('div', { class: 'file-preview-empty', text: '点击上方文件，预览这个版本里的内容。' }),
    );
  }
}

function loadFilePreview(commit, path, host, token) {
  const key = `${commit.sha}:${path}`;
  const inflightKey = `file:${key}`;
  const cached = state.fileCache.get(key);
  if (cached) {
    renderFilePreview(host, cached, path);
    return;
  }
  host.replaceChildren(
    el('div', { class: 'file-preview-head' }, icon('file', 'icon'), el('span', { class: 'file-path', text: path })),
    el('div', { class: 'file-preview-empty', text: '正在读取文件…' }),
  );
  if (state.inflight.has(inflightKey)) {
    state.inflight.get(inflightKey).then((result) => {
      if (token === state.renderToken) renderFilePreview(host, result, path);
    }).catch((error) => {
      if (token === state.renderToken) host.replaceChildren(el('div', { class: 'file-preview-empty', text: error.message }));
    });
    return;
  }
  const promise = fetchFile(commit.sha, path).then((result) => {
    state.fileCache.set(key, result);
    return result;
  }).finally(() => {
    state.inflight.delete(inflightKey);
  });
  state.inflight.set(inflightKey, promise);
  promise.then((result) => {
    if (token === state.renderToken) renderFilePreview(host, result, path);
  }).catch((error) => {
    if (token === state.renderToken) {
      host.replaceChildren(el('div', { class: 'file-preview-empty', text: error.message || '读取文件失败' }));
    }
  });
}

function renderFilePreview(host, result, path) {
  const head = el('div', { class: 'file-preview-head' },
    icon('file', 'icon'),
    el('span', { class: 'file-path', text: path }),
    el('span', { class: 'file-size', text: result.tooLarge ? '文件过大' : formatBytes(result.size) }),
  );
  host.replaceChildren(head);
  if (result.binary) {
    host.append(el('div', { class: 'file-preview-empty', text: '这是二进制文件，暂不支持预览。' }));
    return;
  }
  if (result.tooLarge) {
    host.append(el('div', { class: 'file-preview-empty', text: `文件过大（${formatBytes(result.size)}），超过预览上限。` }));
    return;
  }
  const content = result.content || '';
  if (!content) {
    host.append(el('div', { class: 'file-preview-empty', text: '文件为空。' }));
    return;
  }
  const lines = content.split('\n');
  const limit = 500;
  const shown = lines.slice(0, limit).join('\n');
  host.append(el('pre', { class: `code-preview${path.endsWith('.md') ? ' is-markdown' : ''}` }, shown));
  if (lines.length > limit) {
    host.append(el('div', { class: 'diff-more', text: `仅显示前 ${limit} 行（共 ${lines.length} 行）` }));
  }
}

/* ---------------------------- Actions tab ---------------------------- */

function renderActionsTab(commit) {
  clearTabBody();
  const repo = state.data.repo;
  const dirty = repo.dirty;
  const readonly = state.data.readOnly;
  const mergeInProgress = repo.merge.inProgress;
  const stateGrid = el('div', { class: 'state-grid' },
    el('div', { class: 'state-cell' },
      el('span', { text: '当前分支' }),
      el('strong', { text: repo.detached ? `HEAD @ ${shortSha(repo.head)}` : (repo.headBranch || '—') }),
    ),
    el('div', { class: 'state-cell' },
      el('span', { text: '工作区' }),
      el('strong', { class: dirty.clean ? 'good' : 'warn', text: dirty.clean ? '干净' : `${dirty.entryCount} 项改动` }),
    ),
    el('div', { class: 'state-cell' },
      el('span', { text: '节点角色' }),
      el('strong', { text: commit.session ? (commit.session.actor === 'human' ? '人类提交' : 'AI 协作') : '普通提交' }),
    ),
    el('div', { class: 'state-cell' },
      el('span', { text: '合并状态' }),
      el('strong', { class: mergeInProgress ? 'warn' : '', text: mergeInProgress ? `${repo.merge.conflicts.length} 个冲突` : '无进行中合并' }),
    ),
  );
  dom.tabBody.append(stateGrid);

  if (readonly) {
    dom.tabBody.append(el('div', { class: 'action-note', text: '只读模式：时间机操作已禁用。去掉启动参数 --read-only 后重启即可解锁。' }));
  }
  if (mergeInProgress) {
    dom.tabBody.append(el('div', { class: 'action-note', text: `有合并正在进行（${repo.merge.conflicts.length} 个冲突）。先解决冲突或中止合并，再执行其他时间机操作。` }));
  }

  dom.tabBody.append(el('p', { class: 'actions-intro', text: '时间机不会自动丢弃你的改动。涉及切换工作区的操作会先检查工作区，必要时自动贮藏。' }));

  const card = (options) => {
    const body = el('div', { class: 'action-body' },
      el('strong', { text: options.title }),
      el('p', { text: options.description }),
    );
    if (options.button) {
      const button = el('button', {
        class: `action-btn${options.kind ? ` ${options.kind}` : ''}`,
        type: 'button',
        disabled: Boolean(options.disabled),
        onClick: options.onClick,
      }, icon(options.icon || 'arrow'), options.button);
      body.append(button);
      if (options.disabledReason) body.append(el('div', { class: 'action-note', text: options.disabledReason }));
    }
    return el('div', { class: `action-card${options.primary ? ' is-primary' : ''}${options.danger ? ' is-danger' : ''}` },
      el('div', { class: `action-icon${options.tone ? ` ${options.tone}` : ''}` }, icon(options.cardIcon || 'clock-machine')),
      body,
    );
  };

  const checkoutDisabled = readonly || commit.isHead;
  dom.tabBody.append(card({
    title: '预览这个版本',
    description: '在临时目录创建一个工作树，不触碰当前工作区，适合先看看这一版能跑成什么样。',
    button: '创建工作树',
    icon: 'external',
    cardIcon: 'tree',
    disabled: readonly,
    onClick: () => previewWorktree(commit),
  }));

  dom.tabBody.append(card({
    title: '检出到这个节点',
    description: '把 HEAD 指向这个提交。这是脱离分支的检出，检查完可以再切回主分支。',
    button: '检出节点',
    icon: 'clock-machine',
    cardIcon: 'clock-machine',
    disabled: checkoutDisabled,
    disabledReason: commit.isHead ? '当前 HEAD 已经在这个节点上。' : null,
    onClick: () => checkoutCommit(commit),
  }));

  dom.tabBody.append(card({
    title: '恢复工作区到此快照',
    description: '只把文件内容还原到这个版本，HEAD 不动。还原后可检查差异，再决定是否提交一个“还原节点”。',
    button: '恢复工作区',
    icon: 'restore',
    cardIcon: 'restore',
    disabled: readonly || commit.isHead,
    disabledReason: commit.isHead ? '当前工作区已经是这个版本。' : null,
    onClick: () => restoreCommit(commit),
  }));

  dom.tabBody.append(card({
    title: '从此节点新建分支',
    description: '基于这个提交创建新分支并切换过去，原来的分支历史不受影响。',
    button: '新建分支',
    icon: 'branch',
    cardIcon: 'branch',
    disabled: readonly,
    onClick: () => createBranchFrom(commit),
  }));

  const mergeDisabled = readonly || commit.onHead || !repo.headBranch || mergeInProgress;
  let mergeReason = null;
  if (commit.onHead) mergeReason = '这个节点已经在当前 HEAD 的历史里，无需再合并。';
  else if (!repo.headBranch) mergeReason = '当前处于脱离分支的 HEAD，请先切回分支。';
  else if (mergeInProgress) mergeReason = '已有合并进行中，请先处理完。';
  dom.tabBody.append(card({
    title: `合并到 ${repo.headBranch || '当前分支'}`,
    description: '把这个节点（通常是分支尖）合并进当前分支，使用 --no-ff 保留合并节点。合并前会先预检冲突。',
    button: '预览并合并',
    icon: 'merge',
    cardIcon: 'merge',
    disabled: mergeDisabled,
    disabledReason: mergeReason,
    primary: true,
    onClick: () => openMergeModal(commit),
  }));

  if (!dirty.clean && !readonly) {
    dom.tabBody.append(card({
      title: '贮藏当前改动',
      description: '把未提交的改动收进 git stash，让工作区回到干净状态。之后可以用 git stash pop 找回。',
      button: '贮藏改动',
      icon: 'restore',
      cardIcon: 'warning',
      danger: true,
      onClick: () => stashChanges(),
    }));
  }

  if (repo.detached && repo.branches.length) {
    const target = repo.branches.find((branch) => branch.name === 'main') || repo.branches[0];
    dom.tabBody.append(card({
      title: '回到一个分支',
      description: `当前 HEAD 是脱离状态。可以切回 ${target.name}，继续在分支上工作。`,
      button: `切回 ${target.name}`,
      icon: 'branch',
      cardIcon: 'branch',
      disabled: readonly,
      onClick: () => switchBranch(target.name),
    }));
  }

  if (repo.detached) {
    dom.tabBody.append(el('div', { class: 'action-note', text: '注意：脱离 HEAD 时创建的提交不会被任何分支引用，记得先新建分支。' }));
  }
}

async function previewWorktree(commit) {
  if (!isWritable()) return;
  try {
    const result = await runAction('worktree', { sha: commit.sha });
    if (result?.ok === false) throw new Error(result.message || '创建工作树失败');
    const path = result.detail?.path || '';
    openModal({
      kicker: 'SAFE PREVIEW',
      title: '预览工作树已创建',
      body: [
        el('p', { text: '当前工作区没有任何改动。可以打开下面这个目录，查看这个节点时的完整项目。' }),
        el('div', { class: 'modal-kv' },
          el('span', { text: '节点' }),
          el('code', { text: `${commit.short} · ${commit.subject}` }),
          el('span', { text: '目录' }),
          el('code', { text: path }),
        ),
        el('div', { class: 'modal-note', text: '这是 git worktree，会与仓库共享对象库。不再需要时可以用 git worktree remove 删除。' }),
      ],
      actions: [
        { label: '关闭', kind: 'ghost' },
        { label: '复制路径', kind: 'primary', onClick: () => copyToClipboard(path, '工作树路径已复制') },
      ],
    });
  } catch (error) {
    toast('error', '创建工作树失败', error.message);
  }
}

function checkoutCommit(commit) {
  if (!isWritable()) return;
  confirmAction({
    kicker: 'TIME TRAVEL',
    title: '检出到这个节点？',
    description: `HEAD 将移动到 ${commit.short}，进入脱离分支状态。当前分支的引用不会移动。`,
    note: '工作区有未提交改动时，需要先自动贮藏。检出后可以从右侧或 git switch 回到分支。',
    confirmLabel: '检出节点',
    stashOption: true,
    perform: async ({ stash }) => {
      await runActionWithReload('checkout', { sha: commit.sha, stash }, {
        selectSha: commit.sha,
        pause: true,
        toastTitle: '已检出节点',
      });
    },
  });
}

function restoreCommit(commit) {
  if (!isWritable()) return;
  confirmAction({
    kicker: 'RESTORE WORKTREE',
    title: '恢复工作区到这个快照？',
    description: `所有已跟踪文件的内容会被还原到 ${commit.short} 的状态。HEAD 和当前分支不会移动，恢复后的差异会显示为未提交改动。`,
    note: '这是可逆的：先贮藏当前改动，或者放弃恢复即可用 git restore 回到 HEAD。',
    confirmLabel: '恢复工作区',
    stashOption: true,
    perform: async ({ stash }) => {
      await runActionWithReload('restore', { sha: commit.sha, stash }, {
        selectSha: commit.sha,
        pause: true,
        toastTitle: '工作区已恢复',
      });
      toast('info', 'HEAD 没有移动', '这些是未提交的还原改动，确认后可以提交成新的维护节点。', 7000);
    },
  });
}

function createBranchFrom(commit) {
  if (!isWritable()) return;
  const input = el('input', {
    type: 'text',
    value: `restore-${commit.short}`,
    spellcheck: 'false',
    autocomplete: 'off',
  });
  const body = [
    el('p', { text: `基于 ${commit.short} 创建一个新分支。创建后会立刻切换过去。` }),
    el('div', { class: 'field' },
      el('label', { text: '新分支名称' }),
      input,
    ),
    el('div', { class: 'modal-note', text: '分支名不能与已有分支重复。工作区有改动时会先自动贮藏。' }),
  ];
  const dirty = state.data?.repo?.dirty;
  let stashInput = null;
  if (dirty && !dirty.clean) {
    stashInput = el('input', { type: 'checkbox', checked: true });
    body.push(el('label', { class: 'check-row' },
      stashInput,
      el('div', {}, el('strong', { text: '先自动贮藏当前改动' }), el('span', { text: '否则检出到新分支可能失败。' })),
    ));
  }
  openModal({
    kicker: 'BRANCH',
    title: '从此节点新建分支',
    body,
    actions: [
      { label: '取消', kind: 'ghost' },
      {
        label: '创建并切换',
        kind: 'primary',
        onClick: async ({ close, setError }) => {
          const name = input.value.trim();
          if (!name) {
            setError('请填写分支名称');
            return;
          }
          try {
            await runActionWithReload('branch', { sha: commit.sha, name, stash: Boolean(stashInput?.checked) }, {
              selectSha: commit.sha,
              pause: true,
              toastTitle: '分支已创建',
            });
            close();
          } catch (error) {
            setError(error.message);
          }
        },
      },
    ],
  });
}

async function stashChanges() {
  if (!isWritable()) return;
  confirmAction({
    kicker: 'STASH',
    title: '贮藏当前改动？',
    description: '未提交的改动会被收进 git stash，工作区回到干净状态。',
    note: '之后可以在终端运行 git stash pop 找回。SessionGit 不会自动删除贮藏。',
    confirmLabel: '贮藏改动',
    kind: 'danger',
    perform: async () => {
      const result = await runAction('stash', {});
      if (result?.ok === false) throw new Error(result.message || '贮藏失败');
      const data = await fetchState();
      applyData(data, { preferredSha: state.selectedSha });
      toast('success', result.message || '改动已贮藏', result.detail?.ref || '');
    },
  });
}

async function switchBranch(name) {
  if (!isWritable()) return;
  if (state.data.repo.headBranch === name) {
    toast('info', '已经在这个分支', name);
    return;
  }
  confirmAction({
    kicker: 'SWITCH BRANCH',
    title: `切换到 ${name}？`,
    description: '工作区文件会更新为这个分支的最新版本，HEAD 会跟随分支移动。',
    confirmLabel: '切换分支',
    stashOption: true,
    perform: async ({ stash }) => {
      await runActionWithReload('switch', { branch: name, stash }, {
        selectSha: null,
        pause: true,
        toastTitle: '已切换分支',
      });
      dom.branchMenu.classList.add('hidden');
      dom.branchButton.setAttribute('aria-expanded', 'false');
    },
  });
}

/* --------------------------------------------------------------------------
   Merge flow
   -------------------------------------------------------------------------- */

async function openMergeModal(commit) {
  if (!isWritable()) return;
  const repo = state.data.repo;
  if (!repo.headBranch || commit.onHead) return;
  const dirty = repo.dirty;
  let stashInput = null;
  const previewHost = el('div', { class: 'merge-preview-status' }, el('span', { class: 'spinner' }), el('span', { text: '正在预检冲突…' }));
  const body = [
    el('div', { class: 'modal-kv' },
      el('span', { text: '来源' }),
      el('code', { text: `${commit.short} · ${commit.subject}` }),
      el('span', { text: '目标' }),
      el('code', { text: `${repo.headBranch} @ ${shortSha(repo.head)}` }),
    ),
    previewHost,
  ];
  if (dirty && !dirty.clean) {
    stashInput = el('input', { type: 'checkbox', checked: true });
    body.push(el('label', { class: 'check-row' },
      stashInput,
      el('div', {},
        el('strong', { text: '先自动贮藏当前改动' }),
        el('span', { text: `工作区有 ${dirty.entryCount} 项未提交改动。合并要求工作区干净。` }),
      ),
    ));
  }

  const modal = openModal({
    kicker: 'MERGE',
    title: '合并到当前分支',
    body,
    actions: [
      { label: '取消', kind: 'ghost' },
      {
        label: '开始合并',
        kind: 'primary',
        disabled: true,
        onClick: async ({ close, setError }) => {
          try {
            const result = await runAction('merge', {
              source: commit.sha,
              stash: Boolean(stashInput?.checked),
              message: `merge: 合入 ${commit.short} · ${commit.subject.slice(0, 60)}`,
            });
            if (result?.ok === false && result.code === 'CONFLICT') {
              close();
              await reloadState({ pause: true, selectSha: null });
              toast('info', '合并暂停：需要解决冲突', result.message, 7000);
              openConflictModal();
              return;
            }
            if (result?.ok === false) throw new Error(result.message || '合并失败');
            const head = result.detail?.head || null;
            close();
            await reloadState({ pause: true, selectSha: head });
            toast('success', '合并已完成', result.message || '');
          } catch (error) {
            setError(error.message);
          }
        },
      },
    ],
  });
  const mergeButton = modal.actionButtons[1];

  try {
    const preview = await runAction('merge-preview', { source: commit.sha });
    if (preview?.ok === false) throw new Error(preview.message || '冲突预检失败');
    const detail = preview.detail || {};
    previewHost.replaceChildren();
    if (detail.clean) {
      previewHost.append(
        el('span', { class: 'preview-badge' }, icon('check'), '没有冲突，可以安全合并'),
      );
      mergeButton.disabled = false;
    } else {
      previewHost.append(
        el('span', { class: 'preview-badge danger' }, icon('warning'), `预检发现 ${detail.conflicts?.length || 0} 个冲突`),
      );
      if (detail.conflicts?.length) {
        previewHost.append(el('ul', { class: 'conflict-paths' }, ...detail.conflicts.slice(0, 8).map((path) => el('li', { text: path }))));
      }
      mergeButton.disabled = false;
    }
  } catch (error) {
    previewHost.replaceChildren(el('span', { class: 'preview-badge danger' }, icon('warning'), '预检失败'));
    modal.setError?.(error.message);
    modal.errorEl.textContent = error.message;
    modal.errorEl.classList.remove('hidden');
  }
}

function openConflictModal() {
  const repo = state.data?.repo;
  if (!repo?.merge?.inProgress) {
    toast('info', '没有进行中的合并', '');
    return;
  }
  let conflicts = [...(repo.merge.conflicts || [])];
  const listHost = el('div', { class: 'conflict-list' });
  const statusLine = el('div', { class: 'preview-badge danger' }, icon('warning'), `${conflicts.length} 个冲突待解决`);
  const modal = openModal({
    kicker: 'MERGE CONFLICT',
    title: '解决合并冲突',
    wide: true,
    body: [
      el('p', { text: '合并已经停在冲突状态。对每个文件选择“保留当前”或“保留来源”，全部解决后再完成合并。' }),
      statusLine,
      listHost,
      el('div', { class: 'modal-note', text: '“保留当前”使用 HEAD 一侧的内容，“保留来源”使用被合入分支的内容。复杂冲突建议先在外部编辑器手动处理，再回来完成合并。' }),
    ],
    actions: [
      {
        label: '中止合并',
        kind: 'danger',
        onClick: async ({ close, setError }) => {
          try {
            const result = await runAction('merge-abort', {});
            if (result?.ok === false) throw new Error(result.message || '中止失败');
            close();
            await reloadState({ pause: true, selectSha: null });
            toast('success', '合并已中止', result.message || '');
          } catch (error) {
            setError(error.message);
          }
        },
      },
      {
        label: '完成合并',
        kind: 'primary',
        disabled: conflicts.length > 0,
        onClick: async ({ close, setError }) => {
          try {
            const result = await runAction('merge-continue', {});
            if (result?.ok === false) throw new Error(result.message || '完成合并失败');
            close();
            await reloadState({ pause: true, selectSha: result.detail?.head || null });
            toast('success', '合并已完成', '冲突解决后的合并节点已创建。');
          } catch (error) {
            setError(error.message);
          }
        },
      },
    ],
  });
  const continueButton = modal.actionButtons[1];

  const renderConflicts = () => {
    clear(listHost);
    if (!conflicts.length) {
      listHost.append(el('div', { class: 'file-preview-empty', text: '所有冲突都已解决，可以完成合并了。' }));
      statusLine.replaceChildren(icon('check'), '冲突已全部解决');
      statusLine.classList.remove('danger');
      continueButton.disabled = false;
      return;
    }
    for (const path of conflicts) {
      const row = el('div', { class: 'conflict-row' },
        el('span', { class: 'conflict-path', text: path, title: path }),
      );
      for (const [label, side, danger] of [['保留当前', 'ours', false], ['保留来源', 'theirs', false], ['删除文件', 'delete', true]]) {
        const button = el('button', {
          class: `mini-btn${danger ? ' danger' : ''}`,
          type: 'button',
          onClick: async () => {
            button.disabled = true;
            try {
              const result = await runAction('merge-resolve', { path, side });
              if (result?.ok === false) throw new Error(result.message || '处理失败');
              conflicts = result.detail?.remaining || [];
              state.data.repo.merge.conflicts = conflicts;
              renderConflicts();
              updateMergeBanner();
              toast('success', '已处理冲突', path);
            } catch (error) {
              toast('error', '处理冲突失败', error.message);
            } finally {
              button.disabled = false;
            }
          },
        }, label);
        row.append(button);
      }
      listHost.append(row);
    }
    statusLine.replaceChildren(icon('warning'), `${conflicts.length} 个冲突待解决`);
    statusLine.classList.add('danger');
    continueButton.disabled = conflicts.length > 0;
  };
  renderConflicts();
}

/* --------------------------------------------------------------------------
   Branch picker
   -------------------------------------------------------------------------- */

function updateBranchMenu() {
  clear(dom.branchMenu);
  if (!state.data) return;
  const repo = state.data.repo;
  dom.branchMenu.append(el('div', { class: 'branch-menu-head', text: '分支' }));
  if (!repo.branches.length) {
    dom.branchMenu.append(el('div', { class: 'branch-menu-head', text: '没有分支' }));
  }
  for (const branch of repo.branches) {
    const current = branch.isHead;
    const item = el('button', {
      class: `branch-item${current ? ' is-current' : ''}`,
      type: 'button',
      role: 'menuitem',
      onClick: () => {
        dom.branchMenu.classList.add('hidden');
        dom.branchButton.setAttribute('aria-expanded', 'false');
        if (!current) switchBranch(branch.name);
      },
    },
    icon('branch', 'icon'),
    el('span', { text: branch.name }),
    el('span', { class: 'branch-sha', text: branch.sha.slice(0, 7) }),
    );
    dom.branchMenu.append(item);
  }
  if (repo.tags.length) {
    dom.branchMenu.append(el('div', { class: 'branch-menu-sep' }));
    dom.branchMenu.append(el('div', { class: 'branch-menu-head', text: '标签节点' }));
    for (const tag of repo.tags) {
      const item = el('button', {
        class: 'branch-item',
        type: 'button',
        role: 'menuitem',
        onClick: () => {
          dom.branchMenu.classList.add('hidden');
          dom.branchButton.setAttribute('aria-expanded', 'false');
          selectCommit(tag.sha, { pause: true });
        },
      },
      icon('clock-machine', 'icon'),
      el('span', { text: tag.name }),
      el('span', { class: 'branch-sha', text: tag.sha.slice(0, 7) }),
      );
      dom.branchMenu.append(item);
    }
  }
}

/* --------------------------------------------------------------------------
   Navigation / actions
   -------------------------------------------------------------------------- */

function ensureVisible(sha) {
  if (state.indexBySha.has(sha)) return true;
  if (state.view !== 'all') {
    state.view = 'all';
    updateViewButtons();
    applyTimeline({ preferredSha: sha });
    return true;
  }
  return false;
}

function selectCommit(sha, { pause = true } = {}) {
  if (!sha) return;
  if (pause) setPlaying(false, { refresh: false });
  ensureVisible(sha);
  const index = state.indexBySha.get(sha);
  if (index === undefined) {
    toast('error', '找不到这个节点', '它可能不在当前载入的历史范围内。');
    return;
  }
  state.playhead = index;
  setActiveIndex(index, { force: true, light: false });
  updateScrubber();
  dag?.reveal(sha, true);
  if (window.matchMedia('(max-width: 1210px)').matches) closeSessionsDrawer();
}

function selectTurn(turn) {
  selectCommit(turn.commit, { pause: true });
}

function stepBy(delta) {
  if (!state.commits.length) return;
  setPlaying(false, { refresh: false });
  const next = clamp(state.activeIndex + delta, 0, state.commits.length - 1);
  state.playhead = next;
  setActiveIndex(next, { force: true, light: false });
  updateScrubber();
  dag?.reveal(state.selectedSha, true);
}

function togglePlay() {
  if (!state.commits.length) return;
  if (!state.playing) {
    if (state.playhead >= state.commits.length - 1) {
      state.playhead = 0;
      setActiveIndex(0, { force: true, light: true });
      updateScrubber();
    }
    setPlaying(true);
  } else {
    setPlaying(false);
  }
}

function handleScrubInput() {
  const value = Number(dom.scrubber.value);
  if (state.playing) setPlaying(false, { refresh: false });
  state.scrubbing = true;
  state.playhead = clamp(value, 0, Math.max(0, state.commits.length - 1));
  const index = Math.floor(state.playhead + 1e-7);
  if (index !== state.activeIndex) {
    setActiveIndex(index, { force: false, light: true, fromPlayback: true });
  }
  updateScrubberValueOnly();
}

function handleScrubChange() {
  state.scrubbing = false;
  const index = Math.floor(state.playhead + 1e-7);
  setActiveIndex(index, { force: true, light: false });
  updateScrubber();
}

function updateScrubberValueOnly() {
  const max = Math.max(0, state.commits.length - 1);
  dom.scrubber.value = String(state.playhead);
  dom.scrubber.style.setProperty('--progress', `${max > 0 ? (state.playhead / max) * 100 : 100}%`);
}

function setView(view) {
  if (!['all', 'current'].includes(view) || state.view === view) return;
  setPlaying(false, { refresh: false });
  state.view = view;
  updateViewButtons();
  applyTimeline({ preferredSha: state.selectedSha });
  updateScrubber();
}

function openSnapshotAt(path) {
  const commit = currentCommit();
  if (!commit) return;
  setPlaying(false, { refresh: false });
  state.tab = 'snapshot';
  updateTabsUI();
  state.snapshotFile = path;
  renderInspector(commit, { force: true, light: false });
  dom.tabBody.scrollTop = 0;
}

/* --------------------------------------------------------------------------
   State reload / action wrappers
   -------------------------------------------------------------------------- */

async function runActionWithReload(type, payload, { selectSha = null, pause = true, toastTitle = '操作完成' } = {}) {
  const result = await runAction(type, payload);
  if (result?.ok === false) throw new Error(result.message || '操作失败');
  await reloadState({ pause, selectSha });
  if (result.message) toast('success', toastTitle, result.message, 6500);
  return result;
}

async function reloadState({ pause = true, selectSha = null } = {}) {
  const data = await fetchState();
  if (pause) state.playing = false;
  applyData(data, { preferredSha: selectSha });
  syncUI();
  updateMergeBanner();
  if (data.repo.merge.inProgress) {
    // Keep the banner visible; the user can open the resolver from the inspector.
    if (state.tab === 'actions') {
      const commit = currentCommit();
      if (commit) renderInspector(commit, { force: true, light: false });
    }
  }
}

async function refreshRepository() {
  if (state.refreshing) return;
  state.refreshing = true;
  dom.refreshBtn.classList.add('is-active');
  try {
    const wasPlaying = state.playing;
    const data = await fetchState({ force: true });
    state.playing = wasPlaying;
    applyData(data, { preferredSha: state.selectedSha });
    syncUI();
    toast('info', '仓库已刷新', '读取到的分支、提交与工作区状态已更新。');
  } catch (error) {
    toast('error', '刷新失败', error.message);
  } finally {
    state.refreshing = false;
    dom.refreshBtn.classList.remove('is-active');
  }
}

function updateMergeBanner() {
  const merge = state.data?.repo?.merge;
  if (!merge?.inProgress) {
    dom.mergeBanner.classList.add('hidden');
    return;
  }
  dom.mergeBanner.classList.remove('hidden');
  const count = merge.conflicts?.length || 0;
  dom.mergeBannerText.textContent = count
    ? `${count} 个文件还有冲突，需要先解决`
    : '冲突已处理完，可以完成合并';
}

/* --------------------------------------------------------------------------
   Boot
   -------------------------------------------------------------------------- */

function updateHeaderFromState() {
  if (!state.data) return;
  updateHeader();
  updateStats();
  updateReadOnly();
}

function bindStaticEvents() {
  dom.playBtn.addEventListener('click', togglePlay);
  dom.stepBackBtn.addEventListener('click', () => stepBy(-1));
  dom.stepFwdBtn.addEventListener('click', () => stepBy(1));
  dom.loopBtn.addEventListener('click', () => {
    state.loop = !state.loop;
    dom.loopBtn.classList.toggle('is-active', state.loop);
  });
  dom.followBtn.addEventListener('click', () => {
    state.follow = !state.follow;
    dom.followBtn.classList.toggle('is-active', state.follow);
  });
  dom.dialogueImportBtn.addEventListener('click', openDialogueImport);
  dom.rotateBtn.addEventListener('click', () => {
    state.autoRotate = !state.autoRotate;
    dom.rotateBtn.classList.toggle('is-active', state.autoRotate);
    grove.setAutoRotate(state.autoRotate);
  });

  dom.speedGroup.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-speed]');
    if (!button) return;
    state.speed = Number(button.dataset.speed) || 1;
    dom.speedGroup.querySelectorAll('button').forEach((item) => {
      item.classList.toggle('is-active', item === button);
    });
  });

  dom.viewToggle.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-view]');
    if (button) setView(button.dataset.view);
  });

  dom.inspectorTabs.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-tab]');
    if (button) setTab(button.dataset.tab);
  });

  dom.scrubber.addEventListener('input', handleScrubInput);
  dom.scrubber.addEventListener('change', handleScrubChange);
  dom.scrubber.addEventListener('pointerdown', () => {
    setPlaying(false, { refresh: false });
  });

  dom.sessionSearch.addEventListener('input', debounce(() => {
    state.search = dom.sessionSearch.value;
    applySearch();
  }, 120));

  dom.refreshBtn.addEventListener('click', refreshRepository);
  dom.helpBtn.addEventListener('click', openHelpModal);
  dom.resolveMergeBtn.addEventListener('click', openConflictModal);

  dom.branchButton.addEventListener('click', (event) => {
    event.stopPropagation();
    const open = dom.branchMenu.classList.toggle('hidden');
    dom.branchButton.setAttribute('aria-expanded', String(!open));
  });
  dom.branchMenu.addEventListener('click', (event) => event.stopPropagation());

  document.addEventListener('click', () => {
    if (!dom.branchMenu.classList.contains('hidden')) {
      dom.branchMenu.classList.add('hidden');
      dom.branchButton.setAttribute('aria-expanded', 'false');
    }
  });

  dom.sessionsToggle.addEventListener('click', () => {
    document.body.classList.toggle('sessions-open');
  });
  document.querySelector('.sessions-backdrop')?.addEventListener('click', closeSessionsDrawer);

  dom.groveCanvas.addEventListener('pointerdown', () => {
    setPlaying(false, { refresh: false });
  });

  window.addEventListener('keydown', handleKeyboard);
}

function closeSessionsDrawer() {
  document.body.classList.remove('sessions-open');
}

function handleKeyboard(event) {
  if (event.key === 'Escape') {
    if (state.modal) {
      closeModal();
      return;
    }
    if (!dom.branchMenu.classList.contains('hidden')) {
      dom.branchMenu.classList.add('hidden');
      dom.branchButton.setAttribute('aria-expanded', 'false');
      return;
    }
    closeSessionsDrawer();
    return;
  }
  if (state.modal) return;
  const target = event.target;
  if (target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable="true"]')) return;
  if (event.metaKey || event.ctrlKey || event.altKey) return;

  if (event.code === 'Space') {
    event.preventDefault();
    togglePlay();
  } else if (event.key === 'ArrowLeft') {
    event.preventDefault();
    stepBy(-1);
  } else if (event.key === 'ArrowRight') {
    event.preventDefault();
    stepBy(1);
  } else if (event.key === 'Home') {
    event.preventDefault();
    selectCommit(state.commits[0]?.sha, { pause: true });
  } else if (event.key === 'End') {
    event.preventDefault();
    selectCommit(state.commits[state.commits.length - 1]?.sha, { pause: true });
  } else if (event.key === '?') {
    openHelpModal();
  }
}

const DIALOGUE_TOOL_FALLBACKS = {
  dsh: {
    id: 'dsh',
    name: 'DSH / DeepSeek Harness',
    hints: [
      '%USERPROFILE%\\.dsh\\sessions\\<项目编码>\\session-*\\session.v*.jsonl.zstd',
      '选择项目对应的会话目录；也可以直接选择 .dsh\\sessions 根目录，让年轮自动匹配。',
    ],
    candidates: [],
  },
  claude: {
    id: 'claude',
    name: 'Claude Code',
    hints: [
      '%USERPROFILE%\\.claude\\projects\\<项目目录>\\*.jsonl',
      '选择包含该项目 .jsonl 的目录或单个文件。',
    ],
    candidates: [],
  },
  codex: {
    id: 'codex',
    name: 'Codex CLI',
    hints: [
      '%USERPROFILE%\\.codex\\sessions\\...\\*.jsonl',
      '选择包含该项目会话的目录或单个 .jsonl 文件。',
    ],
    candidates: [],
  },
  generic: {
    id: 'generic',
    name: '其他 / 已有 JSON',
    hints: [
      '可以是 .sessiongit\\sessions.json，或包含 role/content 的 .json/.jsonl 对话文件。',
      '如果你不知道路径，复制下面的提示词去问你的 AI。',
    ],
    candidates: [],
  },
};

function buildDialoguePrompt(tool, repoPath) {
  return [
    `我在 Windows 上使用 ${tool.name} 写项目，项目路径是：`,
    repoPath || '（当前项目路径）',
    '',
    '请帮我找到这个项目对应的 AI 对话历史日志文件或目录的完整路径。',
    '只告诉我路径；如果找不到，请列出你检查过的位置。不要修改任何文件。',
  ].join('\n');
}

function openDialogueImport() {
  let selectedTool = 'dsh';
  let hintsDoc = null;
  let toolButtons = new Map();
  let alive = true;

  const pathInput = el('input', {
    class: 'dialogue-input',
    type: 'text',
    spellcheck: 'false',
    placeholder: '粘贴对话日志目录或文件的完整路径…',
  });
  const toolGrid = el('div', { class: 'dialogue-tool-grid' });
  const hintBox = el('div', { class: 'dialogue-hint' });
  const candidateBox = el('div', { class: 'dialogue-candidates' });
  const statusText = el('p', { class: 'dialogue-status', text: '正在查找常见日志目录…' });
  const autoButton = el('button', { class: 'btn ghost', type: 'button' }, '自动查找');
  const promptButton = el('button', { class: 'btn ghost', type: 'button' }, '复制 AI 查找提示词');

  const toolList = () => (Array.isArray(hintsDoc?.tools) && hintsDoc.tools.length
    ? hintsDoc.tools
    : Object.values(DIALOGUE_TOOL_FALLBACKS));

  const activeMeta = () => toolList().find((tool) => tool.id === selectedTool) || DIALOGUE_TOOL_FALLBACKS[selectedTool] || DIALOGUE_TOOL_FALLBACKS.generic;

  function renderTools() {
    toolGrid.replaceChildren();
    toolButtons = new Map();
    for (const tool of toolList()) {
      const button = el('button', {
        class: `dialogue-tool${tool.id === selectedTool ? ' is-active' : ''}`,
        type: 'button',
      },
      el('strong', { text: tool.name || tool.id }),
      el('span', { text: tool.candidates?.length ? `${tool.candidates.length} 个候选路径` : '手动指定路径' }),
      );
      button.addEventListener('click', () => {
        selectedTool = tool.id;
        pathInput.value = '';
        renderTools();
        renderToolDetail();
      });
      toolGrid.append(button);
      toolButtons.set(tool.id, button);
    }
  }

  function renderToolDetail() {
    const tool = activeMeta();
    const hints = Array.isArray(tool.hints) ? tool.hints : [];
    hintBox.replaceChildren(
      el('strong', { text: tool.name || tool.id }),
      ...hints.map((hint) => el('div', { class: 'dialogue-hint-line', text: String(hint).replace('%USERPROFILE%', hintsDoc?.home || '%USERPROFILE%') })),
    );

    const candidates = Array.isArray(tool.candidates) ? tool.candidates : [];
    if (!candidates.length) {
      candidateBox.replaceChildren();
      pathInput.placeholder = '粘贴对话日志目录或文件的完整路径…';
      if (tool.id === 'other' || tool.id === 'generic') {
        pathInput.placeholder = '例如 D:\\project\\.sessiongit\\sessions.json';
      }
      return;
    }

    candidateBox.replaceChildren(el('span', { class: 'dialogue-candidates-label', text: '检测到的候选路径' }));
    for (const candidate of candidates.slice(0, 8)) {
      const button = el('button', {
        class: `dialogue-candidate${candidate.preferred ? ' is-preferred' : ''}`,
        type: 'button',
        title: candidate.path,
      },
      el('span', { text: candidate.label || candidate.path }),
      el('code', { text: candidate.path }),
      );
      button.addEventListener('click', () => {
        pathInput.value = candidate.path;
        statusText.textContent = '已填入候选路径，点击“导入”即可。';
      });
      candidateBox.append(button);
    }
    const preferred = candidates.find((candidate) => candidate.preferred) || candidates[0];
    if (preferred && !pathInput.value) pathInput.value = preferred.path;
  }

  autoButton.addEventListener('click', () => {
    const tool = activeMeta();
    const candidates = Array.isArray(tool.candidates) ? tool.candidates : [];
    if (!candidates.length) {
      statusText.textContent = '没有自动找到路径。请复制提示词去问 AI，或手动粘贴完整路径。';
      return;
    }
    const preferred = candidates.find((candidate) => candidate.preferred) || candidates[0];
    pathInput.value = preferred.path;
    statusText.textContent = '已填入自动找到的路径。';
  });

  promptButton.addEventListener('click', () => {
    copyToClipboard(buildDialoguePrompt(activeMeta(), state.data?.repo?.path || ''), '已复制查找提示词');
  });

  const body = [
    el('p', { text: '年轮只读取 Git 时不会凭空得到对话。选择一个 AI 工具，让年轮自动找日志；找不到时复制提示词去问 AI，再粘贴路径导入。' }),
    toolGrid,
    el('div', { class: 'dialogue-field-label', text: '对话日志路径' }),
    el('div', { class: 'dialogue-path-row' }, pathInput, autoButton),
    statusText,
    hintBox,
    candidateBox,
    el('div', { class: 'dialogue-prompt-row' }, promptButton,
      el('span', { text: '把提示词发给你常用的 AI，让它帮你定位日志文件。' }),
    ),
  ];

  const modal = openModal({
    kicker: 'DIALOGUE IMPORT',
    title: '导入对话历史',
    wide: true,
    body,
    actions: [
      { label: '取消', kind: 'ghost' },
      {
        label: '导入',
        kind: 'primary',
        onClick: async ({ close, setError }) => {
          const source = pathInput.value.trim();
          if (!source) {
            setError('请先填写对话日志路径。');
            return;
          }
          statusText.textContent = '正在解析对话并映射到提交…';
          const result = await runDialogueImport({ tool: selectedTool, path: source });
          const data = await fetchState({ force: true });
          if (!alive) return;
          applyData(data, { preferredSha: state.selectedSha });
          syncUI();
          close();
          toast('info', '对话已导入', `${result.sessions} 段会话、${result.turns} 轮对话已写入 .sessiongit/sessions.json。`);
        },
      },
    ],
  });
  const originalClose = modal.close;
  modal.close = () => { alive = false; originalClose(); };

  renderTools();
  renderToolDetail();

  fetchDialogueHints()
    .then((doc) => {
      if (!alive) return;
      hintsDoc = doc;
      statusText.textContent = '已扫描本机常见日志目录；也可以手动粘贴路径。';
      renderTools();
      renderToolDetail();
    })
    .catch((error) => {
      if (!alive) return;
      statusText.textContent = `自动查找失败：${error.message}。仍可手动粘贴路径。`;
    });
}

function openHelpModal() {
  openModal({
    kicker: 'HOW IT WORKS',
    title: '怎么读这棵年轮',
    wide: true,
    body: [
      el('p', { text: '年轮视图把仓库文件画成径向生长的树：目录是枝，文件是叶。时间向前推进时，新文件发芽、改动发光、删除凋零。' }),
      el('div', { class: 'modal-note', text: '颜色：青色代表 AI 协作提交，琥珀色代表人类提交，紫色代表合并节点。外圈刻度是提交时间线，彩色菱形是对话轮次。' }),
      el('p', { text: '左侧把人类与 AI 的对话按会话分组，每一轮都对应一个提交。点击任意一轮，时间机会跳到那个节点，并高亮它在画布上的位置。' }),
      el('p', { text: '“时间机”操作：预览工作树不会碰你的工作区；检出会进入脱离 HEAD；恢复只改文件不移动 HEAD；合并前会做冲突预检。' }),
      el('p', { text: '对话数据来自仓库的 .sessiongit/sessions.json。没有元数据时，工具仍然可以按 git 提交回放。' }),
      el('div', { class: 'modal-kv' },
        el('span', { text: '空格' }),
        el('code', { text: '播放 / 暂停' }),
        el('span', { text: '← →' }),
        el('code', { text: '上一个 / 下一个节点' }),
        el('span', { text: '滚轮' }),
        el('code', { text: '缩放年轮' }),
        el('span', { text: '拖动' }),
        el('code', { text: '旋转年轮' }),
        el('span', { text: '双击' }),
        el('code', { text: '复位视角' }),
      ),
      el('p', { text: '注意：SessionGit 会调用本机 git 命令。执行写操作前请确认仓库状态，重要工作请先备份。' }),
    ],
    actions: [{ label: '知道了', kind: 'primary' }],
  });
}

function showBootError(error) {
  dom.bootStatus.classList.add('is-error');
  dom.bootStatus.textContent = `无法连接仓库服务。\n${error?.message || error}\n请确认 node server.mjs 正在运行。`;
  if (!dom.bootScreen.querySelector('.boot-retry')) {
    const retry = el('button', {
      class: 'btn primary boot-retry',
      type: 'button',
      onClick: () => window.location.reload(),
    }, '重试连接');
    retry.style.marginTop = '14px';
    dom.bootStatus.after(retry);
  }
}

async function boot() {
  try {
    dom.bootStatus.textContent = '正在读取 git 年轮…';
    const data = await fetchState();
    const allowedTab = ['chat', 'diff', 'snapshot', 'actions'].includes(params.get('tab'))
      ? params.get('tab')
      : 'chat';
    state.view = params.get('view') === 'current' ? 'current' : 'all';
    state.tab = allowedTab;
    state.playing = params.get('pause') !== '1';
    state.autoRotate = !prefersReducedMotion && params.get('rotate') !== '0';
    state.loop = true;
    state.speed = 1;
    state.data = data;

    const tParam = params.get('t');
    let initialIndex = 0;
    if (tParam !== null && tParam !== undefined && tParam !== '') {
      const numeric = Number(tParam);
      initialIndex = Number.isFinite(numeric) ? numeric : 0;
    }
    const shaParam = params.get('sha') || null;

    applyData(data, { initial: true, initialIndex, preferredSha: shaParam });
    updateHeaderFromState();
    dom.sessionsToggle.classList.toggle('hidden', window.innerWidth > 1210);
    document.body.classList.remove('sessions-open');

    if (!document.querySelector('.sessions-backdrop')) {
      const backdrop = el('div', { class: 'sessions-backdrop' });
      backdrop.addEventListener('click', closeSessionsDrawer);
      document.querySelector('.app-shell')?.append(backdrop);
    }

    if (data.warnings?.length) {
      setTimeout(() => {
        toast('info', '仓库提示', data.warnings.join('；'), 8000);
      }, 1200);
    }

    dom.bootScreen.classList.add('is-hidden');
    setTimeout(() => {
      if (!state.rafStarted) startAnimation();
    }, 80);
    if (state.rafStarted) startAnimation();
    updateDagHint();
  } catch (error) {
    showBootError(error);
  }
}

function startAnimation() {
  if (state.rafStarted) return;
  state.rafStarted = true;
  state.lastFrame = performance.now();
  requestAnimationFrame(animationFrame);
}

function animationFrame(now) {
  const dt = Math.min(0.06, (now - state.lastFrame) / 1000);
  state.lastFrame = now;
  if (state.data && state.commits.length > 1 && state.playing) {
    const max = state.commits.length - 1;
    let next = state.playhead + dt * state.speed * 1.35;
    if (next >= max) {
      if (state.loop) {
        next = 0;
      } else {
        next = max;
        setPlaying(false, { refresh: false });
      }
    }
    state.playhead = next;
    const index = Math.floor(next + 1e-7);
    if (index !== state.activeIndex) {
      setActiveIndex(index, { fromPlayback: true, light: state.playing });
    }
    updateScrubberValueOnly();
  }
  if (grove) {
    grove.render({
      playhead: state.playhead,
      playing: state.playing,
      autoRotate: state.autoRotate,
    });
  }
  requestAnimationFrame(animationFrame);
}

/* --------------------------------------------------------------------------
   Renderer wiring
   -------------------------------------------------------------------------- */

function showGroveTooltip(file, fileState, point) {
  const last = fileState?.last;
  if (!last) return;
  const lines = [
    el('strong', { text: file.path }),
    el('div', { class: 'tt-meta', text: `${last.status === 'A' ? '新增' : last.status === 'D' ? '删除' : '修改'} · ${last.sha} · ${last.actor === 'human' ? '人类' : last.actor === 'merge' ? '合并' : 'AI'}` }),
    el('div', { class: 'tt-meta', text: `累计 +${file.additions} −${file.deletions} · 点击查看该版本文件` }),
  ];
  dom.groveTooltip.replaceChildren(...lines);
  dom.groveTooltip.classList.remove('hidden');
  positionGroveTooltip(point);
}

function positionGroveTooltip(point) {
  const stage = dom.groveStage.getBoundingClientRect();
  const tooltip = dom.groveTooltip;
  const width = tooltip.offsetWidth || 240;
  const height = tooltip.offsetHeight || 70;
  const left = clamp(point.x + 16, 8, stage.width - width - 8);
  const top = clamp(point.y + 16, 8, stage.height - height - 8);
  tooltip.style.left = `${left}px`;
  tooltip.style.top = `${top}px`;
}

function hideGroveTooltip() {
  dom.groveTooltip.classList.add('hidden');
}

function showDagTooltip(commit, point) {
  dagTooltip.replaceChildren(
    el('strong', { text: commit.subject }),
    el('div', { class: 'tt-meta', text: `${commit.short} · ${commit.author} · ${formatDateTime(commit.ts)}` }),
    commit.refs?.length ? el('div', { class: 'tt-meta', text: refLabel(commit.refs) }) : null,
    commit.session
      ? el('div', { class: 'tt-turn', text: `对话：${commit.session.prompt.slice(0, 48)}${commit.session.prompt.length > 48 ? '…' : ''}` })
      : null,
  );
  dagTooltip.classList.remove('hidden');
  positionDagTooltip(point);
}

function positionDagTooltip(point) {
  const width = dagTooltip.offsetWidth || 270;
  const height = dagTooltip.offsetHeight || 80;
  const left = clamp(point.clientX + 16, 8, window.innerWidth - width - 8);
  const top = clamp(point.clientY + 16, 8, window.innerHeight - height - 8);
  dagTooltip.style.left = `${left}px`;
  dagTooltip.style.top = `${top}px`;
}

function hideDagTooltip() {
  dagTooltip.classList.add('hidden');
}

function createRenderers() {
  grove = new GroveRenderer(dom.groveCanvas, {
    onHover: showGroveTooltip,
    onHoverMove: (_file, _state, point) => positionGroveTooltip(point),
    onLeave: hideGroveTooltip,
    onPick: (file) => openSnapshotAt(file.path),
  });
  grove.setAutoRotate(state.autoRotate);
  dag = new DagRenderer(dom.dagCanvas, dom.dagScroll, {
    onHover: showDagTooltip,
    onHoverMove: (_commit, point) => positionDagTooltip(point),
    onLeave: hideDagTooltip,
    onSelect: (commit) => selectCommit(commit.sha, { pause: true }),
  });
  dagTooltip = el('div', { class: 'dag-tooltip hidden' });
  document.body.append(dagTooltip);
}

/* --------------------------------------------------------------------------
   Init
   -------------------------------------------------------------------------- */

createRenderers();
bindStaticEvents();
boot();

window.addEventListener('resize', () => {
  dom.sessionsToggle.classList.toggle('hidden', window.innerWidth > 1210);
  if (window.innerWidth > 1210) closeSessionsDrawer();
});
