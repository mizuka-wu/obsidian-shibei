# Obsidian AI 插件生态调研（2026-12-15）

> 竞品侦察档案：回答「别人能做啥、咋实现的」，并给出拾贝升级候选。
> 方法：GitHub 源码实读（README + 关键源文件）、星数/推送时间 2026-12-15 实测、
> 第三方目录快照（Tapbookapps 11-24 / vaultpicks 08-25 / AwesomeDog 12-01 / locul.ai 12-04）。
> 下载量/星数跨快照会漂移；未逐文件核实的条目在末尾置信度注记中标注。

## 0. 全景一句话

社区 AI 插件超 **1,100 个**（累计约 1,400 万下载）。2026 年主线是
**「从聊天框到托管 agent 运行时」**——插件不再自研对话循环，而是 spawn 本地 CLI
agent（Claude Code / Codex / OpenCode / Gemini CLI），自己专注 vault 上下文注入、
diff/权限审批、会话持久化。接口三足鼎立：**ACP**（Agent Client Protocol，正成事实
标准）、**Claude Agent SDK**、**Copilot SDK**。

---

## 1. 对话助手 / agent 工作区类

### Claudian（YishenTu/claudian）★16,286 —— 2026 星数第一
- **能做啥**：把本地 coding agent（Claude Code、Codex、Grok Build、Antigravity、
  OpenCode、Pi、DeepSeek Harness…）嵌进 vault 当协作者：聊天/计划卡（PlanStrip）、
  diff 预览、工具调用块、内联编辑、agent 技能、项目、多会话、历史回放、回退（rewind）。
- **咋实现**：教科书级 provider 适配层 `src/providers/`（每 agent 一个子目录）；
  `src/core/` 抽象核心（ProviderRegistry、permissionModes、模型路由、
  RewindableExecutionSession 可回退执行会话、PendingInteractionLedger 待审批台账）；
  `acp/` 16 文件做 ACP 共享机制；`utils/jsonlTail` 解析各 agent 原生 JSONL 会话做历史恢复；
  手写 MCP server 把 Obsidian 会话工具喂给 agent（注释明说不引 SDK 控体积）。

### Copilot for Obsidian（logancyang/obsidian-copilot）★8,122 —— 老牌，已 agent 化
- **能做啥**（V4）：多会话、@ 引用（@vault/@websearch 工具式触发）、agent 工具调用、
  vault RAG（localSearch）、web 搜索、draft card 写回、MCP/连接器（OAuth+stdio）、
  自定义 agent（多 agent 互 @）、技能系统、projects；Copilot Plus 托管 agent
  （OpenCode/Claude Code/Codex 三后端）。累计 390 万下载。
- **咋实现**：monorepo（apps/obsidian + packages/）。Provider 抽象 =
  `chatModelManager.ts` 单例 + CHAT_PROVIDER_CONSTRUCTORS 映射表包 LangChain
  BaseChatModel + `bindTools()` 原生 tool_calls；agent loop 三种策略
  （`chainRunner/` 自带 README）：无工具 / 先 planToolCalls 后拼 prompt /
  LangChain 原生 ReAct while 循环；`editTargets.ts` 路径沙箱（vault 相对路径归一、
  拒绝绝对路径与点前缀段）；会话 YAML/文件落盘 + TurnTracker/UsageTracker 记账。
- **趋势注记**：master 已把向量库（Orama）整个移除，检索改调外部本地服务 Miyo；
  分支名显示官方在收紧自带 embedding 路线——**插件专注 agent 编排，RAG 外包**。

### Glossa（yiiwang118/obsidian-glossa）★17 —— 实现密度最高的小个子
- **能做啥**：多 provider 聊天、@ 引用文件/PDF、本地 embedding 语义检索、agent 模式
  Plan（只读）/Act（可写）两档、逐操作审批+审计、apply_patch 多文件 diff、后台多聊天、
  从用户纠错中学习生成技能、科研工具（找论文/受控下载）。
- **咋实现**：`agent/loop.ts`（62KB）工具注册表带 isReadOnly/isConcurrencySafe 元数据
  + validateToolInput + 步数/预算限制 + 连续失败熔断 + 同文件编辑合批 + 大结果落盘
  防爆上下文 + 上下文压力裁剪；`approval.ts` 行级 diff 勾选应用（applySelectedDiff）、
  「Always allow」持久化为 PermissionRule；`utils/safe_write.ts` 原子写
  （tmp→rename+.bak，注释写明为何不能直接 adapter.write）；provider 抽象只有两个实现
  （CustomApiProvider | LocalCliProvider）。

### Sidekick（vieiraae/obsidian-sidekick）★54 —— 与拾贝形态最像
- **能做啥**：聊天+agent 工具+技能+MCP+提示词模板+**定时触发器**+ghost-text 补全+
  AI 编辑器改写+Telegram 外联；provider 含 GitHub Copilot（内置）/OpenAI/Anthropic/
  Ollama/任意 OpenAI 兼容。
