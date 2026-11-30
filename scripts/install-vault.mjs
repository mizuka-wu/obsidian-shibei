// 装插件到 vault + microsandbox 运行时到本机共享目录。
// 用法：node scripts/install-vault.mjs [--vault <vault路径>] [--runtime-only] [--no-build]
// 运行时落点 ~/Library/Application Support/shibei/microsandbox-runtime（不进 iCloud vault）。
import { copyFileSync, existsSync, mkdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { execSync } from 'node:child_process';
import process from 'node:process';

const args = process.argv.slice(2);
const argOf = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');

function findVault() {
  const given = argOf('--vault');
  if (given) return given;
  const docs = join(homedir(), 'Library', 'Mobile Documents', 'iCloud~md~obsidian', 'Documents');
  if (existsSync(docs)) {
    for (const name of ['mizuka']) {
      const p = join(docs, name, '.obsidian', 'plugins', 'shibei');
      if (existsSync(join(docs, name))) return join(docs, name);
    }
  }
  throw new Error('找不到 vault：用 --vault <路径> 指定');
}

function copyIfChanged(src, dest) {
  mkdirSync(dirnameOf(dest), { recursive: true });
  if (existsSync(dest) && statSync(dest).size === statSync(src).size) {
    console.log('跳过（同大小）', dest);
    return;
  }
  copyFileSync(src, dest);
  console.log('复制', dest);
}
function dirnameOf(p) {
  return p.slice(0, p.lastIndexOf('/'));
}

if (!args.includes('--runtime-only')) {
  if (!args.includes('--no-build')) {
    execSync('npm run build', { cwd: root, stdio: 'inherit' });
  }
  const vault = findVault();
  const dest = join(vault, '.obsidian', 'plugins', 'shibei');
  for (const f of ['main.js', 'manifest.json', 'styles.css']) copyFileSync(join(root, f), join(dest, f));
  mkdirSync(join(dest, 'acp'), { recursive: true });
  copyFileSync(join(root, 'acp', 'shibei-acp.cjs'), join(dest, 'acp', 'shibei-acp.cjs'));
  console.log('插件三件套已装：', dest);
}

// 运行时：microsandbox 包壳 + darwin-arm64 .node 放 native/ 旁（加载器第一分支命中）
const rp = (p) => realpathSync(join(root, 'node_modules', p));
const msb = rp('microsandbox');
const plat = rp('@superradcompany/microsandbox-darwin-arm64');
const runtime = join(homedir(), 'Library', 'Application Support', 'shibei', 'microsandbox-runtime', 'node_modules', 'microsandbox');
copyIfChanged(join(msb, 'package.json'), join(runtime, 'package.json'));
copyIfChanged(join(msb, 'native', 'index.cjs'), join(runtime, 'native', 'index.cjs'));
copyIfChanged(join(plat, 'microsandbox.darwin-arm64.node'), join(runtime, 'native', 'microsandbox.darwin-arm64.node'));
console.log('microsandbox 运行时就位：', runtime);
