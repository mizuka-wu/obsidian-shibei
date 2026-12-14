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

## 自建类 Worker 平台（worker-host）

不想代码放外网？设置 → 云扩展 → 部署平台选「自建宿主平台」，云扩展就跑在你自己的机器上（NAS、第二台 Mac 都行）。

- **起宿主**：把插件仓库的 [`host/worker-host.mjs`](https://github.com/mizuka-wu/obsidian-shibei/blob/main/host/worker-host.mjs)（零依赖，Node≥18）拷过去：`HOST_TOKEN=自定口令 PORT=8791 node worker-host.mjs`，建议 launchd/systemd 常驻。
- **配置**：设置页填宿主地址（如 `http://192.168.3.99:8791`）与 Token（= `HOST_TOKEN`，仅存本机）。
- **创建/实现/部署**：同 CF 流程；脚手架变成 `index.js`——**和 Cloudflare Worker 同一个接口**，两边代码可原样互搬。
- **差异**：定时在代码里 `export const crons = ['0 8 * * *']`（不是 wrangler.toml）；密钥/配置写在宿主的 `<数据目录>/<名字>.env.json`，宿主读成 `env` 注入。
- **协议**（想自己写别家宿主的话）：`POST {宿主}/api/deploy`，Bearer 鉴权，body `{name, files:{'index.js': 源码}}`，响应 `{ok, url}`；访问走 `/ext/<name>/*` 转发给扩展的 `fetch`。`/health` 可探活。
- **安全口径（用户拍板 2026-12-14「不开放」）**：全线要 Token——部署 API 与 `/ext/...` 业务路径都走 `Authorization: Bearer <token>` 或 `?token=<token>`（浏览器链接用）；`/health` 无 token 只回最小信息；要再放开某个扩展就在自己扩展代码里校验 env 里的 secret）。

## 常态化（launchd 常驻 + 动态开关）

Mac 上推荐 LaunchAgent 常驻（NAS 用 systemd 同理）：

- **配置文件** `~/.config/shibei/worker-host.json`（0600）：`{"port":8791,"token":"...","dataDir":"...","enabled":true}`，密钥只在这一个文件里。
- **LaunchAgent** 样例（`~/Library/LaunchAgents/com.shibei.worker-host.plist`）：`RunAtLoad + KeepAlive`，程序参数 = node 绝对路径 + worker-host.mjs 路径；崩溃自动拉起（实测 kill -9 后约 2 秒复活）。改完配置 `launchctl kickstart -k gui/$UID/com.shibei.worker-host` 重载。
- **动态开关**：拾贝 设置 → 云扩展（平台选自建）→「宿主服务」行实时显示运行/暂停与已装扩展数，按钮一键暂停/恢复（暂停=业务 503、cron 停，状态持久化，跨机可用）。等价命令行：`POST /api/admin/enabled {"enabled":false}`（Bearer）。
- **管理 API**：`GET /api/admin/status`（状态）、`POST /api/admin/reload`（改端口后热重读）。
