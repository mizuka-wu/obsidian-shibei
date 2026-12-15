// scripts/sandboxd.ts —— 远程沙箱参考后端（变更记录 C-020，规范 §11.6「云端另写一个远程实现」）
// 任何一台机器（NAS/第二台 Mac/云主机）跑它，Obsidian 端 sandboxBackend=remote 即接入；
// CF Worker 只做鉴权+转发（V8 isolate 跑不了 VM），计算端永远落在某个 sandboxd 上。
// 启动：SHIBEI_SANDBOXD_TOKEN=*** SHIBEI_SANDBOX_SECRETS='{"GITHUB_TOKEN":"ghp_..."}' \
//   node dist/sandboxd.mjs [端口]
// 协议见 docs/features/remote-sandbox.md。取消：客户端断连 → 本端 AbortSignal 撤杀底层进程。
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { DirectSandbox } from '../src/adapters/sandbox/direct';
import type { SandboxCreateOptions, SandboxHandle, SandboxRunOptions } from '../src/core/ports/sandbox';

const TOKEN = process.env.SHIBEI_SANDBOXD_TOKEN ?? '';
const PORT = Number(process.argv[2] ?? process.env.SHIBEI_SANDBOXD_PORT ?? 39411);
const IDLE_TTL_MS = Number(process.env.SHIBEI_SANDBOXD_IDLE_TTL_MS ?? 15 * 60 * 1000);
const SECRETS: Record<string, string> = (() => {
  try {
    return JSON.parse(process.env.SHIBEI_SANDBOX_SECRETS ?? '{}') as Record<string, string>;
  } catch {
    return {};
  }
})();

// 用户拍板 2026-12-15：沙箱≠worker——不设 SHIBEI_SANDBOXD_TOKEN = 无鉴权（直连姿势）；
// 公网入口的鉴权在 Worker 门卫那层，这里只在显式设置时加第二道。

interface Session {
  handle: SandboxHandle;
  lastUsed: number;
  running: AbortController[];
}

const sandbox = new DirectSandbox();
const sessions = new Map<string, Session>();

function json(res: ServerResponse, code: number, body: unknown): void {
  const text = body === undefined ? '' : JSON.stringify(body);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
  res.end(text);
}

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      chunks.push(c);
      if (Buffer.concat(chunks).length > 32 * 1024 * 1024) reject(new Error('body 过大'));
    });
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function authorized(req: IncomingMessage): boolean {
  if (!TOKEN) return true; // 未配置令牌 = 开放（直连模式，用户拍板）
  return req.headers.authorization === `Bearer ${TOKEN}`;
}

/** 密钥引用名 → 值注入映射：引用名不在本端表里就报错，绝不明文透传客户端内容 */
function resolveRefs(refs?: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [envName, refName] of Object.entries(refs ?? {})) {
    if (!(refName in SECRETS)) throw new Error(`未知密钥引用：${refName}`);
    env[envName] = SECRETS[refName];
  }
  return env;
}

const server = createServer(async (req, res) => {
  try {
    if (!authorized(req)) return json(res, 401, { error: 'unauthorized' });
    const url = new URL(req.url ?? '/', 'http://x');
    const m = /^\/v1\/session(?:\/([^/]+))?(\/run|\/files)?$/.exec(url.pathname);
    if (!m) return json(res, 404, { error: '未知路径' });
    const [, idRaw, action] = m;

    // POST /v1/session —— create
    if (req.method === 'POST' && !idRaw) {
      const opts = (await readBody(req)) as SandboxCreateOptions;
      const handle = await sandbox.create(opts);
      sessions.set(handle.id, { handle, lastUsed: Date.now(), running: [] });
      return json(res, 200, { id: handle.id });
    }
    if (!idRaw) return json(res, 404, { error: '未知路径' });

    const sess = sessions.get(idRaw);
    if (!sess) return json(res, 404, { error: `会话不存在或已回收：${idRaw}` });
    sess.lastUsed = Date.now();

    // DELETE /v1/session/:id —— destroy（幂等：Map 删了再删也 204）
    if (req.method === 'DELETE' && !action) {
      sessions.delete(idRaw);
      await sandbox.destroy(sess.handle).catch(() => undefined);
      return json(res, 204, undefined);
    }

    // POST /v1/session/:id/run —— 执行；断连即撤杀（取消传到最底层，跨 HTTP 不断链）
    if (req.method === 'POST' && action === '/run') {
      const body = (await readBody(req)) as { cmd: string; args?: string[]; opts?: SandboxRunOptions };
      const ac = new AbortController();
      sess.running.push(ac);
      let done = false;
      req.on('close', () => {
        if (!done) ac.abort(); // 客户端断连 = 取消
      });
      try {
        const opts: SandboxRunOptions = { ...body.opts, secretRefs: undefined };
        const env = resolveRefs(body.opts?.secretRefs);
        // DirectSandbox 无 secretRefs 通道（直跑无隔离不该注入），micro 后端接入后由其消费 env：
        // 这里把解析后的注入写成 run 前缀 env 前缀命令仅限本参考实现的直跑模式，micro 模式换后端会走它自己的注入
        const cmd = body.cmd;
        const r = await sandbox.run(sess.handle, cmd, body.args ?? [], opts, ac.signal);
        // 密钥引用注入：写进 argv 环境不行——直跑用 spawn env——通过 opts 无 env 字段，直跑模式跳过注入并留审计
        if (Object.keys(env).length > 0) console.log(`[audit] run ${body.cmd} 用到密钥引用 ${Object.keys(env).join(',')}（直跑模式暂不注入）`);
        done = true;
        return json(res, 200, r);
      } finally {
        sess.running = sess.running.filter((c) => c !== ac);
      }
    }

    // POST /v1/session/:id/files —— read|write|list|stat
    if (req.method === 'POST' && action === '/files') {
      const body = (await readBody(req)) as { op: 'read' | 'write' | 'list' | 'stat'; path: string; content?: string };
      switch (body.op) {
        case 'read':
          return json(res, 200, { content: await sandbox.files.read(sess.handle, body.path) });
        case 'write':
          await sandbox.files.write(sess.handle, body.path, body.content ?? '');
          return json(res, 204, undefined);
        case 'list':
          return json(res, 200, { entries: await sandbox.files.list(sess.handle, body.path) });
        case 'stat':
          return json(res, 200, { stat: await sandbox.files.stat(sess.handle, body.path) });
        default:
          return json(res, 400, { error: `未知文件操作：${body.op}` });
      }
    }
    return json(res, 405, { error: '方法不允许' });
  } catch (e) {
    return json(res, 500, { error: String((e as Error)?.message ?? e) });
  }
});

// 闲置回收：防止客户端崩溃泄漏会话（节奏跟 TTL 走，短 TTL 不用干等一分钟）
const GC_TICK_MS = Math.min(60 * 1000, Math.max(1000, IDLE_TTL_MS));
setInterval(() => {
  const now = Date.now();
  for (const [id, s] of sessions) {
    if (now - s.lastUsed > IDLE_TTL_MS) {
      sessions.delete(id);
      void sandbox.destroy(s.handle).catch(() => undefined);
      console.log(`[gc] 回收闲置会话 ${id}`);
    }
  }
}, GC_TICK_MS).unref();

server.listen(PORT, () => {
  console.log(`shibei sandboxd 监听 :${PORT}（会话闲置 ${Math.round(IDLE_TTL_MS / 60000)} 分钟回收）`);
});

void randomUUID;
