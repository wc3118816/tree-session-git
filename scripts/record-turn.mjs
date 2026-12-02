#!/usr/bin/env node
/**
 * 把一轮人类 ↔ AI 对话记录到 .sessiongit/sessions.json。
 *
 * 示例：
 *   node scripts/record-turn.mjs --repo . --session-id search-v1 \
 *     --title "搜索第一版" --commit HEAD \
 *     --prompt "帮我加一个搜索框" --response "已加好，标题命中权重更高。"
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';

const execFileAsync = promisify(execFile);

function printHelp() {
  console.log(`年轮 SessionGit · 记录一轮对话

用法：
  node scripts/record-turn.mjs --session-id <id> --commit <ref> --prompt <text> [options]

必填：
  --session-id <id>       会话标识；同一会话的后续轮次复用同一个 id
  --commit <ref>          这一轮对话对应的提交（HEAD、分支、短/长 SHA 都可以）
  --prompt <text>         人类这一轮的提问（或用 --prompt-file 从文件读取）

常用：
  --repo <path>           仓库路径，默认当前目录
  --title <text>          会话标题（首次创建时使用）
  --response <text>       AI 这一轮的回复（或用 --response-file）
  --summary <text>        这一轮的简短摘要
  --actor ai|human        这轮改动由谁主导，默认 ai
  --human <name>          人类名字，默认“人类”
  --ai <name>             AI 名字，默认“AI”
  --model <name>          AI 模型名，例如 DeepSeek-V3
  --sessions <path>       会话文件路径，默认 <repo>/.sessiongit/sessions.json
  -h, --help              显示帮助

说明：
  sessions.json 是普通 JSON，可以手工编辑，也可以由你自己的 AI 工具生成。
  它建议放在 .gitignore 中，不随项目版本一起提交。
`);
}

function parseArgs(argv) {
  const options = {
    repo: '.',
    sessions: null,
    sessionId: null,
    title: '',
    commit: 'HEAD',
    prompt: null,
    promptFile: null,
    response: '',
    responseFile: null,
    summary: '',
    actor: 'ai',
    human: '',
    ai: '',
    model: '',
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '-h' || arg === '--help') {
      printHelp();
      process.exit(0);
    }
    const next = () => {
      const value = argv[index + 1];
      if (value === undefined) throw new Error(`参数 ${arg} 需要一个值`);
      index += 1;
      return value;
    };
    switch (arg) {
      case '--repo': options.repo = next(); break;
      case '--sessions': options.sessions = next(); break;
      case '--session-id': options.sessionId = next(); break;
      case '--title': options.title = next(); break;
      case '--commit': options.commit = next(); break;
      case '--prompt': options.prompt = next(); break;
      case '--prompt-file': options.promptFile = next(); break;
      case '--response': options.response = next(); break;
      case '--response-file': options.responseFile = next(); break;
      case '--summary': options.summary = next(); break;
      case '--actor': options.actor = next(); break;
      case '--human': options.human = next(); break;
      case '--ai': options.ai = next(); break;
      case '--model': options.model = next(); break;
      default:
        throw new Error(`未知参数：${arg}`);
    }
  }
  if (!options.sessionId) throw new Error('缺少 --session-id');
  if (!options.actor) throw new Error('--actor 不能为空');
  if (!['ai', 'human'].includes(options.actor)) throw new Error('--actor 只能是 ai 或 human');
  return options;
}

async function git(args, cwd) {
  const { stdout } = await execFileAsync('git', ['-C', cwd, ...args], {
    windowsHide: true,
    maxBuffer: 8 * 1024 * 1024,
    encoding: 'utf8',
  });
  return String(stdout || '').trim();
}

async function readOptionalFile(filePath) {
  if (!filePath) return null;
  return fs.readFile(filePath, 'utf8');
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  let root;
  try {
    root = await git(['rev-parse', '--show-toplevel'], options.repo);
  } catch {
    throw new Error(`${path.resolve(options.repo)} 不是一个 git 仓库`);
  }

  let sha;
  try {
    sha = await git(['rev-parse', '--verify', `${options.commit}^{commit}`], root);
  } catch {
    throw new Error(`找不到提交：${options.commit}`);
  }

  const prompt = options.promptFile
    ? await readOptionalFile(options.promptFile)
    : options.prompt;
  const response = options.responseFile
    ? await readOptionalFile(options.responseFile)
    : options.response;
  if (!prompt || !String(prompt).trim()) {
    throw new Error('缺少提问内容（--prompt 或 --prompt-file）');
  }

  const sessionsPath = options.sessions
    ? path.resolve(options.sessions)
    : path.join(root, '.sessiongit', 'sessions.json');
  await fs.mkdir(path.dirname(sessionsPath), { recursive: true });

  let document;
  try {
    document = JSON.parse(await fs.readFile(sessionsPath, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw new Error(`读取 ${sessionsPath} 失败：${error.message}`);
    }
    document = {
      version: 1,
      project: path.basename(root),
      human: { name: options.human || '人类' },
      ai: { name: options.ai || 'AI', model: options.model || '' },
      sessions: [],
    };
  }

  if (!Array.isArray(document.sessions)) document.sessions = [];
  if (options.human) document.human = { ...(document.human || {}), name: options.human };
  if (options.ai || options.model) {
    document.ai = {
      ...(document.ai || {}),
      ...(options.ai ? { name: options.ai } : {}),
      ...(options.model ? { model: options.model } : {}),
    };
  }
  document.version = document.version || 1;
  document.project = document.project || path.basename(root);

  let session = document.sessions.find((item) => item && item.id === options.sessionId);
  if (!session) {
    session = {
      id: options.sessionId,
      title: options.title || options.sessionId,
      summary: '',
      turns: [],
    };
    document.sessions.push(session);
  }
  if (options.title) session.title = options.title;
  if (!Array.isArray(session.turns)) session.turns = [];

  const existing = session.turns.find((turn) => turn.commit === sha);
  const turn = {
    commit: sha,
    order: existing?.order ?? session.turns.length,
    actor: options.actor,
    prompt: String(prompt).trim(),
    response: String(response || '').trim(),
    summary: String(options.summary || '').trim(),
  };
  if (existing) {
    Object.assign(existing, turn);
  } else {
    session.turns.push(turn);
  }

  await fs.writeFile(sessionsPath, JSON.stringify(document, null, 2) + '\n', 'utf8');

  const message = [
    '',
    `  ✓ 已写入会话「${session.title}」`,
    `    提交：${sha.slice(0, 7)}  ${await git(['show', '-s', '--format=%s', sha], root)}`,
    `    文件：${sessionsPath}`,
    '',
    '  提示：sessions.json 默认不应提交到版本库；请把它加入 .gitignore。',
    '  下一步：重新加载 SessionGit 页面，或重新运行 npm start。',
    '',
  ].join('\n');
  console.log(message);
}

main().catch((error) => {
  console.error(`\n  ✖ ${error.message}\n`);
  process.exit(1);
});
