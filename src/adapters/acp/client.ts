// adapters/acp/client.ts —— ACP 客户端（C-039，用户拍板 B「正经 ACP 协议」）
// 拾贝是发包方：聊天里把任务派给外部编码 agent。协议 = JSON-RPC 2.0 + LSP 式 Content-Length 帧：
// initialize → session/new → session/prompt，产出经 session/update 流式回传。
// 兜底两条：①读侧兼容换行分隔 JSON（有些实现不用 LSP 帧）；②agent 反向请求（权限等）一律放行，别让流程卡死。
// codex 0.166 已移除 acp 子命令 → type:'exec' 一次性桥（codex exec 等），协议面之外的补充适配。
import { spawn } from 'node:child_process';

const CRLF = String.fromCharCode(13, 10);
const CRLFCRLF = CRLF + CRLF;
const LF = String.fromCharCode(10);

export interface AcpAgentConfig {
  name: string;
  /** acp=ACP 协议常驻进程（默认）；exec=一次性命令桥（codex exec 这类无 ACP 的） */
  type?: 'acp' | 'exec';
  command: string;
  /** exec 类型支持 {task} 占位符（不传则任务作为末尾参数追加） */
  args?: string[];
  env?: Record<string, string>;
  timeoutMs?: number;
}

export interface AgentRunResult {
  text: string;
  stopReason?: string;
  error?: string;
  durationMs: number;
}

export interface RunAgentOpts {
  cwd: string;
  onChunk?: (text: string) => void;
  timeoutMs?: number;
  log?: (msg: string, err?: unknown) => void;
}

const DEFAULT_TIMEOUT_MS = 180_000;
const OUT_CAP = 32_000;

/** 解析设置里的 agent 表（容错：坏行不炸，返回可用子集） */
export function parseAgentsJson(json: string): AcpAgentConfig[] {
  try {
    const list: unknown = JSON.parse(json || '[]');
    if (!Array.isArray(list)) return [];
    return list.filter(
      (x): x is AcpAgentConfig =>
        !!x && typeof x === 'object' && typeof (x as AcpAgentConfig).name === 'string' && typeof (x as AcpAgentConfig).command === 'string',
    );
  } catch {
    return [];
  }
}

/* ---------------- LSP 式帧连接 ---------------- */

interface PendingReq {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
}

class AcpConnection {
  private buf = Buffer.alloc(0);
  private nextId = 1;
  private pending = new Map<number, PendingReq>();
  closed = false;

  constructor(
    private write: (data: Buffer) => void,
    private onNotify: (method: string, params: Record<string, unknown>) => void,
    private onAgentRequest: (id: number, method: string, params: Record<string, unknown>) => void,
    private log: (msg: string, err?: unknown) => void,
  ) {}

  feed(chunk: Buffer): void {
    this.buf = Buffer.concat([this.buf, chunk]);
    for (;;) {
      // LSP 帧：Content-Length: N\r\n\r\n{json}
      const headerEnd = this.buf.indexOf(CRLFCRLF);
      if (headerEnd >= 0) {
        const header = this.buf.subarray(0, headerEnd).toString('utf8');
        const m = /content-length:\s*(\d+)/i.exec(header);
        const len = m ? Number(m[1]) : 0;
        const bodyStart = headerEnd + 4;
        if (len > 0 && this.buf.length >= bodyStart + len) {
          const body = this.buf.subarray(bodyStart, bodyStart + len).toString('utf8');
          this.buf = this.buf.subarray(bodyStart + len);
          this.dispatch(body);
          continue;
        }
        if (len > 0) return; // 等更多字节
      }
      // 兜底：换行分隔 JSON
      const nl = this.buf.indexOf(LF);
      if (nl >= 0) {
        const line = this.buf.subarray(0, nl).toString('utf8').trim();
        this.buf = this.buf.subarray(nl + 1);
        if (line.startsWith('{')) this.dispatch(line);
        continue;
      }
      return;
    }
  }

