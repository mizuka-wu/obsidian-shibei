// adapters/agent-backends/omp-rpc —— omp（oh-my-pi）RPC 后端（C-055 常驻 agent 面板）
// 协议：omp --mode rpc-ui 的 NDJSON over stdio（官方 docs/rpc.md）：
//   stdin 逐行命令 {id?,type,...}；stdout 逐行 JSON：ready / response / session 事件 / extension_ui_request。
//   prompt 为异步命令：先回 response，事件流走完后以同 id 的 prompt_result 终帧收口（status=completed|aborted|error）。
//   工具审批：rpc-ui 模式下走 extension_ui_request(select, approval:true)，回执 extension_ui_response{id,value}；
//   未回执会阻塞 agent——宿主必须每帧都答（含 form：无渲染器就答 cancelled）。
//   超大出帧用 rpc_chunk 分片（chunkId/index/count/data）重组；stdin 关闭进程即退（exit 0）。
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface OmpUiQuestion {
  id: string;
  question: string;
  header?: string;
  options: Array<{ label: string; description?: string; preview?: string }>;
  multi?: boolean;
  recommended?: number;
}

export interface OmpUiRequest {
  id: string;
  method: string;
  title?: string;
  message?: string;
  options?: string[];
  optionDetails?: Array<{ description?: string }>;
  approval?: boolean;
  questions?: OmpUiQuestion[];
  html?: string;
  targetId?: string;
  timeout?: number;
}

export type OmpEvent =
  | { t: 'ready' }
  | { t: 'text_delta'; delta: string }
  | { t: 'thinking_delta'; delta: string }
  | { t: 'tool_call'; callId: string; name: string; args: Record<string, unknown> }
  | { t: 'tool_start'; callId: string; name: string; args: Record<string, unknown> }
  | { t: 'tool_end'; callId: string; name: string; ok: boolean; summary: string }
  | { t: 'message_end'; role: string; text: string }
  | { t: 'prompt_result'; id: string; status: string; error?: string }
  | { t: 'ui_request'; req: OmpUiRequest }
  | { t: 'ui_cancel'; targetId: string }
  | { t: 'notice'; message: string }
  | { t: 'exit'; code: number | null };

interface RpcResponseFrame {
  id?: string;
  type: 'response';
  command: string;
  success: boolean;
  data?: unknown;
  error?: string;
}

/** unknown 值取字符串：只认 string，其余一律空串（防 [object Object] 污染协议字段） */
function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

export class OmpRpcBackend {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private lineBuf = '';
  private seq = 0;
  private readonly pending = new Map<string, (r: RpcResponseFrame) => void>();
  private readonly chunks = new Map<string, Map<number, string>>();
  private exited: Promise<number | null> | null = null;

  constructor(
    private readonly opts: {
      sessionId: string;
      cwd: string;
      onEvent: (e: OmpEvent) => void;
      command?: string[];
      /** 自动放行的只读/无害工具名（默认 read/glob/grep/todo/web_search/wait；传 [] 全问） */
      autoAllowTools?: string[];
    },
  ) {}

  private overlayPath = '';

  get sessionId(): string {
    return this.opts.sessionId;
  }

  isRunning(): boolean {
    return !!this.proc && this.proc.exitCode === null && !this.proc.killed;
  }

