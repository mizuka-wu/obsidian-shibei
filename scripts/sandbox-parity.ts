// 沙箱后端一致性套件（变更记录 C-020）：规范 §11.5 P2 完成标志——
// 「同一套调用代码不改即可切换，测试用例两端行为一致」。
// 先跑 DirectSandbox（进程内），再拉起 sandboxd + RemoteSandbox（HTTP）跑同一组断言。
import assert from 'node:assert';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DirectSandbox } from '../src/adapters/sandbox/direct';
import { RemoteSandbox } from '../src/adapters/sandbox/remote';
import type { SandboxPort } from '../src/core/ports/sandbox';

const PORT = 39499;
const TOKEN = 'parity-dummy-a7';

async function suite(name: string, sbx: SandboxPort): Promise<void> {
  const handle = await sbx.create({ network: { offline: true } });

  const r1 = await sbx.run(handle, 'echo', ['parity-' + name]);
  assert.equal(r1.exitCode, 0);
  assert.match(r1.stdout, new RegExp('parity-' + name));

  await sbx.files.write(handle, 'p.txt', '你好，' + name);
  assert.equal(await sbx.files.read(handle, 'p.txt'), '你好，' + name);
  const st = await sbx.files.stat(handle, 'p.txt');
  assert.ok(st && st.size > 0 && !st.isDirectory);
  const entries = await sbx.files.list(handle, '.');
  assert.ok(entries.includes('p.txt'));

  await assert.rejects(() => sbx.files.read(handle, '../etc/passwd'), /非法路径/);

  const big = await sbx.run(handle, 'echo', ['x'.repeat(5000)], { maxOutputBytes: 64 });
  assert.ok(big.truncated);

  const ctl = new AbortController();
  setTimeout(() => ctl.abort(), 150);
  await assert.rejects(
    () => sbx.run(handle, 'sleep', ['10'], undefined, ctl.signal),
    (e: unknown) => e instanceof Error && (e.name === 'AbortError' || e.name === 'APIUserAbortError'),
  );
  // 取消之后会话仍健康（撤杀没把会话带走）
  const r2 = await sbx.run(handle, 'echo', ['alive']);
  assert.match(r2.stdout, /alive/);

  await sbx.destroy(handle);
  await sbx.destroy(handle); // 幂等
  console.log(`✓ ${name} 全套断言通过`);
}

let child: ChildProcess | null = null;
try {
  // 端一：直跑实现（进程内）
  await suite('direct', new DirectSandbox());

  // 端二：sandboxd + RemoteSandbox（完整 HTTP 链路）
  child = spawn(process.execPath, [join(process.cwd(), 'dist/sandboxd.mjs'), String(PORT)], {
    env: { ...process.env, SHIBEI_SANDBOXD_TOKEN: TOKEN },
    stdio: ['ignore', 'pipe', 'inherit'],
    cwd: mkdtempSync(join(tmpdir(), 'shibei-parity-')), // 直跑实现以 cwd 为沙箱根：临时目录接住测试文件，别脏仓库
  });
  await new Promise<void>((res, rej) => {
    const t = setTimeout(() => rej(new Error('sandboxd 启动超时')), 8000);
    child!.stdout!.on('data', (d: Buffer) => {
      if (d.toString().includes('监听')) {
        clearTimeout(t);
        res();
      }
    });
    child!.on('exit', (c) => rej(new Error('sandboxd 退出 ' + c)));
  });

  const remote = new RemoteSandbox(() => ({ baseUrl: `http://127.0.0.1:${PORT}`, token: TOKEN }));
  await suite('remote-http', remote);

  // 鉴权面：错令牌必须 401 语义
  const bad = new RemoteSandbox(() => ({ baseUrl: `http://127.0.0.1:${PORT}`, token: 'nope' }));
  await assert.rejects(() => bad.create({ network: { offline: true } }), /令牌|unauthorized|auth/i);
  console.log('✓ 错误令牌被拒');

  // 空地址的显式错误（不静默）
  const none = new RemoteSandbox(() => ({ baseUrl: '', token: '' }));
  await assert.rejects(() => none.create({ network: { offline: true } }), /未配置地址/);
  console.log('✓ 未配置地址报人话');

  console.log('沙箱后端一致性套件全部通过（direct 与 remote 行为一致）');
} finally {
  child?.kill();
}
