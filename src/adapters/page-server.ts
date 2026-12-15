// adapters/page-server.ts —— 独立页面服务（变更 C-003：用户拍板把 P2 的"独立页面"最小化提前）
// 形态：localhost HTTP + SSE，同一 core 门面的第二客户端。不做完整 ACP；API key 永不下发到页面。
// 安全：只绑 127.0.0.1；所有 API 需 x-shibei-token；页面 HTML 由调用方注入（含 token 占位替换）。
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AgentService } from '../core/service';
import type { RunRequest } from '../core/ports/index';
import type { NoteReader } from '../core/ports/note';
import type { MemoryOpts } from './vault-tools';
import { handleMcpHttp } from './mcp-server';

export interface PageServerDeps {
  service: AgentService;
  /** C-037 MCP 服务端工具面（vault 读/搜/列 + 记忆） */
  reader: NoteReader;
  memory?: MemoryOpts;
  /** 返回最终页面 HTML（token 已嵌入） */
  renderPage: (token: string) => string;
  /** 读笔记原文（C-017 卡片交互窗预览用；不存在返回 null） */
  readNote: (path: string) => Promise<{ path: string; content: string } | null>;
  /** C-050：拾贝自有命令清单（/ 菜单用；页面侧命令经 /api/command 执行） */
  listCommands: () => { id: string; name: string }[];
  runCommand: (id: string) => boolean;
  port: () => number;
  token: () => string;
  log: (msg: string, err?: unknown) => void;
}

interface RunBody {
  sessionId?: string;
  input?: string;
  mode?: 'chat' | 'rewrite-selection';
  skillId?: string;
  context?: RunRequest['context'];
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      chunks.push(c);
      if (Buffer.concat(chunks).length > 1_000_000) reject(new Error('body 过大'));
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function json(res: ServerResponse, code: number, obj: unknown): void {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}

export class StandalonePageServer {
  private server: Server | null = null;
  private readonly controllers = new Map<string, AbortController>();
  /** 页面 HTML 被请求次数（内嵌标签页/浏览器加载验证用） */
  pageHits = 0;

  constructor(private readonly deps: PageServerDeps) {}

  get running(): boolean {
    return this.server !== null;
  }

