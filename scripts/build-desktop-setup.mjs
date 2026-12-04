import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const releaseDir = path.join(rootDir, 'release');
const packageJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const version = packageJson.version;
const zipPath = path.join(releaseDir, `SessionGit-Desktop-${version}.zip`);
const launcherPath = path.join(releaseDir, 'InstalledLauncher.exe');
const uninstallPath = path.join(releaseDir, 'Uninstall.exe');
const setupPath = path.join(releaseDir, `SessionGit-Setup-${version}.exe`);
const setupSource = path.join(rootDir, 'desktop', 'setup', 'Setup.cs');
const launcherSource = path.join(rootDir, 'desktop', 'setup', 'InstalledLauncher.cs');
const uninstallSource = path.join(rootDir, 'desktop', 'setup', 'Uninstall.cs');
const manifestPath = path.join(rootDir, 'desktop', 'setup', 'app.manifest');
const launcherManifestPath = path.join(rootDir, 'desktop', 'setup', 'launcher.manifest');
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

function compile(output, sources, resources, extraReferences, manifest = manifestPath) {
  const args = [
    '/nologo',
    '/target:winexe',
    '/platform:anycpu',
    '/optimize+',
    '/codepage:65001',
    '/utf8output',
    `/win32icon:${iconPath}`,
    `/win32manifest:${manifest}`,
    `/out:${output}`,
    '/r:System.dll',
    '/r:System.Core.dll',
    '/r:System.Drawing.dll',
    '/r:System.Windows.Forms.dll',
    ...extraReferences,
    ...resources,
    ...sources,
  ];
  const result = spawnSync(csc, args, { stdio: 'inherit', windowsHide: true });
  if (result.error) fail(`启动 C# 编译器失败：${result.error.message}`);
  if (result.status !== 0) fail(`C# 编译器退出码 ${result.status}（${path.basename(output)}）`);
}

if (!csc) fail('找不到 .NET Framework C# 编译器 csc.exe');
if (!fs.existsSync(zipPath)) fail(`缺少载荷 zip：${path.relative(rootDir, zipPath)}`);
if (!fs.existsSync(setupSource)) fail('缺少 desktop/setup/Setup.cs');
if (!fs.existsSync(launcherSource)) fail('缺少 desktop/setup/InstalledLauncher.cs');
if (!fs.existsSync(uninstallSource)) fail('缺少 desktop/setup/Uninstall.cs');
if (!fs.existsSync(manifestPath)) fail('缺少 desktop/setup/app.manifest');
if (!fs.existsSync(iconPath)) fail('缺少 desktop/SessionGit.ico');

fs.rmSync(setupPath, { force: true });
fs.rmSync(uninstallPath, { force: true });
fs.rmSync(launcherPath, { force: true });

console.log('');
console.log('  年轮 SessionGit · 无 TEMP 安装器');
console.log('  ─────────────────────────────────────────────');
console.log(`  版本    ${version}`);
console.log(`  C#      ${csc}`);
console.log(`  载荷    ${(fs.statSync(zipPath).size / 1024 / 1024).toFixed(1)} MB（绿色版应用文件）`);
console.log(`  输出    ${setupPath}`);
console.log('');
console.log('  1/3 编译安装版启动器…');
compile(launcherPath, [launcherSource], [], [], launcherManifestPath);

console.log('  2/3 编译卸载程序…');
compile(uninstallPath, [uninstallSource], [], []);

console.log('  3/3 编译安装程序（嵌入应用文件）…');
compile(setupPath, [setupSource], [
  `/resource:${zipPath},payload.zip`,
  `/resource:${launcherPath},launcher.exe`,
  `/resource:${uninstallPath},uninstall.exe`,
], [
  '/r:Microsoft.CSharp.dll',
  '/r:System.IO.Compression.dll',
  '/r:System.IO.Compression.FileSystem.dll',
]);

const size = fs.statSync(setupPath).size;
console.log('');
console.log(`  ✓ 安装包完成：${path.relative(rootDir, setupPath)}`);
console.log(`    ${(size / 1024 / 1024).toFixed(1)} MB · 不依赖 %TEMP%，可直接选择目标目录`);
console.log('');
