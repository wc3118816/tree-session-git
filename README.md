# 年轮 SessionGit

> 把人类与 AI 的对话、提交和代码的生长，放进同一个时间线。

年轮是一个本地运行的项目时光机：它读取任意 git 仓库，把文件系统画成一棵会生长的径向树（radial grove），把会话日志映射到具体提交，并允许你沿着历史预览、检出、恢复、开分支和合并。没有账号、没有云端、没有数据库。

![年轮 SessionGit](docs/preview.png)

## 它解决什么问题

AI 参与开发之后，项目的演化不再只由“某个人提交了什么”构成，而是由“人类提出了什么 → AI 改了什么 → 人类又反馈了什么”构成。普通 git 图能看清提交拓扑，却看不清这一层对话。

年轮把三条线叠在一起：

| 层 | 表现 |
| --- | --- |
| 对话线 | 左侧按会话与轮次展示提问、回复、摘要，并标明这一轮改动了哪些文件 |
| 文件线 | 中央的年轮：目录是枝，文件是叶，提交推进时生长、发光、凋零 |
| 提交线 | 底部历史树：分支、合并、提交节点与对话标记；右侧列出分支尖与标签 |

点击任意对话轮次或提交节点，右侧“节点档案”会切到对应版本；你可以查看 diff、文件快照，或进入“时间机”做版本操作。

## 核心特性

- **Gource 风格的年轮**：纯 Canvas 绘制，随播放推进实时生长。AI 协作、人类提交、合并节点使用不同颜色；外圈是完整提交时间线，对话轮次以彩色标记落在时间线上。
- **对话层**：人类提问与 AI 回复按会话分组；每轮对话下方直接列出该提交新增/修改/删除的文件。播放时，当前对话会以浮动卡片同步出现在画布上。
- **历史树**：完整 git 分支拓扑，带分支尖、标签、合并曲线、选中高亮和对话标记；右侧提供分支尖跳转。
- **节点档案**：提交摘要、作者、时间、引用、增删统计；对话、改动、快照、时间机四个视图。
- **安全的时间机**：
  - 预览工作树：在临时目录用 `git worktree` 打开任意版本，不触碰当前工作区。
  - 检出节点：`git checkout --detach`，需要干净工作区，可选自动贮藏。
  - 恢复工作区：只还原文件内容，不移动 HEAD，方便“先看再决定”。
  - 新建分支：从任意节点创建并切换。
  - 合并：`--no-ff` 合并，先做冲突预检；冲突后可保留当前 / 保留来源 / 删除文件，逐个解决，最后完成或中止合并。
- **原生桌面版**：Electron 单文件启动器，无控制台；系统标题栏、原生菜单、文件夹选择器，并记住上次打开的仓库。
- **运行时零依赖**：网页版只依赖 Node.js 标准库；Electron / esbuild 等开发依赖只在构建桌面版时安装。
- **默认只监听 127.0.0.1**，并且可以只读启动；写操作全部由服务器端显式接口执行。

## Windows 桌面版（原生窗口 · 无控制台）

![SessionGit 图标](docs/icon-preview.png)

![原生桌面窗口](docs/native-preview.png)

推荐版本：Electron 原生桌面窗口，带系统标题栏、原生菜单和文件夹选择器。**不会打开控制台**，也不依赖浏览器窗口；内置 Node 运行时、前端资源和演示仓库。

### 安装版（推荐）

- [SessionGit-Setup-0.1.0.exe](release/SessionGit-Setup-0.1.0.exe)：**Windows 安装程序**（约 152 MB）。
- 双击安装包，在安装向导第一页可以选择任意安装目录。
- 默认目录：如果存在 `D:` 盘，则使用 `D:\SessionGit`；否则使用 `%LOCALAPPDATA%\Programs\SessionGit`。不会默认装到 C 盘用户目录。
- 安装程序直接解包应用文件到目标目录，**不使用系统 `%TEMP%`**。
- 安装目录内容：

