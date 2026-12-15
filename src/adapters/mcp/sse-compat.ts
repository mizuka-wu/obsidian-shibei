// adapters/mcp/sse-compat.ts —— 自研旧式 SSE 传输（C-046）
// 动机：SDK 的 SSEClientTransport 已弃用（no-deprecated 又禁豁免），而迁移期还得连旧 SSE 服务器——
// 自己实现 MCP HTTP+SSE（2024-11-05）协议面：GET text/event-stream 收事件，endpoint 事件给 POST 地址，message 事件是 JSON-RPC。
// 认证两路：cfg.headers 静态头 + authProvider 的 bearer token（发请求时现取）。
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';

export interface SseCompatOptions {
  requestInit?: { headers?: Record<string, string> };
  authProvider?: { tokens?: () => Promise<{ access_token?: string } | undefined> };
  fetch?: typeof window.fetch;
}

export class SseCompatTransport implements Transport {
  onmessage?: (message: JSONRPCMessage) => void;
  onerror?: (error: Error) => void;
  onclose?: () => void;

  private controller: AbortController | null = null;
  private postUrl: string | null = null;
  private started = false;
  private endpointWait: Promise<void> | null = null;
  private markEndpoint: (() => void) | null = null;

  constructor(
    private readonly url: URL,
    private readonly opts: SseCompatOptions = {},
  ) {}

  private async headers(json: boolean): Promise<Record<string, string>> {
    const h: Record<string, string> = { ...(this.opts.requestInit?.headers ?? {}) };
    if (json) h['content-type'] = 'application/json';
    else h['accept'] = 'text/event-stream';
    const tokens = await this.opts.authProvider?.tokens?.();
    if (tokens?.access_token) h['authorization'] = `Bearer ${tokens.access_token}`;
    return h;
  }

  private doFetch(): typeof window.fetch {
    return this.opts.fetch ?? window.fetch.bind(window);
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    this.controller = new AbortController();
    // 发送闸：等 endpoint 事件定准 POST 地址再放行（initialize 不许抢跑）
    this.endpointWait = new Promise((resolve) => {
      this.markEndpoint = resolve;
    });
    void (async () => {
      try {
        // 流式必须裸 fetch：requestUrl 兜底会把无限 event-stream 缓冲死（实测踩坑）
        const res = await window.fetch(this.url.toString(), {
          method: 'GET',
          headers: await this.headers(false),
          signal: this.controller?.signal,
        });
        if (!res.ok || !res.body) throw new Error(`SSE 连接失败 HTTP ${res.status}`);
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = '';
        for (;;) {
          const it = await reader.read();
          if (it.done) break;
          buf += dec.decode(it.value, { stream: true });
          let i = buf.indexOf('\n\n');
          while (i >= 0) {
            const frame = buf.slice(0, i);
            buf = buf.slice(i + 2);
            this.handleFrame(frame);
            i = buf.indexOf('\n\n');
          }
        }
        this.onclose?.();
      } catch (e) {
        if (this.controller?.signal.aborted) {
          this.onclose?.();
          return;
        }
        this.onerror?.(e instanceof Error ? e : new Error(String((e as { message?: string })?.message ?? e)));
      }
    })();
  }

  private handleFrame(frame: string): void {
    let ev = 'message';
    let data = '';
    for (const line of frame.split('\n')) {
      if (line.startsWith('event:')) ev = line.slice(6).trim();
      else if (line.startsWith('data:')) data += line.slice(5).trim();
    }
    if (ev === 'endpoint') {
      // 服务端指定后续 POST 地址（相对/绝对）
      try {
        this.postUrl = new URL(data, this.url).toString();
      } catch {
        /* 非法 endpoint 忽略 */
      }
      this.markEndpoint?.();
      return;
    }
    if (ev === 'message' && data) {
      try {
        this.onmessage?.(JSON.parse(data) as JSONRPCMessage);
      } catch {
        /* 非法 JSON 帧忽略 */
      }
    }
  }

  async send(message: JSONRPCMessage): Promise<void> {
    if (!this.postUrl && this.endpointWait) {
      // 等 endpoint 事件（10s 超时兜底：老服务端不发就打原地址）
      await Promise.race([
        this.endpointWait,
        new Promise<void>((resolve) => window.setTimeout(resolve, 10_000)),
      ]);
    }
    const target = this.postUrl ?? this.url.toString();
    const res = await this.doFetch()(target, {
      method: 'POST',
      headers: await this.headers(true),
      body: JSON.stringify(message),
      signal: this.controller?.signal,
    });
    if (!res.ok) throw new Error(`SSE 发送失败 HTTP ${res.status}`);
  }

  async close(): Promise<void> {
    this.controller?.abort();
    this.controller = null;
    this.started = false;
    this.onclose?.();
  }
}
