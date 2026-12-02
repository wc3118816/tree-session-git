'use strict';

/**
 * Windows desktop entry point.
 *
 * This file is bundled into a Node.js Single Executable Application (SEA).
 * On first start it unpacks the bundled UI and demo repository into a
 * versioned directory under %LOCALAPPDATA%, then starts the local server.
 * Double-clicking the exe therefore opens a working demo without requiring
 * Node.js, npm, or a checkout on disk.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// Injected by scripts/build-exe.mjs through esbuild define.
const ASSET_VERSION = __ASSET_VERSION__;

function log(message = '') {
  process.stdout.write(`${message}\n`);
}

function normalizeArgv() {
  const argv = process.argv;
  const exe = path.resolve(process.execPath);
  let start = 1;
  if (argv.length > 1 && path.resolve(argv[1]) === exe) start = 2;
  const userArgs = argv.slice(start);
  process.argv = [process.execPath, 'SessionGit', ...userArgs];
  return userArgs;
}

function hasOption(args, name) {
  return args.includes(name) || args.some((arg) => arg.startsWith(`${name}=`));
}

function findDroppedRepo(args) {
  const takesValue = new Set(['--repo', '--sessions', '--port', '--host', '--max-commits']);
  const positionals = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg.startsWith('-')) {
      if (takesValue.has(arg)) index += 1;
      continue;
    }
    if (arg.includes('=')) continue;
    positionals.push(arg);
  }
  for (const candidate of positionals) {
    try {
      if (fs.statSync(candidate).isDirectory()) return path.resolve(candidate);
    } catch {
      // not a folder
    }
  }
  return null;
}

function appRoot() {
  if (process.env.SESSION_GIT_APP_DATA) {
    return path.resolve(process.env.SESSION_GIT_APP_DATA);
  }
  const exeDir = path.dirname(process.execPath);
  if (fs.existsSync(path.join(exeDir, 'SessionGit.portable'))) {
    return path.join(exeDir, 'SessionGit-data');
  }
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(localAppData, 'SessionGit');
}

function tempRoot() {
  return path.join(process.env.TEMP || process.env.TMP || os.tmpdir(), 'SessionGit');
}

function extractTo(targetRoot) {
  const sea = require('node:sea');
  const target = path.join(targetRoot, `app-${ASSET_VERSION}`);
  const marker = path.join(target, '.asset-version');

  if (fs.existsSync(marker)) {
    try {
      if (fs.readFileSync(marker, 'utf8').trim() === ASSET_VERSION) {
        return {
          appDir: target,
          publicDir: path.join(target, 'public'),
          demoDir: path.join(target, 'demo-repo'),
          reused: true,
        };
      }
    } catch {
      // re-extract below
    }
  }

  fs.rmSync(target, { recursive: true, force: true });
  fs.mkdirSync(target, { recursive: true });

  let count = 0;
  for (const key of sea.getAssetKeys()) {
    const normalized = key.replace(/\\/g, '/');
    if (!normalized.startsWith('public/') && !normalized.startsWith('demo-repo/')) continue;
    const destination = path.join(target, ...normalized.split('/'));
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, Buffer.from(sea.getAsset(normalized)));
    count += 1;
  }
  fs.writeFileSync(marker, `${ASSET_VERSION}\n`, 'utf8');

  return {
    appDir: target,
    publicDir: path.join(target, 'public'),
    demoDir: path.join(target, 'demo-repo'),
    reused: false,
    count,
  };
}

function prepareAssets() {
  try {
    return extractTo(appRoot());
  } catch (error) {
    log(`  ! 无法写入 %LOCALAPPDATA%，改用临时目录：${error.message}`);
    return extractTo(tempRoot());
  }
}

function checkGit() {
  const result = spawnSync('git', ['--version'], { windowsHide: true, encoding: 'utf8' });
  return !result.error && result.status === 0;
}

function printBanner() {
  log('');
  log('  ┌──────────────────────────────────────────────┐');
  log('  │   年轮 SessionGit · Windows 桌面版           │');
  log('  └──────────────────────────────────────────────┘');
  log('');
}

function pauseOnError() {
  if (!process.stdin.isTTY) return;
  log('按 Enter 退出…');
  process.stdin.resume();
  process.stdin.once('data', () => process.exit(1));
}

function main() {
  if (process.platform === 'win32') {
    try {
      spawnSync('chcp.com', ['65001'], { stdio: 'ignore', windowsHide: true });
    } catch {
      // console encoding is best-effort
    }
  }
  process.title = 'SessionGit';

  const userArgs = normalizeArgv();
  if (hasOption(userArgs, '--help') || userArgs.includes('-h')) {
    printBanner();
    log('用法：SessionGit.exe [选项]');
    log('');
    log('  --repo <path>       打开指定 git 仓库（默认打开内置演示仓库）');
    log('  --sessions <path>   对话元数据 JSON');
    log('  --read-only         只读模式');
    log('  --port <number>     HTTP 端口（默认自动选择）');
    log('  --no-open           不自动打开浏览器');
    log('  --open              自动打开浏览器');
    log('');
    log('也可以直接把项目文件夹拖到 SessionGit.exe 上打开。');
    log('示例：SessionGit.exe --repo "D:\\code\\my-project" --no-open');
    log('');
    return;
  }

  printBanner();
  log('  正在准备内置界面与演示仓库…');
  const assets = prepareAssets();
  log(`  ${assets.reused ? '复用' : '解包'}资源：${assets.appDir}`);

  const gitAvailable = checkGit();
  if (!gitAvailable) {
    log('');
    log('  ⚠ 未检测到 git 命令。');
    log('    年轮需要 Git for Windows 读取历史与执行时间机操作。');
    log('    安装后重新打开即可：https://git-scm.com/download/win');
    log('');
  }

  if (!userArgs.length) {
    log('  提示：把项目文件夹拖到 SessionGit.exe 上，可直接打开自己的仓库。');
    log('');
  }

  const droppedRepo = findDroppedRepo(userArgs);
  if (droppedRepo && !hasOption(userArgs, '--repo')) {
    process.env.SESSION_GIT_REPO = droppedRepo;
    log(`  打开项目：${droppedRepo}`);
  } else if (!hasOption(userArgs, '--repo') && !process.env.SESSION_GIT_REPO) {
    process.env.SESSION_GIT_REPO = assets.demoDir;
  }
  process.env.SESSION_GIT_PUBLIC = assets.publicDir;
  process.env.SESSION_GIT_DESKTOP = '1';
  if (!hasOption(userArgs, '--no-open') && !hasOption(userArgs, '--open')) {
    process.env.SESSION_GIT_OPEN = '1';
  }
  if (!hasOption(userArgs, '--port')) {
    process.env.PORT = '0';
  }

  try {
    require('../server.mjs');
  } catch (error) {
    log('');
    log(`  ✖ 启动失败：${error.stack || error.message}`);
    pauseOnError();
  }
}

main();
