'use strict';

/**
 * Electron desktop shell for 年轮 SessionGit.
 *
 * The existing local HTTP server runs as a hidden child process using
 * Electron's bundled Node (ELECTRON_RUN_AS_NODE). The Electron main process
 * owns the native window, menu, folder picker, demo-copy lifecycle and server
 * process. No console window is ever created.
 */

const { app, BrowserWindow, Menu, dialog, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const http = require('node:http');
const { spawn, spawnSync } = require('node:child_process');

const APP_ID = 'com.wc3118816.sessiongit';
const PROJECT_ROOT = path.join(__dirname, '..', '..');
const IS_PACKAGED = app.isPackaged;
const RESOURCES_ROOT = process.resourcesPath;
const SERVER_ROOT = IS_PACKAGED ? path.join(RESOURCES_ROOT, 'server') : PROJECT_ROOT;
const SERVER_ENTRY = path.join(SERVER_ROOT, 'server.mjs');
const DEMO_SOURCE = IS_PACKAGED ? path.join(SERVER_ROOT, 'demo-repo') : path.join(PROJECT_ROOT, 'demo-repo');
const ICON_PATH = IS_PACKAGED ? path.join(RESOURCES_ROOT, 'icon.ico') : path.join(PROJECT_ROOT, 'desktop', 'SessionGit.ico');
const GITHUB_URL = 'https://github.com/wc3118816/tree-session-git';

app.setName('SessionGit');
app.setAppUserModelId(APP_ID);

const launch = parseLaunchArgs(process.argv);
let mainWindow = null;
let splashWindow = null;
let serverHandle = null;
let serverUrl = null;
let currentRepo = null;
let switching = false;
let quitting = false;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(initialize).catch((error) => {
    closeSplash();
    showFatalError('无法启动 SessionGit', error);
  });

  app.on('before-quit', () => {
    quitting = true;
    stopServer(serverHandle);
    serverHandle = null;
  });
}

/* -------------------------------------------------------------------------- */
/* launch arguments / filesystem helpers                                      */
/* -------------------------------------------------------------------------- */

function parseLaunchArgs(argv) {
  const result = { repo: null, readOnly: false };
  const args = argv.slice(1);
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--repo' && args[index + 1]) {
      result.repo = args[index + 1];
      index += 1;
    } else if (arg.startsWith('--repo=')) {
      result.repo = arg.slice('--repo='.length);
    } else if (arg === '--read-only') {
      result.readOnly = true;
    }
  }
  return result;
}

function userDataPath(...segments) {
  return path.join(app.getPath('userData'), ...segments);
}

function logFile() {
  return userDataPath('logs', 'server.log');
}

function settingsFile() {
  return userDataPath('settings.json');
}

function readSettings() {
  try {
    return JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
  } catch {
    return {};
  }
}

