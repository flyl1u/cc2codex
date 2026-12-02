<p align="center">
  <img src="assets/readme/hero.svg" alt="cc2codex: sessions from Claude Code, Codex or Antigravity become one local HANDOFF.md carrying your requests, tasks and plan, changed files, and last steps, which the next agent picks up." width="100%">
</p>

# cc2codex

**English** · Hand off half-finished coding sessions between AI coding agents. When one agent runs out of quota, `handoff` turns its local session log into a compact handoff document (user requests, task list, plan, changed files, git state, and the last few turns in full), and a skill in the next agent reads it and picks up where the work stopped. Sessions can be read from **Claude Code**, **Codex** and **Antigravity** (IDE and `agy` CLI); the receiving skill installs into those plus Cursor, GitHub Copilot, WorkBuddy, CodeBuddy, Trae, Qwen Code, Kiro and any agent that reads `~/.agents/skills`. It runs entirely offline and calls no model, so it still works after you have hit the limit. It also finds every interrupted session across projects and agents.

**中文** · 在不同的 AI 编程 Agent 之间接力开发。一个 Agent 额度用完了，就把它的会话整理成交接文档，让另一个 Agent 读完接着干；同时断了好几个会话也能逐个接上。

| 能读取会话的 Agent | 读取的本地记录 |
| --- | --- |
| Claude Code | `~/.claude/projects/<项目>/<会话>.jsonl` |
| Codex | `~/.codex/sessions/**/rollout-*.jsonl` |
| Antigravity（IDE 和 `agy` CLI） | `~/.gemini/antigravity{,-cli}/brain/<会话>/.system_generated/logs/transcript_full.jsonl`，项目目录和标题取自 `conversation_summaries.db` |

接手的一方只需要能读 Markdown，所以 skill 能装进几乎所有 Agent：Claude Code、Codex、Antigravity、`~/.agents/skills`（遵循 Agent Skills 约定的 Agent），以及本机已安装的 Cursor、GitHub Copilot、WorkBuddy、CodeBuddy、Trae、Qwen Code、iFlow、Grok CLI、Kiro、Augment、Continue、Windsurf、OpenCode、Goose、Crush。

- **不调用任何模型**：直接解析各 Agent 存在本地的会话记录，额度用完也能跑。
- **去噪压缩**：几十到上百 MB 的记录压到 30KB 左右，丢掉思考过程、请求原文、文件快照、注入的系统提示等噪音。
- **多会话、跨 Agent**：一条命令找出所有项目、所有 Agent 里中断的会话。
- **默认脱敏**：疑似 API Key、令牌、密码、私钥会替换成 `[已脱敏]`。
- **零依赖**：只要 Node.js 18+。读 Antigravity 的项目目录和标题要用 Node 自带的 `node:sqlite`（Node 22.13+）；更早的 Node 会从会话里出现的路径推断项目目录。

## 安装（一次）

```bash
git clone https://github.com/flyl1u/cc2codex.git
cd cc2codex
node bin/handoff.js install-skill   # 把 resume-handoff skill 装进本机所有已知 Agent
npm link                            # 可选：全局可用 handoff、cc2codex、codex2cc 三个命令
```

`install-skill` 总会装进 Claude Code、Codex、Antigravity 和 `~/.agents/skills`；其他 Agent 只在它的主目录（如 `~/.cursor`）已存在时才装。skill 里写的是本目录的绝对路径，所以不 `npm link` 也能用；移动了本目录后，重新运行一次 `install-skill`。没列出的 Agent，把 `skill/resume-handoff/SKILL.md` 复制到它的 skills 目录，并把里面的 `{{CLI}}` 换成 `node "<本目录>/bin/handoff.js"`、`{{TO}}` 删掉即可。

从 0.2 升级：旧的 `resume-from-claude` / `resume-from-codex` 已合并成 `resume-handoff`，`install-skill` 会自动移除旧的那两个。

## 使用

在接手的 Agent 里打开同一个项目文件夹，说一句：

> 接着 Claude 的活继续
>
> 接着 Codex 的活继续
>
> 接着 Antigravity 的活继续
>
> 接着上一个 Agent 的活继续

它会自己生成交接文档、读完、核对 git，然后向你复述目标和下一步，你确认后它继续干。在 Claude Code 里也可以输入 `/resume-handoff`。

### 同时断了好几个会话

skill 会先列出所有项目、所有 Agent 里中断的会话（不含接手方自己的），当前对话接一个，其余的：

- **能自己开新会话的 Agent**（Claude Code 桌面版）：问你一次，然后为其余每个会话各开一个新会话，工作目录设成它原来的项目。
- **不能开新会话的 Agent**（Codex、Antigravity 等）：整理成清单，每一条是一句「接着 Claude 的会话 `<id>` 继续」并注明项目目录，你为每条各开一个新对话粘贴进去即可。

也可以自己在终端里看：

```bash
handoff --interrupted -a              # 所有项目、所有 Agent 里中断的会话，附逐条接手指令
handoff --interrupted -a --from agy   # 只看 Antigravity
```

判断「中断」只读每个会话文件的末尾：以额度或 API 错误结束、停在工具调用上、工具返回后没有继续、用户消息没得到回复、Codex 的一轮任务没有正常结束或被中止。用户自己按停止的不算；最近 3 分钟还在写入的会话视为可能仍在运行，不会列入。