```text
SessionGit.exe       安装版启动器
app\                 Electron 应用文件
SessionGitData\      隐藏；用户数据、日志（首次启动时创建）
Uninstall.exe        卸载程序
```

- 安装程序会创建开始菜单快捷方式和桌面快捷方式（桌面快捷方式可在安装时取消）。
- 程序和数据都在你选择的安装目录；卸载时 `SessionGitData` 会一起删除。
- 使用当前用户安装，不需要管理员权限；如果默认目录没有写权限，安装器会先弹出“需要管理员权限”确认，再通过 Windows UAC 创建目录并授予当前用户写权限。安装器本体继续以当前用户运行，快捷方式和卸载信息留在当前账户。
- 安装完成后，安装包本身可以删除，不会在下载目录或桌面旁边生成数据文件夹。

### 便携版（绿色）

- `release/SessionGit-Desktop-0.1.0.exe`：**单文件自解压启动器**，双击即可，适合直接分发（约 151 MB）。
- `release/SessionGit-Desktop-0.1.0.zip`：绿色版压缩包，解压后双击里面的 `SessionGit.exe`（约 151 MB）。

便携版首次启动会显示解包进度，并优先在 exe 同目录创建隐藏目录：

```text
SessionGitData\
  app-0.1.0\       解包后的 Electron 运行时
  user-data\       设置、演示仓库副本、服务端日志
```

之后启动会直接复用。`SessionGitData` 会设置隐藏属性；如果 exe 所在目录不可写，会自动回退到 `%LOCALAPPDATA%\SessionGitDesktop`，`user-data` 也放在该目录下。

> 绿色版 zip 解压后直接运行里面的 `SessionGit.exe` 时，用户数据仍按 Electron 默认位置 `%APPDATA%\SessionGit` 存放；单文件启动器会显式指定便携的 `SessionGitData\user-data`。

打开自己的项目：

- 菜单 **文件 → 打开项目…**，使用原生文件夹选择器；
- 或启动时传入：

```bat
SessionGit-Desktop-0.1.0.exe --repo "D:\code\my-project"
SessionGit-Desktop-0.1.0.exe --repo "D:\code\my-project" --read-only
```

桌面版会记住最后打开的仓库，下次启动自动恢复。菜单里还可以：

- **文件 → 打开演示项目 / 重置演示项目**
- **文件 → 在浏览器中打开**
- **帮助 → 打开日志文件夹 / 关于 SessionGit**
- 视图菜单提供重新加载、缩放和全屏

> 年轮需要本机安装 **Git for Windows** 来读取仓库历史和执行时间机操作；桌面版内置 Node 和 Chromium，但不会打包 Git。建议 Git 2.38+。
>
> exe 未做代码签名，Windows SmartScreen 可能提示“未知发布者”。选择“更多信息 → 仍要运行”即可。
>
> 单文件启动器在 Chromium 沙箱无法初始化时会自动回退到 `--no-sandbox` 再启动，避免在管理员或受限环境下双击无反应。

### 卸载 / 清理

- 安装版：打开 **设置 → 应用 → 已安装的应用 → 年轮 SessionGit → 卸载**，或运行安装目录里的 `Uninstall.exe`。卸载会删除安装目录及 `SessionGitData`。
- 便携版：关闭应用后，删除单文件 exe 及其同目录的 `SessionGitData` 即可；如果曾回退到 LocalAppData，再删除 `%LOCALAPPDATA%\SessionGitDesktop`。直接运行绿色版 zip 时，再删除 `%APPDATA%\SessionGit`。

### 自行构建

需要 Node.js 24+、Git 2.38+，以及 Windows 自带的 .NET Framework C# 编译器：

```bash
npm install
npm run demo
npm run build:desktop
npm run build:desktop:setup
```

输出：

