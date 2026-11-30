---
title: 拾贝 Shibei
---

# 拾贝 Shibei

Obsidian 右侧栏 AI 插件：多轮对话、Notion 风格独立页面、技能/MCP、微 VM 沙箱，写回永远保留撤销。

<div class="VPSidebar" style="display:none"></div>

- 仓库：[mizuka-wu/obsidian-shibei](https://github.com/mizuka-wu/obsidian-shibei)
- 内置技能对外包：本仓 `skill-pack/` 目录（`pnpm skills:pack` 再生成）
- 发版：Releases 四件套 `main.js / manifest.json / styles.css / acp/shibei-acp.cjs`

## 五分钟认知

| 主题 | 一句话 |
|---|---|
| 架构 | `shared / core / adapters / ui` 四层，core 禁 import obsidian（CI 拦截） |
| 模型 | Vercel AI SDK + OpenAI 兼容端点，推荐指本机 magpie 网关 |
| 检索 | 零 embedding：全库目录页 → 模型当导航员挑页 → 整页注入（agent-wiki 模式） |
| 技能 | 文件/笔记/内置三源 + 权限门控；内置 14 个纯文本技能可对外安装 |
| 沙箱 | microsandbox 微 VM 默认后端，域名白名单三件套出网 |
| 写回 | 全走 editor API 保 Ctrl+Z；写回前快照；支持逐块回退（勾选式） |
| 条目 | Notion 式结构化条目：模型提字段 → frontmatter 落盘 → 字段索引查询 |
| 外部接入 | 独立页面服务（localhost+令牌+SSE）→ ACP 桥可直连 Zed |
| 密钥 | 只存 `~/.config/shibei/secrets.json`（0600），不进 iCloud vault |

## 文档地图

- **指南**：架构分层、开发工作流（构建/装机/CDP 联调/发版）、模块地图、设置项参考
- **功能设计**：六个子系统的动机与机制
- **账目**：C-001 起的全部变更记账、规范 v2 源笔记