### 手动生成交接文档

```bash
handoff                          # 当前项目最近活动的会话（在所有 Agent 里找）
handoff --from agy --to codex    # 指定来源；--to 只影响文档里的称呼
handoff -s 01a1c928              # 按 id 前缀指定；本项目找不到时会跨项目、跨 Agent 找
handoff --list                   # 列出本项目的会话
handoff --list -a                # 列出所有项目最近 24 小时的会话（带状态）
```

然后对接手的 Agent 说「先读 `<打印出来的路径>`，接着做下去」。

`cc2codex` 和 `codex2cc` 仍然可用，分别等于 `handoff --from claude --to codex` 和 `handoff --from codex --to claude`。

## 生成的文件

每个会话一个目录，多个会话同时接手也不会互相覆盖：

```
<项目>/.handoff/
├── .gitignore                 # 内容是 *，整个目录不进 git
├── claude-ca8efd19/           # <来源>-<会话 id 前 8 位>
│   ├── HANDOFF.md             # 交接文档（有长度预算）
│   └── transcript.md          # 完整时间线，需要细节时查
├── codex-01a1c928/
└── antigravity-b21bee0a/
```

`HANDOFF.md` 包含：给接手者的说明、会话信息、中断状态、用户的全部原话、任务列表、计划文件（Antigravity 取 `implementation_plan.md` 和 `task.md`）、改动过的文件、Git 现状（含会话里改过的其他仓库）、早期压缩摘要、精简时间线、中断前最后两轮的现场。

## 全部选项

```
    --from <agent>        读谁的会话：claude（cc）、codex、antigravity（agy）；默认 auto，在所有来源里找
    --to <agent>          谁来接手：写进文档标题，并在 auto 时排除它自己的会话
-s, --session <id|文件>   指定会话（id 前缀或记录文件路径），默认取最近活动的
-o, --out <目录>          输出目录
-i, --interrupted         列出中断的会话并给出逐个接手的方法
-a, --all-projects        配合 --interrupted / --list，扫描所有项目
    --since <小时>        配合 --interrupted，只看最近多少小时，默认 24
    --json                配合 --interrupted / --list，输出 JSON（skill 用它）
    --max-chars <n>       HANDOFF.md 的长度预算，默认 30000 字符
    --detail-turns <n>    末尾完整保留的轮数，默认 2
    --stdout              把 HANDOFF.md 打印到标准输出，不写文件
    --no-redact           不脱敏，保留原文
-q, --quiet               只打印交接文档路径（适合脚本和 hook）
```

## 它是怎么工作的

每个来源是一个适配器，把各自的记录转换成同一种事件流（用户消息、回复、工具调用和结果、错误、压缩摘要），之后的分析和渲染完全共用。

- `src/agents.js`：来源注册表（列出、定位、解析、状态检测）和接手方的 skills 目录。加一个新 Agent 只需要写一个适配器并在这里注册。
- `src/parse.js`：Claude Code。流式读取 JSONL，从最后一条消息沿 `parentUuid` 回溯出当前主线（排除回退分支和子代理侧链），并跨过自动压缩的边界；`analyze()` 从统一的事件流里还原任务列表、计划文件、改动文件、错误和中断点。
- `src/codex.js`：Codex。按 `session_meta.cwd` 找到项目的线程，沿 `history_base` 把分页或 fork 的多个文件拼成完整线程，工具调用优先取 `item_completed` 结构化记录，过滤 AGENTS.md、环境信息等注入内容。
- `src/antigravity.js`：Antigravity。读 `transcript_full.jsonl`，从 `<USER_REQUEST>` 里取用户原话，把工具调用和后面按顺序出现的结果配对，`run_command`、`edit_file` 等映射成统一的工具名；用 `conversation_summaries.db` 取工作区、标题并排除子代理会话；brain 目录里的计划工件作为计划和任务列表，临时脚本不算项目改动。
- `src/status.js`：只读会话文件末尾判断是否中断，一次扫描所有项目也不到一秒。
- `src/redact.js`：按常见形态（`sk-…`、`ghp_…`、`AKIA…`、JWT、`Bearer …`、`password=…`、私钥块等）脱敏。
- `src/render.js`：按长度预算渲染，超出时逐级压缩时间线、早期摘要、诉求和现场。
- `src/cli.js`：三个命令共用的入口逻辑。

## 安全提醒

会话记录里可能有你贴过的密钥、命令输出等敏感内容。默认会把常见形态的密钥脱敏，但规则不可能覆盖所有情况；`.handoff/` 默认被 git 忽略，分享给别人前请自己再检查一遍。

## 开发

```bash
npm test   # node:test，用合成的会话记录覆盖三个来源的解析、多会话扫描、脱敏、skill 安装和命令行
```

GitHub Actions 会在 Windows、macOS、Linux 和 Node 18 / 20 / 22 上跑同一套测试。

## License

MIT。README 首图里的 Claude Code 和 Codex 图标来自 [LobeHub Icons](https://github.com/lobehub/lobe-icons)（MIT），Antigravity 图标取自其[官网站点图标](https://antigravity.google/favicon.svg)（去掉了底板），商标归各自所有者；手写字形来自 Comic Relief 和 Kalam（SIL OFL）。详见 [assets/readme/SOURCES.md](assets/readme/SOURCES.md)。
