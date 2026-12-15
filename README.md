# 拾贝 Shibei — Obsidian 右侧栏 AI 插件

自用起步、开源免费。目标：把 AI 能力与 Obsidian 的 Markdown 编辑能力结合起来的右侧栏助手，内置 Skills 双形态（SKILL.md 文件夹 + vault 笔记即 Skill），写回带快照回滚，不依赖 git。

依据《Obsidian AI 侧栏插件开发规范 v2.0》构建，规范要点在代码注释里以 `§x.y` 标注。

## 网络使用声明 / Network Use Disclosure

本插件**没有自带服务器、没有遥测、没有统计、没有自更新机制，也不下载执行任何远程代码**。所有出站网络都指向用户自己配置的端点，且仅在用户明确操作时发生 / All network calls go to user-configured endpoints only, triggered by explicit user actions. No telemetry, no analytics, no self-updates, no remote code execution.

| 出站目标 / Target | 何时 / When |
| --- | --- |
| 用户设置的 OpenAI 兼容 API（`baseUrl`）/ user-configured OpenAI-compatible API | 发消息对话时 / on chat requests |
| Cloudflare Workers（云扩展部署）/ Cloudflare for cloud extensions | 用户在命令面板主动执行「部署云扩展」时 / explicit deploy command |
| 用户自建 worker-host / self-hosted worker-host | 平台选自建且由用户填写地址时 / user-configured |
| 用户自建 sandboxd / Worker 网关（远程沙箱）/ user self-hosted remote sandbox | 同上，用户填写地址才生效 / user-configured |

API 密钥仅存本机（`~/.config/shibei/secrets.json`，0600），只发给用户自己填写的端点。插件重度使用 Node/Electron API，仅支持桌面端（`isDesktopOnly`）。

## 三层架构（规范 §2.1）

