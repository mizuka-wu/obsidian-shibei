#!/usr/bin/env node
// host/worker-host.mjs —— 拾贝「自建类 Worker 平台」参考宿主（C-022/C-023，变更记录 docs/CHANGES.md）
// 零依赖 Node ≥18 单文件：接收拾贝部署的云扩展（与 Cloudflare Worker 同接口），路由执行 + 简单 cron。
// 配置优先级：配置文件 > 环境变量。默认配置文件 ~/.config/shibei/worker-host.json（0600）：
//   {"port":8791,"token":"...","dataDir":"...","enabled":true}
// env 回退：HOST_CONFIG 指配置文件路径；HOST_PORT/HOST_DATA 覆盖。
// 运行时管理（均需 Bearer 配置令牌）：
//   GET  /api/admin/status   状态（enabled、扩展列表、端口）
//   POST /api/admin/enabled  {"enabled":true|false} 动态开/关（关=业务口 503、cron 停；写回配置文件）
//   POST /api/admin/reload   重读配置文件（端口可变更）
// 安全口径（用户拍板 2026-12-14「不开放」）：全部路由都要 token——Authorization: Bearer <token> 或 ?token=<token>（浏览器链接用）；
// /health 不带 token 只回最小信息。要再放开某个扩展，自己在扩展代码里做。
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const CONFIG_PATH = process.env.HOST_CONFIG ?? join(homedir(), '.config/shibei/worker-host.json');
let cfg = { port: 8791, token: '', dataDir: join(homedir(), 'Library/Application Support/shibei/worker-host'), enabled: true };
let registry = {};
let registryPath = '';
const ctxStub = { waitUntil: (p) => p.catch(() => {}), passThroughOnException: () => {} };
const mods = new Map();

function loadConfig() {
  if (existsSync(CONFIG_PATH)) {
    const f = JSON.parse(readFileSync(CONFIG_PATH, 'utf8'));
    cfg = { ...cfg, ...f };
  }
  if (process.env.HOST_PORT) cfg.port = Number(process.env.HOST_PORT);
  if (process.env.HOST_DATA) cfg.dataDir = process.env.HOST_DATA;
  if (process.env.HOST_TOKEN) cfg.token = process.env.HOST_TOKEN; // env 可覆盖（C-023 口径补全）
  if (!cfg.token) {
    console.error('缺令牌：请在配置文件 ' + CONFIG_PATH + ' 写令牌的 token 字段（0600 权限）');
    process.exit(1);
  }
  mkdirSync(cfg.dataDir, { recursive: true });
  registryPath = join(cfg.dataDir, 'registry.json');
  registry = existsSync(registryPath) ? JSON.parse(readFileSync(registryPath, 'utf8')) : {};
}
function writeConfigBack(patch) {
  const cur = existsSync(CONFIG_PATH) ? JSON.parse(readFileSync(CONFIG_PATH, 'utf8')) : {};
  writeFileSync(CONFIG_PATH, JSON.stringify({ ...cur, ...patch }, null, 2), { mode: 0o600 });
}

const saveRegistry = () => writeFileSync(registryPath, JSON.stringify(registry, null, 2));

async function loadMod(name) {
  const entry = registry[name];
  if (!entry) return null;
  const file = join(cfg.dataDir, name, 'index.js');
  if (!existsSync(file)) return null;
  const mod = await import(`file://${file}?v=${entry.deployedAt}`);
  mods.set(name, mod);
  return mod;
}
function envFor(name) {
  // 宿主侧密钥/配置：<data>/<name>.env.json（不进 vault、不进代码）
  const f = join(cfg.dataDir, `${name}.env.json`);
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {};
}

// —— 极简 cron（分 时 日 月 周；支持 * 、数字、列表、*/n 、区间）——
function cronMatch(expr, d) {
  const hi = [59, 23, 31, 12, 7];
  const cur = [d.getMinutes(), d.getHours(), d.getDate(), d.getMonth() + 1, d.getDay()];
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return false;
  return parts.every((f, i) => {
    if (f === '*') return true;
    return f.split(',').some((part) => {
      const m = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part);
      if (!m) return false;
      const step = Number(m[2] ?? 1);
      let lo = 0;
      let up = hi[i];
      if (m[1] !== '*') {
        if (m[1].includes('-')) { const [a, b] = m[1].split('-').map(Number); lo = a; up = b; } else { lo = up = Number(m[1]); }
      }
      return cur[i] >= lo && cur[i] <= up && (cur[i] - lo) % step === 0;
    });
  });
}