- `release/SessionGit-Desktop-0.1.0.zip`：electron-builder 生成的绿色版；
- `release/SessionGit-Desktop-0.1.0.exe`：嵌入绿色版 zip 的单文件启动器；
- `release/SessionGit-Setup-0.1.0.exe`：不依赖 `%TEMP%` 的自定义安装程序，默认 `D:\SessionGit`（D 盘存在时），安装向导可自定义目录。

也可以单独执行：

```bash
npm run build:desktop:zip      # 只生成绿色版 zip
npm run build:desktop:single   # 用已有 zip 编译单文件便携版
npm run build:desktop:setup    # 编译安装版启动器、卸载程序和安装包
npm run build:desktop:dir      # 生成 release/win-unpacked 便于调试
```

构建会：

1. 用 electron-builder 把 Electron 运行时、`desktop/electron/`、`public/`、`lib/`、`server.mjs` 和完整演示仓库打包成绿色版；
2. 单文件便携版：用 .NET csc 把绿色版 zip 嵌入便携启动器；
3. 安装版：编译独立安装启动器和卸载程序，把绿色版应用文件直接解包到目标目录，创建快捷方式，不使用系统 `%TEMP%`。

构建产物 `release/`、`dist/`、`node_modules/` 和演示仓库 `demo-repo/` 都不进入 Git；需要时重新生成/构建即可。

也可以在 GitHub Actions 中手动运行 **Build Windows desktop** 工作流，下载 `SessionGit-Desktop-Windows-x64` artifact（包含安装包、单文件 exe 和 zip）。

### 可选：纯 Node SEA 控制台版

旧的无窗口方案仍保留：它内置 Node、启动本地服务并打开浏览器，会保留一个控制台窗口，体积约 90 MB。

```bash
npm run build:exe
```

输出：`dist/SessionGit.exe`。没有原生窗口需求、只想快速在浏览器里用时可以选它。

## 快速开始

前提：Node.js 20+、Git 2.38+（使用 `git merge-tree --write-tree` 做冲突预检）。

```bash
# 生成自带 20 个提交、4 条分支、2 次合并和 11 段对话的演示仓库
npm run demo

# 启动本地服务器（默认 demo-repo，端口 4318）
npm start
```

打开终端提示的地址：<http://127.0.0.1:4318>。

演示仓库 `demo-repo` 会由脚本重新生成；它包含：

- `main` 上的完整演化路线、`feature/search`、`feature/tags`、`experiment/graph` 四条分支；
- 一次无冲突合并、一次真实产生 `store.js` 冲突并由 AI 解决的合并；
- 20 个人类 ↔ AI 对话轮次，逐轮对应提交；
- 两个版本标签 `v0.1.0`、`v0.2.0`。

## 打开你自己的仓库

```bash
node server.mjs --repo "D:\path\to\your-repo"
```

可选项：

```text
--repo <path>          仓库路径；指向子目录时会自动发现仓库根目录
--sessions <path>      自定义会话文件路径
--read-only            只读模式：禁用所有写操作
--port <number>        端口，默认 4318
--host <host>          监听地址，默认 127.0.0.1
--max-commits <n>      最多载入的提交数，默认 2500
```

如果你的 Node 进程被外部沙箱限制，无法启动 `git` 子进程，可能看到 `spawn EPERM`。在普通终端运行，或放宽该进程的系统权限即可。

## 对话数据从哪里来

年轮不绑定任何特定的 AI 工具。它读取一个可选的 JSON 文件，默认是：

```text
<repo>/.sessiongit/sessions.json
```

格式示例：

