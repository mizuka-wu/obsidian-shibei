// adapters/mcp/manager —— MCP 客户端管理器（C-005 起，C-028 全能化）
// 三传输：stdio（子进程）/ http（Streamable HTTP）/ sse（旧式）；鉴权：自定义请求头 或 OAuth 2.1+PKCE；
// 协议面：tools + resources（工具化成 list_resources/read_resource 给模型）+ prompts（诊断接口，设置页可见）。
// 懒启动：onload 不起进程不连网（规范 §4.1 第5条），真的用到才连；配置变了下次对话自动重连；
// 单个服务连接失败只警告，不影响其他服务与对话。
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { auth, UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';
import type { ToolDefinition } from '../../core/ports/model';
import type { ToolPort } from '../../core/ports/tools';
import type { Logger } from '../../core/ports/system';
import type { PluginSettings } from '../../shared/types';
import { requestUrl } from 'obsidian';
import { McpOAuthProvider } from './oauth';

/**
 * 渲染进程 fetch 会被 CORS 拦（远程 MCP 不一定给你回 CORS 头）：
 * 直连失败退 Obsidian requestUrl 兜底——无流式、真中止降级为软中止，但可达性优先。
 */
const corsSafeFetch: typeof fetch = async (input, init) => {
  try {
    return await fetch(input as RequestInfo | URL, init);
  } catch (e) {
    if (init?.signal?.aborted) throw e;
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : (input as Request).url;
    const headers: Record<string, string> = {};
    const h = init?.headers;
    if (h) {
      if (h instanceof Headers) {
        h.forEach((v, k) => {
          headers[k] = v;
        });
      } else {
        for (const k of Object.keys(h as Record<string, string>)) {
          headers[k] = String((h as Record<string, string>)[k]);
        }
      }
    }
    const body = typeof init?.body === 'string' ? init.body : undefined;
    const abortRace = new Promise<never>((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    });
    const r = await Promise.race([
      requestUrl({ url, method: (init?.method ?? 'GET') as 'GET', headers, body, throw: false }),
      abortRace,
    ]);
    return new Response(r.arrayBuffer, { status: r.status, headers: new Headers(r.headers) });
  }
};

export interface McpServerConfig {
  name: string;
  /** 传输形态：stdio（默认，子进程）/ http（Streamable HTTP）/ sse（旧式） */
  type?: 'stdio' | 'http' | 'sse';
  /** stdio：启动命令 */
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  /** http/sse：远程地址 */
  url?: string;
  /** http/sse：自定义请求头（Authorization 手填即过） */
  headers?: Record<string, string>;
  /** http/sse：OAuth 2.1+PKCE 自动授权（浏览器一次，凭证落本机） */
  oauth?: boolean;
  enabled?: boolean;
}

/** 诊断结果行（设置页「诊断 MCP 服务」用） */
export interface McpProbe {
  name: string;
  type: string;
  ok: boolean;
  tools: number;
  resources: number;
  prompts: string[];
  error?: string;
}

/** 解析设置里的 JSON 列表；非法 JSON 或字段缺失 → 记警告并返回可用子集 */
export function parseMcpServers(json: string, logger?: Logger): McpServerConfig[] {
  let raw: unknown;
  try {
    raw = JSON.parse(json || '[]');
  } catch (e) {
    logger?.warn('MCP 服务列表 JSON 解析失败', { error: String(e) });
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const out: McpServerConfig[] = [];
  for (const item of raw) {
    const c = item as Partial<McpServerConfig>;
    if (!c || typeof c.name !== 'string' || !c.name.trim()) {
      logger?.warn('MCP 服务条目缺少 name，已跳过');
      continue;
    }
    const type = c.type === 'http' || c.type === 'sse' ? c.type : 'stdio';
    if (type === 'stdio' && (typeof c.command !== 'string' || !c.command.trim())) {
      logger?.warn(`MCP 服务「${c.name}」stdio 形态缺 command，已跳过`);
      continue;
    }
    if (type !== 'stdio' && (typeof c.url !== 'string' || !c.url.trim())) {
      logger?.warn(`MCP 服务「${c.name}」${type} 形态缺 url，已跳过`);
      continue;
    }
    out.push({
      name: c.name.trim(),
      type,
      command: typeof c.command === 'string' ? c.command.trim() : undefined,
      args: Array.isArray(c.args) ? c.args.map(String) : [],
      env: c.env,
      url: typeof c.url === 'string' ? c.url.trim() : undefined,
      headers: c.headers && typeof c.headers === 'object' ? (c.headers as Record<string, string>) : undefined,
      oauth: c.oauth === true,
      enabled: true,
    });
  }
  return out;
}

function isAuthChallenge(e: unknown): boolean {
  if (e instanceof UnauthorizedError) return true;
  const s = String(e instanceof Error ? e.message : e).toLowerCase();
  return s.includes('401') || s.includes('unauthorized') || s.includes('unauthenticated');
}

/** C-028：resources 工具化（模型用工具读服务侧资料） */
const SYNTH_RESOURCES: ToolDefinition[] = [
  {
    name: 'list_resources',
    description: '列出该 MCP 服务提供的资源（uri/名称/描述）。资源是服务侧的文档或数据源。',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'read_resource',
    description: '按 URI 读取该 MCP 服务的资源内容原文（需要引用服务侧资料时用它取原文）。',
    parameters: {
      type: 'object',
      properties: { uri: { type: 'string', description: '资源 URI（来自 list_resources）' } },
      required: ['uri'],
    },
  },
];

const RESOURCE_CAP = 20000;

class McpToolPort implements ToolPort {
  private client: Client | null = null;
  private connecting: Promise<Client> | null = null;
  private oauthProvider: McpOAuthProvider | null = null;
  status: 'idle' | 'connecting' | 'ready' | 'error' = 'idle';
  lastError = '';

  constructor(
    readonly serverName: string,
    private readonly cfg: McpServerConfig,
    private readonly logger: Logger,
    /** 测试钩子：无头验收替换弹浏览器行为 */
    private readonly openExternal?: (url: string) => void,
  ) {}

  private mkClient(): Client {
    return new Client({ name: 'shibei', version: '0.2.0' });
  }

  private mkTransport(): StreamableHTTPClientTransport | SSEClientTransport {
    const headers = this.cfg.headers;
    const init = headers && Object.keys(headers).length > 0 ? { requestInit: { headers } } : {};
    const opts = this.oauthProvider
      ? { ...init, authProvider: this.oauthProvider, fetch: corsSafeFetch }
      : { ...init, fetch: corsSafeFetch };
    const url = new URL(this.cfg.url ?? '');
    return this.cfg.type === 'sse'
      ? new SSEClientTransport(url, opts)
      : new StreamableHTTPClientTransport(url, opts);
  }

  private async connect(): Promise<Client> {
    if (this.cfg.type === 'stdio') {
      const transport = new StdioClientTransport({
        command: this.cfg.command ?? '',
        args: this.cfg.args ?? [],
        env: { ...(process.env as Record<string, string>), ...(this.cfg.env ?? {}) },
        stderr: 'pipe', // 子进程日志吞进管道记 console，不糊 Obsidian 主输出
      });
      const client = this.mkClient();
      await client.connect(transport);
      return client;
    }
    // 远程（http/sse）
    if (this.cfg.oauth && !this.oauthProvider) {
      this.oauthProvider = new McpOAuthProvider(this.serverName, this.openExternal);
    }
    if (this.oauthProvider) await this.oauthProvider.prepare();
    try {
      const client = this.mkClient();
      await client.connect(this.mkTransport());
      return client;
    } catch (e) {
      if (!this.oauthProvider || !isAuthChallenge(e)) throw e;
      // OAuth 两段式（SDK auth()）：发现+注册+跳转 → 浏览器回跳拿 code → 换牌 → 重连
      this.logger.info(`MCP 服务「${this.serverName}」需要 OAuth 授权，已打开浏览器`);
      let result = await auth(this.oauthProvider, { serverUrl: this.cfg.url ?? '' });
      if (result === 'REDIRECT') {
        const code = await this.oauthProvider.waitForCode();
        result = await auth(this.oauthProvider, { serverUrl: this.cfg.url ?? '', authorizationCode: code });
      }
      if (result !== 'AUTHORIZED') throw new Error('OAuth 授权未完成');
      const client = this.mkClient();
      await client.connect(this.mkTransport());
      return client;
    }
  }

  private async ensure(): Promise<Client> {
    if (this.client) return this.client;
    if (!this.connecting) {
      this.connecting = (async () => {
        this.status = 'connecting';
        try {
          const client = await this.connect();
          this.client = client;
          this.status = 'ready';
          this.lastError = '';
          this.logger.info(`MCP 服务「${this.serverName}」已连接`);
          return client;
        } catch (e) {
          this.status = 'error';
          this.lastError = e instanceof Error ? e.message : String(e);
          throw e;
        } finally {
          this.connecting = null;
        }
      })();
    }
    return this.connecting;
  }

  async listTools(signal?: AbortSignal): Promise<ToolDefinition[]> {
    const client = await this.ensure();
    const res = await client.listTools(undefined, sigOpts(signal));
    const real = res.tools.map((t) => ({
      name: t.name,
      description: t.description ?? '',
      parameters: t.inputSchema ?? { type: 'object', properties: {} },
    }));
    return [...real, ...SYNTH_RESOURCES];
  }

  async callTool(name: string, argsJson: string, signal?: AbortSignal): Promise<string> {
    let args: Record<string, unknown> = {};
    const raw = argsJson.trim();
    if (raw) {
      try {
        args = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        return `参数不是合法 JSON：${raw.slice(0, 200)}。请给出合法 JSON 参数。`;
      }
    }
    const client = await this.ensure();
    if (name === 'list_resources') {
      const res = await client.listResources(undefined, sigOpts(signal));
      const list = res.resources.slice(0, 50).map((r) => ({ uri: r.uri, name: r.name, description: r.description ?? '' }));
      return JSON.stringify({ count: res.resources.length, resources: list });
    }
    if (name === 'read_resource') {
      const uri = typeof args['uri'] === 'string' ? args['uri'].trim() : '';
      if (!uri) return '缺少参数 uri';
      const res = await client.readResource({ uri }, sigOpts(signal));
      const parts: string[] = [];
      for (const c of res.contents as Array<Record<string, unknown>>) {
        if (typeof c['text'] === 'string') parts.push(c['text']);
        else parts.push(`[${String(c['mimeType'] ?? 'binary')} 内容，略]`);
      }
      const body = parts.join('\n');
      return body.length > RESOURCE_CAP ? `${body.slice(0, RESOURCE_CAP)}\n...（超出 ${RESOURCE_CAP} 字符已截断）` : body;
    }
    const res = await client.callTool({ name, arguments: args }, undefined, sigOpts(signal));
    return extractText(res.content) + (res.isError ? '\n（服务端标记为错误结果）' : '');
  }

  /** 诊断：tools 数 / resources 数 / prompts 名单（设置页可见） */
  async probe(): Promise<McpProbe> {
    const row: McpProbe = { name: this.serverName, type: this.cfg.type ?? 'stdio', ok: false, tools: 0, resources: 0, prompts: [] };
    try {
      const client = await this.ensure();
      const tools = await client.listTools(undefined, sigOpts());
      row.tools = tools.tools.length;
      try {
        const rs = await client.listResources(undefined, sigOpts());
        row.resources = rs.resources.length;
      } catch {
        /* 服务没声明 resources 能力就 0 */
      }
      try {
        const ps = await client.listPrompts(undefined, sigOpts());
        row.prompts = ps.prompts.map((p) => p.name);
      } catch {
        /* 服务没声明 prompts 能力就空 */
      }
      row.ok = true;
    } catch (e) {
      row.error = e instanceof Error ? e.message : String(e);
    }
    return row;
  }

  /** prompts：诊断/未来技能用（get_prompt 不做模型工具化，按设计留接口） */
  async getPrompt(name: string, args?: Record<string, string>): Promise<string> {
    const client = await this.ensure();
    const res = await client.getPrompt({ name, arguments: args }, sigOpts());
    return (res.messages ?? [])
      .map((m) => {
        const c = m.content as Record<string, unknown>;
        return typeof c['text'] === 'string' ? c['text'] : JSON.stringify(c);
      })
      .join('\n');
  }

  dispose(): void {
    void this.client?.close().catch(() => undefined);
    this.client = null;
    this.oauthProvider?.dispose();
    this.oauthProvider = null;
    this.status = 'idle';
  }
}

function sigOpts(signal?: AbortSignal): { signal?: AbortSignal; timeout?: number } {
  return signal ? { signal } : { timeout: 60_000 }; // 无取消信号时给 60s 兜底超时
}

/** MCP 结果内容块 → 纯文本（text 拼接；image/resource 只留占位描述） */
function extractText(content: unknown): string {
  if (!Array.isArray(content)) return typeof content === 'string' ? content : JSON.stringify(content ?? '');
  const parts: string[] = [];
  for (const b of content as Array<Record<string, unknown>>) {
    if (b['type'] === 'text' && typeof b['text'] === 'string') parts.push(b['text']);
    else if (b['type'] === 'image') parts.push('[图片内容]');
    else parts.push(JSON.stringify(b).slice(0, 500));
  }
  return parts.join('\n');
}

export class McpManager {
  private ports = new Map<string, McpToolPort>();
  private configFingerprint = '';

  constructor(
    private readonly settings: () => PluginSettings,
    private readonly logger: Logger,
  ) {}

  /** 按当前设置给出（并按需重建）已启用的 ToolPort 列表 */
  async portsForCurrentSettings(signal?: AbortSignal): Promise<ToolPort[]> {
    const servers = parseMcpServers(this.settings().mcpServersJson, this.logger);
    const fp = JSON.stringify(servers);
    if (fp !== this.configFingerprint) {
      // 配置变化：全部断开，下轮重连（简单可靠，端口级增量留待以后）
      for (const p of this.ports.values()) p.dispose();
      this.ports.clear();
      this.configFingerprint = fp;
    }
    const out: ToolPort[] = [];
    for (const cfg of servers) {
      let port = this.ports.get(cfg.name);
      if (!port) {
        port = new McpToolPort(cfg.name, cfg, this.logger);
        this.ports.set(cfg.name, port);
      }
      out.push(port);
    }
    void signal;
    return out;
  }

  /** 设置页「诊断 MCP 服务」：逐服务连通性/工具/资源/提示词（独立探测不动对话缓存） */
  async diagnose(): Promise<McpProbe[]> {
    const servers = parseMcpServers(this.settings().mcpServersJson, this.logger);
    const out: McpProbe[] = [];
    for (const cfg of servers) {
      const port = new McpToolPort(cfg.name, cfg, this.logger);
      out.push(await port.probe());
      port.dispose();
    }
    return out;
  }

  dispose(): void {
    for (const p of this.ports.values()) p.dispose();
    this.ports.clear();
  }
}
