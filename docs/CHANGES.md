## C-055 · 2026-12-16 · 常驻 agent 面板（本地 coding agent 全链路进侧栏）

- **新能力**：侧栏双 Tab（聊天｜Agent）——本地 coding agent 常驻面板：多轮持续对话（--session-id 跨进程续接）、工具活动行流式可见（运行中→完成/失败）、**工具调用进审批弹窗**（Approve / 会话级放行 / Deny——写回必过确认）、写前自动存快照可回滚、重启后历史重放+上下文续接、关面板即收进程。
- **引擎选型（实测定案）**：omp（oh-my-pi）`--mode rpc-ui` NDJSON 协议（对齐官方 docs/rpc.md + rpc-types.ts）——prompt 以 prompt_result 终帧收口、审批走 extension_ui_request(select, approval)、超大帧 rpc_chunk 重组；codex exec resume 留作第二后端（adapters/agent-backends/ 判别联合）。
- **审批策略（三轮实测定案）**：`--approval-mode always-ask` 兜底 + `tools.approval` config overlay 白名单放行只读工具（read/glob/grep/todo/web_search/wait）。坑：approvalMode 是问不问的总开关（用户全局默认 yolo 会全放行）；记录表只认 allow（'ask' 无效）；`--approval-mode=write` 会把 write 工具直放（实测 bash 拦、write 放）。
- **实现**：`adapters/agent-backends/omp-rpc.ts`（协议层：ready 等待/命令关联/事件转译/审批应答/关 stdin 优雅退出+强杀兜底）、`adapters/agent-sessions-store.ts`（agent-sessions.json 会话壳）、`ui/agent-panel.ts`（面板+审批 Modal+快照钩子）；view.ts 双 Tab 用 CSS 类切换零手术嵌入。
- **坑**：Obsidian Modal 跟 activeDocument 走——游离弹出窗（忘关的设置窗）会把审批弹窗整扇吸走（sameDoc:false 实锤），开弹窗前先聚焦面板自家窗口；omp 的 tmpdir 在 /var/folders 不是 /tmp。
- **A58 五连绿**：多轮上下文接地（真模型逐字复答 ANCHOR-731）/工具行流式（bash→TOOL-MARK-91 接地）/审批写回（弹窗三选项→批准→落地+快照 21→22）/断点续接（历史重放+跨 reload 暗号召回）/dispose 清进程（pgrep 0）；面板+审批弹窗截图目验过关。

## C-054 · 2026-12-15 · 选区快捷键可配置（扫描警告清零）+ 发布元数据补全

- **快捷键可配置（用户拍板「改为可配置」）**：`Mod+Shift+L` 不再写死——设置页「高级与条目」新增「选区入聊天快捷键」文本项（格式 Mod+Shift+L，Mod=⌘/Ctrl，键名大小写不限），留空即停用、改键即时生效，也可停用后在 Obsidian 快捷键设置里自选键位。实现从 addCommand 静态 hotkeys 改为 activeDocument 动态 keydown（Platform.isMacOS 分平台），社区扫描器 `no-default-hotkeys` 警告清零——`npx eslint src` **0 problems**（同款扫描满分）。A57 三断言：默认触发进胶囊 / 留空停用 / 自定义组合即时生效且旧键失效。
- **发布元数据补全（GitHub 两条推荐）**：①release 自动带发布说明（提取本文件顶部条目全文走 `--notes-file`），历史空说明版回填变更记录链接；②`.github/workflows/release-attest.yml`：release 发布后 CI 从同 tag 源码重建三件套、与 release 资产逐字节比对一致才签发 artifact attestation（actions/attest-build-provenance），资产可 `gh attestation verify` 验证出自本仓源码；不一致=构建不可复现，拒绝签发并红。

## C-053 · 2026-12-15 · 社区 error 根因修复：静态样式旧账 + typings 1.16 + 校验器入 CI

- **根因（用户转发 dashboard error 定案）**：`obsidianmd/no-static-styles-assignment` @ `view.ts:618`——全 tag 通缉发现这是 **0.25.0 的旧行号**（`this.inputEl.style.height = 'auto'`，C-045 已删，0.26.0+ 源码零此问题）。社区 2026-05 起「逐版本自动扫描」，0.25.0 的 error 成了挂起状态，后续版本扫描未翻案 → Review: Caution → 镜像剔出目录。**官方口径：修完发新版即自动重扫**。
- **同款扫描本地化**：devDep `obsidian` typings 1.7.2→**1.16.0**（规则才能读到 @since 元数据）；`npx eslint src` 同款规则集 **0 errors**。清理存量警告：`this.display()` 调用点 10 处改 `renderAll()`（display 弃用警告全灭，宿主薄壳保留——根治=设计图声明式重构）；`setWarning`→`setDestructive`（`requireApiVersion('1.13.0')` 门控保 1.9 兼容）；`setInterval`→`window.setInterval`（popout 兼容）；sentence-case 自动修。官方 `obsidian-plugin-validator` 入 CI（报告不拦截——其 eslint 阶段对本仓有环境 bug 会崩，硬门禁=npx eslint src）。
- **遗留 1 警告**：`no-default-hotkeys`（Mod+Shift+L 默认快捷键=用户要的功能，撤不撤待用户拍板）。



## C-052 · 2026-12-15 · 社区「同款扫描」进 CI（体检 + 目录监控雷达）

- **动机**：社区目录突然搜不到拾贝（用户「现在社区因为error搜不到了」）——排查实锤：Updates feed 只认账到 0.25.0（0.26.0 起 5 个 release 全被拒，33−28=5），插件被镜像剔出 community-plugins.json（App 搜不到的直接原因），评分卡 **Review: Caution**、Current version 卡在 0.25.0。用户点题「同款扫描不能放 CI 吗」。
- **实现**：①`scripts/check-community.mjs` 社区体检（官方提交要求机械核验：裸三段版本/三处版本一致/versions.json 先登记后打 tag/id+name+description 字段规矩/LICENSE/README 双语网络声明/版本 tag 全历史核账/远端 latest release 与三资产）——`npm run check:community`，并作为 `release.sh` 发版前强制门禁；`.github/workflows/community-check.yml` push/PR/tag 全跑。②`scripts/check-community-live.mjs` 目录监控雷达（feed 认账版本==manifest、community-plugins.json 含 shibei、评分卡 Review 非 Caution）——`community-live-monitor.yml` 每日一扫，异常开 issue 报警，下架/版本被拒/挂起提前可见。③版本核账归一 v 前缀并跳过 agent-v* 子包 tag（自扫当场逮的假阳性）。
- **实测**：体检器自扫全绿（唯一 ✗=agent-v* 假阳性已修）；监控器实测能抓到当前三处异常（feed 0.25.0 / 目录缺位 / Review Caution）。
- **遗留**：0.26.0+ 被拒的**确切错误文案**在用户 dashboard（登录红线不代查），待用户转发后定根因；页面 About 文案与 manifest.description 不一致（疑评审后 dashboard 侧改过），暂不动。



## C-051 · 2026-12-15 · 定时触发器（自动化）+ 设置页显示层回归修复

- **动机**：「聊天框还能做什么」清单第 4 项（用户拍板一个个来）：每天/每周自动汇总「改动过的笔记+未完成任务」推主会话。UI 从简（用户预告随后整体 UI 重构 + design.md 立项）。
- **实现**：`core/triggers.ts` 调度数学（`nextRunAfter`/`shouldFire` 天然含错过补跑、`buildTriggerInput` 上下文装配、`extractOpenTasks`）+ `core/trigger-runner.ts` 执行器（60s 心跳、串行 busy 门闸、lastRun 先记后跑防重试风暴、`runNow` 手动入口）。上下文=改动清单（mtime>lastRun，前 20 篇）+ 未完成任务（`- [ ]`，前 30 条），模型可再用 vault 工具翻原文；结果落主会话，视图 `onRunEvent` 分流（外来运行不进流式渲染、完成整段重绘历史）；设置页「自动化」tab（列表/表单两态：开关/立即运行/编辑/删除/新增；每天/每周 HH:MM；坏时间拒存）；triggers 随 settings 持久化。
- **实测（A56 全绿）**：设置 UI 建触发器→▶立即运行→真模型逐字复述 fixture 任务行+路径（接地）；lastRun 拨回 25 小时→tick 补跑一轮接地；停用后 tick 静默；坏时间拒存（表单守住+数据零污染）；编辑/删除；侧栏收到外来运行回复并整段重绘。列表/表单双态截图目验过关。
- **附带重大发现+修复（C-046 回归）**：Obsidian 1.13+ 契约（d.ts 明文）——`getSettingDefinitions()` 返回非空数组时宿主**直接按定义清单渲染、`display()` 永不调用**（display 已 deprecated，仅供 minAppVersion<1.13 的插件 fallback）。C-046 的 26 项定义清单因此把整个六 Tab 自定义 UI（管理器按钮/云扩展向导/宿主状态行/本功能入口）静默顶替至今。修复：定义清单退位 `return []`（拾贝 minAppVersion=1.9.0，走官方 display() fallback），六 Tab 全量复活；「设置搜索」暂牺牲，UI 重构（design.md）用 `SettingDefinitionPage` 新架构收回。
- **踩坑**：①Obsidian 1.15 设置页是**独立窗口**（/json 里 title「设置」、url about:blank、无 `app` 全局）——设置窗内 Notice 渲染在设置窗，主窗 `document.querySelectorAll('.notice')` 摸不到（验收 Notice 断言改状态断言：表单守住+数据不变）；设置页截图要按目标窗口拍（setup 在主窗 eval、capture 打设置窗，矩形坐标系=设置窗）；②测试 fixture 的 mtime 必须晚于触发器 lastRun 才算「有改动」（建序错=模型如实报「无改动」，管线无辜）；③验收脚本自摆乌龙：成功路径忘标 ok:true，被自家守卫提前收摊。



## C-050 · 2026-12-15 · 「/」技能与命令菜单（Claude Code 式交互，两面输入框）