```json
{
  "version": 1,
  "project": "aurora-notes",
  "human": { "name": "小林" },
  "ai": { "name": "Nova", "model": "DeepSeek-V3" },
  "sessions": [
    {
      "id": "search-v1",
      "title": "搜索第一版",
      "summary": "从零加入标题与正文搜索。",
      "turns": [
        {
          "commit": "30f73a5...",
          "order": 0,
          "actor": "ai",
          "prompt": "帮我加一个搜索框，标题和正文都能搜。",
          "response": "已加好。标题命中权重更高，正文按出现次数累计。",
          "summary": "搜索评分、搜索框与侧栏过滤。"
        }
      ]
    }
  ]
}
```

规则：

- `turns[].commit` 必须是该仓库中的提交（完整 SHA 或唯一短 SHA 都可以）。
- `actor` 可以是 `ai` 或 `human`；人类自己手动提交的轮次用 `human`。
- 同一个提交只应出现在一轮对话里；重复时服务器会保留第一轮并给出提示。
- 没有这个文件也能用：左侧会退化为按提交展示，年轮、时间机、合并全部照常工作。
- 建议把 `.sessiongit/` 加入项目 `.gitignore`，会话元数据不随代码提交。

### 用命令行追加一轮对话

```bash
node scripts/record-turn.mjs \
  --repo . \
  --session-id search-v1 \
  --title "搜索第一版" \
  --commit HEAD \
  --prompt "帮我加一个搜索框，标题和正文都能搜。" \
  --response "已加好，标题命中权重更高。" \
  --summary "搜索评分、搜索框与侧栏过滤。" \
  --ai Nova --model DeepSeek-V3
```

长文本可以用 `--prompt-file prompt.md` 和 `--response-file response.md` 从文件读取。工具会自动把提交引用解析成完整 SHA，并安全地更新已有会话。

> 如果你使用 Claude Code、Cursor、DeepSeek Harness 等工具，可以把自己会话导出成上述结构；后续可以在这个格式上增加自动适配器。

### 在应用里导入对话

左侧对话栏的 **导入对话** 会打开一个向导：

- 选择 **DSH / DeepSeek Harness**、**Claude Code**、**Codex** 或 **其他 JSON**；
- 年轮会扫描本机常见日志目录，列出候选路径；也可以手动粘贴完整路径；
- 不知道路径时，点击 **复制 AI 查找提示词**，把提示词发给你正在使用的 AI，让它返回日志文件/目录路径；
- 导入后，年轮会按时间把对话轮次映射到最接近的提交，并写入 `<repo>/.sessiongit/sessions.json`。

已支持：

| 工具 | 默认路径 | 说明 |
| --- | --- | --- |
| DSH | `%USERPROFILE%\.dsh\sessions\...` | 直接读取 `session.v*.jsonl.zstd`，支持自动匹配当前仓库 |
| Claude Code | `%USERPROFILE%\.claude\projects\...` | 读取项目目录下的 `.jsonl` |
| Codex | `%USERPROFILE%\.codex\sessions\...` | 读取 `.jsonl` 会话文件 |
| 其他 | 手动路径 | 读取 `.sessiongit/sessions.json` 或 role/content JSON/JSONL |

> DSH 的 zstd 日志需要 Node.js 24+ 或桌面版（Electron 内置 Node 24）。如果 Git 里只有提交、没有任何会话日志，年轮无法还原真实的提问和 AI 回复；只能显示提交时间线。

## 时间机是怎么保证安全的

所有写操作都会先读取工作区状态；具有破坏性的操作要求工作区干净，或者在服务器端勾选“先自动贮藏”：

| 操作 | 实际 git 行为 | 工作区要求 |
| --- | --- | --- |
| 预览工作树 | `git worktree add --detach <tmp> <sha>` | 不要求 |
| 检出节点 | `git checkout --detach <sha>` | 干净，或先 `git stash -u` |
| 恢复工作区 | `git restore --source=<sha> --worktree -- :/` | 干净，或先 `git stash -u` |
| 新建分支 | `git checkout -b <name> <sha>` | 干净，或先贮藏 |
| 合并 | 预检 `git merge-tree --write-tree`，然后 `git merge --no-ff` | 干净，或先贮藏 |
| 解决冲突 | `git checkout --ours/--theirs -- <path>` + `git add` | 合并进行中 |
| 完成 / 中止合并 | `git commit --no-edit` / `git merge --abort` | 合并进行中 |