| 层 | 职责 | 允许依赖 |
| --- | --- | --- |
| `src/core/` | 会话、上下文装配、Skill 解析匹配、模型编排、写回计划、快照回滚 | 只有 ports 接口与工具库，**禁止 import obsidian**（CI 静态检查拦截） |
| `src/adapters/` | 端口实现：vault 读写、editor 写回、快照存储、HTTP/流式、OpenAI 兼容 provider、microsandbox 微 VM 沙箱（默认）、直跑回退、远程后端（sandboxd / CF Worker 网关，C-020） | obsidian + core |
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
    sandbox/micro.ts    P1 microsandbox 微 VM 后端（默认）：VM 内执行/文件/限额/超时/取消/断网强制
    sandbox/lazy.ts     后端装配代理：默认 micro，失败告警回退直跑
    sandbox/direct.ts   P0 直跑实现（开发调试用，无隔离）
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
node scripts/msb-smoke.mjs          # microsandbox 微 VM 后端冒烟（需 macOS Apple Silicon）
node scripts/msb-net-policy.mjs     # 域名白名单网络策略验证
```

装进 vault（推荐）：`pnpm install:vault`（构建 + 三件套复制到 `<vault>/.obsidian/plugins/shibei/` + microsandbox 原生运行时装到 `~/Library/Application Support/shibei/microsandbox-runtime`，不进 iCloud 同步目录），然后在第三方插件里启用。首次使用沙箱会自动下载 msb 运行时与镜像（需联网片刻）。

## 使用

1. 设置页填三个字段：baseURL / API key / 模型名（OpenAI 兼容，改完免重启用），外加 Skill 目录与自动快照开关。
2. 左侧ribbon或命令面板「打开 AI 侧栏（拾贝）」。输入框 `@路径/文件` 附加笔记、`@路径/` 附加文件夹。
3. 选中一段文字 → 命令「原地改写选中文本」→ 确认应用 → 不满意 Ctrl+Z 或「回滚当前笔记」（快照 diff 预览后整份还原）。要求"顺带把另外几篇笔记里的某句话也改掉"也行：模型出**锚文本精确替换**计划（C-018），一次确认后跨文件逐个精确落位，锚不唯一宁拒不猜。
4. Skill：**随包内置 15 个纯文本技能目录**（头脑风暴、灵感放大、摘要压缩、大纲提取、行动清单、文章润色、中英互译、小红书文案、邮件草稿、工作报告、视频脚本、创意提案、日程规划、苏格拉底追问、云扩展开发）——C-016 起默认不生效，设置页「技能管理」勾选安装才进下拉（带"·内置"）；对外技能包就在本仓 [`skill-pack/`](https://github.com/mizuka-wu/obsidian-shibei/tree/main/skill-pack) 目录，可整包拷进任何 vault 或别的 agent。自带技能：指定目录里放含 `SKILL.md`（frontmatter 必填 name/description，可声明 permissions）的文件夹；或给笔记 frontmatter 加 `ai-skill: true` 把笔记当 Skill。
5. **交互层（C-017，参考 assistant-ui）**：气泡渲染 Markdown；hover 动作条（回答=复制/重新生成、提问=复制/重填）；自动检索来源是可点 chips，点开速览窗可直接「就这篇追问」。编辑器里**选中文字浮出工具条**：问拾贝 / 原地改写 / 摘要 / 翻译，动作全部走侧栏既有写回管线。**多会话（C-019）**：侧栏顶部会话栏可新建/切换/删除，标题自动取首问，历史落盘重启不丢，重开自动回到上次会话。

6. **拾贝页面（C-003/C-004，Notion AI 风格）**：命令面板「打开拾贝页面（内嵌标签）」在 Obsidian 主工作区直接开一个对话标签（主题跟随明暗）；设置页打开「独立页面服务」后可复制访问链接到外部浏览器打开同一页面。页面支持整页 ⇄ 右侧面板两种形态（右上 ⇄ 切换）。两种入口都是同一 core 门面的第二客户端——共享会话历史、同一写回管线（当前笔记/选中 = Obsidian 里正在编辑的笔记）、SSE 流式与真取消。服务仅绑 127.0.0.1；访问令牌可选（C-015，留空=本机免鉴权，填了才校验），API key 绝不下发到页面。连不上服务时页面会直接说人话，不再静默。
7. **MCP 工具调用（C-005）**：设置页开「允许模型调用 MCP 工具」并填 stdio 服务 JSON（`[{"name","command","args","env","enabled"}]`，command 建议绝对路径——Obsidian 从 Dock 启动时 PATH 很干净）。模型按需拉起服务并调用工具，侧栏/页面显示 🔌 调用状态。**权限**：命中 Skill 时须该 Skill `permissions` 含 `mcp` 才放行工具。Skill 下拉可点名技能（默认自动匹配），侧栏与独立页面都有。
8. **MCP 服务端（C-037，拾贝给别人用）**：`POST http://127.0.0.1:<端口>/mcp`（同端口同 `x-shibei-token`）——工具 `chat`（问拾贝：技能+记忆全开）+ `read_note`/`search_notes`/`list_folder`/`memory_save`；stdio 客户端用 `acp/shibei-mcp.cjs` 桥（env `SHIBEI_MCP_URL`/`SHIBEI_TOKEN`）。外部 agent 接法：`{"type":"http","url":"http://127.0.0.1:<端口>/mcp","headers":{"x-shibei-token":"<令牌>"}}`；写回计划只产不改，应用仍须 Obsidian 确认。

## P0 验收清单（规范 §8）——2026-11-30 mizuka vault 实跑全部通过

| 编号 | 验收项 | 结果 |
| --- | --- | --- |
| A1 | 侧栏可打开并完成多轮对话 | ✓ 两轮对话，第二轮正确答出上文数字 42 |
| A2 | 上下文手动指定 | ✓ 当前笔记/选中文本/@笔记/文件夹 四种均验证，笔记内容与文件夹计数接地正确 |
| A3 | 选中文本原地改写 | ✓ 模型输出→计划卡→应用→undo/redo 均正常 |
| A4 | Skill 加载与匹配 | ✓ file 形态索引+权限解析；未显式指定时自动命中"一句话摘要"并按其规则输出 |
| A5 | 三种写回操作 | ✓ 替换选区/追加末尾/新建笔记 各执行一次核对，均带 HTML 标记 |
| A6 | 快照与回滚 | ✓ 写回前快照落插件目录；previewRollback 出 diff；applyRollback 整份还原 |
| A7 | 模型切换 | ✓ /models 返回 5 个模型；改设置后 provider 缓存自动失效免重启 |
| A8 | 取消与超限 | ✓ abort 后 4ms 内返回 finish=cancelled，底层请求真中断；超限路径为显式报错 |
| A9 | 重载干净 | ✓ disable→enable 后单视图、索引重建、旧 service 已 dispose |
| A10 | 密钥不泄露 | ✓ 日志 scrub 把 key 替换为 ***；设置页 password 输入 |

