#!/usr/bin/env node
// host/worker-host.mjs —— 拾贝「自建类 Worker 平台」参考宿主（C-022，变更记录 docs/CHANGES.md）
// 零依赖 Node ≥18 单文件：接收拾贝部署的云扩展（与 Cloudflare Worker 同接口），路由执行 + 简单 cron。
// 用法：HOST_TOKEN=*** PORT=8791 node worker-host.mjs [--data ./worker-data]
// 安全口径：/api/* 全部要 Authorization: Bearer $HOST_TOKEN；/ext/<name>/* 公开（和 workers.dev 一样，要鉴权在自己扩展代码里做）。
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const TOKEN = process.env.HOST_TOKEN;
if (!TOKEN) {
  console.error('必须设 HOST_TOKEN（部署鉴权用）');
  process.exit(1);
}
const PORT = Number(process.env.PORT ?? 8791);
const dataDir = (() => {
  const i = process.argv.indexOf('--data');
  return i > 0 ? process.argv[i + 1] : join(process.cwd(), 'worker-data');
})();
mkdirSync(dataDir, { recursive: true });
const registryPath = join(dataDir, 'registry.json');
const registry = existsSync(registryPath) ? JSON.parse(readFileSync(registryPath, 'utf8')) : {};
const saveRegistry = () => writeFileSync(registryPath, JSON.stringify(registry, null, 2));

const ctxStub = { waitUntil: (p) => p.catch(() => {}), passThroughOnException: () => {} };
const mods = new Map(); // name -> module（部署时按时间戳重新 import）

async function loadMod(name) {
  const entry = registry[name];
  if (!entry) return null;
  const file = join(dataDir, name, 'index.js');
  if (!existsSync(file)) return null;
  const mod = await import(`file://${file}?v=${entry.deployedAt}`);
  mods.set(name, mod);
  return mod;
}

function envFor(name) {
  // 宿主侧密钥/配置：<data>/<name>.env.json（不进 vault、不进代码）
  const f = join(dataDir, `${name}.env.json`);
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {};
}

// —— 极简 cron（分 时 日 月 周；支持 * 、数字、列表、*/n 、区间）——
function cronMatch(expr, d) {
  const fields = ['minutes', 'hours', 'date', 'months', 'day'];
  const cur = [d.getMinutes(), d.getHours(), d.getDate(), d.getMonth() + 1, d.getDay()];
  return expr.trim().split(/\s+/).every((f, i) => {
    if (f === '*') return true;
    return f.split(',').some((part) => {
      const m = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part);
      if (!m) return false;
      const step = Number(m[2] ?? 1);
      let [lo, hi] = [0, 59];
      if (i === 1) hi = 23; else if (i === 2) hi = 31; else if (i === 3) hi = 12; else if (i === 4) hi = 7;
      if (m[1] === '*') { /* lo/hi 已定 */ } else if (m[1].includes('-')) { const [a, b] = m[1].split('-').map(Number); lo = a; hi = b; } else { lo = hi = Number(m[1]); }
      return cur[i] >= lo && cur[i] <= hi && (cur[i] - lo) % step === 0;
    });
  });
}

setInterval(async () => {
  const now = new Date();
  if (now.getSeconds() > 30) return;
  for (const [name, entry] of Object.entries(registry)) {
    for (const cron of entry.crons ?? []) {
      if (!cronMatch(cron, now)) continue;
      try {
        const mod = mods.get(name) ?? (await loadMod(name));
        await mod?.default?.scheduled?.({ cron }, envFor(name), ctxStub);
        console.log(`[cron] ${name} ${cron} ok`);
      } catch (e) {
        console.log(`[cron] ${name} ${cron} fail: ${e?.message ?? e}`);
      }
    }
  }
}, 15_000).unref?.();

// —— HTTP ——
function json(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(obj));
}
function authed(req) {
  return (req.headers.authorization ?? '') === `Bearer ${TOKEN}`;
}
async function readBody(req, limit = 2_000_000) {
  const chunks = [];
  let n = 0;
  for await (const c of req) {
    n += c.length;
    if (n > limit) throw new Error('body too large');
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

const server = createServer(async (req, res) => {
  const u = new URL(req.url, `http://127.0.0.1:${PORT}`);
  try {
    if (u.pathname === '/health') return json(res, 200, { ok: true, exts: Object.keys(registry) });

    if (u.pathname === '/api/deploy' && req.method === 'POST') {
      if (!authed(req)) return json(res, 401, { ok: false, error: 'bad token' });
      const { name, files } = JSON.parse((await readBody(req)).toString() || '{}');
      if (!/^[a-z0-9-]{1,40}$/.test(name ?? '')) return json(res, 400, { ok: false, error: 'bad name' });
      if (typeof files?.['index.js'] !== 'string') return json(res, 400, { ok: false, error: 'files[index.js] required' });
      const dir = join(dataDir, name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'index.js'), files['index.js']);
      let crons = [];
      try {
        const mod = await import(`file://${join(dir, 'index.js')}?v=${Date.now()}`);
        crons = Array.isArray(mod.crons) ? mod.crons : [];
      } catch (e) {
        return json(res, 400, { ok: false, error: `代码加载失败: ${e?.message ?? e}` });
      }
      registry[name] = { deployedAt: Date.now(), crons };
      saveRegistry();
      await loadMod(name);
      console.log(`[deploy] ${name} ok, crons=${JSON.stringify(crons)}`);
      return json(res, 200, { ok: true, url: `/ext/${name}/` });
    }

    const m = /^\/ext\/([a-z0-9-]+)(\/.*)?$/.exec(u.pathname);
    if (m) {
      const name = m[1];
      const mod = mods.get(name) ?? (await loadMod(name));
      if (!mod?.default?.fetch) return json(res, 404, { error: `扩展 ${name} 不存在` });
      const path = m[2] ?? '/';
      const base = `http://127.0.0.1:${PORT}`;
      const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await readBody(req);
      const headers = { ...req.headers, host: new URL(base).host };
      delete headers['connection'];
      const request = new Request(`${base}/ext/${name}${path}${u.search}`, { method: req.method, headers, body, duplex: body ? 'half' : undefined });
      const resp = await mod.default.fetch(request, envFor(name), ctxStub);
      res.writeHead(resp.status, Object.fromEntries(resp.headers.entries()));
      res.end(Buffer.from(await resp.arrayBuffer()));
      return;
    }
    json(res, 404, { error: 'not found' });
  } catch (e) {
    json(res, 500, { ok: false, error: String(e?.message ?? e) });
  }
});

server.listen(PORT, () => {
  for (const name of Object.keys(registry)) loadMod(name).catch((e) => console.log(`[load] ${name} fail: ${e?.message ?? e}`));
  console.log(`worker-host 起在 :${PORT}，数据目录 ${dataDir}，已装扩展 ${Object.keys(registry).join(', ') || '（无）'}`);
});