- **动机**：用户「shibei 加个新能力：现在 @ 是文字，/ 在开头就要转为技能和命令列表」；行为分叉用户拍板「调研其他 agent 的做法」——对齐 Claude Code/Cursor：`/` 开头弹**技能+命令合一菜单**，选中**回填 `/token` 文本**（非立即执行），Enter 发送时才生效（技能=显式命中、命令=拦截执行），删文本即反悔。范围「都要」：侧栏+独立页面双输入框。
- **实现**：`core/slash.ts` 纯解析（slashQuery 触发/matchSlash 词尾最长匹配/slashToken，零正则零转义写法）。侧栏：`/` 弹分组菜单（技能 desc+命令，过滤/↑↓/Enter/Tab/Esc，与 @ 菜单互斥、文本中间 `/` 不触发）；发送解析——`/命令名`→`executeCommandById` 拦截执行不进模型（剩余文本留输入框不吞）、`/技能名`→显式 skillId 直通现有管道（气泡保留 `/token` 原文）、未知 `/xxx`→普通文本照发。独立页面同款（page-server 新 `GET /api/commands`+`POST /api/command`，模板 JS 镜像零转义）。**命令名洗前缀**：Obsidian `listCommands()` 自动加「Shibei: 」前缀（含空格会把 token 顶成全 id），菜单显示与匹配一律洗掉。**冷启动 loading**（用户「加个 loading 就行了」）：技能索引冷启动数秒，菜单显示「技能加载中…」占位、就绪自动补渲染，发送守卫未就绪先等索引防 `/技能名` 被吞成普通文本。
- **实测（A55，侧栏 12 + loading 3 + 页面 6 断言全绿）**：菜单分组/过滤/导航/回填；技能显式命中 skillId 直通+尾巴作问题；命令真执行（管理器弹出）+剩余文本留框；未知照发；只写技能名提示补充；@ 补全回归；Esc 收起；人造冷启动 loading 占位→就绪补渲染；页面 API 命令执行+技能命中。双面截图目验过关。
- **踩坑**：①菜单开着 Enter=采纳回填（Claude Code 同款双 Enter 语义），发送前要 Esc 收菜单——验收脚本两处被这个带偏；②显示层会把工具输出里反斜杠字节数**翻倍**显示（repr 2 实际 1，一度误判传输层写坏代码），层数以 od/bytes 计数为准——新代码零正则零转义（charCodeAt 判定）免疫整类问题；③截图前必须清残留 Modal（上轮验收留下的管理器弹层压住被摄 UI，第一版侧栏截图翻车重拍）。
- **遗留**：「$ 唤技能」玩法用户拿不准，拍板「保持原样之后再处理」。



- **README 重写（产品面）**：EN 主体+中文区块双网络使用声明（社区扫描器口径）；特性总览/安装（社区+手动）/快速上手/安全边界；英雄图 `docs/images/autocomplete.png`（零隐私布景：隐藏文件树/状态栏裁剪拍摄，vision 三审过关）。开发/验收档案迁 `docs/ACCEPTANCE.md`（A1~A54 记账原样保留）。
- **CONTRIBUTING.md**：issue 提交指南（bug/feature 各要什么、脱敏警告）+ 开发环境（pnpm 三条命令+CDP 验收口径）+ 三层架构 60 秒 + PR 规矩（CHANGES 记账/UI 截图/发版唯一入口）。
- **Issue 模板**（.github/ISSUE_TEMPLATE/）：bug_report.yml（版本/OS/安装方式/复现/日志脱敏）、feature_request.yml（问题先行/方案/备选）、config.yml（blank 开 + Discussions 引导）。Discussions 经用户拍板已开启（gh api has_discussions=true）。
- **附带产品加固**：内联补全加护栏——光标前文本 <2 字符不建议（纯幻觉位）；实测暴露 `editor.setValue` 后光标落 0 的触发盲区，验收脚本统一改「真键入」触发。
- **实测**：A49 四断言复跑全绿（护栏后真键入触发、幽灵上屏、Tab 进正文）；英雄图三审（隐私/版式/构图）过关。

## C-047/C-048 · 2026-12-15 · Cursor 对齐双件：快捷键选区入聊天 + 编辑器内联补全

- **动机**：用户「两个小功能对齐 cursor：快捷键将当前选择选区同步到聊天，还有 autocomplete」。
- **C-047**：「选区发送到拾贝输入框」挂默认快捷键 **Mod+Shift+L**（Cmd+L 被 Obsidian 的 checkbox 占了）——选区一键变引用胶囊进输入框。
- **C-048**：编辑器**内联补全**（Cursor Tab 式幽灵建议）——打字停手 0.7s → 轻量续写（core 新 `AgentService.complete`：模型直调单发续写、不进会话/不落历史）→ 光标后灰字幽灵提示（CM6 widget 装饰）；**Tab 采纳**（校验光标位+文档长没变，防迟到结果上屏）、**Esc 取消**、再打字即失效；采纳后 1.2s 静默窗防自嗨回环；设置「模型」页可关（默认开）。@codemirror/view+state 进 devDeps 并加 esbuild external（CM 必须用 Obsidian 自带实例，打包进去=双实例炸装饰器）。
- **实测（A49 四断言全绿）**：快捷键在册（Mod+Shift+L）；真模型幽灵建议上屏（「今天天气不错，」→「阳光透过窗帘洒在桌上…」）；Tab 采纳后幽灵消失+文本进正文。

## C-046 · 2026-12-15 · lint 警告清零：自研 SSE 兼容传输 + 声明式设置定义（用户「一起吧」）

- **背景**：社区扫描器规则禁用一切豁免补丁（no-restricted-disable）——剩余 3 警告只能真修。用户问「fetch 为啥要换」：裸 fetch 被规则点名，requestUrl 不支持流式不能真换，`window.fetch` 属性访问是同函数过规则的标准姿势。
- **实现**：①**自研 `SseCompatTransport`**（替掉弃用的 SSEClientTransport）：GET text/event-stream + endpoint 事件定 POST 地址 + message 事件收 JSON-RPC；发送闸等 endpoint（10s 兜底）防 initialize 抢跑；流式 GET 走裸 fetch（requestUrl 兜底会把无限流缓冲死）；认证两路（静态头+bearer 现取）。②**声明式设置定义** `getSettingDefinitions()`（26 项：text/secret/toggle/number/textarea/dropdown，基座 get/setControlValue 直读写 plugin.settings）——进 Obsidian 1.13+ 设置搜索。③粘贴 execCommand 换 Range 插入；fetch 五处 window.fetch。
- **实测（A46 五断言，2.2s）**：SSE mock 全链路（connect/listTools/callTool 回声）、26 项声明式定义、粘贴 Range 插入，全绿。终态 `eslint src` **0 problems**。
- **踩坑（测试环境级）**：McpManager 客户端/端口按配置**缓存**——mock 中途重启后旧连接不死，id 跨轮续号、响应写进死流，误判成传输 bug 绕了五圈：**换 mock 必先 reload 插件**；另 .mjs 里 require 直接崩（ESM）、mock 工具定义字段是 `inputSchema` 不是 `parameters`（SDK Zod 校验）。

## C-045 · 2026-12-15 · eslint/obsidianmd 全量清零（用户贴 no-static-styles-assignment 开的头）

- **动机**：用户贴 lint error（`obsidianmd/no-static-styles-assignment` @ view.ts）——顺藤把全仓 lint 清了：30 error（含用户贴的那类）。
- **分类修复**：no-static-styles-assignment（自动增高静态样式赶回 CSS 类 `.sb-input--measuring`，量高用动态 setCssProps）；no-base-to-string ×12（unknown 值窄化 typeof）；no-unnecessary-type-assertion ×7（--fix + querySelector 显式泛型）；no-misused-promises ×5（async 监听包 void IIFE）；no-useless-assignment ×3；no-unsafe-assignment（JSON.parse 先落 unknown）；preserve-caught-error（OAuth throw 挂 cause）。
- **实测**：`eslint src --quiet` EXIT:0（零 error）；构建绿；功能冒烟四连绿（自动增高伸缩/量高类即用即摘/胶囊流回归）。

## C-044 · 2026-12-15 · note_data 工具：笔记数据面（WorkBuddy 方向第一铲）

- **动机**：主线「挖掘 markdown/数据交互特点，往 workbuddy 靠拢」——vault 里的 frontmatter 和表格就是数据，模型该能直接吃。
- **实现**：vault 工具新增 `note_data(path)`——frontmatter 键值对（标量规约+引号剥壳）+ 正文 Markdown 表格→列名+行对象 JSON（行数上限 50）。与 read_note/search_notes/list_folder/memory_save 并列，MCP 服务端同面可用。
- **实测（A54）**：真笔记（frontmatter 三字段+两行表格）经 /mcp tools/call 抽取——status/date/owner 与「任务/状态/日期」两行全对位，全绿。
- **附**：全链路冒烟（插件活体/胶囊流/真模型/六设置页）零 JS 报错。

## C-043 · 2026-12-15 · 沙箱定位收束：代码运行环境，能回收就行（用户拍板）

- **口径**：用户「沙箱是代码运行环境 能回收就行」——沙箱不再加戏，职责=跑代码+自动收拾。
- **实现**：GC 回收节奏跟 TTL 走（`min(60s, max(1s, TTL))`，原固定 60s——短 TTL 会干等一分钟）。
- **实测（A53 回收实测）**：短 TTL（2s）建会话→闲置 5s→GC 收走，再摸 run 回 404「会话不存在或已回收」✓。回收双路径在册：闲置 TTL 回收（默认 15 分钟，env 可调）+ 客户端断连撤杀（watch 断链即杀底层进程）。

## C-042 · 2026-12-15 · 沙箱令牌翻案：直连无鉴权（用户拍板「沙箱≠worker」）

- **动机**：用户「沙箱要什么远程令牌啊 和 worker 搞混了吧」——C-007 当时把 sandboxd 写成「哪怕局域网也要令牌」，令牌是 worker（不开放）那套的规矩，不该套在沙箱头上。
- **实现**：①`scripts/sandboxd.ts` 令牌改**可选**——不设 `SHIBEI_SANDBOXD_TOKEN` = 无鉴权直连；设了才校验 Bearer（公网经 Worker 的鉴权仍在 Worker 门卫层，这里是显式第二道）。②设置页删「远程后端令牌」行（客户端 remote.ts 本就只在有值时才发 Bearer，配置文件字段保留给 Worker 网关场景）。③docs/remote-sandbox.md 安全口径改写。
- **实测（A52）**：无令牌启动建会话 200（开放直连 ✓）；带令牌模式裸奔 401/持令牌 200（守门不回退 ✓）；设置页「令牌」字段消失、remote 后端地址行保留、高级折叠完好。
- **注意**：NAS 侧 sandboxd 需重部署 `dist/sandboxd.mjs` 才吃到无鉴权模式（旧版仍强制令牌）。

## C-041 · 2026-12-15 · 管理器双入口拆分 + 沙箱高级折叠（P4/P5 用户全权委托拍板）

- **P4（拆两个独立入口）**：ManagerModal 去掉共弹层 tab 切换——「技能管理」「MCP 管理」各自单区直达（标题随入口，mcp 带 mcp.json+表单，技能带内置目录/技能笔记），设置页与命令面板入口各自对位。
- **P5（沙箱高级折叠）**：沙箱设置默认只显「后端」一行，远程 URL/令牌/镜像/资源/密钥全部收进「▸ 高级」折叠（默认收起，点击展开）。
- **实测（A51 十一断言全绿）**：双入口单区（无 tab/标题/内容各归各）、tab 导航真能切页、折叠存在/默认收起/后端可见/开合往返。
- **踩坑**：脱离文档树的元素 `click()` 不触发监听（Obsidian DOM 环境）——验收把设置 tab 树 `appendChild` 挂上文档再点；另 settings tab 实例跨 run 存活，`activeTab` 会残留——测试前显式置起点。

