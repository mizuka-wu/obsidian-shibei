// scripts/check-community.mjs —— 社区提交「同款扫描」本地化（C-052）
// 把官方提交要求里可机械核验的项全部前置到本地/CI/发版前，别等社区机器人打回来。
// 用法：node scripts/check-community.mjs [--local]（--local 跳过 GitHub 远端检查）
// 远端检查依赖 gh CLI（已登录或 GH_TOKEN）。
import { execSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';

const local = process.argv.includes('--local');
const results = [];
const ok = (name, detail = '') => results.push({ name, ok: true, detail });
const bad = (name, detail = '') => results.push({ name, ok: false, detail });
const warn = (name, detail = '') => results.push({ name, ok: null, detail });
const sh = (cmd) => execSync(cmd, { encoding: 'utf8' }).trim();

const manifest = JSON.parse(readFileSync('manifest.json', 'utf8'));
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const versions = JSON.parse(readFileSync('versions.json', 'utf8'));
const V = manifest.version;

// ── 版本一致性 ──
if (/^[0-9]+\.[0-9]+\.[0-9]+$/.test(V)) ok('manifest.version 裸三段数字', V);
else bad('manifest.version 裸三段数字', `got ${V}（禁止 v 前缀/后缀）`);
if (pkg.version === V) ok('package.json 版本一致', V);
else bad('package.json 版本一致', `package=${pkg.version} manifest=${V}`);
if (Object.prototype.hasOwnProperty.call(versions, V)) ok('versions.json 已登记当前版本', V);
else bad('versions.json 已登记当前版本', `缺 ${V} —— 必须在打 tag 之前写入（机器人扫 HEAD）`);

// ── manifest 字段规矩 ──
if (manifest.id && manifest.id === manifest.id.toLowerCase() && !manifest.id.includes('obsidian') && !manifest.id.endsWith('plugin')) ok('id 合规', manifest.id);
else bad('id 合规', `got ${manifest.id}（全小写/不含 obsidian/不以 plugin 结尾）`);
if (/^[\x20-\x7E]+$/.test(manifest.name) && /^[A-Za-z0-9 +\-().]+$/.test(manifest.name)) ok('name Basic Latin 合规', manifest.name);
else bad('name Basic Latin 合规', `got ${manifest.name}（仅 ASCII，标点限 - + ( )）`);
const d = manifest.description || '';
if (d.endsWith('.') && d.length <= 250 && /^[\x20-\x7E]+$/.test(d)) ok('description 格式合规', `${d.length} chars`);
else bad('description 格式合规', `句号结尾=${d.endsWith('.')} 长度=${d.length} ASCII=${/^[\x20-\x7E]+$/.test(d)}`);
if (manifest.isDesktopOnly === true) ok('isDesktopOnly=true（用了 Node/Electron API）');
else warn('isDesktopOnly', `got ${manifest.isDesktopOnly}`);

// ── 仓库配套 ──
if (existsSync('LICENSE') || existsSync('LICENSE.md')) ok('LICENSE 文件存在');
else bad('LICENSE 文件存在', '仓库根缺 LICENSE');
try {
  const readme = readFileSync('README.md', 'utf8');
  const hasEn = /Network Use Disclosure/i.test(readme);
  const hasZh = readme.includes('网络使用声明');
  if (hasEn && hasZh) ok('README 网络使用声明（中英）');
  else bad('README 网络使用声明（中英）', `EN=${hasEn} ZH=${hasZh}`);
} catch {
  bad('README 网络使用声明（中英）', 'README.md 读取失败');
}

// ── git tag ↔ versions.json 全历史（只核版本类 tag；agent-v* 等子包 tag 跳过）──
try {
  const allTags = sh('git tag -l').split('\n').map((t) => t.trim()).filter(Boolean);
  const verTags = allTags.filter((t) => /^v?[0-9]+\.[0-9]+\.[0-9]+$/.test(t));
  const otherTags = allTags.filter((t) => !/^v?[0-9]+\.[0-9]+\.[0-9]+$/.test(t));
  const missing = verTags.map((t) => t.replace(/^v/, '')).filter((t) => !(t in versions));
  if (missing.length === 0) ok('versions.json 覆盖全部版本 tag', `${verTags.length} 个版本 tag`);
  else bad('versions.json 覆盖全部版本 tag', `缺 ${missing.join(', ')}`);
  if (otherTags.length) ok('非版本 tag 跳过核账', otherTags.join(', '));
  const vpre = verTags.filter((t) => t.startsWith('v'));
  if (vpre.length) warn('历史 v 前缀 tag（grandfathered，新 tag 禁 v）', `${vpre.length} 个：${vpre.slice(0, 5).join(', ')}…`);
} catch (e) {
  warn('git tag 检查', String(e).slice(0, 80));
}

// ── 远端：latest release 与三资产（机器人真的会去看）──
if (!local) {
  try {
    const rel = JSON.parse(sh(`gh release view --json tagName,assets,isDraft,isPrerelease`));
    const stripV = (t) => t.replace(/^v/, '');
    const cmp = (a, b) => {
      const pa = stripV(a).split('.').map(Number);
      const pb = stripV(b).split('.').map(Number);
      for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
      return 0;
    };
    if (rel.tagName === V) ok('最新 release tag == manifest.version', rel.tagName);
    else if (cmp(rel.tagName, V) < 0) warn('最新 release tag == manifest.version', `release=${rel.tagName} < manifest=${V}——待发版本，发完必须追平`);
    else bad('最新 release tag == manifest.version', `release=${rel.tagName} > manifest=${V}（目录解析 HEAD，必须一致）`);
    if (!rel.tagName.startsWith('v')) ok('最新 release tag 无 v 前缀');
    else bad('最新 release tag 无 v 前缀', rel.tagName);
    const names = rel.assets.map((a) => a.name);
    const need = ['main.js', 'manifest.json', 'styles.css'];
    const lack = need.filter((n) => !names.includes(n));
    if (lack.length === 0) ok('三资产齐（main.js/manifest.json/styles.css）');
    else bad('三资产齐', `缺 ${lack.join(', ')}`);
    if (!rel.isDraft && !rel.isPrerelease) ok('release 非 draft/prerelease');
    else bad('release 非 draft/prerelease', `draft=${rel.isDraft} prerelease=${rel.isPrerelease}`);
  } catch (e) {
    bad('远端 release 检查（gh）', String(e).slice(0, 120));
  }
}

// ── 报告 ──
let fails = 0;
for (const r of results) {
  const mark = r.ok === true ? '✓' : r.ok === null ? '⚠' : '✗';
  if (r.ok === false) fails++;
  console.log(`${mark} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
}
console.log(fails === 0 ? `\n✓ 社区体检通过（${results.length} 项）` : `\n✗ ${fails} 项不过——这就是社区扫描会打回的东西`);
process.exit(fails === 0 ? 0 : 1);
