// microsandbox 冒烟：create → exec → fs → kill → destroy（P1 适配器的运行时可行性验证）
import { createRequire } from 'node:module';
const require_ = createRequire(import.meta.url);
const native = require_('microsandbox/native');

console.log('runtime installed:', native.isRuntimeInstalled('{}'));
try {
  const r = await native.ensureRuntime('{}', '{}');
  console.log('runtime ensure ok:', r);
} catch (e) {
  console.log('ensureRuntime err:', e.message);
}

const { SandboxBuilder } = await import('microsandbox');
const sbx = await new SandboxBuilder('shibei-smoke')
  .image('python:3.12-slim')
  .cpus(1)
  .memory(512)
  .disableNetwork()
  .replace()
  .create();
console.log('created, id =', sbx.id ?? '(n/a)');

try {
  const out = await sbx.exec('echo', ['hello-shibei']);
  console.log('exec code =', out.code, 'stdout =', JSON.stringify(out.stdout().trim()));

  const py = await sbx.exec('python3', ['-c', 'print(6*7)']);
  console.log('python:', py.stdout().trim());

  const fs = sbx.fs();
  await fs.write('/tmp/a.txt', 'abc-拾贝');
  console.log('fs read =', await fs.readToString('/tmp/a.txt'));
  const st = await fs.stat('/tmp/a.txt');
  console.log('fs stat size/kind =', st.size, st.kind, 'mtime =', st.modified);
  await fs.mkdir('/tmp/d');
  await fs.write('/tmp/d/b.txt', 'b');
  const entries = await fs.list('/tmp');
  console.log('fs list /tmp =', entries.map((e) => `${e.path}:${e.kind}`).join(', '));

  // env + cwd + timeout 走 execWith
  const envOut = await sbx.execWith('sh', (b) => b.args(['-c', 'echo $SB_TEST in $(pwd)']).env('SB_TEST', 'sekret').cwd('/tmp'));
  console.log('env/cwd =', envOut.stdout().trim());

  // 取消：stream sleep 30 → kill
  const t0 = Date.now();
  const h = await sbx.execStream('sleep', ['30']);
  await h.kill();
  const w = await h.wait();
  console.log('killed after ms =', Date.now() - t0, 'status =', JSON.stringify(w));

  // 断网验证
  const net = await sbx.exec('python3', ['-c', 'import socket\ntry:\n socket.create_connection(("example.com",80),3); print("NET-UP")\nexcept Exception as e: print("NET-DOWN")']);
  console.log('network check =', net.stdout().trim());
} finally {
  await sbx.stop();
  await sbx.destroy();
  console.log('destroyed');
}
