// 静态检查（规范 §9 红线）：core 目录禁止 import obsidian
import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';

const root = new URL('../src/core', import.meta.url).pathname;
const pattern = /(?:from\s+|require\()['"]obsidian['"]/;

/** @param {string} dir */
function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (p.endsWith('.ts')) yield p;
  }
}

const violations = [];
for (const file of walk(root)) {
  const lines = readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    if (pattern.test(line)) {
      violations.push(`${posix.relative(process.cwd(), file)}:${i + 1}: ${line.trim()}`);
    }
  });
}

if (violations.length > 0) {
  console.error('✗ core 层禁止 import obsidian，发现违规：');
  for (const v of violations) console.error('  ' + v);
  process.exit(1);
}
console.log('✓ core 层无 obsidian import');
