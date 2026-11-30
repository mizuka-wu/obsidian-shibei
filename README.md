# AI Sidebar — Obsidian 右侧栏 AI 插件

自用起步、开源免费。目标：把 AI 能力与 Obsidian 的 Markdown 编辑能力结合起来的右侧栏助手，内置 Skills 双形态（SKILL.md 文件夹 + vault 笔记即 Skill），写回带快照回滚，不依赖 git。

依据《Obsidian AI 侧栏插件开发规范 v2.0》构建，规范要点在代码注释里以 `§x.y` 标注。

## 三层架构（规范 §2.1）

| 层 | 职责 | 允许依赖 |
| --- | --- | --- |
| `src/core/` | 会话、上下文装配、Skill 解析匹配、模型编排、写回计划、快照回滚 | 只有 ports 接口与工具库，**禁止 import obsidian**（CI 静态检查拦截） |
| `src/adapters/` | 端口实现：vault 读写、editor 写回、快照存储、HTTP/流式、OpenAI 兼容 provider、直跑沙箱 | obsidian + core |
| `src/ui/` | 右侧栏视图、设置面板、命令 | 只依赖 core 门面 |

判断标准：「离开 Obsidian 还能不能跑」。core 里出现 obsidian import 一律视为违规。

## 目录（强制约定，规范 §2.2）

```
src/
  main.ts               入口：仅装配与注册
  core/
    session/ context/ skills/ pipeline/ patch/ versioning/
    ports/              全部端口契约（P0 定稿）
    registry.ts         扩展点注册表（同 id 重复注册报错）
    service.ts          核心门面 CoreService
  adapters/
    vault-fs.ts editor-writeback.ts snapshot-store.ts http-client.ts
    providers/openai-compat.ts
    sandbox/direct.ts   P0 直跑实现（无隔离）；P1 换 microsandbox
  ui/
    sidebar/ settings/ commands.ts
  shared/               类型、常量、文案（中文集中于此）
```

## 开发

```sh
pnpm install
pnpm dev          # esbuild watch → main.js
pnpm build        # tsc + core 隔离静态检查 + 生产打包
pnpm smoke        # 沙箱直跑实现冒烟（命令执行/文件读写/取消/幂等）
```

装进 vault：把 `main.js`、`manifest.json`、`styles.css` 复制到 `<vault>/.obsidian/plugins/ai-sidebar/`，在第三方插件里启用。

## 使用

1. 设置页填三个字段：baseURL / API key / 模型名（OpenAI 兼容，改完免重启用），外加 Skill 目录与自动快照开关。
2. 左侧ribbon或命令面板「打开 AI 侧栏」。输入框 `@路径/文件` 附加笔记、`@路径/` 附加文件夹。
3. 选中一段文字 → 命令「原地改写选中文本」→ 确认应用 → 不满意 Ctrl+Z 或「回滚当前笔记」（快照 diff 预览后整份还原）。
4. Skill：指定目录里放含 `SKILL.md`（frontmatter 必填 name/description，可声明 permissions）的文件夹；或给笔记 frontmatter 加 `ai-skill: true` 把笔记当 Skill。

## P0 验收清单进度（规范 §8）

| 编号 | 验收项 | 状态 |
| --- | --- | --- |
| A1 | 侧栏多轮对话 | 框架就绪，待真实 vault 联调 |
| A2 | 四种手动上下文 | 装配与解析已实现，待联调 |
| A3 | 选中原地改写 + 可撤销 | editor API 路径已实现，待联调 |
| A4 | Skill 双形态加载匹配 | file/note 源 + 显式/自动匹配已实现 |
| A5 | 三种写回 | executor + 适配层已实现，待联调 |
| A6 | 快照与 diff 回滚 | 存储/淘汰/diff/确认流已实现 |
| A7 | 免重启切模型 | provider 缓存随设置失效，待联调 |
| A8 | 取消与超限 | signal 传到底层；超限显式报错不静默截断 |
| A9 | 重载干净 | 全部走 Obsidian 注册通道，onunload dispose |
| A10 | 密钥不泄露 | Logger 脱敏 + password 输入 + 不进上下文 |

「待联调」= 代码已按契约写完并通过编译/冒烟，但 A 系列是可当场验证的行为，需要在真实 Obsidian vault 里逐条打勾后转正。

## 优先级（规范 §2.4：高优先级未完成不开工低优先级）

- **P0（本工程当前范围）**：三层与端口契约、侧栏多轮对话、手动上下文、选中改写、Skill 加载、三种写回+快照回滚、模型三字段配置、沙箱端口类型与直跑实现
- **P1**：microsandbox 接入并成默认后端
- **P2**：ACP 协议与独立页面、结构化条目、自动语义检索、逐块回退、MCP、Cloudflare Workers 远程后端

## 模型接入（变更记录 C-001，见 docs/CHANGES.md）

provider 层委托 **Vercel AI SDK**（`ai` + `@ai-sdk/openai-compatible`）：各家流式格式与 tool call 差异由官方 SDK 承担，按供应商模型类型自行扩展新 `@ai-sdk/*` 包即可，`ModelPort` 契约与 core 不受影响。代价是 bundle 约 1.5MB（已记录的"建议"级偏离）。`listModels` 仍由本层直接 GET /models。

已知风险：http 层用标准 fetch 以满足真取消（A8），个别不支持 CORS 的服务商会被拦截，将来按 §10 流程加 requestUrl 非流式兜底。

## 安全边界（规范 §4.3）

- API key 本机明文存储（saveData），设置页明示，不代转、无账号体系
- 日志/弹窗/发往模型的上下文不含 key（发请求前脱敏检查）
- 写回限 vault 内 .md，路径规范化拒绝 `..` 穿越
- 写回全走 editor API 保撤销；快照失败即中止写回
- Skill 声明范围外操作在计划生成阶段拒绝