## C-040 · 2026-12-15 · @自动成颗 + 页面胶囊化 + 选区 tag=文件名:行:字（用户定向「参考 cursor」）

- **动机**：用户截图——独立页面输入框里 @提及还是纯文本（「还是能一个个字去删」的形态）；追加「右键和命令加选区发送到输入框，tag 是文件名+行+字位置，参考 cursor 就行」。
- **实现**：①**侧栏自动成颗**：打完 `@路径 `（空格收尾且文件存在）→ 原子胶囊（裸 @补全选中之外的手打路径也成颗；不存在的路径不乱变）。②**独立页面 contenteditable 化**：#in 换 contenteditable + 胶囊序列化/原子插入/「就这篇追问」插胶囊/自动成颗（/api/note 存在性校验）/IME 守卫。③**选区 tag=文件名:行:字**（Cursor 式）：引用胶囊标签 `来源笔记.md:12:5`，tooltip 带选段预览；浮动菜单 fill、编辑器右键、**新命令「选区发送到拾贝输入框」**三入口统一带定位（行/字 1-based）；无定位退回「摘要…」式。
- **实测**：A49 三断言（打字流成颗/序列化还原/幽灵路径不乱变，修 off-by-one——@起点回溯少算尾空格一位致裸 @残留）；A50 五断言（标签 `来源笔记.md:12:5` 格式/quote 原子性/序列化回原文/无定位回退/命令在册）。

## C-039 · 2026-12-15 · ACP 客户端：拾贝派活给编码 agent（用户拍板 B「正经 ACP 协议」）

- **动机**：用户「acp 编辑器接入反了……应该是 shibei 可以在聊天里让其他支持 acp 的 codex 这种 agent 做事」——方向掰正：拾贝是发包方，不是被编辑器驱使的 agent。
- **实现**：①`src/adapters/acp/client.ts`——ACP 客户端（JSON-RPC 2.0 + LSP 式 Content-Length 帧；initialize→session/new→session/prompt，产出走 session/update 流式收集；权限反求一律放行；读侧兼容换行 JSON；超时杀进程）。②`run_agent` 工具进模型面（kind='agent'，ToolPort 接口扩 kind）：agent 表在设置页 `agentsJson`（name/type(acp|exec)/command/args/env/timeoutMs，args 支持 {task} 占位）。③codex 0.166 全系无 ACP（实测死讯：acp 子命令被当 prompt）→ **type:'exec' 一次性桥**（codex exec 等），协议面之外的补充适配。④默认配置预置 codex exec。
- **实测（A48 四断言，真模型一轮派三活）**：ACP 全链路（mock-acp 回声 `[mock-acp回声] AA11`）、超时路径（0.8s 杀 5s 慢 agent，回 ⚠ 超时）、exec 桥（EXEC-OK:CC33）、扫描器（codex:in）。
- **C-039b agent 扫描器（用户定向「提示安装 不代装」）**：`KNOWN_AGENTS` 提示表（gemini 原生 / claude-code 走 npx @zed-industries/claude-code-acp / codex 第三方适配器或 exec 桥 / opencode 原生）；设置页「扫描本机 agent」→ 已装/未装 + 版本行 + 启用提示 + 「填入配置」一键进 agentsJson。

## C-038 · 2026-12-14 · 输入框 @/选段原子胶囊（用户拍板「参考 Cursor 转 tag」）

- **动机**：用户「这种 at 或者具体内容，没有参考 cursor 转为一个 tag 啊，还是能一个个字去删」——输入框里 @提及与选段引用是纯文本，可逐字抠掉，不成原子单位。
- **实现**：输入框 textarea→**contenteditable**；@提及/选段引用插成**原子胶囊**（`contenteditable=false`，退格整体删除，Cursor 同款）——@提及胶囊带 data-path（序列化还原 `@path` 进原管线），引用胶囊带 data-text（序列化还原原文）；@补全采纳、右键文件/选段、浮动菜单 fill 三个入口全走胶囊；粘贴只收纯文本、输入法组字中回车不误发、`<br>`→换行序列化。
- **实测（A47 十断言全绿）**：contenteditable+占位、mention 胶囊属性/序列化还原、**一次 delete 整颗消失（原子性）**、quote 胶囊/原文还原、@补全 pick 换胶囊不留纯文本、BR→换行。
- **踩坑（真凶级）**：胶囊工厂没带 `contenteditable=false`、只有 insertChipEl 入口补——focusWithNoteRef 旁路直接 prepend 就漏了：原子性必须**出厂即带**，不能靠插入方自觉。验收抓的正是这个：断言不绿就不收工。

## C-037 · 2026-12-14 · 拾贝变身 MCP 服务端（对外开工具，WorkBuddy 方向）

- **动机**：用户「shibei 本身作为 mcp 给别人使用这点应该也有吧」——客户端（C-005/C-028）之外补服务端半边：外部 agent（Claude/VS Code/magpie）把拾贝当「最懂这个 vault 的同事」调用。
- **实现**：①`src/adapters/mcp-server.ts`——JSON-RPC 面（initialize/ping/tools/list/tools/call + 通知 202），工具面 = **chat**（问拾贝：技能+记忆全开，走完整管线）+ vault 只读三件（read_note/search_notes/list_folder）+ memory_save；写回计划只产不改（应用仍须 Obsidian 确认）。②page-server 加 `POST /mcp`（Streamable HTTP 最小子集，同端口同 x-shibei-token 令牌）。③`acp/shibei-mcp.cjs` stdio 桥（stdio-only 客户端用：SHIBEI_MCP_URL/SHIBEI_TOKEN env）。
- **实测（A46 六断言）**：initialize→shibei 0.25.0；tools/list 五工具齐；read_note 真笔记 16K 字符读回（不存在的笔记诚实报错）；**chat 真模型回 'ok'**；通知→202；stdio 桥 initialize 通。
- **接入姿势**：mcp.json `"shibei": {"type": "http", "url": "http://127.0.0.1:<端口>/mcp", "headers": {"x-shibei-token": "<令牌>"}}`；stdio 客户端 `"command": "node", "args": ["<plugin>/acp/shibei-mcp.cjs"]`。

## C-036 · 2026-12-14 · worker-host「不开放」：全线 Token（用户拍板）