联调方式：Obsidian `--remote-debugging-port=9222` + CDP Runtime.evaluate 驱动全部 UI/服务面（脚本见 git 历史与 ~/.hermes/cache/scratch/step*.js）。

补充（2026-11-30 二轮）：侧栏关闭重开历史气泡回放 ✓；独立页面 curl 全链路 ✓——无令牌 401、页面 HTML 零 key 泄露、SSE run 出 done、页面会话进共享历史、`/api/apply` 写回落盘带快照 id。

| 增补 | 验收项 | 结果 |
| --- | --- | --- |
| A11 | 视图重建历史回放（C-002） | ✓ 关开侧栏气泡原样恢复 |
| A12 | Obsidian 内嵌页面标签（C-004） | ✓ 命令打开标签，iframe 真实加载页面（pageHits 增长），截图确认 Notion 风格渲染 |
| A13 | MCP 工具调用循环（C-005） | ✓ 模型真调自研 stdio 服务返回 pong-42，tool 事件 start/done 完整 |
| A14 | Skill 权限门控工具（C-005） | ✓ 点名 read-only 技能时工具不暴露；disable 后 MCP 子进程 0 残留 |
| A15 | 内置技能小仓库（C-006） | ✓ 14 内置技能全入索引；点名头脑风暴严格按"发散/碰撞/收敛"结构输出；对外包 14 个 SKILL.md 生成无误 |
| A16 | microsandbox 微 VM 后端（C-007） | ✓ Electron 内默认后端 activeKind=micro，VM 冷启 ~350ms；exec=42、中文文件名往返、穿越拦截、超时 706ms 强制掐断、取消 405ms、输出截断标记、断网 NET-DOWN、白名单 DNS 层执行、密钥引用门控、destroy 幂等，全绿 |
| A17 | 结构化条目（C-008） | ✓ 真模型提取字段/分节正确，条目落盘 frontmatter 首位，撞名自动 `-1`，字段索引 all/where/match 查询命中，命令 6 条注册，全绿 |
| A18 | 自动语义检索（C-009） | ✓ BM25 排序正确且无关笔记不混入，重排注入 96/94 分且模型基于注入内容答题，开关关闭即停，删文索引即失效，全绿 |
| A19 | agent-wiki 目录导航（C-010） | ✓ 全库 280 篇走 BM25 剪枝目录，导航员挑页 95/90 分，无关笔记不混入，整页注入模型据此答题，开关/失效全绿 |
| A20 | 逐块回退（C-011） | ✓ 两块独立改动勾选其一还原（另一块字节不动），还原前自动快照，预览过期哈希拒绝对旧预览误覆盖，全勾=整份回滚，全绿 |
| A21 | ACP 编辑器接入（C-012） | ✓ 桥进程 stdio JSON-RPC 握手/会话/流式 chunk/stopReason 全通（真模型往返），坏令牌 401 拒绝，全绿 |
| A22 | 密钥外置（C-013） | ✓ 四敏感字段搬家 ~/.config/shibei/secrets.json 指纹吻合权限 700/600，data.json 清零，重载不丢，provider 经 magpie 网关真往返，全绿 |
| A23 | 令牌可选+错误可见（C-015） | ✓ 清令牌后无凭证打开页面 200、无凭证对话往返成功，设置页令牌框可留空可加锁，全绿 |
| A24 | 内置技能可选安装（C-016） | ✓ 默认零生效、装一个才露一个（索引与页面 API 同口径）、卸载即隐，全绿 |
| A27 | 跨文件多目标 patch（C-018） | ✓ 一条计划跨两笔记（打开走 editor/未打开走 process）各带快照；锚不唯一/查无整计划零写入拒绝，全绿 |
| A26 | 浮动菜单四动作逐项（C-017 补测） | ✓ 摘要=预填+勾选+落焦、改写=勾选+落焦、问拾贝=清勾选+落焦、菜单外按下收起，全绿 |
| A25 | 交互重做+浮动菜单（C-017） | ✓ 13 断言全绿：Markdown 气泡/复制/重新生成（会话长度守恒）、选区浮动菜单四动作路由、检索 chips→速览窗→追问回填、页面 /api/note+rewind |
| A32 | 云扩展创建+真实部署（C-021） | ✓ 命令面板创建脚手架落盘（TODO 占位块齐）→ FuzzySuggest 选扩展 → wrangler 真部署，CF API 复核 worker 在列，成功 Notice；演示资源已清理 |
| A33 | 自建平台可插拔（C-022） | ✓ 起零依赖 worker-host → 设置切 custom+Token → 创建 index.js 脚手架 → 真部署 → /health 与 /ext 路由 curl 复核，全绿 |
| A34 | 宿主常态化（C-023） | ✓ launchd 常驻：kill -9 两秒自拉起；密钥轮换+reload 生效；设置页按钮暂停→业务 503/cron 停→恢复，全绿 |
| A35 | 光标收尾+内置笔记工具（C-026） | ✓ 真模型 search_notes→read_note 接地复述魔法词、活动行持久可见、完成/历史重放零光标、vaultTools 关闭零工具事件，全绿 |
| A36 | 动作条常驻去跳版（C-027） | ✓ 无 hover 四条动作条全可见、真鼠标悬停版面位移 0、独立页面 CSS 产物核验通过，全绿 |
| A37 | MCP 客户端全能化（C-028） | ✓ 八断言：stdio 回归、HTTP+CORS 兜底、OAuth PKCE 全流程、401 负例、resources 工具化、诊断面，全绿 |
| A38 | assistant-ui 交互还原（C-029） | ✓ 十六断言：composer 卡片自动增高、滚动 pill、工具卡展开、会话弹层、空态 chips，全绿 |
| A39 | 交互整改+设置入口+记忆系统（C-030） | ✓ 八断言：输入框 56px 起步、图标按钮、齿轮直开设置、memory_save 落盘、真模型复述记忆实证注入，全绿 |
| A40 | @引用 tag 胶囊（C-031） | ✓ 六断言：双引用双胶囊、正文保留、点击真开速览，全绿 |
| A41 | @补全/右键入框/光标删/工具行挪顶/纯图标（C-032） | ✓ 十一断言：@弹层开-滤-采纳、双右键真预填、零光标、工具行在答案上、图标 computed 扒框，全绿 |
| A42 | 技能/MCP 管理器（C-033） | ✓ 十一断言：双命令、技能卡搜索+装卸往返、MCP 表单增删停、开发中标注可见，全绿 |
| A43 | 工具输出 Codex/assistant-ui 化（C-034） | ✓ 十一断言：工作行+参数 chip+脉冲运行态、结果块参数/结果双区、展开-收起往返，全绿 |
| A44 | mcp.json 真源+magpie 式表单（C-035） | ✓ 九断言：VS Code 形态文件、设置镜像、表单增改/动态换行/改名替换，全绿 |
| A45 | 表单按 MCP 类型适配（C-035 补） | ✓ 十断言：stdio 命令/参数/env、http URL/请求头/OAuth 各归各、env 双镜像，全绿 |
| A46 | 拾贝变身 MCP 服务端（C-037） | ✓ 六断言：initialize/tools/list 五工具/真笔记读回/真模型 chat/通知 202/stdio 桥，全绿 |
| A47 | 输入框原子胶囊（C-038） | ✓ 十断言：mention/quote 胶囊序列化还原、一次 delete 整颗消失、@补全换胶囊、BR→\n，全绿 |
| A48 | ACP 客户端派活 agent（C-039） | ✓ 四断言：真模型一轮三派——ACP 全链路回声/超时杀进程/exec 桥，扫描器认出 codex，全绿 |
| A49 | @自动成颗（C-040） | ✓ 三断言：打字流成颗/序列化还原/幽灵路径不乱变，全绿 |
| A50 | 选区 tag=文件名:行:字（C-040） | ✓ 五断言：标签格式/quote 原子/序列化/无定位回退/命令在册，全绿 |
| A51 | 管理器拆分+沙箱折叠（C-041） | ✓ 十一断言：双入口单区/tab 导航/折叠开合往返，全绿 |
| A52 | 沙箱令牌翻案（C-042） | ✓ 无令牌直连 200、令牌模式守门 401/200、设置页令牌字段消失，全绿 |
| A53 | 沙箱回收实测（C-043） | ✓ 短 TTL 建会话→闲置→GC 收走→404 已回收，全绿 |
| A54 | note_data 数据面（C-044） | ✓ 真笔记 frontmatter+表格抽取全对位，全绿 |
| A46b | lint 警告清零（C-046） | ✓ 五断言：自研 SSE 传输全链路/26 项声明式设置/Range 粘贴；eslint 0 problems，全绿 |
| A49 | Cursor 对齐双件（C-047/048） | ✓ 四断言：Mod+Shift+L 快捷键/真模型幽灵建议/Tab 采纳进正文，全绿 |

