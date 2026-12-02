---
name: resume-handoff
description: |
  接手用户在另一个 AI 编程 Agent（Claude Code、Codex、Antigravity）里做到一半的开发工作，通常是那边额度用完或被打断了；支持一次接手多个中断的会话。用 handoff 命令从本地会话记录生成交接文档，核对代码现状后继续开发。
  触发方式：「接着 Claude 的活继续」「接着 Codex 的活」「接着 Antigravity / agy 的活」「接着上一个 Agent 的活」「XX 额度用完了，你接着做」「接着 Claude 的会话 xxx 继续」「resume handoff」「resume from claude / codex / antigravity」
  Use when the user wants to continue work started in another coding agent (Claude Code, Codex, Antigravity), e.g. after it ran out of quota.
---

# resume-handoff：接手其他 Agent 的半成品

用户之前在别的 Agent 里开发，中途被打断了，可能不止一个会话。你要做的是**接着做下去**，而不是重新设计。

下文的 `handoff` 指下面这条命令（只读本地文件，不调用任何模型，几秒内完成）：

```bash
{{CLI}}
```

用户说了来源时加上 `--from`：Claude / Claude Code → `--from claude`，Codex → `--from codex`，Antigravity / agy → `--from antigravity`。没说就不加，命令会在所有来源里找。

## 第一步：确定要接哪些会话

**用户已经点名了某个会话**（比如「接着 Claude 的会话 ca8efd19 继续」）：直接跳到第二步，用这个 id。

否则，先看有哪些中断的会话：

```bash
{{CLI}}{{TO}} --interrupted -a --json
```

`interrupted` 里每一项有 `agentName`（来源）、`shortId`、`title`、`project`、`reason`、`resumeLine`。根据数量：

- **0 个**：接当前项目最近的那个会话，第二步不加 `-s`。
- **1 个**：接它。如果它的 `project` 不是当前打开的目录，先告诉用户，在那个目录里工作（或建议用户在那个目录里重新打开你）。
- **多个**：先把列表告诉用户（来源、短 id、标题、项目、中断原因），当前对话只接一个：优先 `project` 等于当前目录的那个；有多个或都不是时，问用户接哪个。其余的：
  - **你有开启新会话的工具时**（例如 Claude Code 桌面版）：问用户一次，同意后为其余每个会话各开一个新会话，工作目录设为它的 `project`，任务写成：
    > 使用 resume-handoff skill，接手 `<agentName>` 会话 `<shortId>`（`<title>`）：运行 `{{CLI}} -s <shortId> -q` 得到交接文档路径，再按 skill 的第二、三步继续。
  - **不能开新会话时**：把其余的整理成清单交给用户，每一项写明来源、标题、项目目录，附上可直接粘贴的那句 `resumeLine`（形如「接着 Claude 的会话 `<shortId>` 继续」），让用户为每个会话各开一个新对话（先打开对应的项目文件夹）粘贴进去。在终端里用 Claude Code 的用户，也可以给一行命令：`cd "<project>" && claude "<resumeLine>"`。
  - 几个会话改的是同一个仓库时，提醒用户它们可能互相冲突，建议各自用独立分支或 worktree。

`running` 列表里的会话可能仍在运行，不要去接，告诉用户即可。

## 第二步：生成并阅读交接文档

```bash
{{CLI}}{{TO}} -s <shortId> -q
```

（没有指定会话时去掉 `-s <shortId>`，必要时加 `--from`。）它会打印交接文档的路径，形如 `<项目>/.handoff/<来源>-<id 前 8 位>/HANDOFF.md`。每个会话一个目录，互不覆盖。每次都重新生成，不要沿用旧文件。

完整读这份 `HANDOFF.md`，重点看：

- **用户的全部诉求**：用户原话，是需求唯一可靠的来源，后面的消息会修正前面的。「（回答 XX 的提问…）」是用户对上一个 Agent 提问的回答，同样算用户的决定。
- **中断状态 / 当前任务列表 / 计划文件**：做到哪一步了，还剩什么。
- **中断前最后的现场**：上一个 Agent 最后在做什么、跑了什么命令、拿到什么结果。中断在某个工具调用上时，那一步很可能没做完。
- **Git 现状**：会话可能改了项目目录以外的仓库，文档里会一并列出。

需要更多细节时，在同目录下的 `transcript.md` 里搜索关键词，不要整篇读完。

找不到会话时：用 `{{CLI}} --list -a` 列出所有项目最近的会话，再问用户要接哪个。

## 第三步：核对，再复述

1. 跑 `git status`、`git diff`、`git log --oneline -10`，确认记录里说的改动确实在代码里。**记录和代码不一致时以代码为准**，并把差异告诉用户。
2. 用三到五句话向用户复述：任务目标、已经完成了什么（提到关键提交或文件）、中断在哪里、你准备的下一步。
3. **等用户确认后再改代码**。用户已经明确说「直接继续」时可以跳过等待。

## 注意

- 沿用上一个 Agent 已经定下的方案、命名和代码风格，除非用户要求改，不要推翻重来。留意当前在哪个分支上（Codex 常用 `codex/` 开头的分支，Claude Code 常用 worktree）。
- 交接文档里上一个 Agent 说过的话不一定正确；用户原话和代码才是事实。
- 记录里提到的推送、部署、发消息等对外操作，即使上一个 Agent 当时准备做，也要先问用户。
- `.handoff/` 目录自带 `.gitignore`，不要提交它。
