# design.md — 拾贝常驻 agent 面板（ACP 深化）

> 状态：草稿（待用户拍板后动工）
> 来源：聊天拍板（2026-12-16）+ docs/competitive-landscape.md（2026-12-15 生态调研）
> 产品定位（用户拍板）：免费开源做着玩、能力越多越好、根据用户 Discussions 自进化

## 目标

- 把 coding agent 从「派活收结果」（C-039 run_agent）升级为**常驻会话**：侧栏里与
  agent 多轮持续对话，工具调用/计划流式可见，写回走计划卡审批，会话可续、可回退。
- 可验证口径：至少 1 个 agent 后端跑通「多轮对话→工具流可见→审批写回→断开重连续会话」
  全链路（CDP 断言 + 截图目验）。

## 非目标（同样重要）

- **不自研 agent loop**——外挂本地 CLI agent（生态主流，见调研 §4.1），拾贝只做
  上下文注入、审批 UI、diff 渲染、会话持久化。
- 不做 IM/多 agent 路由、不做托管付费（免费开源定位）。
- UI 不引 React（Obsidian 原生还原，UI 规格红线）。
- 技能市场/远程技能源订阅（已否决，不翻）。

## 背景与来源

- 竞品验证：Claudian 一年 16.2k★（Claude Agent SDK 常驻面板）、Agent Client 344K
  下载（ACP）——「常驻 agent 面板」是 2026 生态最猛赛道（调研 §1/§3.3）。
- 自家地基：C-039 已有 exec 一次性桥（args {task} 占位）+ `acp/shibei-acp.cjs`
  stdio JSON-RPC 帧经验（Content-Length 帧、initialize→session/new→session/prompt、
  update 通知双形态兼容、反向请求一律回放行）。
- 已知坑：**codex 0.166 全系无 acp 子命令**——常驻引擎选型是本设计第一开放问题。

## 架构

- `src/core/agent-session.ts`：常驻会话状态机（connect→session→消息/工具事件→
  suspend/resume），与聊天会话同仓不同表（agent-sessions.json），轮次/用量记账。
- `src/adapters/agent-backends/`：后端判别联合 `{kind:'acp'|'exec-resume'|'native'}`——
  acp 走 ACP 帧协议；exec-resume 用 agent 自身会话续接（codex exec resume / omp 待验证）；
  每后端一个目录（Claudian 同款适配层模式），统一 `send/cancel/interrupt/onEvent` 契约。
- `src/ui/agent-panel/`：会话条加「agent」切换（或独立视图，开放问题）；消息流复用
  聊天渲染（工具活动行在上、引用块+折叠）；**diff 审批复用计划卡**（确认/逐块回滚/快照
  ——这是拾贝独门，别丢）。
- 进程纪律：spawn 绝对路径 + env.PATH 前置（GUI 干净 PATH 坑）；dispose 必杀进程
  （disable 后 pgrep 0 残残留断言）。

决策记录：
- 「用户拍板 2026-12-16：免费开源做着玩、能力越多越好、按 Discussions 自进化——
  能力积木照调研清单一个个来，用户点单插队。」

## 数据与集成

- 会话真源：vault 插件目录 `agent-sessions.json`（新）+ `sessions.json`（C-019 现有）；
  agent 自身会话归档（JSONL）只读解析做历史恢复（Claudian jsonlTail 模式，可选）。
- agent CLI：本机 codex / omp / claude——鉴权归 agent 自身，拾贝不持密钥。
- 写回真源：vault 文件（计划卡审批后落地），快照目录照旧。

## 验收定义（DoD）

- [ ] CDP：常驻会话 ≥3 轮上下文连续（模型逐字复述前文锚点，真模型接地）
- [ ] CDP：工具调用事件流式进面板（工具行渲染断言，含运行态→完成态）
- [ ] CDP：写回走计划卡——审批后文件落地 + 快照可回滚
- [ ] CDP：断开重连/插件 reload 后会话可续（resume 断言）
- [ ] dispose 清进程（pgrep 0 残留）
- [ ] 记账：CHANGES C-NNN + README + ACCEPTANCE A-行 + lint 0 problems + 发版

## 开放问题（拍板后挂 Discussions）

1. **常驻引擎首选**：✅ 已定案（2026-12-16 实测）：**omp `--mode rpc-ui`**——NDJSON 协议、prompt_result 终帧、
   extension_ui_request 审批帧、--session-id 跨进程续接全齐；codex exec resume 留作第二后端接口。
   审批策略定案：always-ask + tools.approval 白名单（详见 C-055）。
2. 面板形态：✅ 已按「侧栏双 Tab（聊天｜Agent）」落地（CSS 类切换零手术嵌入）。
3. 与 UI 重构（用户已排队）合并做还是先功能后重构？——✅ 本功能已按现行 UI 规格做完，UI 重构统一收口。

## 变更记录

- 2026-12-16 初稿（来源：聊天拍板「免费开源做着玩、能力越多越好、按 Discussions 自进化」
  + docs/competitive-landscape.md）
- 2026-12-16 实施完成（C-055，A58 五连绿）：引擎/审批/形态三问全部实测定案，v0.30.0 发布。
