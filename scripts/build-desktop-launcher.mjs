import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const releaseDir = path.join(rootDir, 'release');
const packageJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const version = packageJson.version;
const zipPath = path.join(releaseDir, `SessionGit-Desktop-${version}.zip`);
const outputPath = path.join(releaseDir, `SessionGit-Desktop-${version}.exe`);
const sourcePath = path.join(rootDir, 'desktop', 'launcher', 'Launcher.cs');
const manifestPath = path.join(rootDir, 'desktop', 'launcher', 'app.manifest');
const iconPath = path.join(rootDir, 'desktop', 'SessionGit.ico');

const cscCandidates = [
  'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe',
  'C:\\Windows\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe',
];
const csc = cscCandidates.find((candidate) => fs.existsSync(candidate));

function fail(message) {
  console.error(`\n  ✖ ${message}\n`);
  process.exit(1);
}

if (!csc) fail('找不到 .NET Framework C# 编译器 csc.exe');
if (!fs.existsSync(zipPath)) {
  fail(`缺少桌面 zip：${path.relative(rootDir, zipPath)}\n    请先运行 npm run build:desktop:zip`);
}
if (!fs.existsSync(sourcePath)) fail('缺少 desktop/launcher/Launcher.cs');
if (!fs.existsSync(manifestPath)) fail('缺少 desktop/launcher/app.manifest');
if (!fs.existsSync(iconPath)) fail('缺少 desktop/SessionGit.ico');

fs.rmSync(outputPath, { force: true });
console.log('');
console.log(`  年轮 SessionGit · 单文件桌面启动器`);
console.log(`  ─────────────────────────────────────────────`);
console.log(`  版本    ${version}`);
console.log(`  C#      ${csc}`);
console.log(`  资源    ${(fs.statSync(zipPath).size / 1024 / 1024).toFixed(1)} MB zip`);
console.log(`  输出    ${outputPath}`);
console.log('');
console.log('  正在编译自解压启动器（首次可能需要几十秒）…');

const args = [
  '/nologo',
  '/target:winexe',
  '/platform:anycpu',
  '/optimize+',
  '/codepage:65001',
  '/utf8output',
  `/win32icon:${iconPath}`,
  `/win32manifest:${manifestPath}`,
  `/resource:${zipPath},payload.zip`,
  `/out:${outputPath}`,
  '/r:System.dll',
  '/r:System.Core.dll',
  '/r:System.Drawing.dll',
  '/r:System.Windows.Forms.dll',
  '/r:System.IO.Compression.dll',
  '/r:System.IO.Compression.FileSystem.dll',
  sourcePath,
];

const result = spawnSync(csc, args, { stdio: 'inherit', windowsHide: true });
if (result.error) fail(`启动 C# 编译器失败：${result.error.message}`);
if (result.status !== 0) fail(`C# 编译器退出码 ${result.status}`);

const size = fs.statSync(outputPath).size;
console.log('');
console.log(`  ✓ 单文件完成：${path.relative(rootDir, outputPath)}`);
console.log(`    ${(size / 1024 / 1024).toFixed(1)} MB · 双击启动原生桌面窗口（无控制台）`);
console.log('');