## 密钥存储（变更记录 C-013）

敏感四项（模型 API Key、页面访问令牌、MCP server 配置、沙箱密钥）存 **`~/.config/shibei/secrets.json`**（目录 0700、文件 0600，仅本机）——不放 vault 的 `data.json`，因为 iCloud 同步的 vault 会把密钥一起带上云。首次加载自动从旧 `data.json` 搬家并清零。推荐把 provider 指向本机 magpie 网关（`http://127.0.0.1:3425/v1`，key 填 magpie 的网关 key），真实模型密钥只存在 magpie 一家。

## ACP 编辑器接入（变更记录 C-012）

设置页开`ACP 编辑器接入`后，Zed 等支持 Agent Client Protocol 的编辑器可以直接跟拾贝核心对话：设置页会给出可粘贴的 `agent_servers` 配置片段（node 跑插件目录里的 `acp/shibei-acp.cjs`，环境变量带本机地址和访问令牌）。桥进程走 stdio JSON-RPC，把 prompt 转成 `/api/run` 的 SSE 事件流回推（回答、阶段、工具调用都映射到 ACP 标准 update）。安全：只绑 127.0.0.1+令牌；ACP 侧只读——写回确认永远留在 Obsidian 里。

## 逐块回退（变更记录 C-011）

`拾贝：回滚当前笔记（快照还原）`不再全有或全无：弹窗把现文件与最近快照的差异切成一块块改动（行号定位，两侧内容对照），**每块一个勾选框**——要还原哪块勾哪块，没勾的保持原样；全勾就是整份回滚。安全规矩：应用前重算 diff，笔记在预览后被改过会直接拒绝（防误覆盖），动手前先给当前状态自动存一份快照，走编辑器 API 保留 Ctrl+Z。

