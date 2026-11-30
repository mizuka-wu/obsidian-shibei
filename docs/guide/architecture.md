# 架构与分层

## 四层结构

```
src/
├── shared/      纯类型、常量、文案（locale）、日志接口
├── core/        业务核心：管线、检索、技能、沙箱端口、写回计划、版本、条目
├── adapters/    外部世界的实现：obsidian vault、editor、node http、AI SDK、msb
└── ui/          侧栏、独立页面、命令、设置页、弹窗
```

**铁律：`src/core` 禁止 `import 'obsidian'`。** `scripts/check-core-imports.mjs` 在 CI 与本地 build 双重拦截。core 只依赖自己定义的端口（接口），Obsidian 相关的实现全部注入进 `CoreDeps`。

## 端口与适配器

`core/ports/` 定义接口，`adapters/` 给实现：

| 端口（core/ports） | 适配器实现 | 职责 |
|---|---|---|
| `ModelPort` | `adapters/providers/openai-compat.ts`（Vercel AI SDK `ai@7` + `@ai-sdk/openai-compatible@3`） | 流式对话 |
| `NoteReader` | `adapters/vault-fs.ts` | 读 vault、mtime 增量 |
| `Writeback` | `adapters/editor-writeback.ts` | 三种写回，editor API 保撤销、自动建目录 |
| `SnapshotStore` | `adapters/snapshot-store.ts` | 写回前快照（插件 data 目录，不进正文） |
| `SandboxPort` | `adapters/sandbox/{micro,direct,lazy}.ts` | 微 VM / 直跑两种后端 |
| `PageServerDeps` | `adapters/page-server.ts` | localhost + 令牌 + SSE 的第二客户端 |
| `Logger` / `Clock` / `IdGen` | `adapters/logger.ts`、`clock.ts` | 日志脱敏、时钟、uuid |

`main.ts` 负责组装：构造 `CoreDeps` 注入 `plugin.service`（`core/service.ts` 门面），UI 一律只调门面方法，不直接碰 core 内部。

## 为什么这么分

1. **可测**：验收脚本可以在 Obsidian 运行时里直接调 `plugin.service.*`，core 逻辑不猜宿主。
2. **可换**：模型后端从 oMLX 直连改挂 magpie 网关＝改两个设置字段；沙箱 micro↔direct＝改一个开关。
3. **可外推**：ACP 桥（C-012）复用页面服务的 SSE 零核心改动，就是分层的红利。

## core 内部地图

- `pipeline/run.ts` 一轮对话的编排：上下文组装 → 自动检索注入 → 模型流 → 工具调用 → 计划生成
- `session/` 多轮历史（重绘恢复见 C-002）
- `context/` 手动 @笔记 + `semantic.ts` 自动检索
- `skills/` 索引、内置技能、权限门控；`mcp/` MCP 客户端
- `patch/plan.ts` 写回计划（WritebackPlan/Operation）；`versioning/` diff、hunk、快照还原
- `structured/` 条目模板、提取、字段索引