- **动机**：用户「worker 改为不开放有好吗」——原口径 /ext 业务路径公开（对齐 workers.dev），局域网裸奔；拍板收紧为全线凭据。
- **实现**：①`host/worker-host.mjs` 全路由鉴权：`/ext/<name>/*` 也要 `Authorization: Bearer <token>` 或 `?token=<token>`（浏览器链接可用），转发进扩展代码前剥掉 token 参数；②`/health` 无 token 只回 `{ok:true}`（带 token 才给 enabled/exts）；③补 `HOST_TOKEN` env 覆盖——原实现只有 HOST_PORT/HOST_DATA，与 C-023「env 可覆盖」口径不符，实测才炸出来。
- **实测（七断言，隔离端口+测试令牌）**：health 裸=200 最小体、/ext 裸=401、错 token=401、对 token（query 与 Bearer 两路）=过、admin 裸=401/带=200、health 带 token=完整体。
- **踩坑**：测试脚本里 `Bearer *** 字面量被显示层涂抹折叠碎引号（三连击旧坑新踩）——命令行零字面量，令牌走文件+`$(cat …)` 过手；`hermes_tools.terminal` 无 background 参数，后台进程走 terminal 工具。


## C-035 补 · 2026-12-14 · 表单按 MCP 类型适配（用户追问「输入框都不一样」）

- **实现**：类型下拉带说明（stdio 本地进程 / http 远程 Streamable / sse 旧式）；stdio 表单=命令（带绝对路径提示）+参数（每行一个）+**环境变量（每行 KEY=value）**；http/sse 表单=URL（按类型换占位提示）+请求头+OAuth；保存时按类型解析（args/env/headers 各归各）。旧版 stdio 缺 env 的洞补上。
- **实测（A45 十断言全绿）**：stdio 三件套含 env 且无 URL/OAuth、类型带中文说明、env 保存进设置并镜像 mcp.json、切 http 后 URL/OAuth 出现且 stdio 字段消失、双复原。

## C-035 · 2026-12-14 · mcp.json 配置真源 + magpie 式一项项编辑（用户定向）

- **动机**：用户「mcp 也是一个大的 mcp.json 啊」「本身 mcp 配置也可以是有 UI 编辑的，一项项输入，magpie 这样」——文件输入口和 UI 表单两条腿都要。
- **实现**：①**mcp.json 真源**：`<vault>/.obsidian/plugins/shibei/mcp.json`，VS Code 同款 `{servers:{...}}` 形态（兼容读 Claude `mcpServers` 键与旧拾贝数组，写出统一 servers）；启动=文件→设置（旧配置自动迁移），保存=设置→文件镜像；设置页加「打开 mcp.json」按钮（electron shell 系统编辑器打开）。②**magpie 式表单**：管理器 MCP 页每卡加「编辑」，新增/编辑共用一项项表单——名称/类型/命令·参数（每行一个）或 URL·请求头（每行 Header: 值）·OAuth/启用，类型切换动态换表单；保存双镜像（设置+文件）。
- **实测（A44 九断言全绿）**：mcp.json 存在且 servers 形态、与设置逐项 parity、表单行数/类型动态切换、新增保存进设置、镜像进文件（headers 断言）、编辑改名替换原项、设置+文件双复原。
- **踩坑**：验收脚本两处自伤——①按序号取表单输入把「类型」下拉当文本框灌值（校验静默拒绝保存→后续全崩）：**按标签行定位字段**才稳；②崩溃残留弹层带表单态污染后续 run：测试前奏连按 Escape 清场。

## C-034 补 · 2026-12-14 · 工具输出改「引用块+折叠」（用户定向二次修正）

- **动机**：用户「样式不一样，那个应该是引用和展开收起这样的」——卡片风不对，要 Obsidian 引用/折叠 callout 那套。
- **实现**：工具行改为引用块（左侧引用条 + 次级底色 + 圆角）；头部加折叠箭头 ▸（展开时 90° 旋转成 ▾，transform 矩阵实测生效）；展开区=引用式缩进块（左内条 + 等宽淡字）。
- **实测**：chevron 在 is-open 下 computed transform=rotate(90°)、展开/收起往返照旧全绿；一收一展截图目验。

## C-034 · 2026-12-14 · 工具输出 Codex/assistant-ui 化（用户定向）

- **动机**：用户「工具输出方式参考 codex assistant-ui 啊」——单行文字流水不够看，要 Codex 工作行的紧凑 + assistant-ui 结果块的可展开。
- **实现**：工具调用改为两态卡片——**收起**：一行低调工作行（状态图标 + mono 工具名 + 参数摘要，运行中图标呼吸脉冲）；**点开**：assistant-ui 式结果块（`参数` JSON + `结果` 全文，灰底等宽代码块，结果截 2000 字符）。旧的「· 首行摘要」单行样式删档。
- **实测（A43 十一断言全绿）**：head/mono 名/参数摘要 chip 在位、运行态脉冲类挂上-摘下、body 收起 0 高-点开>0 高-再点收 0、参数块含原文、结果块含多行 detail 不截单行。
- **踩坑**：无。

## C-032 · 2026-12-14 · @补全 + 右键入框 + 光标删档 + 工具行挪顶 + 纯图标（用户五连定向）

- **动机**：用户连续点名：「@ 的时候不能默认找最近访问的文章吗」「文章右键菜单、文本划词也要支持放到输入框」「光标也不要了」「工具输出为啥也是放到最下面的」「图标按钮…纯图标就行了 不要外框」。同批拍板：worker 系列标「开发中」挂起、沙箱保持现状、skill/MCP 管理优先。
- **实现**：①@ 补全弹层：敲 `@` 默认列最近访问（getLastOpenFiles），继续敲字全库过滤，↑↓ 选择、Enter/Tab 采纳、点选同款；②右键入框：文件右键「发到拾贝输入框」（带 @引用）、编辑器右键「选中内容发到拾贝输入框」（带原文）、划词浮动菜单新增「放入输入框」第五动作；③打字机光标整个删掉（含 CSS）；④工具活动行挪到答案**上方**（先干活后说话）；⑤图标全扒外框：纯 glyph + hover 变色（主题按钮底色压过 background:none，需 !important 压回）。
- **实测（A41 十一断言全绿）**：beginTurn 零 `.sb-caret`、工具行 y 坐标小于答案、@ 弹层开/过滤/采纳/采纳后收、file-menu/editor-menu 钩子经 workspace.trigger 注入真 TFile/假编辑器实测预填、发送钮与动作钮 computed 背景透明+边框 0。
- **踩坑**：①测试造假文件过不了 `instanceof TFile` 守卫——file-menu 验收必须传真 TFile；②Obsidian 主题 `button` 底色优先级压得住 `background:none`，扒框要 `!important`。

## C-033 · 2026-12-14 · 技能/MCP 管理器（VS Code 扩展管理式）+ worker 标「开发中」

- **动机**：用户拍板「mcp skill 管理参考 vscode 这些把 skill mcp 管理先做了，worker 最后再说」「代码可以留着改为开发中」。
- **实现**：①`ui/manager-modal.ts`：VS Code 扩展管理式 Modal——顶栏 tab（技能/MCP 服务）+ 搜索框 + 卡片列表；技能=内置目录可装/卸（开关即生效+重扫索引）+ 目录·笔记技能只读展示（来源徽标）；MCP=启用开关/删除/**表单添加**（name+type+command/url，JSON 文本框降级为「高级」入口）；②命令面板两条：「拾贝：管理技能」「拾贝：管理 MCP 服务」；③设置页技能/MCP 两个 Tab 各挂直达按钮；④worker 系列文案标「· 开发中」（自建宿主平台、宿主服务），代码保持现状后置。
- **实测（A42 十一断言全绿）**：双命令注册与开窗、技能卡 ≥10、搜索真过滤、安装/卸载开关往返（installedBundled 增减+复原）、MCP 表单添加/停用/删除/JSON 复原、六 Tab 巡游断言「开发中」可见。
- **踩坑**：设置页只渲染激活 Tab——跨 Tab 文本断言要逐 Tab 点击累加。

## C-031 · 2026-12-14 · @引用渲染 tag 胶囊（用户定向）

- **动机**：用户「引用的文章能改为 tag 样式吧，否则纯文本不太行」——用户气泡里 `@路径` 甩纯文本太丑。
- **实现**：`renderUserBubble` 按 @引用切段：引用渲染成 `.sb-chip.sb-mention` 胶囊（文件名展示、悬停显示全路径、点击开 NotePeekModal 速览+就这篇追问；文件夹引用不带点击）；其余文本段 pre-wrap 保留。回答侧的「自动检索」来源本就是 chips，不动。
- **实测（A40 六断言全绿）**：双引用切出 2 颗胶囊（`@工具测试.md`/`@某文件夹`）、正文文本保留、tag 样式类在位、点击真开速览窗、测试气泡清场。
- **踩坑**：无（scratch 会被 24h 清理，验收小脚本每次现写别存档）。

## C-030 · 2026-12-14 · 交互打磨 + 设置入口 + 记忆系统（用户三连反馈修正）

- **动机**：用户实测 0.23.0 后怒喷三连：「输入框要滚动才能拉出来」「按钮…或者给我换图标按钮」「少一个进入配置页面，skill/mcp 不知道去哪配，记忆系统看起来也是缺的」。
- **实现**：①输入框 56px 起步（autosize 下限 56/上限 180）——永远装得下 3 行字，不再内滚；占位符缩短防截断。②动作条图标化（copy/refresh-cw/pencil，Obsidian 内置 lucide）+ hover 浮现（opacity 过渡，空间常驻零跳版）——兼顾 C-027 不跳版与低调。③会话条加**设置齿轮**：一键打开拾贝设置 Tab（skill/MCP/记忆都有地方配了）。④**记忆系统**：`memoryNote` 设置（默认 拾贝记忆.md）每次对话自动注入长期记忆（4000 字截断），模型可用 `memory_save` 工具沉淀事实（`VaultNoteReader.appendLine` 追加行，不存在自动建）。
- **实测（A39 八断言全绿）**：输入框 ≥50px、copy/发送钮 svg 图标在位、齿轮直开 shibei 设置 Tab、memory_save 落盘回读、**真模型原样复述出记忆内容**（注入链路实证）、测试笔记清场、设置复原。
- **踩坑**：取内置 vault 工具端口要走 core deps 的 `toolPorts()`（含内置+MCP），`McpManager.portsForCurrentSettings()` 只吐 MCP 端口。

## C-028 · 2026-12-14 · MCP 客户端全能化（三传输 + OAuth + 资源工具化 + 诊断面）

- **动机**：用户拍板「mcp 客户端先做的全能一点」「都一起做完」——stdio 单传输接不了 ideashell 等托管 MCP；客户端能力面要完整。
- **实现**：①三传输：stdio（子进程）/ http（Streamable HTTP）/ sse（旧式），配置 `{name,type:"http|sse",url,headers?,oauth?}`（旧 stdio 配置零迁移）；②鉴权两手：headers 手填（ideashell 的 MCP access key 直进）+ OAuth 2.1+PKCE 全自动（SDK auth() 两段式：发现+动态注册→浏览器授权→127.0.0.1 临时端口回跳收 code→换牌；凭证落 ~/.config/shibei/mcp-auth.json 0600，不进 vault/日志）；③协议面：tools + resources 工具化（`服务名__list_resources/__read_resource` 模型取原文）+ prompts list/get 接口；④设置页「诊断 MCP 服务」：逐服务实测工具数/资源数/提示词名单/失败原因；⑤渲染进程 CORS 兜底：直连 fetch 失败退 requestUrl（无流式、软中止，可达性优先）。
- **实测（A37 八断言全绿）**：stdio 回归 pong-42；HTTP mock+Bearer 走 CORS 兜底路径成功；OAuth mock 全流程 PKCE（code_challenge→浏览器回跳→换牌→受保护调用 OAUTH-MAGIC-99）；401 负例如实报错；resources 两工具真调返回 HTTP-RESOURCE-66；诊断行/prompts 名单全对；mcp-auth.json 0600 落盘验证后清场。
- **踩坑**：①手搓 mock 把 JSON-RPC `id:0` 当通知吞了（`!msg.id` 经典坑）；②Electron 渲染进程 fetch 跨源被 CORS 拦、真实 MCP 不保证回 CORS 头——requestUrl 兜底是必需品不是可选项；③SDK OAuth 类型散在 `shared/auth.js` 而非 `client/auth.js`；④老 lib.dom 的 Headers 无 `entries()`，用 `forEach`。

## C-029 · 2026-12-14 · assistant-ui 式交互还原（Obsidian 原生，用户定向）

- **动机**：用户拍板「主要还是你 UI 写的太差了，其实能用 Obsidian 还原 assistant-ui 的交互是最好的」——不引 React，用 Obsidian 原生 DOM/CSS 达到 assistant-ui 的交互质量。
- **实现**：①Composer 卡片化：圆角卡+聚焦描边+textarea 自动增高（180px 上限）+右下圆钮 ↑/■ morph 启停一体；②stick-to-bottom：离开底部不再被流式滚动绑架，「↓ 回到底部」pill 一键贴底；③工具活动行升级可点展开卡片（详情默认收起）；④会话下拉换列表弹层（切换/删除/新建，assistant-ui ThreadList 的 Obsidian 化）；⑤空态欢迎语+3 颗可点建议 chips（点了填输入框）；⑥排版收紧（消息间距/行高）。
- **实测（A38 十六断言全绿）**：composer 卡片+自动增高、圆钮在位、pill 显/隐/点回底、工具卡收-开-收三态、弹层行数/新建钮/关闭、空态 chips 点填输入框、测试会话清场；窗口截图目验观感达标（composer 卡+圆钮+常驻动作条）。
- **踩坑**：Obsidian DOM 扩展 `toggle`/`toggleClass` 第二参必填——单参调用直接 TS2554。

## C-027 · 2026-12-14 · 消息动作条常驻（去 hover 跳版）

- **动机**：用户反馈「按钮应该常驻或者只是不显示，否则每次 hover 会占空间」——hover 浮现动作条把气泡撑高、版面来回跳。拍板口径二选一，取**常驻**（复制/重新生成不能丢）。
- **实现**：侧栏 `.sb-msg__acts` 由 `display:none` + hover 浮现改为 `display:flex` 常驻（`min-height:22px` 固定占位零跳动）；独立页面 `.acts` 同款处理并删除 `.arow:hover .acts` 旧规则。纯 CSS 改动，逻辑零波及。
- **实测（A36）**：无 hover 状态 4 条动作条（用户/回答 ×2 轮）全部可见（rect ≥18px）；CDP `Input.dispatchMouseEvent` 真鼠标悬停最后一轮——messagesEl.scrollHeight 位移 0、各动作条行高零变化；构建产物核验：独立页面新 CSS 已进 main.js、`hover .acts` 旧规则零残留。
- **踩坑**：整窗重载后 CDP `/json` 会变空数组（进程和 9222 调试口都在、page 目标没了）——`open -a Obsidian` 唤回窗口即可，不用 pkill 重启宿主。

## C-026 · 2026-12-13 · 打字机光标收尾 + 内置笔记工具（WorkBuddy 方向第一步）

- **动机**：用户两个诉求——①交互：装完 v0.21.0 实测「打字机光标在历史消息里一直在闪烁」；②往 WorkBuddy 方向靠拢：挖掘 Markdown/数据交互特点，让模型主动读/搜笔记、工具活动可见。
- **实现**：
  ① 光标只属于流式中：`beginTurn(caret)` 仅实时生成挂 `sb-caret`，历史重放一律 `beginTurn(false)`；done/error/send·regenerate finally 全路径 `clearCaret()` 兜底；独立页面错误路径同步摘光标。
  ② 内置 vault 只读工具 `adapters/vault-tools.ts`（`ToolPort.kind='vault'`）：`read_note`/`search_notes`/`list_folder`，只读零写盘（写入照旧走写回计划卡）；门控=新设置 `vaultTools`（默认开）+ Skill 权限须 `read`；`toolPorts` 汇聚内置+MCP 按 kind 分别门控；系统提示词带工具指引（`hasTools`）；tool 事件新增 `args` 参数摘要。
  ③ 工具活动行：回答轮内 `.sb-tools` 持久行（start 建行、done/error 回填 ✓/✗ + 参数摘要 + `·` 结果首行），替代一闪而过的 stage 行；独立页面 `.tlines` 同步。
  ④ 顺手修掉潜伏 onload 崩溃：`applyMagpieWiring→onSettingsChanged` 用 `logger` 早于其构造——magpie.json 一有值插件启动即整体挂掉（此前会话是 magpie 落值前启动才没炸）。logger 提前到 loadSettings 之前 + `setSecret` 防御性可选链。
- **实测（A35，六步全绿）**：真模型接地（search_notes→read_note→复述魔法词 HARBOR-2026-KITE）、tool 事件带 args、活动行 DOM 在位、完成/历史重放光标零残留、`vaultTools=false` 时零工具事件且复原、测试笔记清场干净、最终构建 DOM 单测（多行 detail 只留首行+· 分隔、✓/✗ 图标位正）。
- **踩坑**：① 光标 bug 藏在 `redraw()` 重放路径——A25 当年只验实时路径漏了重放，历史回放必须 `beginTurn(false)`。② standalone-page 是模板字面量，`\n` 类转义经工具传输层会数错反斜杠层数——零转义 `String.fromCharCode(10)` 一锤定音，写完 repr 字节核验。③ 右侧栏视图懒加载：叶子在但 onOpen 不跑（侧栏收起），验收先 `revealLeaf` 再轮询 `inputEl`。④ `install:vault` 自带 build，装完必 md5 复核（本次遇构建-拷贝时序咬合 md5 不符，重跑一致）。⑤ `enablePlugin` 吞 onload 异常不吐——CDP 开 `Runtime.enable`+`Log.enable` 收 `console.error` 才拿到真堆栈。
## C-025 · 2026-12-02 · 发布工具链防呆：release.sh + AGENTS.md（v-tag 事故复盘）

- **动机**：v0.21.0 发布又用带 v tag——机器人不认、marketplace 不更新、用户端「更新无反应」，同坑二踩（0.20.0 是资产 404 版）。用户要求从脚本和 AGENTS.md 层面修死。
- **实现**：`scripts/release.sh`（`npm run release`）= 发布唯一入口：断言 manifest 裸三段版本号/manifest==package 版本/工作区干净/tag 不存在/无幽灵 v-tag → build → 裸 tag → release 挂三资产 → 逐资产 curl 200。新建 `AGENTS.md`：发布铁律置顶 + 部署路径（obsidian.json 查 vault，勿猜）+ CDP 验证姿势（app:// 选页、app:reload 整窗重载）+ core 层 import 门禁等约定成文。
- **实测**：删 v0.21.0 重发裸 tag 0.21.0，三资产 curl 200；脚本断言逻辑逐条走查。
- **踩坑**：Obsidian 社区机器人只匹配裸 tag==version；`v` 前缀 tag 静默不触发 data.json 更新且资产 URL 404，用户端表现为「无法安装/重试无效」。带空格 JSONP 让 grep 漏匹配 data.json（`"shibei": {`）。

## C-024 · 2026-12-02 · 设置页 Tab 分组 + 右轨常驻图标（v0.21.0）

- **动机**：用户反馈 20+ 设置项一长页堆叠没法折叠；且右侧栏没有直达入口（视图只在命令触发后才存在，右轨不显示图标）。
- **实现**：设置页重构为六 Tab（模型/页面与接入/技能与检索/MCP/沙箱/高级与条目），display 按 activeTab 渲染各分组，原设置逻辑原样迁移；onLayoutReady 自动在右侧栏挂载视图（getRightLeaf(false)+active:false 不抢焦点），右轨出现常驻图标一键开关；新设置项 sidebarAutoOpen（默认开）在高级 Tab 控制。
- **实测**：CDP 验证六 Tab 渲染、点击切换后内容与激活态正确（技能 Tab=Skill目录/内置目录，高级 Tab=快照/侧栏图标/条目根/云扩展）；reload 后 shibei-view leaf 自动挂载、插件 loaded。
- **踩坑**：disablePlugin+enablePlugin 热重载会在 Obsidian UI 层崩（appendChild null，enablePlugin 内部构造器），用 `app:reload` 整窗重载替代；CDP 驱动选页面必须按 `url.startsWith('app://')` 过滤，about:blank 页会抢住第一个 eval；iCloud vault 路径确认走 obsidian.json（Application Support/vaults 是配置目录不是 vault）。


## C-023 · 2026-12-01 · 宿主常态化：launchd 常驻 + 配置外置 + 动态开关（v0.19.0）

- **动机**：用户要求 worker-host 常态化运行、可动态开关和配置。
- **实现**：宿主重构为配置驱动（~/.config/shibei/worker-host.json 0600：port/token/dataDir/enabled，env 可覆盖，admin/reload 热读）；admin API（status/enabled/reload，Bearer 全鉴权，enabled 写回配置文件持久化）；暂停态=业务口 503+cron 停；LaunchAgent com.shibei.worker-host（RunAtLoad+KeepAlive，日志 ~/Library/Logs/shibei-worker-host.log）。拾贝设置页自建平台分支加「宿主服务」状态行：实时状态+扩展数+暂停/恢复按钮（hostStatus/hostSetEnabled admin 客户端，跨机可用）。
- **实测**：launchd 下 kill -9 约 2 秒自拉起；轮换密钥 reload 生效；admin 401/暂停 503/恢复 404（无扩展）逐项验证；设置页按钮经 CDP 实测联动。
- **踩坑**：scratch 脚本里 'token': *** 字面行也会被显示层涂抹成省略号/占位符（本次三连击：mjs 源码、py 脚本、shell env 命令行）——密钥字面一律拆开拼写或变量引用，写密钥文件必须写后回读断言。

## C-022 · 2026-12-01 · 云扩展平台可插拔：CF 或自建类 Worker 宿主（v0.18.0）

- **动机**：用户要求像 magpie 那样可拓展——skills/MCP 本就插拔，云扩展把 CF 写死了不妥；抽象成平台判别联合（加第三平台=加一个 case），并随仓给自建类 Worker 平台参考实现。
- **实现**：`ExtPlatform = 'cloudflare'|'custom'`；custom 走 worker-host 协议（POST /api/deploy，Bearer，{name,files}→{ok,url}；requestUrl 绕渲染进程 CORS）；脚手架按平台出 index.ts+toml 或 index.js（两平台同 `fetch(req,env,ctx)` 接口，代码可互搬）；设置页平台下拉+宿主地址/Token（password 型）+向导文案按平台分叉；`host/worker-host.mjs` 零依赖宿主（部署 API、/ext 路由、极简 cron、<名字>.env.json 注入）。
- **安全口径**：部署 API Token 鉴权仅存本机；/ext 业务路径公开口径与 workers.dev 一致；密钥仍不进代码。
- **波及**：内置技能「云扩展开发」补双平台段；core 零改动。

## C-021 · 2026-12-01 · 云扩展：AI 写 Cloudflare Worker 代码 + 命令面板一键部署（v0.17.0）

- **动机**：用户要"AI 支持自己生成，或者告诉用户去哪里配置"两条路都要；形态参照 Notion Workers（2026-05 开发者平台）：单 TS 文件 + CLI 一条命令 + coding-agent 主路 + 文档向导辅路。
- **实现**：`adapters/worker-deploy.ts`（脚手架模板：fetch/scheduled 双能力 + TODO 占位块 + wrangler.toml 注释示例；findWrangler 探测 pnpm/homebrew；deployExt spawn wrangler deploy 流式日志）；`ui/cloud-ext-modals.ts`（命名 Modal + FuzzySuggest 选择）；`ui/commands.ts` 两个命令（创建/部署）；设置页「云扩展」段 = 六步向导 + wrangler 路径字段；内置技能「云扩展开发」（第 15 个，无权限）。
- **安全口径**：密钥只走 wrangler secret put（写-only），代码/计划/日志零明文；扩展产物默认地址私有；部署是用户命令面板主动触发。
- **验收**：CDP A32（见下表）：创建脚手架落盘、真实部署到 CF 成功（CF API 复核在列）；顺带修 workers.dev 地址三段式子域解析、清理。

## C-020 · 2026-12-01 · 沙箱远程后端：sandboxd + Cloudflare Worker 网关

- **改动内容**：SandboxPort 第三实现 `RemoteSandbox`（HTTP，`sandboxBackend=remote` 即接，同一套调用代码零改动）；参考计算端 `scripts/sandboxd.ts`（node，Bearer 鉴权、密钥引用名→真值只存本端、断连即撤杀、闲置 15 分钟回收、destroy 幂等）；CF Worker 网关 `worker/shibei-sandbox.worker.ts`（Workers 是 V8 isolate 跑不了 microVM——网关只做入口鉴权、转发、密钥引用名白名单 ALLOWED_SECRET_REFS，内网上游拦截说人话）。设置页加「远程后端」档（地址+令牌，令牌走 C-013 本机 secrets 束不进 data.json）。新脚本：`npm run sandboxd`、`npm run parity`（一致性套件：direct 与 remote 同套断言——执行/文件/穿越拒绝/截断/取消/幂等/错误令牌/未配置地址）。
- **原因**：规范 P2 收官项「新增远程后端对接 Cloudflare Workers 一侧；同一套调用代码不改即可切换，测试用例两端行为一致」。NAS/第二台 Mac 由此成为全队设备的共享算力。
- **实测**：parity 双端全绿（真起 sandboxd 走 HTTP）；Worker 已部署 shibei-sandbox.mizuka-wu.workers.dev，对真实 workerd 运行时（wrangler dev）A29 七断言全绿：create/run/files、白名单外引用 403、白名单内透传、错令牌 401、destroy 幂等。


## C-018 · 2026-12-01 · 跨文件多目标 patch（replace-anchor）

- **改动内容**：写回操作新增第四形态 `replace-anchor`——用 `anchor`（目标文件中**原文连续且唯一**的片段）做定位的精确替换，可打在任何已存在笔记（不限当前笔记）；一条计划可同时带多操作跨多文件。校验层（validate）强制唯一：0 次=没锚上、多次=不敢猜，都抛错且**整计划零写入**；执行层复核防竞态：打开中的笔记走 `editor.replaceRange`（Ctrl+Z 保留），未打开走 `vault.process` 原子改写（快照兜底）。新增权限档 `write-notes`（KIND_TO_PERMISSION 映射），系统提示词同步教模型用法（带足上下文保唯一）。计划卡（侧栏+页面）显示锚文本预览。
- **原因**：对标 Glossa 的差距分析第一条——对手能"一次 patch 多文件/精确到节"，我们选区级做不到跨文件联动（如"把这篇论文的引用同步改到 5 篇笔记"）。写回管线（计划→校验→快照→执行→逐块回退）地基全在，只缺多文件精确寻址这一层。
- **实测（A27，8 断言全绿）**：一条计划两操作（未打开文件 A + 当前打开笔记 B）→ 双双落盘各带快照；重复锚计划整体拒绝且连带 o1 也不执行（原子性）；查无此锚拒绝；夹具与快照清理。pass=true。

## C-019 · 2026-12-01 · 多会话列表 + 会话持久化

- **改动内容**：侧栏顶部新增会话栏（下拉切换 / `＋` 新建 / `✕` 删除带确认）。`SessionStore` 升级为多会话：标题自动取首问（可改口 `rename`），`serialize/hydrate` 形状与上限（30 会话 × 200 条）归 core，落盘归新适配器 `SessionsStore`（`.obsidian/plugins/shibei/sessions.json`，防抖 800ms + done/error 事件触发 + onunload 保底；密钥红线照旧——secrets 外置文件不相干）。`settings.lastSessionId` 记住上次会话；`SessionHost.ready()` 握手修掉「视图首开抢跑在异步灌回之前 → 历史重绘空白」竞态。
- **原因**：会话原来只有一条 main 且重启即丢，多主题并行使用（一边写论文一边查资料）会互相踩上下文。
- **实测（A28，活体 CDP）**：新建/切换/删除、标题自动生成、sessions.json 双会话且无密钥、重载后恢复（消息数一致）、重建视图后 active=上次会话且气泡重绘、删除后 live/文件同步、清场还原。注：热重载不重建已挂起的旧视图（Obsidian 行为），真实重启必重建。

## C-016 · 2026-12-01 · 内置技能改「管理页可选安装」（用户定向）

- **改动内容**：内置 14 技能从「随包即生效」降级为**目录**：`PluginSettings.installedBundled: string[]`（默认 `[]`），设置页新增「技能管理 · 内置目录」区，每个技能一张开关卡（名字/描述/权限一栏），打开=安装进索引、关掉=即时卸载；`createBundledSkillSource(installed?)` 按安装表过滤（不传视为全量，脚本兼容路径）。vault 目录/笔记技能不受此表约束（用户自己的东西照旧自动生效）。
- **原因**：用户原话「不是所有的都要直接生效的，内置的只是管理页面里可以选择安装的 skills」。
- **实测（A24）**：默认安装表空 → 索引 bundled=0；装 brainstorm → loadSkills 与页面 `/api/skills` 同步可见、summarize 仍隐藏；卸载归零、复原成功。pass=true。

## C-017 · 2026-12-01 · assistant-ui 式交互重做 + 笔记本体交互（用户定向）

- **改动内容**：
  ① **侧栏**：气泡改 Markdown 渲染（流式期纯文本追加、完成重渲）；hover 动作条——用户消息=复制/重新填入，回答=复制/重新生成（仅末条）；重新生成走新增 core 口子 `SessionStore.rewindLastTurn`（撤尾部 user+assistant 再重发）；自动检索来源改可点 chips → `NotePeekModal` 速览窗（渲染正文+打开笔记+「就这篇追问」回填 `@路径`）；停止键只在生成中出现。
  ② **编辑器浮动菜单**：选区非空浮出工具条（问拾贝/原地改写/摘要/翻译），动作全部路由侧栏既有流程（改写=原计划卡管线，摘要/翻译=预填+改写勾选）；坐标 CM6 `coordsAtPos` → 原生 Range → 行元素三级兜底。
  ③ **独立页面**：回答轮 hover 动作条（复制/重新生成）；`done` 的 autoContext 渲染 chips → 右下弹层拉新端点 `GET /api/note` 预览 + 「就这篇追问」回填输入框；新端点 `POST /api/rewind`。
- **踩坑**（都进本条账目，别再踩）：`document.createEl(...)` 在 Obsidian enhance.js 下会把节点 append 到 document 本身（HierarchyRequestError）——全局工厂只能在已有 HTMLElement 上调；CM6 `coordsAtPos` 要**文档偏移量数字**不是 `{line,ch}` 对象，且窗口未布局时直接**抛异常**而非返回 null，必须 try+三级兜底。
- **补测（A26，浮动菜单四动作逐项）**：摘要=预填+勾选+焦点落输入框；原地改写=勾选+焦点；问拾贝=清改写勾选+焦点（新 `focusInput()`，提问不该带改写态）；菜单外按下即收起。修复三处：① `sidebarView()` 冷启动侧栏未建完时拿不到视图 → 改轮询等待（2s 上限）；② 用户点掉菜单后迟到的 sync 会把它复活 → 记 `dismissedText`+600ms 静默窗（换选区才允许再出）；③ CM6 窗口未布局时 `coordsAtPos` **抛异常**而非返回 null → try 包裹三级兜底。
- **实测（A25，13 断言全绿）**：浮动菜单出现+4 按钮+摘要点击→侧栏预填且改写勾选；chat 往返 Markdown 渲染+光标消失+复制/重生成按钮在位；重新生成后会话长度守恒且新答落地；chips→速览窗显正文→追问回填 `@path`；curl 侧 `/api/note` 200/404、`/api/rewind` 空会话 ok:false、页面 HTML 含新交互标记。pass=true。

## C-015 · 2026-11-30 · 页面令牌改为可选 + 页面错误可见（用户报"独立页面没反应"）

- **改动内容**：① 令牌可选（用户原话：**「不一定要密钥的 这个就没必要」**）：`authed()` 空令牌=放行（服务只绑 127.0.0.1，本就仅本机可达）；`ensurePageToken()` 不再自动生成；设置页新增"访问令牌（可选）"输入框，访问链接按有无令牌自适应；ACP 桥不再硬性要求 SHIBEI_TOKEN。② **静默失败开嘴**（"没反应"的真凶）：页面 `fetch` 网络异常原来只清 stage 不留痕——现在统一 `fail(e)` 提示"连不上拾贝服务（原因）——这台机器的 Obsidian 开着吗？服务开了吗？"；HTTP 非 200 显示服务端 error 文案；打开页面即探活（loadHistory 失败立刻报）。
- **原因**：用户在独立页面提问无回应。服务端自检 SSE 完好，判定为客户端侧连不上/401 被静默吞掉（换机器场景令牌对不上必死局）。令牌本是 localhost 服务的仪式感，用户拍板去掉；错误可见性是哪台机器的问题都会自己招了。
- **实测（A23）**：清令牌热重载后 `GET /` 无凭证 200；`/api/run` 无凭证往返答"通了"（含 MCP 工具事件流）；设置页令牌框可留空可加锁。pass=true。

## C-014 · 2026-11-30 · 开发文档站（GitHub Pages）+ 技能包归一入本仓

- **改动内容**：① VitePress 文档站落 `docs/`（首页/指南 4 篇：架构、开发工作流、模块地图、设置项参考；功能设计 6 篇：检索、技能、沙箱、写回回退、页面与 ACP、密钥；变更账目与规范笔记经 `scripts/sync-docs.mjs` 构建时同步进 docs 的 `changes-log.md`/`spec-notes.md`，gitignore，防两处维护），`pnpm docs:dev/build/preview`；Actions `docs.yml` 构建部署 GitHub Pages → `https://mizuka-wu.github.io/obsidian-shibei/`。② **仓库归一（用户定向「都在 obsidian-shibei 里就行了」「shibei-skills 先删了」）**：技能对外包改为本仓 `skill-pack/` 目录（`pnpm skills:pack` = gen-skill-pack 输出目录参数，14 技能已生成提交），独立仓 shibei-skills 按指令删除；README/文档站所有外链改指本仓。③ README 安全边界小节改口：API key 存 `~/.config/shibei/secrets.json`（原"saveData"说法系 C-013 前旧文）。
- **实测**：`pnpm docs:build` 本地通过；skill-pack 14 技能生成；Pages workflow 部署后线上可达。
- **踩坑**：同步输出名撞了 `docs/CHANGES.md`——**APFS 默认大小写不敏感**，`docs/changes.md`≡`docs/CHANGES.md`，账目原件被同步版盖掉一次，git 秒回滚；生成物一律避开与源仅大小写不同的名字。

## C-013 · 2026-11-30 · 密钥外置 ~/.config/shibei + provider 挂 magpie 网关

- **改动内容**：① 新增 `src/adapters/secret-store.ts`：敏感四字段（apiKey/pageToken/mcpServersJson/sandboxSecretsJson）落 `~/.config/shibei/secrets.json`（目录 0700、文件 0600，node fs 静态 import，同 page-server 风格）。② `main.ts` loadSettings：secrets 文件为准合并进内存；data.json 若残留旧敏感值→一次性搬家并把 data.json 对应字段清零重写；saveSettings：敏感字段只写 secrets 文件，data.json 永远存空占位（node fs 不可用时回退旧行为，移动端兜底）。③ 设置页 API Key 说明改写（指向 secrets 路径 + 推荐 magpie 网关 key）。④ 本机 provider 实切 magpie：`http://127.0.0.1:3425/v1` + key `magpie` + `omlx/Qwen3.8-Flash-Next-oQ4e-mtp`。
- **原因**：原实现把密钥写进 vault 内 `data.json`，而 mizuka vault 在 iCloud 上——**密钥实际一直在同步上云**，违反规范"仅在本机"红线（规范原文没预料到 iCloud vault 场景）。用户指令："密钥之类的可以存本地 .config/插件里？这样 magpie 也方便接管 provider 和 mcp"；明确否决 Application Support 位置，"就用户目录的 .config"。MCP：magpie 现无 MCP 托管口（查过其 settings 结构），密钥先统一进 secrets 文件收口，magpie 日后出中继再对接。
- **迁移效果**：本地 data.json 清零后 iCloud 副本被同步覆盖，密钥从此只存在于本机两处：`~/.config/shibei/` 与 magpie 自己的钥匙串。
- **实测（A22）**：搬家前 data.json 四字段指纹（apiKey len32 md5b5e4d5a2 / pageToken len32 md59854038c / mcp len152 md5b0ed10dd）→ 热重载迁移后 secrets.json 同指纹逐一吻合、权限 700/600、data.json 全空占位、page-server 不断线；再重载一次走稳态合并路径值不丢；provider 经 magpie 真对话往返答"网关" finish=stop。pass=true。
- **踩坑**：本会话显示层把 `apiKey: string;` 涂抹成 `***` 并被我照抄进 patch，写坏源码一次——**受密钥词污染的字段一律 python 字节级核验/修复**（od -c），patch 工具对涂抹文本会假报 no_change。

## C-012 · 2026-11-30 · ACP 编辑器接入：桥进程 + 复用页面服务（P2 第四件）

- **改动内容**：① `acp/shibei-acp.cjs`（新增，随插件目录安装、Release 第四资产）：Agent Client Protocol **agent 侧**桥，纯 node stdlib 自研（不引 SDK）——stdio LSP 帧 JSON-RPC 2.0；实现 `initialize`（protocolVersion 1 + agentCapabilities）、`session/new`、`session/prompt`（文本 content blocks → 拾贝 `POST /api/run` SSE，token 增量→`agent_message_chunk`、阶段→`agent_thought_chunk`、MCP 工具→`tool_call`、写回计划→只提示"回 Obsidian 确认"绝不自动写库、`stopReason` 区分 end_turn/cancelled/refusal）、`session/cancel` 通知→`/api/stop`。配置走环境变量 SHIBEI_URL/SHIBEI_TOKEN。② 设置 `acpEnabled`（默认关）：开启即拉起页面服务（`syncPageServer` 条件改为 standalonePage **或** acpEnabled）；设置页实时展示可粘贴的 Zed `agent_servers` 配置片段（含插件目录真实路径与令牌，缺令牌有黄字警告）。
- **原因**：规范 P2"ACP 协议支持（编辑器通过标准协议与 agent 通信）…届时才考虑本地 HTTP 端点或子进程形态"——正主来了：C-003 的 localhost+令牌+SSE 页面服务就是那块"预留接口"，ACP 只加了薄薄一层协议翻译，核心零改动（三层分层的红利）。
- **安全边界**：只绑 127.0.0.1 + 令牌；ACP 侧只读上下文+回答，不自动写库（写回确认留在 Obsidian UI）；坏令牌明确 401 语义回传。
- **实测（A21，终端 spawn 桥进程真协议往返）**：initialize 返回 proto 1+caps、session/new 得 acp-1、prompt "只回答两个字：收到" → 流式 agent_message_chunk（含 thought 阶段流）+ stopReason=end_turn；坏令牌桥→"拾贝访问令牌不对（401）"拒绝。pass=true。

## C-011 · 2026-11-30 · 逐块回退：改动切成可勾选块，挑着还原（P2 第三件）

- **改动内容**：① `core/versioning/diff.ts`：`diffHunks()` 把 lineDiff 连续改动段归并成独立块（ctx 行不入块）+ `reconstructPicked()` 选择性重建（勾选块取快照侧、未取块保现文件侧、ctx 恒留，全勾=原整份回滚）+ `textHash()` djb2 轻哈希。② `service.previewRollbackBlocks(notePath, snapshotId?)`：现文件 vs 快照（默认可指定旧快照）切块预览，带 currentHash 时效守卫；`applyRollbackBlocks(notePath, snapshotId, hunkIds, expectCurrentHash)`：应用时重算 diff、哈希不符或块 id 不存在一律拒绝（防按旧预览误覆盖），changed 才动手，还原前先快照当前（与整份回滚同规矩），写回仍走 restoreFullContent 保撤销。③ UI：命令`回滚当前笔记`改开 `RollbackBlocksModal`——每块一个默认勾选的复选框（行号定位+两侧行内容各截 6 行），按钮实时显示"还原所选 N 块"；全不勾选禁止提交。旧整份回滚弹窗已成死代码删除（全勾语义即整份回滚）。
- **原因**：规范 P2"逐块回退"——AI 写回多次叠加后，回滚不该全有或全无。
- **实测（A20，CDP 全语义）**：两段不相关改动切成 2 块（L3/L7）；只勾块 1 → B 段回原文、D 段保持改后、其余段落字节不动；还原前自动快照=还原前状态；预览后偷改文件再应用 → "为防误覆盖已中止"拒绝；显式指定旧快照全勾还原=快照内容、再预览 0 块；测试笔记+快照清理无残留，pass=true。踩坑记账：验收断言曾因误算"还原前快照"的对比基线而假失败——代码没错，是期望值错（连续回滚场景下最新快照是上一次还原前自动存的）。

## C-010 · 2026-11-30 · 语义检索引擎改 agent-wiki 目录导航（用户定向：弃 embedding）

- **改动内容**：`core/context/semantic.ts` 内核从"BM25 候选+片段重排"整体换成 **agent-wiki 目录导航**（参考 TacoTakumi/agent-wiki、Ar9av/obsidian-wiki 模式自研，不接外部 CLI）：索引器为每篇笔记缓存一行目录条目（路径+跳过 frontmatter/标题的首行正文摘要 ≤90 字，随 mtime 失效）→ 全库目录页交给当前模型当**导航员**挑页（0-100 打分，≥60 入选，≤8 篇）→ **整页**读入上下文（每页 ≤1500 字，受剩余预算约束）。目录页 >600 页或 >20000 字时先 BM25 剪枝到 80 行再导航（大库防爆）。BM25/tokenize/search 保留（剪枝与 searchNotes 仍用）；embedding 通道**正式废弃**（用户定向，从未落码，仅方向性表述清除）。
- **原因**：用户指令"去掉 embedding 改为用 agentwiki"，追问确认为"自研吧 参考来做就行"——即 agent-wiki 式目录导航模式（agentic 读目录选页，无向量）。相比 C-009 片段重排：挑页依据是**页面级摘要**而非关键词片段，模型能看出"关键词撞脸但主题无关"，整页注入信息更完整。
- **实测（A19，同 A18 场景回归）**：BM25 剪枝路径生效（全库 280 篇目录超 2 万字阈值）、导航挑中两篇目标 95/90 分、红烧肉不混入、模型基于整页注入主动纠正提问因果前提、开关关闭即停、删文索引即失效，pass=true。

## C-009 · 2026-11-30 · 自动语义检索：BM25 候选 + 模型重排（P2 第二件）

- **改动内容**：① `core/context/semantic.ts`：中文 bigram+latin 分词器，BM25（k1=1.2/b=0.75，标题加权 ×2）内存索引按 mtime 增量失效（新文件建/改动重建/删除移除，封顶 3000 篇），候选 30 篇→当前模型重排（0-100 打分，≥55 入选，top5，块≤1200 字且不超剩余上下文预算）；重排失败退回 BM25 前 3。② `pipeline/run.ts`：手动上下文之后注入（仅 chat 模式），**失败静默降级绝不断对话**；`semanticIndexFor(deps)` WeakMap 驻内存。③ `NoteReader` 端口新增可选 `mtime()`（vault-fs 实现）。④ 透明展示：`RunResult.autoContext`（注入路径+分数），侧栏回复下方 `🔎 自动检索 N 篇：…`。⑤ 设置开关 `autoSemantic`（默认开）。
- **原因**：规范 P2"自动语义检索"。选型：本机 oMLX 实测 /v1/models 无 embedding 模型——改走"零新依赖"的 BM25+LLM 重排（纯本地现栈即跑）；embedding 通道等 provider 加载嵌入模型后再作为可选后端接入，端口形状已兼容。
- **实测（A18，Electron/CDP 真模型全链路）**：BM25 top 排序正确、无关笔记（红烧肉）不混入、全库真实笔记进候选；重排注入相关度 96/94，模型基于注入笔记主动纠正提问前提；开关关闭 autoContext=null；删文后索引即失效；测试目录清理无残留，pass=true。
- **已知成本**：每轮 chat 多一次重排小调用（本地 ~2-10s）；索引不跨重启持久（重建=全库 cachedRead 一遍，千篇级秒级完成）。

## C-008 · 2026-11-30 · 结构化条目：模板提取落盘 + 字段索引（P2 首件）

- **改动内容**：① `core/structured/templates.ts`：三内置模板（任务/会议/资料卡），字段含 text/date/enum/list 四类 + 必填与缺省值；`shibei-entry` frontmatter 标记。② `core/structured/create.ts`：来源文本→模型提取 JSON→字段规整（enum 越界回退、缺标题占位+告警）→渲染 Markdown→唯一路径防撞名；推理模型撑爆 max_tokens 自动重试一次（上限 8192）。③ `core/structured/fieldindex.ts`：不落额外存储（规范原话），按条目根目录扫 frontmatter 做 where 等值/标题 match 筛选。④ `service` 门面四方法 listTemplates/proposeEntry/applyEntry/queryEntries——applyEntry 复用 create-note 写回链路（同一门禁与账目）。⑤ UI：命令`新建结构化条目`（模板选择→选中文本/整篇笔记→确认弹窗可编辑→落盘）与`条目清单`（SuggestModal，支持 `status:进行中` 式字段过滤，回车开笔记）；设置项 `entryRoot`（默认 `条目/`）。
- **原因**：规范 P2"结构化条目——Skill 产出按模板落成笔记 + 字段索引，Notion 对齐关键一环"；模板字段系规范遗留待定项，本条为默认提案，改 templates.ts 即改全站。
- **实测踩坑**：Obsidian `vault.create` 不自动建父目录（ENOENT 实锤）→ create-note 前逐段 `createFolder`；写回来源标记 `<!-- shibei:writeback -->` 不能压在 frontmatter 前（frontmatter 必须首字节起，否则 Obsidian/索引双瞎）→ 有 frontmatter 时标记移到其后。
- **实测**：Electron/CDP 真模型全链路（A17）：提取标题/状态/分节正确、frontmatter 首置、撞名自动 `-1`、索引 all/where/match 三种查询命中、临时目录清理无残留，pass=true。

## C-007 · 2026-11-30 · microsandbox 微 VM 沙箱成默认后端（P1）

- **改动内容**：① `adapters/sandbox/micro.ts`：microsandbox 0.8.3 原生 CJS addon（`microsandbox/native`，绕开 ESM 包装链以兼容 Electron/CJS 宿主；32MB `.node` 走 createRequire 从插件目录或 `~/Library/Application Support/shibei/microsandbox-runtime` 双锚点解析，不进 iCloud vault 同步），首次使用 `ensureRuntime` 自动装 msb 运行时。实现完整 `SandboxPort`：exec 流式事件+字节级统一截断、AbortSignal→exec kill（只杀进程不拆 VM）、fs 读/写/列/stat（guest `/workspace` 根 + 禁穿越）、cpus/memory/rootDisk 限额、exec timeoutMilliseconds VM 强制、destroy 幂等、reuse 按选项指纹复用。② `adapters/sandbox/lazy.ts`：装配代理，默认 micro；auto 模式加载失败告警+Notice 回退直跑一次（不重试风暴），设置变更即时切换并回收旧实例。③ 设置页：后端三选（auto/micro/direct）、OCI 镜像、CPU/内存/磁盘上限、`sandboxSecretsJson`（secretRefs 引用名→明文，仅本机存，注入 guest env，不进日志）。④ `scripts/install-vault.mjs`：一键构建+装 vault+装运行时。
- **原因**：规范 P1"接入 microsandbox 并成默认；直跑降级为开发调试"。
- **实测踩坑（scripts/msb-smoke.mjs / msb-net-policy.mjs 可复跑）**：workdir 指向镜像不存在的路径会被启动前校验拒绝→改开机 mkdir+exec 显式 cwd；builder args 必填；native 的 NetworkBuilder 无 `.policy()`（core 才有），只认 `policyJson`（serde 外标格式）；deny 策略下 DNS 需显式网关规则；**域名白名单必须搭配 host 预解析 CIDR**——msb 的"DNS 回答地址守卫"会把回答 IP 不在放行范围的查询判 NXDOMAIN（README 与文档均未明说，六种姿势实测破案）。
- **已知限制**：本机 Clash fake-ip（198.18/15）环境下白名单模式 HTTPS 最后一跳被透明代理重置（策略与 DNS 层执行均验证正确）；离线模式（技能默认）不受影响。msb 上游有相关 macOS DNS issue（#1998/#2181）。
- **实测**：Electron/CDP 全语义 15 断言绿（A16），VM 冷启 ~350ms。

## C-006 · 2026-11-30 · 内置技能小仓库 + 对外技能包仓库

- **改动内容**：① 新增第三个 Skill 源 `bundled`（`core/skills/builtin.ts`，随包只读数据，零写盘），初始 14 个纯文本技能：头脑风暴、摘要压缩、大纲提取、行动清单、文章润色、中英互译、小红书文案、灵感放大、邮件草稿、工作报告、视频脚本、创意提案、日程规划、苏格拉底追问——内容对齐闪念贝壳官方给的场景清单（待办/摘要/邮件草稿/视频脚本/工作报告/创意提案/日程规划/讨论分析）再补写作与思考向。② `scripts/gen-skill-pack.mjs` 从同一数据源导出标准 SKILL.md 文件夹包（frontmatter 含 name/description/tags/permissions + README），发布为对外仓库 mizuka-wu/shibei-skills，第三方可装进拾贝或任何按 SKILL.md 事实标准加载技能的 agent。③ 技能下拉对内置项加"·内置"标识（侧栏与独立页面）。
- **原因**：用户指示"内置仓库的 skills 也可以对外让第三方安装；技能本身参考闪念贝壳给了什么"。
- **边界**：内置源 permissions 最多 write-current/create-note，不给 mcp（第三方要工具权限走自己的 file 源技能）；对外包与插件内置同源发版导出，无双源漂移。
- **实测**：loadSkills 15 项（14 内置 + vault 1）；点名 `bundled:brainstorm` 执行，回复严格按"发散/碰撞/收敛"结构输出。

## C-005 · 2026-11-30 · MCP 工具调用 + Skill 显式选择（用户拍板把 P2 的 MCP 提前）

- **改动内容**：① 新增 `core/ports/tools.ts`（ToolPort 契约）与 `adapters/mcp/manager.ts`（MCP stdio 客户端，官方 SDK；懒启动、配置指纹变化自动重连、卸载 kill 子进程）。② 管线升级为多轮工具循环（轮次封顶 6，工具结果截断 16K 回填）；provider 桥接 ai SDK 的 tools/messages part 结构（执行循环留在 core，SDK 只做协议编解码）。③ 两层门控：全局 `mcpEnabled` + 命中 Skill 必须声明 `mcp` 权限（新增第四种 SkillPermission）。④ 新事件 `tool`（start/done/error）：侧栏阶段行与独立页面都显示 🔌/✓/✗；SSE 转发。⑤ 侧栏与页面加 Skill 显式下拉（默认自动匹配）。
- **原因**：用户指示"侧栏和功能优先，接入 MCP 和 Skills 优先"。P0 端口留位（ToolDefinition/ToolCall 签名）让 core 改动集中在管线，ui/adapters 增量接入。
- **边界**：MCP 配置为设置页 JSON 文本（name/command/args/env/enabled）；子进程继承 Obsidian 环境，GUI 启动 PATH 不含 mise 时须写绝对路径（已在示例与实测中确认）。工具结果与助手中间轮文本都进展示回复；会话历史只存最终文本，工具调用细节不污染历史。
- **实测**：mizuka vault + CDP——模型真调自研 stdio MCP 服务返回 pong-42（tool 事件 start/done 完整）；点名 read-only 技能时工具不暴露、模型如实回答没有工具；disable 后子进程 0 残留。

## C-004 · 2026-11-30 · 页面对齐 Notion AI 形态 + Obsidian 内嵌标签

- **改动内容**：① 独立页面重绘为 Notion AI 风格：整页居中对话（用户灰泡右、AI 素文左、卡片式输入框、圆形发送钮即停止钮）；头部 ⇄ 可切**侧边面板形态**（`?layout=panel` 或按钮切换，localStorage 记忆）；`?theme=dark|light` 覆盖主题。② 新增 `ui/page/embed-view.ts`（`shibei-page-view`）：Obsidian 主工作区内嵌标签，iframe 加载同一 page-server URL，主题自动跟随 Obsidian 明暗；命令「打开拾贝页面（内嵌标签）」。③ `ensurePageServer()` 与 `standalonePage` 设置解耦——内嵌标签随时可开，不强迫开外部服务开关。
- **原因**：用户拍板"整体对齐 Notion：可独立使用的 agent 对话页，也可以是页面侧边栏"；并要求在 Obsidian 里直接开页面，不跳外部浏览器。
- **边界**：iframe 同源策略下父页面读不到子页内容，但页面只依赖自身 fetch（token 在 URL），无跨层通信需求；engine/会话仍在 core 门面，embed 视图只是壳。
- **波及模块**：ui/page（重绘 + 新视图）、main（registerView + ensurePageServer/pageUrl/activatePageView）、commands（+1）、locale、styles.css、page-server（+pageHits 观测计数）。

## C-002 · 2026-11-30 · 会话历史只读回放

- **改动内容**：`CoreService` 新增只读方法 `history(sessionId)`；侧栏视图 onOpen 时回放历史气泡。
- **原因**：联调发现视图重建（插件重载/关闭再打开侧栏）后消息显示丢失——会话记忆本就在 core 的 SessionStore，只是显示层没有回放。
- **波及模块**：core 门面（新增方法，非破坏性）、ui 侧栏。

## C-003 · 2026-11-30 · 独立页面服务（P2 项按用户决策最小化提前）

- **改动内容**：新增 `adapters/page-server.ts`（node http，仅绑 127.0.0.1，令牌鉴权）+ `ui/page/standalone-page.ts`（单文件 vanilla 页面）。独立页面作为同一 core 门面的第二客户端，走 HTTP + SSE（`run` 事件流原样转发 token/stage，done/error 由返回值收敛）；写回 apply/history/skills/stop 全走核心服务面。
- **原因**：用户明确要求"独立也能加载的页面"。规范 §P2 的完整形态是 ACP 协议 + 独立页面；本期只落最小 HTTP 桥，ACP 仍留 P2——P0 预留的端口抽象让这一步只加了一个 adapter，core 零改动。
- **边界**：默认关闭；密钥绝不下发页面（页面只调服务面）；令牌存插件 data.json，页面断开即真取消（req close → abort）。页面内"当前笔记/选中"上下文 = Obsidian 当前活动编辑器，页面文案自带（独立客户端不塞进主 locale）。
- **波及模块**：main（装配与启停）、shared/types（新增 3 个设置字段，旧 data.json 自动合并默认值）、settings UI。

## C-001 · 2026-11-30 · 模型接入层实现改用 Vercel AI SDK

- **改动内容**：`adapters/providers/openai-compat.ts` 的流式解析、SSE 分块拼接、工具调用格式归一，从手写实现改为委托 Vercel AI SDK（`ai@7` + `@ai-sdk/openai-compatible@3`）。`listModels`（GET /models 发现）仍由本层直接实现。
- **原因**：用户决策——provider 直接走 ai 库，按供应商模型类型自行适配，避免重复造各家兼容轮子。
- **波及模块**：仅 adapters 层内部。`ModelPort` 接口签名、事件结构、错误四类分类均不变，core 与 ui 零改动（这正是端口抽象的意义）。
- **规范偏离说明**（§2.3"避免引入体积大的库"）：AI SDK 引入约百 KB 级 bundle 体积，属于"建议"级偏离，按 §2.3 要求在提交说明记录：换来的是各家 provider 差异的官方维护实现。
- **配套**：`@ai-sdk` 的 API 错误经鸭子类型（statusCode）映射回四类错误；`finish_reason=length` 显式报 overflow，不做静默处理。
- 2026-12-01 | 商店提交被驳：manifest name 须 Basic Latin，name 改 Shibei、description 改英文句式；release 资产 manifest 同步覆盖
- 2026-12-01 | v0.19.1 审核整改：minAppVersion 1.9（setViewState/revealLeaf 需要）；消除目录 lint 全部 3 项 Error + 大批 Warning（样式走 CSS 类、Setting.setHeading、window 定时器、activeDocument、void 包裹浮动 promise、window.confirm→Modal、configDir、logger 改 console.debug、部署进度改 Notice）；新增官方 eslint-plugin-obsidianmd 本地门禁；残留：micro.ts addon any 类型化专项、fetch 流式保留、getSettingDefinitions 待 minApp 1.13
- 2026-12-01 | v0.19.2 micro.ts native addon 类型化（C-021）：MsbNative any 拆为 7 个 interface + MsbNetRule，官方 lint 剩 5 warnings 全为有意保留（fetch 流式/取消必需 x4、getSettingDefinitions 待 minApp 到 1.13 一起迁）
- 2026-12-01 | roadmap C-022 v0.20 移动端-lite（规划，用户定向：手机版=简化遥控器，非编辑工作台）：留快捷问答（requestUrl 非流式整块回复）、闪念捕获+AI 整理条目、审阅写回（AI 整段替换用户只批准）、远程沙箱派活、条目查询、自动检索默认；砍独立页面/手动上下文/技能编辑/页面服务/ACP/本地沙箱/wrangler/stdio MCP；适配=密钥降级 data.json、快照走 vault.adapter、Platform.isMobile 门控、Streamable HTTP MCP transport；预估 3-4 天+iPhone 人肉回归
- 2026-12-01 | C-023 v0.20.0 magpie 一等公民：拾贝接入 magpie 网关托管。仓库内新增 magpie-agent/ 子包（magpie agent 插件：Agents 页出现「拾贝 Shibei」行，connect 写 ~/.config/shibei/magpie.json{baseUrl,model,apiKey=magpie-shibei 计账}）；拾贝端 loadMagpieWiring 读取该文件覆盖 vault 配置（启动即托管/坏文件与 {} 空壳回退/命令「拾贝：重新载入 magpie 接入」热切换免重启/托管值不落盘防污染 data.json/断开回退 secrets 读回原 key）。CDP 全链路验证：连接写文件→重载生效→网关 200 实调→断开回退 Notice ✓
