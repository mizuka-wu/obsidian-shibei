# 模块地图

## core/

| 路径 | 职责 | 关键符号 |
|---|---|---|
| `service.ts` | 唯一门面，UI 与页面服务都只调它 | `listTemplates / proposeEntry / applyEntry / queryEntries / searchNotes / previewRollbackBlocks / applyRollbackBlocks` |
| `deps.ts` | 注入容器 `CoreDeps` | 端口集合 |
| `pipeline/run.ts` | 一轮对话编排 | `executeRun`、自动检索注入段、`semanticIndexFor` WeakMap |
| `session/session.ts` | 多轮历史与重绘 | `SessionStore` |
| `context/semantic.ts` | 自动检索内核 | `SemanticIndex`、`retrieveSemantic`、BM25 `tokenize` |
| `skills/indexer.ts` + `builtin.ts` | 技能三源索引 + 14 内置技能 | 单一真源，导出脚本喂对外仓 |
| `skills/` 权限 | 门控：技能声明 permissions 决定可用工具 | `bundled:` 前缀 |
| `mcp/` | MCP 客户端（默认关） | 设置 `mcpServersJson` |
| `sandbox/` | `SandboxPort` 定义 | `auto/micro/direct` |
| `patch/plan.ts` | 写回计划 | `WritebackPlan / WritebackOperation` |
| `versioning/diff.ts` | 行 diff + hunk 化 + 重建 + 哈希 | `lineDiff / diffHunks / reconstructPicked / textHash` |
| `structured/` | 条目三件套 | `templates.ts`（3 内置模板）、`create.ts`（提取渲染）、`fieldindex.ts`（frontmatter 查询） |

## adapters/

| 文件 | 要点 |
|---|---|
| `providers/openai-compat.ts` | Vercel AI SDK；baseURL/key/模型名改动免重启（缓存清理） |
| `editor-writeback.ts` | 三种写回 + `ensureFolder()`（`vault.create` 不建父目录）；frontmatter 必须首字节，来源标记置其后 |
| `vault-fs.ts` | `NoteReader` + `mtime()`（索引增量失效依据） |
| `snapshot-store.ts` | 快照存插件 data 目录，不进 vault 正文 |
| `sandbox/micro.ts` | microsandbox 原生 CJS addon；网络白名单三件套；`NetworkPolicyBuilder` 只认 serde 外标 `policyJson` |
| `sandbox/lazy.ts` | 运行时按需安装（32MB addon 落 Application Support，不进 vault） |
| `page-server.ts` | 170 行：`/api/run`(SSE) `/api/stop /api/apply /api/history /api/skills`；令牌校验 |
| `secret-store.ts` | `~/.config/shibei/secrets.json` 0700/0600 |
| `logger.ts` | 密钥 scrub |

## ui/ 与根目录

- `ui/sidebar/` 侧栏（含 `entry-modal.ts`、`rollback-blocks-modal.ts`）
- `ui/page/` 独立页面 + Obsidian 内嵌标签页
- `ui/commands.ts` 6 条命令；`ui/settings/settings.ts` 全部开关
- `acp/shibei-acp.cjs` ACP 桥（独立进程，非 bundle 一部分）
- `scripts/` 构建辅助：`check-core-imports.mjs`、`gen-skill-pack.mjs`（导出对外技能仓）、`install-vault.mjs`、`msb-smoke.mjs`

## 外部依赖（刻意极简）

运行时依赖只有 `ai` + `@ai-sdk/openai-compatible` + `microsandbox`（可选原生）。检索零依赖（BM25 手写）——为自托管轮子加一分依赖都要理由。