  start(): Promise<void> {
    if (this.server) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const server = createServer((req, res) => void this.route(req, res));
      server.once('error', (e) => {
        this.deps.log('独立页面服务启动失败', e);
        reject(e);
      });
      server.listen(this.deps.port(), '127.0.0.1', () => {
        this.server = server;
        this.deps.log(`独立页面服务已启动 http://127.0.0.1:${this.deps.port()}`);
        resolve();
      });
    });
  }

  stop(): void {
    for (const c of this.controllers.values()) c.abort();
    this.controllers.clear();
    this.server?.close();
    this.server = null;
    this.deps.log('独立页面服务已停止');
  }

  private authed(req: IncomingMessage): boolean {
    // 令牌可选（C-015）：设置里没填令牌 = 不校验（服务只绑 127.0.0.1，本就仅本机可达）。
    // 填了令牌则照旧校验 ?token= 或 x-shibei-token 头。
    const token = this.deps.token();
    if (!token) return true;
    const header = req.headers['x-shibei-token'];
    if (header === token) return true;
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    return url.searchParams.get('token') === token;
  }

  private async route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    try {
      if (!this.authed(req)) {
        json(res, 401, { error: '缺少或错误的访问令牌（?token= 或 x-shibei-token）' });
        return;
      }
      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        this.pageHits += 1;
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(this.deps.renderPage(this.deps.token()));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/mcp') {
        // C-037：MCP 服务端（Streamable HTTP 最小面）——同端口同令牌
        let body: unknown = null;
        try {
          body = JSON.parse((await readBody(req)) || 'null');
        } catch {
          json(res, 400, { error: 'bad json' });
          return;
        }
        const result = await handleMcpHttp(
          { service: this.deps.service, reader: this.deps.reader, memory: this.deps.memory },
          body,
        );
        if (!result) {
          res.writeHead(202);
          res.end();
          return;
        }
        json(res, 200, result);
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/history') {
        json(res, 200, { messages: this.deps.service.history(url.searchParams.get('session') ?? 'page') });
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/skills') {
        json(res, 200, { skills: await this.deps.service.loadSkills() });
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/commands') {
        json(res, 200, { commands: this.deps.listCommands() });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/command') {
        const body = JSON.parse((await readBody(req)) || '{}') as { id?: string };
        if (!body.id) {
          json(res, 400, { error: '缺少 id' });
          return;
        }
        json(res, 200, { ok: this.deps.runCommand(body.id) });
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/note') {
        const path = url.searchParams.get('path');
        if (!path) {
          json(res, 400, { error: '缺少 path' });
          return;
        }
        const note = await this.deps.readNote(path);
        if (!note) {
          json(res, 404, { error: '笔记不存在或不是 Markdown' });
          return;
        }
        json(res, 200, note);
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/rewind') {
        const body = JSON.parse((await readBody(req)) || '{}') as { session?: string };
        json(res, 200, { ok: this.deps.service.rewindLastTurn(body.session ?? 'page') });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/run') {
        await this.handleRun(req, res);
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/stop') {
        const body = JSON.parse((await readBody(req)) || '{}') as { requestId?: string };
        this.controllers.get(body.requestId ?? '')?.abort();
        json(res, 200, { ok: true });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/apply') {
        const body = JSON.parse((await readBody(req)) || '{}') as { plan?: unknown };
        if (!body.plan) {
          json(res, 400, { error: '缺少 plan' });
          return;
        }
        const result = await this.deps.service.apply(body.plan as never);
        json(res, 200, result);
        return;
      }
      json(res, 404, { error: 'not found' });
    } catch (e) {
      if (!res.headersSent) json(res, 500, { error: e instanceof Error ? e.message : String(e) });
      else res.end();
    }
  }

  /** POST /api/run → SSE：token/stage/done/error 事件原样转发（规范 §3.3 事件即协议） */
  private async handleRun(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = JSON.parse((await readBody(req)) || '{}') as RunBody;
    if (!body.input) {
      json(res, 400, { error: '缺少 input' });
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    const send = (e: unknown) => res.write(`data: ${JSON.stringify(e)}\n\n`);

    // requestId 由 service 生成，先订阅再发起；用 done/error 事件收敛本次请求
    const ctl = new AbortController();
    const onClose = () => ctl.abort();
    req.on('close', onClose); // 页面断开 = 真取消

    // 服务面 run 的广播事件按 requestId 过滤转发：token/stage 即时转发，
    // done/error 由 await 返回值统一收敛（避免与广播双发）
    let myRequestId: string | null = null;
    const unlisten = this.deps.service.onEvent((e) => {
      if (myRequestId === null) {
        if (e.type !== 'stage') return; // 首个 stage 事件确定本次请求身份
        myRequestId = e.requestId;
        this.controllers.set(myRequestId, ctl);
      }
      if (e.requestId !== myRequestId) return;
      if (e.type === 'token' || e.type === 'stage' || e.type === 'tool') send(e);
    });
    const request: RunRequest = {
      sessionId: body.sessionId ?? 'page',
      input: body.input,
      context: body.context ?? { currentNote: true, selection: true },
      skillId: body.skillId,
      mode: body.mode ?? 'chat',
    };
    try {
      const result = await this.deps.service.run(request, ctl.signal);
      this.controllers.delete(result.requestId);
      send({ type: 'done', requestId: result.requestId, result });
    } catch (e) {
      send({ type: 'error', error: { message: e instanceof Error ? e.message : String(e) } });
    } finally {
      unlisten();
      req.off('close', onClose);
      res.end();
    }
  }
}
