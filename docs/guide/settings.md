# 设置项参考

来源 `src/shared/types.ts`（`PluginSettings`）。标 🔒 的四项存 `~/.config/shibei/secrets.json`，其余存 vault 内 `data.json`（见[密钥存储](/features/secrets)）。

| 字段 | 默认 | 说明 |
|---|---|---|
| `baseUrl` | 空 | OpenAI 兼容端点。推荐 `http://127.0.0.1:3425/v1`（magpie 网关） |
| `apiKey` 🔒 | 空 | 端点密钥。挂 magpie 时填网关 key |
| `model` | 空 | 模型名，如 `omlx/Qwen3.8-Flash-Next-oQ4e-mtp` |
| `skillDirs` | `[]` | 技能目录（vault 相对路径，可多个） |
| `autoSnapshot` | `true` | 写回前自动快照（关了就失去回滚保险，不建议） |
| `standalonePage` | `false` | 独立页面 HTTP 服务开关 |
| `standalonePort` | `38477` | 页面服务端口（只绑 127.0.0.1） |
| `pageToken` 🔒 | 空 | 访问令牌**可选**（C-015）：留空=本机免鉴权；填了才校验 |
| `mcpEnabled` | `false` | 允许模型调用 MCP 工具 |
| `mcpServersJson` 🔒 | `[]` | MCP server 列表（含 env 密钥） |
| `sandboxBackend` | `auto` | `auto` 优先微 VM 失败回退直跑；`micro` 强制隔离；`direct` 开发调试 |
| `sandboxImage` | `python:3.12-slim` | 沙箱默认 OCI 镜像 |
| `sandboxCpus/MemoryMb/DiskMb` | 1/512/1024 | 微 VM 资源上限 |
| `sandboxSecretsJson` 🔒 | `{}` | 引用名→明文值；技能 `secretRefs` 声明后注入沙箱环境变量 |
| `installedBundled` | `[]` | 已安装的内置技能 slug（C-016：内置=目录，装了的才生效） |
| `entryRoot` | `条目` | 结构化条目根目录，其下按模板自动分子目录 |
| `autoSemantic` | `true` | 自动语义检索（agent-wiki 目录导航） |
| `acpEnabled` | `false` | ACP 编辑器接入（拉起服务 + 设置页显示 Zed 配置片段） |
| `installedBundled` | `[]` | 已安装的内置技能 slug 表（C-016：内置=目录，装了的才生效） |

## 命令一览

`拾贝：打开侧栏 / 新建条目 / 条目查询 / 回滚当前笔记（快照还原）` 等 6 条，注册于 `ui/commands.ts`，id 前缀 `shibei:`。