自动贮藏使用 `git stash push --include-untracked`，不会自动删除；需要时可在终端执行 `git stash pop`。

另外：

- 服务器默认绑定 `127.0.0.1`，不向局域网暴露。
- 使用 `--read-only` 可以完全禁用写操作，适合展示或给别人演示。
- 时间机不会自动推送、不会改写已有提交，也不会强制覆盖工作区。

## 界面与快捷键

- **年轮**：滚轮缩放，拖动旋转，双击复位，点击叶子查看该版本中的文件。
- **左侧对话**：搜索提问、回复、文件名与提交标题；“跟随”控制播放时是否自动滚动到当前对话。
- **底部分支树**：点击任意节点选中；右侧“分支尖”面板可以直接跳到分支或标签。
- **节点档案**：对话、改动、快照、时间机四个标签页。
- **播放条**：播放/暂停、前后节点、速度（0.5×/1×/2×/4×）、循环、拖动时间轴。

| 快捷键 | 动作 |
| --- | --- |
| `空格` | 播放 / 暂停 |
| `←` / `→` | 上一个 / 下一个节点 |
| `Home` / `End` | 跳到最早 / 最新节点 |
| `?` | 打开说明 |
| `Esc` | 关闭弹窗、菜单或抽屉 |

## 实现说明

```text
server.mjs              本地 HTTP 服务、静态资源、JSON API、操作锁
lib/git.mjs             git CLI 封装、历史解析、合并/冲突/贮藏/工作树操作
lib/sessions.mjs        会话 JSON 归一化与 AI/人类作者识别
lib/graph.mjs           提交图车道布局、分支归属、会话绑定
scripts/build-demo.mjs  生成演示仓库与对话数据
scripts/record-turn.mjs 追加一轮对话到 sessions.json
public/index.html       界面骨架
public/styles.css       视觉系统
public/app.js           状态、播放、时间机、弹窗与 API 编排
public/grove.js         年轮 Canvas 渲染器
public/dag.js           历史树 Canvas 渲染器
public/api.js           API 客户端
public/util.js          格式化、diff 解析与 DOM 工具
```

- 前端没有框架、没有构建；`server.mjs` 直接提供 `public/`。
- 年轮布局根据历史中“曾经出现过的文件”生成稳定的径向分区；颜色由最后改动该文件的提交类型决定，叶子大小与 churn 相关。
- 历史树采用标准的 lane 分配算法；提交、合并边、分支尖与标签都在 Canvas 上绘制。
- 渲染状态由播放头（浮点提交索引）驱动；文件的新生、发光与删除都在帧内插值。
- 服务端对写操作串行化，避免两个时间机操作同时修改仓库。

## 已知限制

- 会话数据需要手工或由你自己的工具生成，暂未内置某个 AI 客户端的自动导入器。
- 冲突解决提供 ours / theirs / 删除三种策略，不在浏览器内编辑冲突标记；复杂冲突建议在外部编辑器处理后再点“完成合并”。
- 历史默认最多载入 2500 个提交，历史树最多绘制最近 1200 个节点；更老的历史仍可用 git 本身访问。
- 依赖 Git 2.38+ 的 `merge-tree --write-tree`；更老版本下冲突预检会失败。
- 页面针对桌面浏览器设计；窄屏会折叠对话抽屉，但仍以 1280px 以上体验最佳。
- 演示仓库的对话内容是脚本生成的虚构数据，仅用于展示交互。

## 下一步

- 在浏览器内做三方冲突合并与逐行选择。
- 年轮导出的视频/截图，以及按目录聚焦。
- 对超大仓库做增量历史加载。

## License

MIT
