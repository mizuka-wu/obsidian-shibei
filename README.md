# Shibei (拾贝) — AI Assistant for Obsidian

[![Release](https://img.shields.io/github/v/release/mizuka-wu/obsidian-shibei)](https://github.com/mizuka-wu/obsidian-shibei/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Obsidian Community Plugin](https://img.shields.io/badge/Obsidian-community%20plugin-purple)](https://obsidian.md/plugins?search=Shibei)

Chat with your notes in a right-side AI panel or a Notion-style standalone page — with skills, MCP tools, agent delegation, inline autocomplete, and reviewed write-back with snapshot rollback.

![Inline autocomplete](docs/images/autocomplete.png)
*Inline autocomplete: type, pause, and press Tab to accept the ghost suggestion.*

## Highlights

- **Chat with your vault** — `@note` / `@folder` mentions, current note & selection context, auto-retrieval with a transparent source list. Mentions are atomic chips (`file.md:line:col`, like Cursor) and complete as you type.
- **Inline autocomplete** — Cursor-style ghost suggestions in the editor; `Tab` accepts, `Esc` dismisses. A configurable hotkey (default `Mod+Shift+L`) sends the current selection straight into chat.
- **Persistent agent panel** — drive a local coding agent (omp) from the sidebar like a resident teammate: multi-turn sessions that resume across restarts, live tool-activity rows, and an approval dialog for every write (pre-write snapshots included).
- **Skills** — double form: `SKILL.md` folders + a note as a skill (`ai-skill: true` in frontmatter). 15 built-in skills (brainstorming, summarizing, translation, Xiaohongshu copy, video scripts, …) installable one by one. Type `/` to open the skill & command menu — pick a skill to pin it for the next message, or run any Shibei command in one keystroke.
- **Reviewed write-back** — the model proposes a plan card (edit selection / append / create note / cross-file anchor-replace); nothing touches your notes until you confirm. Every write takes a snapshot; rollback whole-note or **per-block** with diff preview. No git required.
- **MCP both ways** — connect stdio/http/sse MCP servers (incl. OAuth 2.1 PKCE), and expose Shibei itself as an MCP server (`chat`, `read_note`, `search_notes`, `list_folder`, `memory_save`) so other agents can use "the colleague who knows your vault".
- **Agent delegation** — dispatch tasks to coding agents (Codex CLI, ACP agents) via the `run_agent` tool; built-in scanner detects installed agents and tells you how to enable ACP.
- **Data tools** — the model can read/search your notes and extract frontmatter & Markdown tables as structured data (`note_data`) — "which notes are still open?", "summarize dates in this folder".
- **Sandboxed execution** — code runs in a microVM (microsandbox) with CPU/memory/disk limits, timeouts and network policy; sessions are auto-recycled. Local, remote (`sandboxd`) or direct backends.
- **Standalone page** — Notion-AI-style page in a workspace tab, or open the same UI in an external browser over localhost (token optional). Shared history, same pipeline, API keys never leave your machine.
- **Memory** — a memory note is injected every turn; `memory_save` appends durable facts. Skills + memory + data tools give the model real context of *your* vault.
- **Automation** — scheduled triggers (daily/weekly) run a prompt with auto-assembled context (notes changed since the last run + open tasks) and deliver the summary straight into the chat. Missed slots are caught up on the next app start.

## Install

### From Community Plugins (recommended)

Obsidian → Settings → Community plugins → Browse → search **"Shibei"** → Install → Enable.

### Manual

Download `main.js`, `manifest.json`, `styles.css` from the [latest release](https://github.com/mizuka-wu/obsidian-shibei/releases/latest) into `<vault>/.obsidian/plugins/shibei/`, then enable the plugin.

> Desktop only (`isDesktopOnly`) — the plugin uses Node/Electron APIs (process spawning, sandboxing).

## Quick Start

1. Settings → **Model**: fill in an OpenAI-compatible `baseURL`, `API key` and `model` name (changes apply without restart).
2. Open the sidebar from the ribbon or the command palette (`打开 AI 侧栏 / Open Shibei sidebar`).
3. Type a question. Use `@路径/文件.md` to attach a note, `@路径/` to attach a folder. Mentions auto-complete and render as chips. Type `/` at the start of a message to open the **skill & command menu** (Claude Code-style: picking a skill fills `/skill-name`, which pins that skill on send; picking a command runs it).
4. Select text in the editor → float menu or the send-selection hotkey (configurable, default `Mod+Shift+L`) → ask / rewrite in place / summarize / translate. Rewrites go through the plan card: **confirm to apply**, or roll back per block with diff preview.
5. Enable **Skills** you want in Settings → 技能管理 (Skills). Try asking with a skill pinned in the dropdown.

More in the docs: [features](docs/features/) · [acceptance log](docs/ACCEPTANCE.md) · [changelog](docs/CHANGES.md)

## Network Use Disclosure

This plugin ships **no server of its own**: no telemetry, no analytics, no self-update mechanism, and **no remote code execution**. All outbound network calls go exclusively to endpoints **you configure**, and happen only when you trigger them explicitly:

| Outbound target | When |
| --- | --- |
| Your configured OpenAI-compatible API (`baseUrl`) | When you send a chat / autocomplete request |
| Your configured MCP servers (stdio / http / sse, incl. OAuth authorization) | When a skill/turn calls an MCP tool |
| Cloudflare Workers (cloud extensions) | Only when you run the "deploy cloud extension" command |
| Your self-hosted worker-host / sandboxd / Worker gateway | Only if you fill in its address |

API keys are stored **on your machine only** (`~/.config/shibei/secrets.json`, chmod 0600) and are sent only to the endpoints you filled in. Logs are scrubbed before display. Write-back only touches `.md` files inside the vault (path traversal is rejected).

## 网络使用声明（中文）

本插件**没有自带服务器、没有遥测、没有统计、没有自更新机制，也不下载执行任何远程代码**。所有出站网络都指向**用户自己配置的端点**，且仅在用户明确操作时发生：

| 出站目标 | 何时 |
| --- | --- |
| 用户设置的 OpenAI 兼容 API（`baseUrl`） | 发消息/补全请求时 |
| 用户配置的 MCP 服务（stdio/http/sse，含 OAuth 授权） | 技能/回合调用 MCP 工具时 |
| Cloudflare Workers（云扩展部署） | 仅命令面板主动执行「部署云扩展」时 |
| 用户自建 worker-host / sandboxd / Worker 网关 | 仅在用户自行填写地址后生效 |

API 密钥仅存本机（`~/.config/shibei/secrets.json`，0600），只发给用户自己填写的端点；日志展示前脱敏；写回仅限 vault 内 `.md`（拒绝 `..` 穿越）。插件使用 Node/Electron API，仅支持桌面端。

## 拾贝是什么（中文简介）

把 AI 与 Obsidian 的 Markdown 编辑能力结合起来的右侧栏助手：对话式用你的笔记干活、技能开箱、**写回必须过计划卡确认**（快照+逐块回滚，不依赖 git）、编辑器里打字有幽灵补全（Tab 采纳）、快捷键选区一键进聊天（可配置，默认 Mod+Shift+L）。**常驻 agent 面板**（侧栏双 Tab）：把本地 coding agent 当队友使——多轮派活、工具活动实时可见、写回必过审批弹窗（写前自动存快照可回滚）、重启续接会话。MCP 双向（既能调 MCP 工具，也能把拾贝当 MCP 服务给别的 agent 用），还能派活给 codex 这类编码 agent。沙箱跑代码、能回收。开源免费。

## Contributing

Bug reports and feature requests are welcome — please use the [issue templates](.github/ISSUE_TEMPLATE/). Development setup, architecture and conventions live in [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE) © mizuka-wu
