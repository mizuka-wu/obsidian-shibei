# 技能与权限门控

## 三个来源

| 来源 | 位置 | 说明 |
|---|---|---|
| file | 设置的 `skillDirs`（vault 相对路径） | 用户自建技能文件夹 |
| note | vault 内笔记 | 以笔记正文为技能体 |
| bundled | `src/core/skills/builtin.ts` | 内置 14 个纯文本技能（头脑风暴、拆任务等），id 前缀 `bundled:`。**C-016 起为可选目录**：默认不生效，设置页「技能管理」逐个开关安装 |

**单一真源**：内置技能只改 `builtin.ts`，`pnpm skills:pack` 一键再生成本仓 `skill-pack/` 目录（14 个标准 SKILL.md 文件夹 + README，MIT），禁止两头改。

## 权限门控（C-005）

技能 frontmatter 声明 `permissions`，运行时按声明放行工具，声明范围外的操作**在计划生成阶段就拒绝**（不是执行阶段补救）。

- 权限枚举：`read` / `write-current`（动当前笔记）/ `write-notes`（跨文件精确替换 replace-anchor，C-018）/ `create-note` / `mcp`
- 内置技能 permissions 上限：`write-current` / `create-note`，**不给 mcp**
- `secretRefs` 声明的密钥引用名，从设置 `sandboxSecretsJson` 解析后注入沙箱环境变量——明文不进上下文、不进日志

## 设计立场

技能就是"带权限声明的提示词包"，不做包管理、不做远程市场——第三方要分发就 clone 本仓拿 `skill-pack/`，用户拷进 `skillDirs` 目录即装。
