# 写回 · 快照 · 逐块回退

## 写回三形态（`core/patch/plan.ts` → `adapters/editor-writeback.ts`）

模型产出 `WritebackPlan`（含多个 `WritebackOperation`），在侧栏确认后应用：替换选区 / **锚文本精确替换（replace-anchor，C-018）** / 追加到笔记 / 新建笔记。**限 vault 内 `.md`，路径规范化拒绝 `..` 穿越。**

## 跨文件精确编辑（C-018）

一次计划可以带多个操作、跨多篇笔记。`replace-anchor` 用 `anchor` 字段做定位：目标文件里**原文连续且唯一**的片段，校验层强制唯一——出现 0 次（文件变了/抄写不精确）或多次（宁可不写也不猜）都拒绝执行。打开着的笔记走 `editor.replaceRange`（Ctrl+Z 保留），未打开的走 `vault.process` 原子改写（快照兜底）。执行器注册在 `core/patch/executors.ts`，权限走 `write-notes`。

四条铁律：

1. 全走 Obsidian editor API——用户 Ctrl+Z 能撤销，禁止 fs 覆写
2. 应用前先快照（`autoSnapshot`），**快照失败必须中止写回**
3. 快照存插件 data 目录，不进 vault 正文
4. 新建笔记时 frontmatter 必须首字节（否则 Obsidian 解析失明），来源标记放 frontmatter **之后**；`vault.create` 不建父目录，先 `ensureFolder()` 逐段补

## 快照回滚

每次写回自动留版本，`拾贝：回滚当前笔记` 可还原。

## 逐块回退（C-011）

全有或全无太糙。`versioning/diff.ts` 把"现文件 vs 最近快照"的差异切成 hunk 块（`diffHunks`，连续改动归一块），弹窗里**每块一个勾选框**：要还原哪块勾哪块，没勾的字节不动；全勾即整份回滚。

四重安全（`previewRollbackBlocks` / `applyRollbackBlocks`）：

1. **预览带哈希**：返回 `currentHash`（djb2），预览即快照了"你看的是哪个版本"
2. **应用时重算 diff**：笔记在预览后被改过 → 哈希不符直接拒绝，防对旧预览误覆盖
3. **动手前先快照**：还原本身也是一次写回，也可再回退
4. editor API 保撤销

块标签格式：`块 N · 现文件 L{cur} ↔ 快照 L{snap}`，每块默认显示 6 行，超出报"…另有 N 行"。

## 验收注记（A20 踩坑）

连续回滚场景下"最近快照"是**上次还原前自动存的那份**，写断言先想清楚对比基准——A20 最初期望值算错过一次（代码对，期望错）。
