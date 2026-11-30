# 独立页面与 ACP 接入

拾贝核心只有一个，客户端有三个：Obsidian 侧栏、浏览器独立页面、外部编辑器（ACP）。都汇聚到 `plugin.service` 门面。

## 独立页面服务（C-003/C-004）

`adapters/page-server.ts`：只绑 `127.0.0.1:standalonePort`（默认 38477）。访问令牌**可选**（C-015，用户拍板"没必要"）：`pageToken` 留空 = 免鉴权（仅本机可达，够用）；填了才校验（`?token=` 或 `x-shibei-token` 头）。

| 端点 | 形态 | 用途 |
|---|---|---|
| `GET /` | HTML | 浏览器直开的 Notion 风格页 |
| `POST /api/run` | **SSE** | 一轮对话：`stage/token/tool/done/error` 事件流 |
| `GET /api/note?path=` | 笔记原文预览（C-017 卡片交互窗数据源） |
| `POST /api/rewind` | 撤销最后一轮问答（C-017 重新生成前置） |
| `POST /api/stop` | JSON | 按 `requestId` 中断 |
| `POST /api/apply` | JSON | 应用写回计划（确认动作留在页面） |
| `GET /api/history` `/api/skills` | JSON | 历史重绘、技能列表 |

Obsidian 内的"拾贝页面"标签页（C-004）是 iframe 壳，引擎会话仍在插件手里。

## ACP 编辑器接入（C-012）

外部编辑器（Zed 等）经 **Agent Client Protocol** 直连：`acp/shibei-acp.cjs` 桥进程，纯 node 标准库，stdio 上 LSP 帧 JSON-RPC 2.0。

协议映射：

| ACP | 拾贝侧 |
|---|---|
| `initialize` | 返回 protocolVersion 1 + agentCapabilities |
| `session/new` | 桥自造 `acp-N` 会话 id |
| `session/prompt` | 转 `POST /api/run`，SSE 事件映射：`token`→`agent_message_chunk`、`stage`→`agent_thought_chunk`、`tool`→`tool_call` |
| `session/cancel` | 转 `POST /api/stop` |
| 写回计划 | **绝不自动写库**，只提示"回 Obsidian 确认" |
| `stopReason` | `end_turn / cancelled / refusal` |

配置：环境变量 `SHIBEI_URL`（默认 `http://127.0.0.1:38477`）+ `SHIBEI_TOKEN`。设置页开 `acpEnabled` 后直接给出可粘贴的 Zed `agent_servers` 片段（带真实路径与令牌）。

## 远程访问定线

**路由器 Tailscale 组网**（用户定向）——手机/外地设备进内网直开页面，不建公网入口。Cloudflare Workers 转为"云端长任务后端"另行立项（Workers VPC 可作回源通道，见 CHANGES/路线图）。

注意：page-server 目前只绑 127.0.0.1，从 Tailscale 网段访问需"LAN 放行开关"（已立项未做，绑 0.0.0.0 时强制令牌）。