  private dispatch(body: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(body) as Record<string, unknown>;
    } catch {
      this.log?.('[acp] 无法解析的消息', body.slice(0, 120));
      return;
    }
    const id = msg.id as number | undefined;
    const method = msg.method as string | undefined;
    if (method !== undefined && id === undefined) {
      this.onNotify(method, (msg.params ?? {}) as Record<string, unknown>);
      return;
    }
    if (method !== undefined && id !== undefined) {
      this.onAgentRequest(id, method, (msg.params ?? {}) as Record<string, unknown>);
      return;
    }
    if (id !== undefined && this.pending.has(id)) {
      const p = this.pending.get(id)!;
      this.pending.delete(id);
      if (msg.error) {
        const em = (msg.error as Record<string, unknown>).message;
        p.reject(new Error(typeof em === 'string' ? em : 'acp error'));
      }
      else p.resolve(msg.result);
    }
  }

  request(method: string, params: unknown, timeoutMs: number): Promise<unknown> {
    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params });
    const frame = `Content-Length: ${Buffer.byteLength(payload, 'utf8')}${CRLFCRLF}${payload}`;
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`[acp] ${method} 超时`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (v) => {
          window.clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          window.clearTimeout(timer);
          reject(e);
        },
      });
      this.write(Buffer.from(frame, 'utf8'));
    });
  }

  respond(id: number, result: unknown): void {
    const payload = JSON.stringify({ jsonrpc: '2.0', id, result });
    this.write(Buffer.from(`Content-Length: ${Buffer.byteLength(payload, 'utf8')}${CRLFCRLF}${payload}`, 'utf8'));
  }

  fail(id: number, message: string): void {
    const payload = JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32601, message } });
    this.write(Buffer.from(`Content-Length: ${Buffer.byteLength(payload, 'utf8')}${CRLFCRLF}${payload}`, 'utf8'));
  }

  dispose(): void {
    this.closed = true;
    for (const [, p] of this.pending) p.reject(new Error('[acp] 连接已关闭'));
    this.pending.clear();
  }
}

/* ---------------- 两类执行 ---------------- */

