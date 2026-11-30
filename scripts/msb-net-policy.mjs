// 诊断K：host 预解析 → CIDR /32 白名单（不依赖 group 规则）
import { SandboxBuilder } from '/Users/wuyiwei/Projects/obsidian-shibei/node_modules/microsandbox/dist/index.js';
import { promises as dns } from 'node:dns';

const code = `import urllib.request
try: print('ALLOWED-HTTP', urllib.request.urlopen('https://example.com', timeout=8).status)
except Exception as e: print('ALLOWED-FAIL', type(e).__name__, str(e)[:60])
try: urllib.request.urlopen('https://microsoft.com', timeout=5); print('LEAK!!')
except Exception: print('OTHER-BLOCKED True')`;

const addrs = await dns.resolve4('example.com');
console.log('host 解析:', addrs.join(','));
const rules = [
  { direction: 'egress', destination: { kind: 'group', group: 'host' }, protocols: ['udp', 'tcp'], ports: [{ start: 53, end: 53 }], action: 'allow' },
  { direction: 'egress', destination: { kind: 'domain', domain: 'example.com' }, protocols: [], ports: [], action: 'allow' },
  ...addrs.map((ip) => ({ direction: 'egress', destination: { kind: 'cidr', cidr: ip + '/32' }, protocols: [], ports: [], action: 'allow' })),
];
const sbx = await new SandboxBuilder('shibei-k1')
  .image('python:3.12-slim')
  .memory(512)
  .network((nb) => nb.enabled(true).policy({ defaultEgress: 'deny', defaultIngress: 'allow', rules }))
  .replace()
  .create();
const r = await sbx.exec('python3', ['-c', code]);
console.log('### K =>', r.stdout().trim().replace(/\n/g, ' | '), r.stderr().slice(0, 60));
await sbx.stop();
await sbx.destroy();