## 自动语义检索（变更记录 C-009 → C-010）

开着时（默认开）每次提问走 **agent-wiki 目录导航**：插件为全库自动生成目录页（每篇一行：路径+首行摘要），把目录交给模型当导航员挑页（≥60 分、≤8 篇），选中页面**整页**读入上下文；大库（目录 >2 万字）先 BM25 剪枝再导航。零 embedding、零向量库、零外部依赖。回复下方 `🔎 自动检索` 行列出注入了哪些（透明可查，绝不静默）。检索失败自动跳过本轮注入，不影响对话。手动 @笔记 照旧优先。

## 内置笔记工具（变更记录 C-026）

模型不再只吃预装上下文——可以自己翻 vault：`read_note`（按路径读全文）、`search_notes`（全库关键词搜索到行号片段）、`list_folder`（列目录）。**只读零写盘**，写入照旧走写回计划卡确认；设置页「技能与检索」有开关（默认开），命中 Skill 时须声明 `read` 权限才放行。每次调用在回答轮里留下**工具活动行**（`✓ read_note 路径 · 结果首行`），干了什么透明可查——这是「往 WorkBuddy 方向靠拢」的第一步（模型自主读/搜 + 动作可见）。交互收尾：打字机光标只在流式生成中出现，完成/出错/历史回放即消失。

## 结构化条目（变更记录 C-008）

命令面板`拾贝：新建结构化条目`——选模板（任务/会议/资料卡）→ 用选中文本或整篇当前笔记当来源 → 模型提取字段与分节 → 弹窗里可改再落盘到条目根目录（设置可调，默认 `条目/`）下对应子文件夹。`拾贝：条目清单`支持 `status:进行中` 式字段过滤，回车打开笔记。字段全部走 frontmatter（`shibei-entry` 标记），不建任何额外数据库，Dataview 也能直接吃。

## 沙箱（变更记录 C-007）

