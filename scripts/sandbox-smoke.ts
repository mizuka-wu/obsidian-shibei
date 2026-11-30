// 沙箱直跑实现冒烟：node 自带 type-stripping 直接跑 .ts。
// 端到端跑通一次命令执行 + 文件读写 + 取消 + destroy 幂等（规范 §11.5 P0 完成标志）。
import assert from 'node:assert';
import { DirectSandbox } from '../src/adapters/sandbox/direct';

const sbx = new DirectSandbox();
const handle = await sbx.create({ network: { offline: true } });

// 命令执行
const r1 = await sbx.run(handle, 'echo', ['hello-ai-sidebar']);
assert.equal(r1.exitCode, 0);
assert.match(r1.stdout, /hello-ai-sidebar/);
console.log('✓ run(echo) →', JSON.stringify(r1.stdout.trim()));

// 文件写读
await sbx.files.write(handle, 'smoke-demo.txt', '你好，沙箱');
const text = await sbx.files.read(handle, 'smoke-demo.txt');
assert.equal(text, '你好，沙箱');
const st = await sbx.files.stat(handle, 'smoke-demo.txt');
assert.ok(st && st.size > 0 && !st.isDirectory);
console.log('✓ files.write/read/stat →', st.size, 'bytes');

// 路径穿越必须被拒
await assert.rejects(() => sbx.files.read(handle, '../etc/passwd'), /非法路径/);
console.log('✓ 上级目录穿越被拒');

// 输出截断规则
const big = await sbx.run(handle, 'echo', ['x'.repeat(5000)], { maxOutputBytes: 64 });
assert.ok(big.truncated);
console.log('✓ 输出截断标记生效');

// 取消传到最底层
const ctl = new AbortController();
setTimeout(() => ctl.abort(), 100);
await assert.rejects(
  () => sbx.run(handle, 'sleep', ['10'], undefined, ctl.signal),
  (e: unknown) => e instanceof Error && e.name === 'AbortError',
);
console.log('✓ AbortSignal 取消 sleep 生效');

// destroy 幂等
await sbx.destroy(handle);
await sbx.destroy(handle);
console.log('✓ destroy 幂等');

console.log('沙箱直跑实现冒烟全部通过');
