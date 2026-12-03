import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packageJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const version = packageJson.version;
const payload = path.join(rootDir, 'release', `SessionGit-Desktop-${version}.exe`);
const script = path.join(rootDir, 'installer', 'SessionGit.iss');
const expectedOutput = path.join(rootDir, 'release', `SessionGit-Setup-${version}.exe`);

const candidates = [
  process.env.ISCC,
  'C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe',
  'C:\\Program Files\\Inno Setup 6\\ISCC.exe',
  'C:\\ProgramData\\chocolatey\\bin\\ISCC.exe',
].filter(Boolean);
const iscc = candidates.find((candidate) => fs.existsSync(candidate));

function fail(message) {
  console.error(`\n  ✖ ${message}\n`);
  process.exit(1);
}

if (!iscc) fail('找不到 Inno Setup 编译器 ISCC.exe。请安装 Inno Setup 6。');
if (!fs.existsSync(payload)) fail(`缺少载荷 exe：${path.relative(rootDir, payload)}`);
if (!fs.existsSync(script)) fail('缺少 installer/SessionGit.iss');

console.log('');
console.log('  年轮 SessionGit · 安装包构建');
console.log('  ─────────────────────────────────────────────');
console.log(`  版本    ${version}`);
console.log(`  ISCC    ${iscc}`);
console.log(`  载荷    ${(fs.statSync(payload).size / 1024 / 1024).toFixed(1)} MB`);
console.log(`  输出    ${expectedOutput}`);
console.log('');
console.log('  正在编译 Inno Setup 安装包…');

const result = spawnSync(iscc, [`/DAppVersion=${version}`, script], {
  cwd: rootDir,
  stdio: 'inherit',
  windowsHide: true,
});
if (result.error) fail(`启动 ISCC 失败：${result.error.message}`);
if (result.status !== 0) fail(`ISCC 退出码 ${result.status}`);
if (!fs.existsSync(expectedOutput)) fail('ISCC 未生成预期的安装包');

const size = fs.statSync(expectedOutput).size;
console.log('');
console.log(`  ✓ 安装包完成：${path.relative(rootDir, expectedOutput)}`);
console.log(`    ${(size / 1024 / 1024).toFixed(1)} MB · 默认 D:\\SessionGit，可在向导中自定义目录`);
console.log('');