技能工具执行的隔离层，走 `SandboxPort` 端口，四后端（设置页可切）：
- **microsandbox（默认）**：真微 VM（macOS Apple Silicon / libkrun，无需管理员），命令、文件、CPU/内存/磁盘限额、超时、取消、断网全部 VM 强制。首次使用自动装 msb 运行时（`~/.microsandbox`）并按设置镜像拉 OCI 镜像（默认 `python:3.12-slim`）。
- **域名白名单**：deny 默认 + 域名规则 + host 侧预解析 CIDR /32（msb 有"DNS 回答地址守卫"，缺 CIDR 会被 NXDOMAIN）+ 网关 DNS 规则。**已知限制**：透明代理 fake-ip 环境（Clash 198.18 段）下出网最后一跳会被代理重置——策略与 DNS 层均正确执行，普通网络环境无此问题。
- **直跑**：无隔离，仅开发调试；auto 模式加载失败自动回退并弹提示。
- **远程（C-020）**：把执行挪到别的机器——`sandboxd`（NAS/第二台 Mac/云主机跑的计算端）经局域网直连，或经 Cloudflare Worker 网关（Workers 是 V8 isolate 跑不了 microVM，网关只做鉴权+密钥引用名白名单，计算落在某个 sandboxd）。同一套调用代码零改动切换，`npm run parity` 保证两端行为一致。详见 [docs/features/remote-sandbox.md](docs/features/remote-sandbox.md)。
- **云扩展（C-021）**：vault 里 `拾贝云扩展/<名字>/` 一个模板文件 + 命令面板创建/部署，内置技能带 AI 写 Cloudflare Worker 代码（形态学自 Notion Workers）；部署平台可插拔——Cloudflare 或自建宿主（随仓零依赖 `host/worker-host.mjs`，NAS 即起）；密钥永不进代码。详见 [docs/features/cloud-ext.md](docs/features/cloud-ext.md)。

## 优先级（规范 §2.4：高优先级未完成不开工低优先级）

- **P0（本工程当前范围）**：三层与端口契约、侧栏多轮对话、手动上下文、选中改写、Skill 加载、三种写回+快照回滚、模型三字段配置、沙箱端口类型与直跑实现
- **P1（已完成，见 C-007）**：microsandbox 接入并成默认后端
- **P2**：结构化条目 ✓（C-008）、自动语义检索 ✓（C-009→C-010 agent-wiki 目录导航，embedding 已废弃）、逐块回退 ✓（C-011）、ACP 协议 ✓（C-012）、密钥外置 ~/.config ✓（C-013）、沙箱远程后端 sandboxd + CF Worker 网关 ✓（C-020，规范 §11.6 收官）、内置 vault 只读工具+工具活动行 ✓（C-026，WorkBuddy 方向：模型主动读/搜笔记，后续可扩 create/edit 受控写入）、MCP 客户端全能化 ✓（C-028：stdio/http/sse 三传输+OAuth+资源工具化）、assistant-ui 式交互还原 ✓（C-029：Obsidian 原生）、@补全+右键入框+纯图标 ✓（C-032）、技能/MCP 管理器 ✓（C-033，VS Code 式）；worker 系列挂「开发中」后置。远程访问定走路由器 Tailscale 组网；"云端长任务后端"（Workers VPC 回源场景）按需另行立项，技能市场经用户定向**不做**（第三方分发走仓内 skill-pack/ 目录）（"独立页面"已落地见 C-003/C-004；"MCP"已落地见 C-005）

## 模型接入（变更记录 C-001，见 docs/CHANGES.md）

provider 层委托 **Vercel AI SDK**（`ai` + `@ai-sdk/openai-compatible`）：各家流式格式与 tool call 差异由官方 SDK 承担，按供应商模型类型自行扩展新 `@ai-sdk/*` 包即可，`ModelPort` 契约与 core 不受影响。代价是 bundle 约 1.5MB（已记录的"建议"级偏离）。`listModels` 仍由本层直接 GET /models。

已知风险：http 层用标准 fetch 以满足真取消（A8），个别不支持 CORS 的服务商会被拦截，将来按 §10 流程加 requestUrl 非流式兜底。

## 安全边界（规范 §4.3）

- API key 存本机 `~/.config/shibei/secrets.json`（0600，不进 iCloud vault，见 C-013），设置页明示，不代转、无账号体系
- 日志/弹窗/发往模型的上下文不含 key（发请求前脱敏检查）
- 写回限 vault 内 .md，路径规范化拒绝 `..` 穿越
- 写回全走 editor API 保撤销；快照失败即中止写回
- Skill 声明范围外操作在计划生成阶段拒绝