- **咋实现**：agent loop 整体外包 `@github/copilot-sdk`（进程管理+审批 Modal 桥接+
  MCPServerConfig 透传）；触发器=自写 5 段 cron 解析器 + 文件 glob 触发（60s 轮询、
  minuteKey 去重、5s 冷却）；vault 原生配置目录 `sidekick/{agents,skills,triggers,tools}`
  （*.agent.md frontmatter 定 model/tools/skills），可 symlink 进 VS Code 共享。

### 其余速记
- **Khoj**（khoj-ai/khoj）★38,443：智能全在自托管 Python 服务端，Obsidian 只是薄客户端
  （分批上传 vault、流式 MessageChunk 渲染、EditBlock 应用）。
- **VaultChat**（kpulik）：executor 文件头明言「只执行 read 层工具，写操作收集成待审
  plan 由 PlanExecutor 落地——模型响应永远拿不到内联写路径」；**歧义替换拒绝**
  （同文本多匹配不写、反问）。
- **Agent Client**（RAIT-09）★2,506：ACP 路线代表，spawn 本地 agent CLI（stdio 三管道），
  MCP/技能/斜杠命令全沿用 agent 自身配置，插件零配置。
- **obsidian-yolo**（Lapis0x0）★1,412：agent-native 全家桶（子代理、模块热更新、
  本地向量库、138 文件功能包体系），复杂度最高一档。
- **AI Assistant**（qgrail）★374：极简单文件式（openai SDK dangerouslyAllowBrowser），
  代表「无工具无 RAG」的底座形态。
- 一代 **Vault Chat**（exoascension，停更）：早期 RAG 标准做法——ada-002 批量嵌入
  + JSON 向量库 + 余弦近邻，存 `.obsidian/plugins/vault-chat/vault-chat.json`，
  MD5 判增量。

---

## 2. 检索 / 补全 / 编辑器集成类

### Smart Connections（brianpetro）★5,607 —— 本地 embedding 孤峰
- **能做啥**：写作时显示相关笔记/相关块（excerpt 粒度）、graph+list 双视图、
  行内 block connections、动态代码块、Bases 集成、Smart Chat；零配置本地模型。
- **咋实现**：核心拆 monorepo `jsbrains`。embedding = transformers.js（ONNX/WASM），
  默认 TaylorAI/bge-micro-v2（~25MB 内置分发），DEVICE_CONFIGS 自动降级链
  WebGPU fp16→q8/q4→WASM；模型跑 Web Worker 防卡 UI。**存储=vault 内 `.smart-env`
  目录的 AJSON**（append-only JSON log，定期压缩重写），向量按 model_key 存进 item，
  `last_embed.hash` 内容哈希判增量。分块=标题/段落/列表项块级（file+block 双粒度）。
  检索=全库 cos_sim 暴力近邻。编辑器集成=CM6 StateEffect+ViewPlugin 把 connections
  footer 插进 `.cm-contentContainer` 下方。

### Text Generator（nhaouari）★1,999 —— 模板生成老牌
- **能做啥**：Handlebars+JS 沙箱模板、模板市场、rjsf 表单、流式、多 provider（LangChain）、
  内容提取器（网页/YouTube/PDF/RSS）、auto-suggest 幽灵文本+列表建议、token 计数。
- **咋实现**：ghost text = `Prec.highest(keymap)` 抢 Tab/Enter/方向键 + 触发字符监听
  debounce + **`Prec.lowest` ViewPlugin**（刻意最低优先级防状态循环）用
  `Decoration.widget({widget, side:1})` 渲染半透明文本。**「检索」不向量化**——直接读
  Obsidian 内置搜索面板结果（`getLeavesOfType("search")` 的内部 DOM Map）+ 当前笔记
  出链做上下文源。

### Copilot Auto Completion（j0rd1smit）★218 —— ghost text 参考实现
- **能做啥**：VS Code Copilot 式幽灵续写，上下文感知（标题/列表/代码块/公式）、
  few-shot 按场景切换、状态机省 API（Idle→Queued→Predicting→Suggesting→Disabled）。