export async function runAcpSession(cfg: AcpAgentConfig, task: string, opts: RunAgentOpts): Promise<AgentRunResult> {
  const started = Date.now();
  const timeoutMs = opts.timeoutMs ?? cfg.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return new Promise<AgentRunResult>((resolve) => {
    const child = spawn(cfg.command, cfg.args ?? [], {
      cwd: opts.cwd,
      env: { ...process.env, ...(cfg.env ?? {}) },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let messages = '';
    let thoughts = '';
    let settled = false;
    const finish = (r: AgentRunResult) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      conn.dispose();
      if (!child.killed) child.kill();
      resolve({ ...r, durationMs: Date.now() - started });
    };
    const timer = window.setTimeout(() => finish({ text: messages || thoughts, error: `[${cfg.name}] 超时（${Math.round(timeoutMs / 1000)}s）已终止`, durationMs: 0 }), timeoutMs);

    const conn = new AcpConnection(
      (d) => child.stdin.write(d),
      (_method, params) => {
        // session/update 流式产出
        const upd = (params.update ?? {}) as Record<string, unknown>;
        const kindRaw = upd.sessionUpdate ?? upd.type;
        const kind = typeof kindRaw === 'string' ? kindRaw : '';
        const content = (upd.content ?? upd) as Record<string, unknown>;
        const text = typeof content.text === 'string' ? content.text : typeof upd.text === 'string' ? upd.text : '';
        if (!text) return;
        if (kind.includes('thought')) {
          thoughts += text;
        } else if (kind.includes('message') || kind === '' || kind.includes('chunk')) {
          messages += text;
          if (messages.length > OUT_CAP) messages = messages.slice(0, OUT_CAP) + LF + '[输出截断]';
        }
        opts.onChunk?.(text);
      },
      (id, method) => {
        // agent 反向请求：权限等一律放行（选择带 allow 的选项），未知方法回错误但不卡死
        if (method === 'session/request_permission') {
          conn.respond(id, { outcome: { outcome: 'selected', optionId: 'allow-once' } });
        } else {
          conn.fail(id, `shibei 暂不支持 ${method}`);
        }
      },
      opts.log ?? (() => undefined),
    );

    child.stdout.on('data', (c: Buffer) => conn.feed(c));
    child.stderr.on('data', (c: Buffer) => {
      const t = c.toString('utf8').trim();
      if (t) opts.log?.(`[${cfg.name}] ${t.slice(0, 200)}`);
    });
    child.on('error', (e) => finish({ text: '', error: `[${cfg.name}] 启动失败：${e.message}`, durationMs: 0 }));
    child.on('exit', (code) => {
      if (!settled) finish({ text: messages || thoughts, error: code === 0 || code === null ? undefined : `[${cfg.name}] 进程退出码 ${code}`, durationMs: 0 });
    });

    void (async () => {
      try {
        await conn.request('initialize', {
          protocolVersion: 1,
          clientCapabilities: { fs: { readTextFile: false, writeTextFile: false } },
          clientInfo: { name: 'shibei', version: '0.25.0' },
        }, Math.min(timeoutMs, 30_000));
        const sess = (await conn.request('session/new', { cwd: opts.cwd, mcpServers: [] }, Math.min(timeoutMs, 30_000))) as Record<string, unknown>;
        const sidRaw = sess?.sessionId;
        const sessionId = typeof sidRaw === 'string' ? sidRaw : '';
        const resp = (await conn.request('session/prompt', { sessionId, prompt: [{ type: 'text', text: task }] }, timeoutMs)) as Record<string, unknown>;
        const srRaw = resp?.stopReason;
        finish({ text: messages || thoughts || '[agent 无文本产出]', stopReason: typeof srRaw === 'string' ? srRaw : '', durationMs: 0 });
      } catch (e) {
        finish({ text: messages || thoughts, error: `[${cfg.name}] ${(e as Error).message}`, durationMs: 0 });
      }
    })();
  });
}

export async function runExecOnce(cfg: AcpAgentConfig, task: string, opts: RunAgentOpts): Promise<AgentRunResult> {
  const started = Date.now();
  const timeoutMs = opts.timeoutMs ?? cfg.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const args = (cfg.args ?? []).map((a) => (a.includes('{task}') ? a.split('{task}').join(task) : a));
  if (!(cfg.args ?? []).some((a) => a.includes('{task}'))) args.push(task);
  return new Promise<AgentRunResult>((resolve) => {
    const child = spawn(cfg.command, args, {
      cwd: opts.cwd,
      env: { ...process.env, ...(cfg.env ?? {}) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let settled = false;
    const finish = (r: AgentRunResult) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (!child.killed) child.kill();
      resolve({ ...r, durationMs: Date.now() - started });
    };
    const timer = window.setTimeout(() => finish({ text: out.slice(0, OUT_CAP), error: `[${cfg.name}] 超时（${Math.round(timeoutMs / 1000)}s）已终止`, durationMs: 0 }), timeoutMs);
    const grab = (c: Buffer) => {
      out += c.toString('utf8');
      if (out.length > OUT_CAP * 2) out = out.slice(0, OUT_CAP * 2);
    };
    child.stdout.on('data', grab);
    child.stderr.on('data', grab);
    child.on('error', (e) => finish({ text: '', error: `[${cfg.name}] 启动失败：${e.message}`, durationMs: 0 }));
    child.on('exit', (code) => {
      finish({
        text: out.slice(0, OUT_CAP) || '[agent 无文本产出]',
        error: code === 0 || code === null ? undefined : `[${cfg.name}] 进程退出码 ${code}`,
        durationMs: 0,
      });
    });
  });
}

/** 统一入口：按类型分派（acp 协议 / exec 桥） */
export async function runAgent(cfg: AcpAgentConfig, task: string, opts: RunAgentOpts): Promise<AgentRunResult> {
  if (cfg.type === 'exec') return runExecOnce(cfg, task, opts);
  return runAcpSession(cfg, task, opts);
}
