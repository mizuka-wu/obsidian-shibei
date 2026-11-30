// 文档站构建前置：把根目录的账目/规范笔记同步进 docs/（生成物，gitignore）
import { writeFileSync, readFileSync } from 'node:fs';

const fm = (title) => `---\ntitle: ${title}\n---\n\n<!-- 由 scripts/sync-docs.mjs 从源文件同步，勿手改 -->\n\n`;

const map = [
  ['docs/CHANGES.md', 'docs/changes-log.md', '变更账目'],
  ['docs/spec-v2-source-notes.md', 'docs/spec-notes.md', '规范 v2 源笔记'],
];
for (const [src, dst, title] of map) {
  writeFileSync(dst, fm(title) + readFileSync(src, 'utf8'));
  console.log('synced', src, '->', dst);
}
