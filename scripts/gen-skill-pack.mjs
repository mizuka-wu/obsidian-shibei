// scripts/gen-skill-pack.mjs —— 从唯一数据源 src/core/skills/builtin.ts 导出可对外安装的 SKILL.md 技能包
// 用法：node scripts/gen-skill-pack.mjs [输出目录，默认 dist/skill-pack]
import { build } from 'esbuild';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const outDir = resolve(process.argv[2] ?? 'dist/skill-pack');
const tmp = mkdtempSync(join(tmpdir(), 'sbpack-'));
const entry = join(tmp, 'entry.mjs');
writeFileSync(entry, `export { BUNDLED_SKILLS } from ${JSON.stringify(resolve('src/core/skills/builtin.ts'))};\n`);
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'node', outfile: join(tmp, 'out.mjs'), logLevel: 'silent' });
const { BUNDLED_SKILLS } = await import(pathToFileURL(join(tmp, 'out.mjs')).href);
rmSync(tmp, { recursive: true, force: true });

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

for (const s of BUNDLED_SKILLS) {
  mkdirSync(join(outDir, s.slug));
  const fm = [
    '---',
    `name: ${s.name}`,
    `description: ${s.description}`,
    `tags: [${s.tags.join(', ')}]`,
    `permissions: [${s.permissions.join(', ')}]`,
    '---',
  ].join('\n');
  writeFileSync(join(outDir, s.slug, 'SKILL.md'), `${fm}\n\n${s.instructions}\n`);
}

const table = [
  '| 技能 | 说明 | 权限声明 |',
  '| --- | --- | --- |',
  ...BUNDLED_SKILLS.map((s) => `| ${s.name} | ${s.description} | ${s.permissions.join(' / ')} |`),
].join('\n');

writeFileSync(
  join(outDir, 'README.md'),
  `# 拾贝 Skills Pack

「拾贝 Shibei」Obsidian 插件随包发布的技能小仓库（纯文本指令，无代码、无外部依赖），共 ${BUNDLED_SKILLS.length} 个。
纯给 SKILL.md 事实标准写的——拾贝能用，别的 Agent 也能用。

## 装进拾贝（Obsidian 插件）

1. 把本仓库的技能文件夹（每个含 SKILL.md）整体拷进 vault 内某目录，例如 \`skills/\`；
2. 拾贝设置 →「Skill 目录」填该目录路径；
3. 侧栏/独立页面的技能下拉立刻可见，描述自动匹配也生效。

## 装进其他 Agent

Claude Code、Hermes 或任何按 SKILL.md 事实标准加载技能的 agent：把想要的那几个文件夹拷进它的 skills 目录即可。
frontmatter 里的 \`permissions\` 字段（read / write-current / create-note / mcp）是拾贝的权限门控约定，其他 agent 可忽略或自行解释。

## 技能清单

${table}

## 与插件的关系

本仓库由插件仓库 \`src/core/skills/builtin.ts\` 单一数据源经 \`scripts/gen-skill-pack.mjs\` 在发版时导出；
插件内置（bundled 源）与本仓库内容同源。想魔改：拷走随便改，改完的就是你的 file 源技能。

License: MIT · 插件主页：https://github.com/mizuka-wu/obsidian-shibei
`,
);

console.log(`generated ${BUNDLED_SKILLS.length} skills → ${outDir}`);