function saveSettings(patch) {
  try {
    const next = { ...readSettings(), ...patch, updatedAt: new Date().toISOString() };
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    fs.writeFileSync(settingsFile(), `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  } catch (error) {
    console.error('settings write failed:', error.message);
  }
}

function ensureDemoRepo() {
  const destination = userDataPath('demo-repo');
  if (fs.existsSync(path.join(destination, '.git'))) return destination;
  if (!fs.existsSync(DEMO_SOURCE)) {
    throw new Error(`内置演示仓库不存在：${DEMO_SOURCE}`);
  }
  fs.rmSync(destination, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.cpSync(DEMO_SOURCE, destination, { recursive: true });
  return destination;
}

function checkGit() {
  const result = spawnSync('git', ['--version'], { windowsHide: true, encoding: 'utf8' });
  return !result.error && result.status === 0;
}

function tailFile(filePath, maxChars = 9000) {
  try {
    const content = fs.readFileSync(filePath, 'utf8');
    return content.slice(-maxChars);
  } catch {
    return '';
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parentWindow() {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
}

function openDialog(options) {
  const parent = parentWindow();
  return parent ? dialog.showOpenDialog(parent, options) : dialog.showOpenDialog(options);
}

function messageBox(options, { sync = false } = {}) {
  const parent = parentWindow();
  if (sync) {
    return parent ? dialog.showMessageBoxSync(parent, options) : dialog.showMessageBoxSync(options);
  }
  return parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options);
}

/* -------------------------------------------------------------------------- */
/* server process                                                             */
/* -------------------------------------------------------------------------- */

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function checkHealth(port) {
  return new Promise((resolve) => {
    const request = http.get({
      host: '127.0.0.1',
      port,
      path: '/api/health',
      timeout: 600,
    }, (response) => {
      response.resume();
      resolve(response.statusCode === 200);
    });
    request.on('error', () => resolve(false));
    request.on('timeout', () => {
      request.destroy();
      resolve(false);
    });
  });
}

async function waitForServer(child, port) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`本地服务提前退出（退出码 ${child.exitCode}）`);
    }
    if (await checkHealth(port)) return;
    await delay(150);
  }
  throw new Error('本地服务启动超时');
}

async function startServer(repoPath) {
  if (!fs.existsSync(repoPath)) {
    throw new Error(`仓库路径不存在：${repoPath}`);
  }

  const logPath = logFile();
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  try {
    const info = fs.statSync(logPath);
    if (info.size > 4 * 1024 * 1024) {
      fs.rmSync(`${logPath}.old`, { force: true });
      fs.renameSync(logPath, `${logPath}.old`);
    }
  } catch {
    // no log yet
  }

  const port = await getFreePort();
  const logFd = fs.openSync(logPath, 'a');
  fs.writeSync(logFd, `\n===== ${new Date().toISOString()} · ${repoPath} =====\n`);

  const args = [
    SERVER_ENTRY,
    '--repo', repoPath,
    '--port', String(port),
    '--host', '127.0.0.1',
    '--no-open',
  ];
  if (launch.readOnly) args.push('--read-only');

  let child;
  try {
    child = spawn(process.execPath, args, {
      cwd: SERVER_ROOT,
      windowsHide: true,
      stdio: ['ignore', logFd, logFd],
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        SESSION_GIT_DESKTOP: '0',
        SESSION_GIT_OPEN: '0',
      },
    });
  } finally {
    fs.closeSync(logFd);
  }

  const handle = {
    child,
    port,
    repo: repoPath,
    url: `http://127.0.0.1:${port}`,
  };

  child.on('exit', (code) => {
    if (!quitting && !switching && serverHandle === handle) {
      console.error(`server exited unexpectedly (${code})`);
    }
  });

  try {
    await waitForServer(child, port);
    return handle;
  } catch (error) {
    stopServer(handle);
    const tail = tailFile(logPath);
    throw new Error(`${error.message}${tail ? `\n\n${tail}` : ''}`);
  }
}

function stopServer(handle) {
  if (!handle || !handle.child || handle.child.exitCode !== null) return;
  try {
    handle.child.kill();
  } catch {
    // ignore
  }
  if (process.platform === 'win32') {
    try {
      spawnSync('taskkill', ['/pid', String(handle.child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      });
    } catch {
      // ignore
    }
  }
}

/* -------------------------------------------------------------------------- */
/* windows and menu                                                           */
/* -------------------------------------------------------------------------- */

function closeSplash() {
  if (splashWindow && !splashWindow.isDestroyed()) splashWindow.destroy();
  splashWindow = null;
}

function createSplash() {
  splashWindow = new BrowserWindow({
    width: 460,
    height: 300,
    frame: false,
    resizable: false,
    show: true,
    center: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    backgroundColor: '#05080f',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box}html,body{height:100%;margin:0}
    body{display:grid;place-items:center;background:radial-gradient(420px 300px at 50% 45%,#122b36 0%,#05080f 70%);color:#eaf2ff;font-family:"Segoe UI","Microsoft YaHei",sans-serif;overflow:hidden}
    .box{text-align:center;padding:28px 34px;border:1px solid rgba(150,180,220,.16);border-radius:18px;background:rgba(8,17,29,.7);box-shadow:0 30px 80px rgba(0,0,0,.55)}
    .rings{width:96px;height:96px;margin:0 auto 18px;border-radius:50%;position:relative;animation:spin 14s linear infinite}
    .rings span{position:absolute;inset:0;border:1px solid rgba(67,230,198,.75);border-radius:50%}
    .rings span:nth-child(2){inset:16px;opacity:.55;transform:translate(3px,-2px)}
    .rings span:nth-child(3){inset:32px;opacity:.4;transform:translate(-3px,3px)}
    .rings span:nth-child(4){inset:43px;background:#43e6c6;border:none;box-shadow:0 0 22px #43e6c6}
    @keyframes spin{to{transform:rotate(360deg)}}
    h1{margin:0 0 6px;font-size:22px;letter-spacing:.12em;font-weight:600}
    p{margin:0;color:#8ca1bb;font-size:12px;letter-spacing:.04em}
    small{display:block;margin-top:16px;color:#5b6f88;font-size:10px;letter-spacing:.08em}
  </style></head><body><div class="box"><div class="rings"><span></span><span></span><span></span><span></span></div><h1>年轮 <small style="display:inline;letter-spacing:.18em">SESSIONGIT</small></h1><p>正在启动本地工作区…</p><small>对话 · 提交 · 时光机</small></div></body></html>`;
  splashWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
}

function installMenu() {
  const devTools = !IS_PACKAGED;
  const template = [
    {
      label: '文件',
      submenu: [
        { label: '打开项目…', accelerator: 'CmdOrCtrl+O', click: () => chooseRepository() },
        { label: '打开演示项目', click: () => openDemo() },
        { label: '重置演示项目', click: () => resetDemo() },
        { type: 'separator' },
        { label: '在浏览器中打开', click: () => { if (serverUrl) shell.openExternal(serverUrl); } },
        { type: 'separator' },
        { label: '退出', role: 'quit' },
      ],
    },
    {
      label: '视图',
      submenu: [
        { label: '重新加载', role: 'reload' },
        { label: '强制重新加载', role: 'forceReload' },
        { type: 'separator' },
        { label: '放大', role: 'zoomIn' },
        { label: '缩小', role: 'zoomOut' },
        { label: '实际大小', role: 'resetZoom' },
        { type: 'separator' },
        { label: '全屏', role: 'togglefullscreen' },
        ...(devTools ? [{ label: '开发者工具', role: 'toggleDevTools' }] : []),
      ],
    },
    {
      label: '帮助',
      submenu: [
        { label: '关于 SessionGit', click: () => showAbout() },
        { label: '打开日志文件夹', click: () => shell.openPath(path.dirname(logFile())) },
        { label: 'GitHub 仓库', click: () => shell.openExternal(GITHUB_URL) },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createMainWindow(url) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    return mainWindow;
  }
  mainWindow = new BrowserWindow({
    width: 1560,
    height: 980,
    minWidth: 1180,
    minHeight: 760,
    show: false,
    title: '年轮 SessionGit',
    icon: ICON_PATH,
    backgroundColor: '#05080f',
    autoHideMenuBar: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  mainWindow.loadURL(url);
  mainWindow.once('ready-to-show', () => {
    closeSplash();
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.show();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    app.quit();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
    if (/^https?:\/\//i.test(targetUrl)) shell.openExternal(targetUrl);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (!serverUrl) return;
    try {
      const target = new URL(targetUrl);
      const current = new URL(serverUrl);
      if (target.origin !== current.origin) {
        event.preventDefault();
        shell.openExternal(targetUrl);
      }
    } catch {
      // ignore invalid URL
    }
  });

  mainWindow.webContents.on('did-fail-load', (event, code, description, failedUrl, isMainFrame) => {
    if (!isMainFrame) return;
    closeSplash();
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.show();
  });

  return mainWindow;
}

/* -------------------------------------------------------------------------- */
/* navigation / errors                                                        */
/* -------------------------------------------------------------------------- */

async function chooseRepository() {
  if (switching) return;
  const result = await openDialog({
    title: '选择 Git 仓库',
    buttonLabel: '打开项目',
    properties: ['openDirectory'],
  });
  if (result.canceled || !result.filePaths[0]) return;
  await switchRepository(result.filePaths[0]);
}

async function openDemo() {
  try {
    const demo = ensureDemoRepo();
    if (currentRepo === demo && serverUrl) {
      await mainWindow.loadURL(serverUrl);
      return;
    }
    await switchRepository(demo);
  } catch (error) {
    showFatalError('无法打开演示项目', error);
  }
}

async function resetDemo() {
  const confirm = messageBox({
    type: 'warning',
    title: '重置演示项目',
    message: '重置内置演示项目？',
    detail: '你在演示仓库里做过的检出、合并、还原等操作会被清除，然后重新复制一份干净的演示历史。',
    buttons: ['重置', '取消'],
    defaultId: 0,
    cancelId: 1,
  }, { sync: true });
  if (confirm !== 0) return;
  try {
    const demo = userDataPath('demo-repo');
    fs.rmSync(demo, { recursive: true, force: true });
    const fresh = ensureDemoRepo();
    await switchRepository(fresh);
  } catch (error) {
    showFatalError('重置演示项目失败', error);
  }
}

async function switchRepository(repoPath) {
  if (switching) return;
  switching = true;
  const previousHandle = serverHandle;
  const previousUrl = serverUrl;
  let nextHandle = null;
  try {
    nextHandle = await startServer(repoPath);
    serverHandle = nextHandle;
    serverUrl = nextHandle.url;
    currentRepo = repoPath;
    if (mainWindow && !mainWindow.isDestroyed()) {
      await mainWindow.loadURL(serverUrl);
    } else {
      createMainWindow(serverUrl);
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.focus();
    }
    stopServer(previousHandle);
    saveSettings({ lastRepo: repoPath });
  } catch (error) {
    stopServer(nextHandle);
    serverHandle = previousHandle;
    serverUrl = previousUrl;
    if (previousUrl && mainWindow && !mainWindow.isDestroyed()) {
      try {
        await mainWindow.loadURL(previousUrl);
      } catch {
        // keep the error dialog as the primary signal
      }
    }
    showFatalError('无法打开项目', error);
  } finally {
    switching = false;
  }
}

function showFatalError(title, error) {
  closeSplash();
  const message = error instanceof Error ? error.message : String(error);
  const log = tailFile(logFile());
  const detail = `${message}${log ? `\n\n—— 服务端日志末尾 ——\n${log}` : ''}`;
  const hasWindow = Boolean(parentWindow());
  const choice = messageBox({
    type: 'error',
    title,
    message: title,
    detail: detail.slice(0, 12_000),
    buttons: ['打开日志文件夹', hasWindow ? '关闭' : '退出'],
    defaultId: 1,
    cancelId: 1,
  }, { sync: true });
  if (choice === 0) shell.openPath(path.dirname(logFile()));
  if (!hasWindow) app.quit();
}

function showAbout() {
  messageBox({
    type: 'info',
    title: '关于年轮 SessionGit',
    message: '年轮 SessionGit',
    detail: [
      `版本 ${app.getVersion()}`,
      `Electron ${process.versions.electron} · Chromium ${process.versions.chrome} · Node ${process.versions.node}`,
      `当前仓库：${currentRepo || '未打开'}`,
      `本地地址：${serverUrl || '未启动'}`,
      '',
      '对话驱动的项目时光机。所有数据都留在本机。',
      '',
      GITHUB_URL,
    ].join('\n'),
    buttons: ['确定'],
  });
}

/* -------------------------------------------------------------------------- */
/* bootstrap                                                                  */
/* -------------------------------------------------------------------------- */

async function initialize() {
  installMenu();
  createSplash();

  if (!checkGit()) {
    closeSplash();
    const choice = messageBox({
      type: 'error',
      title: '缺少 Git',
      message: '年轮需要 Git for Windows',
      detail: '桌面版已内置 Node 运行时，但读取历史和执行时间机操作仍需要本机安装 Git。\n\n安装后重新打开 SessionGit 即可。',
      buttons: ['打开 Git 下载页', '退出'],
      defaultId: 0,
      cancelId: 1,
    }, { sync: true });
    if (choice === 0) shell.openExternal('https://git-scm.com/download/win');
    app.quit();
    return;
  }

  const candidates = [];
  let demo;
  try {
    demo = ensureDemoRepo();
  } catch (error) {
    closeSplash();
    showFatalError('演示仓库不可用', error);
    return;
  }
  if (launch.repo) {
    candidates.push(path.resolve(launch.repo));
  } else {
    const saved = readSettings().lastRepo;
    if (saved && path.resolve(saved) !== path.resolve(demo)) candidates.push(saved);
    candidates.push(demo);
  }

  let lastError = null;
  for (const candidate of [...new Set(candidates)]) {
    try {
      const handle = await startServer(candidate);
      serverHandle = handle;
      serverUrl = handle.url;
      currentRepo = candidate;
      createMainWindow(serverUrl);
      saveSettings({ lastRepo: candidate });
      return;
    } catch (error) {
      lastError = error;
      if (launch.repo) break;
    }
  }

  closeSplash();
  showFatalError('无法启动本地工作区', lastError || new Error('没有可用的仓库'));
  app.quit();
}