- **咋实现**：与 Text Generator 独立收敛出同一范式：StateField 存建议 +
  Prec.lowest ViewPlugin 在 `selection.main.head` 渲染 Decoration.widget(side:1) +
  Prec.highest 抢键；post-processor 去重叠/去 ``` 指示符。

### Completr（tth05）★399 —— 零 AI 纯词补全
- **能做啥**：vault 词汇学习、模糊匹配（mkd→markdown）、LaTeX 全 MathJax、snippet、
  frontmatter/callout 补全、幽灵文本（Tab 插入）。
- **咋实现**：词索引=排序字符串数组+二分 lowerBound 前缀匹配，`key+\u0000+原词`
  使前缀即 entry 前缀；ghost text 用 `getComputedStyle` 复制前文字体属性防跳变；
  「诚实性」约束：严格保留已输入文本、只在词尾显示、不得含换行。有 CDP e2e 测试。

### Local GPT（pfrankov）★681
- **能做啥**：离线优先操作面板、自定义 Action、RAG 上下文增强。
- **咋实现**：**不做全库索引**——沿 wiki-link 正反向图遍历（MAX_DEPTH=10）收集文档集，
  embedding 检索外包给 AI Providers SDK（推荐 Ollama nomic-embed-text/bge-m3）。

---

## 3. 生态类

### 3.1 MCP —— vault 暴露为 server（十余个插件，内卷到写入安全）
- **MCP Server**（Leonezz）：插件内起 Streamable HTTP（:27123/mcp）+ Bearer + 路径/标签黑名单。
- **Semantic Notes Vault MCP**：server 即插件本体，设置页直接产出 `.mcpb` 拖进 Claude Desktop。
- **MCP Connector**（istefox）：每 vault 内嵌 server + 共享 broker（:27200）跨 vault 路由、
  双 MCP 协议版本兼容、自适应工具加载、per-client token。
- **Native MCP**：外科手术式写入——str_replace/apply_patch、**expected_*_hash 前置条件防并发覆盖**、
  mdast AST 解析、bulk.apply 多文件原子提交+回滚、JSONL 审计日志。
- **Vault MCP Connector**：写操作走 **propose_vault_write 提案队列**，Obsidian 侧审查后落地。
- **Agent MCP**：WebSocket IDE server（写 `~/.claude/ide/` 锁文件让 Claude Code 自动发现）。

### 3.2 MCP —— 插件内嵌 client（调外部工具）
- Note Agent / Lumina / Niplex：自研轻量 JSON-RPC（stdio+Streamable HTTP 双传输）、
  每 server 三级权限（read 免确认 / write 按 Ask/Accept/Auto）、凭据入 SecretStorage。
- Sidekick：mcp.json 映射给 Copilot SDK；Pivi：/ 命令目录同时搜命令/技能/工具/MCP server。

### 3.3 多 agent / 编排
- **Claudian**：Claude Agent SDK 跑 loop + 子 agent 卡片 + 会话分支/回退。
- **Agent Client**：ACP 协议 + spawn agent CLI，@ 引用注入 vault 上下文。
- **Sidekick AI**（anwar3606）：`delegate_to_agent`、`spawn_parallel_agents` 并行子 agent。
- **Command Center**：Orchestrator→Worker→Observation→Correction ReAct 循环，worker 并行派发。
- **Agent Fleet**：IM（Slack/Telegram/Discord）内 `@agent-name` 路由多 agent——vault 变调度台。
- **Codian**：6 个本地 CLI provider，保留各 agent 原生鉴权/会话/权限边界，fork/rewind/replay。

### 3.4 自动化触发器（统一模式：轮询+nextRunAt，插件只活在应用运行时）
- **AI Scheduler**（racstan）：cron/interval/文件变更/**日历事件前 N 分钟**触发；
  **任务链**（`{{previous_result}}` 串联 + createsChainLoop 防环）；睡眠错过合并补跑；
  **仅本设备运行**防多端重复；duck-typed 借用 Claudian/Copilot 插件的执行器（自身不持 key）。
- **Gemini Scribe**：frontmatter schedule + headless agent 执行；生命周期 hooks
  （create/modify/delete/rename、agent-turn-ended 如自动 git 提交）。
- Sidekick Triggers / Skill and Harness Manager Schedules / Curtis / Chatobby Events /
  Any AI CLI Automations：同族。

### 3.5 技能 / 命令市场（已标准化到 SKILL.md + Agent Skills 规范）
- **Obsidian Skills**（obsidianmd/obsidian-skills）★58,900 —— **官方下场**：把 Obsidian
  变成各 agent 的官方连接器/技能包（obsidian-markdown/bases/json-canvas/headless…），
  进 Claude/ChatGPT/Cursor 目录。生态最大变量。
- **Obsidian Skills Manager** / **Agentfiles**（17+ agent 目录）/ **AI Skills Manager**：
  原地索引各 agent 真实目录（~/.claude/skills、~/.codex/prompts…）不搬移文件，
  skills.sh/SkillsMP 市场安装（commit SHA 锁定、防路径穿越）、obsidian:// 深链安装。

### 3.6 语音输入（两条路线：云端 API vs 本地 whisper.cpp）
- Speech Kit：本地实时听写（唯一真 live dictation）；Voice to Text：push-to-talk；
  Take Note / Recording Minutes：会议转写→说话人分离→结构化行动项；
  ReWrite：插件托管 whisper.cpp + Ollama 全本地。

### 3.7 2026 新晋/爆火
Claudian（16.2k★ 年度黑马）、Agent Client（344K 下载）、AI Scheduler（自动化赛道）、
NanoBanana PRO（笔记→信息图海报，120 天 19.9K）、Chinese Market（插件检索+AI 语义搜索，
120 天 65.2K）、Perplexed（带引用研究内容）；格局注记：Smart Composer 停止活跃维护
（社区 fork 接棒）、Copilot 被 agent 化。

---

## 4. 跨类共性模式（可抄的实现干货）

1. **Agent loop 双轨**：自研（LangChain bindTools / tools 注册表+预算限制）vs
   外挂 CLI agent（ACP / Claude Agent SDK / Copilot SDK）——后者成主流。
2. **Ghost text 范式**：StateField 存建议 + Prec.lowest ViewPlugin 渲染
   `Decoration.widget(side:1)` + Prec.highest(keymap) 抢键；最低优先级渲染是防状态循环关键。
3. **写回安全组合拳**：行级 diff 勾选、歧义替换拒绝、路径沙箱（拒绝对路径/点前缀）、
   tmp+rename 原子写+.bak、checkpoint 回滚、双确认删除、「总是允许」持久化+审计日志。
4. **读写分级**：read-only 工具直接跑，写操作必进待审 plan 由独立执行器落地。
5. **触发器**：轮询+nextRunAt、漏跑合并补跑、事件冷却防抖、任务链防环、每设备只跑一次。
6. **MCP**：双向标配；写入安全是新内卷点（哈希前置条件/写提案/审计）；有人手写 JSON-RPC 控体积。
7. **RAG 分裂**：重路线（本地 embedding+AJSON/向量库）只有一两家真做；轻路线（链接图遍历、
   偷用内置搜索、外包服务）更多——**「向量库是否必要」在竞品中本身有分歧**。
8. **Provider 抽象**：LangChain 构造器映射表 或 自建 registry（API|CLI 两类实现），
   Ollama/LM Studio 兜底，能力门控（reasoning 参数切换、PDF 支持声明）。
9. **会话管理**：多会话+每会话一文件持久化（JSON/JSONL/YAML）、历史回放、用量记账。
10. **上下文纪律**：token 预算、大结果落盘、压力裁剪、读取上限（read_folder 12k token）。

---

## 5. 对拾贝的启示与升级候选

**已持平** ✓：MCP 双向、定时触发、技能系统、/ 菜单、写回审批（计划卡+快照+逐块回滚）、
幽灵补全、多会话、ACP 派活（C-039）、agent-wiki 轻路线检索。

**候选清单（按趋势强度×拾贝契合度排序）**：

| # | 候选 | 打什么 | 证据 |
|---|---|---|---|
| A | **常驻 agent 面板**（ACP 深化） | Claude Code/Codex 常驻侧栏对话、diff 实时审、会话分支/回退——C-039 的下一形态 | Claudian 一年 16.2k★，趋势最猛 |
| B | **UI 全面重构 + design.md** | 用户已排的计划；新功能的 UI 地基 | 与 A 可合并立项 |
| C | **MCP 写入安全三件套** | 哈希前置条件防并发覆盖、写提案队列、审计日志 | Native MCP / Vault MCP Connector 的内卷点 |
| D | **触发器任务链 + 日历触发** | `{{previous_result}}` 串联+防环、事件前 N 分钟 | AI Scheduler 的差异化面 |
| E | 技能跨工具互通 | 原地索引 ~/.claude/skills 等目录，symlink 共享 VS Code | Agentfiles 模式；与已否决的「技能市场」不同 |
| F | 子 agent 并行 | spawn_parallel_agents 式任务拆分 | Pivi/Sidekick AI |

**独门优势别丢**：计划卡逐块回滚+快照（竞品多是整文件 checkpoint）、
@ 原子胶囊（文件名:行:字）、agent-wiki 目录导航、沙箱跑代码。

---

## 附：置信度注记

- 星数/推送为 2026-12-15 GitHub 实测；下载量来自第三方目录快照（日期不同会漂移）。
- 源码实读确认：Copilot（chainRunner/chatModelManager/editTargets）、Glossa（loop.ts/
  approval.ts/safe_write.ts）、Sidekick（copilot.ts/triggerScheduler.ts）、Text Generator
  （inlineSuggest.ts/embeddings.ts）、Smart Connections（jsbrains 适配器/AJSON）、
  Completr、Local GPT、VaultChat、AI Scheduler、Note Agent、MCP Connector 类。
- 目录树+README 级（未逐文件）：Claudian、Agent Client、obsidian-yolo、Khoj 服务端。
- Copilot「agent 化」定位部分来自社区目录描述；Tessl 技能注册表无公开 REST（仅 CLI）。