  /** 起进程并等到 ready 帧（omp 会先于 ready 处理 stdin，命令一律等 start() 后再发） */
  async start(timeoutMs = 60_000): Promise<void> {
    const argv = this.opts.command ?? ['omp'];
    const args = [
      ...argv.slice(1),
      '--mode',
      'rpc-ui',
      '--no-extensions',
      // 审批策略（实测结论）：问不问由 approvalMode 总开关决定（用户全局默认 yolo 会全放行），
      // tools.approval 记录表只管逐工具放行（allow）——'ask' 值无效。故 always-ask 兜底 +
      // 白名单只读/无害工具 allow，bash/edit/write/eval/task 及未知工具一律进审批弹窗。
      '--approval-mode',
      'always-ask',
    ];
    const autoAllow = this.opts.autoAllowTools ?? ['read', 'glob', 'grep', 'todo', 'web_search', 'wait'];
    if (autoAllow.length > 0) {
      const lines = ['tools:', '  approval:'];
      for (const t of autoAllow) lines.push(`    ${t}: allow`);
      this.overlayPath = join(tmpdir(), `shibei-omp-ask-${this.opts.sessionId}.yml`);
      writeFileSync(this.overlayPath, lines.join('\n') + '\n');
      args.push('--config', this.overlayPath);
    }
    args.push('--session-id', this.opts.sessionId, '--cwd', this.opts.cwd);
    const proc = spawn(argv[0], args, { stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc = proc;
    this.exited = new Promise((resolve) => proc.once('exit', (code) => {
      this.opts.onEvent({ t: 'exit', code });
      resolve(code);
    }));
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (d: string) => this.onStdout(d));
    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', () => {
      // stderr 只作诊断烟雾，不打断协议（GUI 干净 PATH 等环境问题会在这冒头）
    });

    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('omp rpc 启动超时（未见 ready 帧）')), timeoutMs);
      const off = (): void => {
        window.clearTimeout(timer);
        resolve();
      };
      this.readyWaiters.push(off);
      proc.once('error', (e) => {
        window.clearTimeout(timer);
        reject(e);
      });
    });
  }

  private readonly readyWaiters: Array<() => void> = [];

  private onStdout(d: string): void {
    this.lineBuf += d;
    let idx = this.lineBuf.indexOf('\n');
    while (idx >= 0) {
      const line = this.lineBuf.slice(0, idx).trim();
      this.lineBuf = this.lineBuf.slice(idx + 1);
      if (line) this.onLine(line);
      idx = this.lineBuf.indexOf('\n');
    }
  }

  private onLine(line: string): void {
    let frame: Record<string, unknown>;
    try {
      frame = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return; // 坏行不致命（协议保证逐行 JSON，容错防呆）
    }
    const type = typeof frame.type === 'string' ? frame.type : '';

    // 大帧分片重组
    if (type === 'rpc_chunk') {
      const chunkId = str(frame.chunkId);
      let bag = this.chunks.get(chunkId);
      if (!bag) {
        bag = new Map();
        this.chunks.set(chunkId, bag);
      }
      bag.set(Number(frame.index), str(frame.data));
      const count = Number(frame.count ?? 0);
      if (bag.size >= count) {
        this.chunks.delete(chunkId);
        const whole = Array.from({ length: count }, (_, i) => bag.get(i) ?? '').join('');
        try {
          this.onLine(Buffer.from(whole, 'base64').toString('utf8'));
        } catch {
          // 重组失败丢一帧，不断链路
        }
      }
      return;
    }

    if (type === 'ready') {
      while (this.readyWaiters.length) this.readyWaiters.shift()!();
      this.opts.onEvent({ t: 'ready' });
      return;
    }
    if (type === 'response') {
      const r = frame as unknown as RpcResponseFrame;
      const id = typeof frame.id === 'string' ? frame.id : '';
      const waiter = this.pending.get(id);
      if (waiter) {
        this.pending.delete(id);
        waiter(r);
      }
      return;
    }
    if (type === 'extension_ui_request') {
      this.opts.onEvent({ t: 'ui_request', req: frame as unknown as OmpUiRequest });
      return;
    }
    if (type === 'prompt_result') {
      const err = frame.error as { message?: string } | undefined;
      this.opts.onEvent({
        t: 'prompt_result',
        id: str(frame.id),
        status: str(frame.status),
        error: err && typeof err.message === 'string' ? err.message : undefined,
      });
      return;
    }
    if (type === 'notice') {
      this.opts.onEvent({ t: 'notice', message: str(frame.message) });
      return;
    }

    // session 事件流（AgentSessionEvent）
    this.translateEvent(frame);
  }

  /** 把 omp 事件流转成面板事件（只取面板用得上的形状，未知事件静默丢弃——协议向后兼容） */
  private translateEvent(frame: Record<string, unknown>): void {
    const type = str(frame.type);
    if (type === 'message_update') {
      const ev = frame.assistantMessageEvent as Record<string, unknown> | undefined;
      if (!ev) return;
      const sub = str(ev.type);
      if (sub === 'text_delta') this.opts.onEvent({ t: 'text_delta', delta: str(ev.delta) });
      else if (sub === 'thinking_delta') this.opts.onEvent({ t: 'thinking_delta', delta: str(ev.delta) });
      else if (sub === 'toolcall_end') {
        const tc = ev.toolCall as { id?: string; name?: string; arguments?: Record<string, unknown> } | undefined;
        if (tc) {
          this.opts.onEvent({
            t: 'tool_call',
            callId: str(tc.id),
            name: str(tc.name),
            args: tc.arguments ?? {},
          });
        }
      }
      return;
    }
    if (type === 'tool_execution_start') {
      this.opts.onEvent({
        t: 'tool_start',
        callId: str(frame.toolCallId),
        name: str(frame.toolName),
        args: (frame.args as Record<string, unknown>) ?? {},
      });
      return;
    }
    if (type === 'tool_execution_end') {
      const result = frame.result as { content?: Array<{ type?: string; text?: string }>; isError?: boolean } | undefined;
      const text = (result?.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('\n');
      this.opts.onEvent({
        t: 'tool_end',
        callId: str(frame.toolCallId),
        name: str(frame.toolName),
        ok: !result?.isError,
        summary: text.slice(0, 400),
      });
      return;
    }
    if (type === 'message_end') {
      const msg = frame.message as { role?: string; content?: Array<Record<string, unknown>> } | undefined;
      if (!msg?.role) return;
      const text = (msg.content ?? [])
        .filter((c) => c.type === 'text')
        .map((c) => str(c.text))
        .join('\n');
      this.opts.onEvent({ t: 'message_end', role: msg.role, text });
      return;
    }
    // 其余（turn_*、agent_*、queue_update、compaction…）暂不进面板
  }

  private nextId(): string {
    this.seq += 1;
    return `shibei-${this.seq}`;
  }

  private write(obj: Record<string, unknown>): void {
    if (!this.proc || !this.isRunning()) throw new Error('omp rpc 进程不在');
    this.proc.stdin.write(`${JSON.stringify(obj)}\n`);
  }

  /** 同步命令（等 response 帧；prompt 请用 prompt()） */
  request(cmd: Record<string, unknown>, timeoutMs = 15_000): Promise<Record<string, unknown>> {
    const id = this.nextId();
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`omp 命令超时：${String(cmd.type)}`));
      }, timeoutMs);
      this.pending.set(id, (r) => {
        window.clearTimeout(timer);
        if (r.success) resolve((r.data as Record<string, unknown>) ?? {});
        else reject(new Error(r.error ?? `omp 命令失败：${r.command}`));
      });
      try {
        this.write({ ...cmd, id });
      } catch (e) {
        window.clearTimeout(timer);
        this.pending.delete(id);
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    });
  }

  /** 发一轮用户消息（异步：事件流 + prompt_result 收口） */
  prompt(message: string): string {
    const id = this.nextId();
    this.write({ id, type: 'prompt', message });
    return id;
  }

  /** 答审批/对话框（extension_ui_response；payload 形状按 method 不同：{value}/{confirmed}/{answers}/{data}/{cancelled}） */
  answerUi(uiId: string, payload: Record<string, unknown>): void {
    if (!this.isRunning()) return;
    try {
      this.write({ type: 'extension_ui_response', id: uiId, ...payload });
    } catch {
      // 进程已走，答不上就答不上
    }
  }

  abort(): void {
    if (!this.isRunning()) return;
    try {
      this.write({ type: 'abort' });
    } catch {
      /* 同上 */
    }
  }

  /** 关 stdin 优雅退出（协议：stdin 关闭 → exit 0）；兜底强杀 */
  async dispose(): Promise<void> {
    const proc = this.proc;
    if (!proc) return;
    try {
      proc.stdin.end();
    } catch {
      /* 已死 */
    }
    const exited = this.exited ?? Promise.resolve(null);
    window.setTimeout(() => {
      try {
        proc.kill('SIGTERM');
      } catch {
        /* noop */
      }
      window.setTimeout(() => {
        try {
          if (proc.exitCode === null) proc.kill('SIGKILL');
        } catch {
          /* noop */
        }
      }, 2000);
    }, 2000);
    await exited;
    this.proc = null;
    if (this.overlayPath) {
      try {
        rmSync(this.overlayPath, { force: true });
      } catch {
        /* 留给系统清 */
      }
      this.overlayPath = '';
    }
  }
}
