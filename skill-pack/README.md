# 拾贝 Skills Pack

「拾贝 Shibei」Obsidian 插件随包发布的技能小仓库（纯文本指令，无代码、无外部依赖），共 14 个。
纯给 SKILL.md 事实标准写的——拾贝能用，别的 Agent 也能用。

## 装进拾贝（Obsidian 插件）

1. 把本仓库的技能文件夹（每个含 SKILL.md）整体拷进 vault 内某目录，例如 `skills/`；
2. 拾贝设置 →「Skill 目录」填该目录路径；
3. 侧栏/独立页面的技能下拉立刻可见，描述自动匹配也生效。

## 装进其他 Agent

Claude Code、Hermes 或任何按 SKILL.md 事实标准加载技能的 agent：把想要的那几个文件夹拷进它的 skills 目录即可。
frontmatter 里的 `permissions` 字段（read / write-current / create-note / mcp）是拾贝的权限门控约定，其他 agent 可忽略或自行解释。

## 技能清单

| 技能 | 说明 | 权限声明 |
| --- | --- | --- |
| 头脑风暴 | 对一个主题快速发散再多轮收敛，产出可行动的想法清单 | read |
| 摘要压缩 | 把长文压缩成一句话、要点、详版三层摘要 | read |
| 大纲提取 | 把文章或笔记提炼成层级大纲，并指出结构缺口 | read |
| 行动清单 | 从笔记、会议记录里抽取待办事项，标注事项、负责人与建议优先级 | read |
| 文章润色 | 保留作者口吻地润色文字：删冗余、拆长句、统一术语，并附改动说明 | read / write-current |
| 中英互译 | 中文英文双向互译，忠实通顺，关键术语保留原文 | read / write-current |
| 小红书文案 | 把素材改写成小红书帖子：3 个钩子标题备选 + 正文 + 话题标签 | read / write-current / create-note |
| 灵感放大 | 像思考伙伴一样把一个闪念想法拆解成多角度分析与可行动计划 | read |
| 邮件草稿 | 按上下文写出得体清楚的中文或英文邮件草稿 | read / write-current |
| 工作报告 | 把零散笔记整理成结构化周报或月报：进展、成果、进行中、风险、下一步 | read / write-current / create-note |
| 视频脚本 | 把主题或素材写成带分镜提示与时间线的口播视频脚本 | read / write-current / create-note |
| 创意提案 | 把一个点子扩写成结构化提案：背景、目标、方案、步骤、资源、风险 | read / write-current / create-note |
| 日程规划 | 把目标拆解为里程碑、时间表和今天的第一步行动 | read / write-current / create-note |
| 苏格拉底追问 | 不直接给答案，每次只提一个问题，帮用户把模糊想法想清楚 | read |

## 与插件的关系

本仓库由插件仓库 `src/core/skills/builtin.ts` 单一数据源经 `scripts/gen-skill-pack.mjs` 在发版时导出；
插件内置（bundled 源）与本仓库内容同源。想魔改：拷走随便改，改完的就是你的 file 源技能。

License: MIT · 插件主页：https://github.com/mizuka-wu/obsidian-shibei
