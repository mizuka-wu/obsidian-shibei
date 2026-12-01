// worker/shibei-sandbox.worker.ts —— Cloudflare Worker 沙箱网关（变更记录 C-020，规范 §11.6）
// 硬事实：Workers 是 V8 isolate，无子进程/KVM/文件系统，microsandbox 装不进来——
// Worker 不亲自执行，做三件事：入口鉴权、转发到某个 sandboxd（计算端）、密钥引用名白名单把关。
// 密钥真值两头都不在 Worker 里：客户端只传引用名，白名单之外的引用直接 403。
export interface Env {
  SHIBEI_WORKER_TOKEN: string; // 客户端 → Worker 的 Bearer
  UPSTREAM_URL: string; // sandboxd 基址（建议也套一层 mTLS/隧道）
  UPSTREAM_TOKEN: string; // Worker → sandboxd 的 Bearer
  ALLOWED_SECRET_REFS?: string; // 逗号分隔的密钥引用名白名单；空 = 不放行任何引用
  ALLOW_PRIVATE_UPSTREAM?: string; // 本地联调用 '1'：放行内网回源（线上禁止）
}

const SESSION_RE = /^\/v1\/session(\/[A-Za-z0-9-]+)?(\/(run|files))?$/;
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type',
};

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (url.pathname === '/health') return new Response('ok', { headers: CORS });

    if (!SESSION_RE.test(url.pathname)) return err(404, '未知路径');
    const auth = req.headers.get('authorization') ?? '';
    if (auth !== `Bearer ${env.SHIBEI_WORKER_TOKEN}`) return err(401, 'unauthorized');

    const headers = new Headers({ authorization: `Bearer ${env.UPSTREAM_TOKEN}`, 'content-type': 'application/json' });
    let body: BodyInit | null = null;
    if (req.method !== 'GET' && req.method !== 'DELETE') {
      const payload = (await req.json().catch(() => null)) as { opts?: { secretRefs?: Record<string, string> } } | null;
      // 引用名白名单：把关在网关层，计算端密钥表永不被枚举
      const refs = Object.values(payload?.opts?.secretRefs ?? {});
      if (refs.length > 0) {
        const allowed = new Set((env.ALLOWED_SECRET_REFS ?? '').split(',').map((s) => s.trim()).filter(Boolean));
        for (const r of refs) {
          if (!allowed.has(r)) return err(403, `密钥引用不在白名单：${r}`);
        }
      }
      body = JSON.stringify(payload ?? {});
    }
    try {
      // CF 平台禁止回源保留地址（error 1003 不可 catch）——先自己拦下并说人话
      const upHost = new URL(env.UPSTREAM_URL).hostname;
      if (env.ALLOW_PRIVATE_UPSTREAM !== '1' && (/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|\[?::1)/i.test(upHost) || upHost.endsWith('.local'))) {
        return err(502, `上游地址是内网保留段，公网 Worker 到不了：${upHost}。sandboxd 需要公网入口（隧道或公网主机）。`);
      }
      const up = await fetch(env.UPSTREAM_URL.replace(/\/+$/, '') + url.pathname, {
        method: req.method,
        headers,
        body,
      });
      const out = new Response(up.body, { status: up.status, headers: up.headers });
      for (const [k, v] of Object.entries(CORS)) out.headers.set(k, v);
      return out;
    } catch (e) {
      return err(502, `上游 sandboxd 不可达：${String((e as Error)?.message ?? e)}`);
    }
  },
};

function err(code: number, message: string): Response {
  return new Response(JSON.stringify({ error: message }), { status: code, headers: { 'content-type': 'application/json', ...CORS } });
}