setInterval(async () => {
  if (!cfg.enabled) return;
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
function authed(req, u) {
  const bearer = (req.headers.authorization ?? '') === `Bearer ${cfg.token}`;
  const q = u ? u.searchParams.get('token') : null;
  return bearer || (q !== null && q === cfg.token);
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

let server = null;
function bind() {
  if (server) server.close();
  server = createServer(async (req, res) => {
    const u = new URL(req.url, `http://127.0.0.1:${cfg.port}`);
    try {
      if (u.pathname === '/health') return json(res, 200, authed(req, u) ? { ok: true, enabled: cfg.enabled, exts: Object.keys(registry) } : { ok: true });

      if (u.pathname.startsWith('/api/admin/')) {
        if (!authed(req, u)) return json(res, 401, { ok: false, error: 'bad token' });
        if (u.pathname === '/api/admin/status') return json(res, 200, { ok: true, enabled: cfg.enabled, exts: Object.keys(registry), port: cfg.port });
        if (u.pathname === '/api/admin/enabled' && req.method === 'POST') {
          const { enabled } = JSON.parse((await readBody(req)).toString() || '{}');
          cfg.enabled = !!enabled;
          writeConfigBack({ enabled: cfg.enabled });
          console.log(`[admin] enabled=${cfg.enabled}`);
          return json(res, 200, { ok: true, enabled: cfg.enabled });
        }
        if (u.pathname === '/api/admin/reload' && req.method === 'POST') {
          const keep = cfg.enabled;
          loadConfig();
          cfg.enabled = keep;
          bind();
          console.log('[admin] reloaded');
          return json(res, 200, { ok: true, port: cfg.port });
        }
        return json(res, 404, { error: 'not found' });
      }

      if (!cfg.enabled) return json(res, 503, { ok: false, paused: true, error: '宿主已暂停（拾贝设置页或 /api/admin/enabled 可开回）' });

      if (u.pathname === '/api/deploy' && req.method === 'POST') {
        if (!authed(req, u)) return json(res, 401, { ok: false, error: 'bad token' });
        const { name, files } = JSON.parse((await readBody(req)).toString() || '{}');
        if (!/^[a-z0-9-]{1,40}$/.test(name ?? '')) return json(res, 400, { ok: false, error: 'bad name' });
        if (typeof files?.['index.js'] !== 'string') return json(res, 400, { ok: false, error: 'files[index.js] required' });
        const dir = join(cfg.dataDir, name);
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
        if (!authed(req, u)) return json(res, 401, { ok: false, error: 'bad token' });
        const name = m[1];
        const mod = mods.get(name) ?? (await loadMod(name));
        if (!mod?.default?.fetch) return json(res, 404, { error: `扩展 ${name} 不存在` });
        const path = m[2] ?? '/';
        const base = `http://127.0.0.1:${cfg.port}`;
        const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await readBody(req);
        const headers = { ...req.headers, host: new URL(base).host };
        delete headers['connection'];
        const sp = new URLSearchParams(u.search);
        sp.delete('token'); // 凭据不转发进扩展代码
        const qs = sp.toString();
        const request = new Request(`${base}/ext/${name}${path}${qs ? '?' + qs : ''}`, { method: req.method, headers, body, duplex: body ? 'half' : undefined });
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
  server.listen(cfg.port, () => console.log(`worker-host 起在 :${cfg.port}（enabled=${cfg.enabled}），数据目录 ${cfg.dataDir}，已装扩展 ${Object.keys(registry).join(', ') || '（无）'}`));
}

loadConfig();
for (const name of Object.keys(registry)) loadMod(name).catch((e) => console.log(`[load] ${name} fail: ${e?.message ?? e}`));
bind();
