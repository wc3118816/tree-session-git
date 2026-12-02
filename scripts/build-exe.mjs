#!/usr/bin/env node
/**
 * 构建 Windows 单文件桌面版：
 *   1. 把 public/ 与 demo-repo/（含 .git 与 sessions）登记为 SEA assets
 *   2. 用 esbuild 打包 desktop/entry.cjs + server.mjs + lib
 *   3. 用 Node.js SEA 生成 blob，再注入到 node.exe 副本
 *
 * 运行：npm run build:exe
 * 需要：Node.js 24+、本机已有 demo-repo（npm run demo）
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import { inject } from 'postject';
import { rcedit } from 'rcedit';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const buildDir = path.join(rootDir, 'build');
const distDir = path.join(rootDir, 'dist');
const publicDir = path.join(rootDir, 'public');
const demoDir = path.join(rootDir, 'demo-repo');
const iconPath = path.join(rootDir, 'desktop', 'SessionGit.ico');
const outputExe = path.join(distDir, 'SessionGit.exe');
const bundlePath = path.join(buildDir, 'session-git.cjs');
const blobPath = path.join(buildDir, 'session-git.blob');
const configPath = path.join(buildDir, 'sea-config.json');

function walkFiles(directory) {
  const files = [];
  if (!fs.existsSync(directory)) return files;
  const stack = [directory];
  while (stack.length) {
    const current = stack.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(fullPath);
      else if (entry.isFile()) files.push(fullPath);
    }
  }
  return files.sort();
}

function humanSize(bytes) {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fail(message) {
  console.error(`\n  ✖ ${message}\n`);
  process.exit(1);
}

if (!fs.existsSync(publicDir)) fail('缺少 public/ 目录');
if (!fs.existsSync(path.join(publicDir, 'index.html'))) fail('缺少 public/index.html');
if (!fs.existsSync(iconPath)) fail('缺少 desktop/SessionGit.ico');
if (!fs.existsSync(path.join(demoDir, '.git'))) {
  fail('缺少 demo-repo/.git。请先运行 `npm run demo` 生成演示仓库。');
}

const assetEntries = [];
for (const file of walkFiles(publicDir)) {
  assetEntries.push({
    key: `public/${path.relative(publicDir, file).replaceAll(path.sep, '/')}`,
    file,
  });
}
for (const file of walkFiles(demoDir)) {
  assetEntries.push({
    key: `demo-repo/${path.relative(demoDir, file).replaceAll(path.sep, '/')}`,
    file,
  });
}

const hash = crypto.createHash('sha256');
let assetBytes = 0;
for (const entry of assetEntries) {
  const content = fs.readFileSync(entry.file);
  hash.update(entry.key);
  hash.update('\0');
  hash.update(content);
  hash.update('\0');
  assetBytes += content.length;
}
const assetVersion = hash.digest('hex').slice(0, 16);

console.log('');
console.log('  年轮 SessionGit · Windows 桌面版构建');
console.log('  ─────────────────────────────────────────────');
console.log(`  Node    ${process.version}`);
console.log(`  资源    ${assetEntries.length} 个文件 / ${humanSize(assetBytes)} → ${assetVersion}`);
console.log(`  输出    ${outputExe}`);
console.log('');

fs.rmSync(buildDir, { recursive: true, force: true });
fs.mkdirSync(buildDir, { recursive: true });
fs.mkdirSync(distDir, { recursive: true });

console.log('  1/4 打包服务端与桌面入口…');
await esbuild.build({
  entryPoints: [path.join(rootDir, 'desktop', 'entry.cjs')],
  outfile: bundlePath,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  charset: 'utf8',
  legalComments: 'none',
  define: {
    __ASSET_VERSION__: JSON.stringify(assetVersion),
  },
  logLevel: 'warning',
});
console.log(`       ${humanSize(fs.statSync(bundlePath).size)}  ${bundlePath}`);

console.log('  2/4 生成 SEA 配置与准备 blob…');
const assets = {};
for (const entry of assetEntries) assets[entry.key] = entry.file;
fs.writeFileSync(configPath, JSON.stringify({
  main: bundlePath,
  mainFormat: 'commonjs',
  output: blobPath,
  disableExperimentalSEAWarning: true,
  assets,
}, null, 2));

const seaResult = spawnSync(process.execPath, ['--experimental-sea-config', configPath], {
  cwd: rootDir,
  stdio: 'inherit',
  windowsHide: true,
});
if (seaResult.error) fail(`生成 SEA blob 失败：${seaResult.error.message}`);
if (seaResult.status !== 0) fail(`生成 SEA blob 失败（退出码 ${seaResult.status}）`);
if (!fs.existsSync(blobPath)) fail('生成 SEA blob 后找不到文件');
console.log(`       ${humanSize(fs.statSync(blobPath).size)}  ${blobPath}`);

console.log('  3/4 复制 Windows Node 运行时并写入图标/版本信息…');
fs.rmSync(outputExe, { force: true });
fs.copyFileSync(process.execPath, outputExe);

try {
  await rcedit(outputExe, {
    icon: iconPath,
    'file-version': '0.1.0',
    'product-version': '0.1.0',
    'version-string': {
      CompanyName: 'wc3118816',
      FileDescription: '年轮 SessionGit · 对话驱动的项目时光机',
      ProductName: '年轮 SessionGit',
      OriginalFilename: 'SessionGit.exe',
      InternalName: 'SessionGit',
      LegalCopyright: 'Copyright © 2026 chuwang1995',
      Comments: 'Gource 风格的项目年轮与安全 git 时光机',
    },
  });
  console.log(`       图标/版本信息已写入  ${path.relative(rootDir, iconPath)}`);
} catch (error) {
  console.warn(`       ! 图标/版本信息写入失败，继续构建无图标版本：${error.message}`);
}
console.log(`       ${humanSize(fs.statSync(outputExe).size)}  ${outputExe}`);

console.log('  4/4 注入 SEA 数据…');
await inject(outputExe, 'NODE_SEA_BLOB', fs.readFileSync(blobPath), {
  sentinelFuse: 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
});
const finalSize = fs.statSync(outputExe).size;
console.log(`       ${humanSize(finalSize)}  ${outputExe}`);
console.log('');
console.log('  ✓ 构建完成。双击 dist\\SessionGit.exe 即可运行。');
console.log('    首次启动会解包到 %LOCALAPPDATA%\\SessionGit\\app-<版本>。');
console.log('    未签名程序可能在 SmartScreen 中提示“未知发布者”，选择“更多信息 → 仍要运行”。');
console.log('');
