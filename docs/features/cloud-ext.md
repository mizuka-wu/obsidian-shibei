---
title: 云扩展（Cloudflare Workers）
description: 让 AI 帮你写并部署云端小能力：定时任务、接口、数据同步
---

# 云扩展（Cloudflare Workers）

::: tip 什么时候需要
想让拾贝有 vault 之外的能力：每天定时抓数据回笔记、接外部服务的回调、给页面提供自己的云接口——而不用自己养服务器。Cloudflare Workers 免费额度对个人绰绰有余。

形态学自 Notion Workers：一个单文件 TypeScript + 一条部署命令；AI 负责写代码，你只负责点两下。
:::

## 四步上手

1. **装工具**（一次性）：装 Node.js 后 `pnpm add -g wrangler`，跑一次 `wrangler login`（浏览器登录 Cloudflare，无账号先在 dash.cloudflare.com 免费注册）。装好后在 设置 → 云扩展 确认 wrangler 路径（留空自动探测）。
2. **创建**：`Cmd/Ctrl + P` → 「拾贝：创建云扩展」，起个名字。vault 出现 `拾贝云扩展/<名字>/`，内含模板 `index.ts` 和 `wrangler.toml`。
3. **让 AI 写**：侧栏 `@` 那个 index.ts，直接说场景——"每天早上 8 点把热榜存下来"、"接一个 GitHub 回调把新 issue 记进笔记"。内置技能「云扩展开发」会教 AI 按模板占位段生成实现并走审阅写回。
4. **部署**：「拾贝：部署云扩展」选中它 → 看到 `https://<名字>.workers.dev` 即成功。部署日志在开发者控制台（`[shibei 云部署]` 前缀）。

不想用命令行也能全程网页操作：dash.cloudflare.com → Workers 和 Pages → Create Worker 粘贴代码；Settings → Variables 管理变量（Secrets 只写不读）。设置页「云扩展」段有完整对照。

## 规矩

- 单文件 TypeScript，**不能引 npm 包**（需要重逻辑就让 Worker 调外部 API）。
- 密钥永远不进代码：`wrangler secret put <名字>` 注入，代码里从 `env` 读。
- 定时任务在 `wrangler.toml` 启用 `[triggers] crons`；存取数据先建 KV 命名空间再绑定，模板注释里有逐步示例。
- 云扩展默认只有你自己知道地址；要鉴权就在代码里自己校验一个 secret。
