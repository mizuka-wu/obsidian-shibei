import { defineConfig } from 'vitepress';

export default defineConfig({
  base: '/obsidian-shibei/',
  lang: 'zh-CN',
  title: '拾贝 Shibei 开发文档',
  description: 'Obsidian AI 侧栏插件「拾贝 Shibei」的架构、模块与开发指南',
  lastUpdated: true,
  srcExclude: ['**/README.md'],
  themeConfig: {
    nav: [
      { text: '首页', link: '/' },
      { text: '指南', link: '/guide/architecture' },
      { text: '功能', link: '/features/search' },
      { text: '变更', link: '/changes-log' },
    ],
    sidebar: [
      {
        text: '指南',
        items: [
          { text: '架构与分层', link: '/guide/architecture' },
          { text: '开发工作流', link: '/guide/development' },
          { text: '模块地图', link: '/guide/modules' },
          { text: '设置项参考', link: '/guide/settings' },
        ],
      },
      {
        text: '功能设计',
        items: [
          { text: '语义检索（agent-wiki 导航）', link: '/features/search' },
          { text: '技能与权限门控', link: '/features/skills' },
          { text: '沙箱（microsandbox）', link: '/features/sandbox' },
          { text: '远程沙箱（sandboxd / Worker）', link: '/features/remote-sandbox' },
          { text: '云扩展（Cloudflare Workers）', link: '/features/cloud-ext' },
          { text: '写回·快照·逐块回退', link: '/features/writeback' },
          { text: '独立页面与 ACP', link: '/features/page-acp' },
          { text: '密钥存储', link: '/features/secrets' },
        ],
      },
      {
        text: '账目与规范',
        items: [
          { text: '变更账目（CHANGES）', link: '/changes-log' },
          { text: '规范 v2 源笔记', link: '/spec-notes' },
        ],
      },
    ],
    outline: { level: [2, 3] },
    socialLinks: [{ icon: 'github', link: 'https://github.com/mizuka-wu/obsidian-shibei' }],
  },
});
