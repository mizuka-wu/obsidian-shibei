// adapters/mcp/manager —— MCP 客户端管理器（变更 C-005）：设置里的 JSON 列表 → ToolPort 实现。
// 懒启动：onload 不起进程（规范 §4.1 第5条），首次对话需要工具时才 spawn；配置变了下次对话自动重连。
// 生命周期：插件卸载 dispose 全部（kill 子进程）；单个服务连接失败只警告，不影响其他服务与对话。
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { ToolDefinition } from '../../core/ports/model';
import type { ToolPort } from '../../core/ports/tools';
import type { Logger } from '../../core/ports/system';
import type { PluginSettings } from '../../shared/types';

export interface McpServerConfig {
  name: string;
  command: string;
  args?: string[];
  env?: Record<string, string>;
  enabled?: boolean;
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
    if (!c || typeof c.name !== 'string' || typeof c.command !== 'string' || !c.name.trim() || !c.command.trim()) {
      logger?.warn('MCP 服务条目缺少 name/command，已跳过');
      continue;
    }
    if (c.enabled === false) continue;
    out.push({ name: c.name.trim(), command: c.command.trim(), args: Array.isArray(c.args) ? c.args.map(String) : [], env: c.env, enabled: true });
  }
  return out;
}

class McpToolPort implements ToolPort {
  private client: Client | null = null;
  private connecting: Promise<Client> | null = null;

  constructor(
    readonly serverName: string,
    private readonly cfg: McpServerConfig,
    private readonly logger: Logger,
  ) {}

  private async ensure(): Promise<Client> {
    if (this.client) return this.client;
    if (!this.connecting) {
      this.connecting = (async () => {
        const transport = new StdioClientTransport({
          command: this.cfg.command,
          args: this.cfg.args ?? [],
          env: { ...(process.env as Record<string, string>), ...(this.cfg.env ?? {}) },
          stderr: 'pipe', // 子进程日志吞进管道记 console，不让它糊 Obsidian 主输出
        });
        const client = new Client({ name: 'shibei', version: '0.2.0' });
        await client.connect(transport);
        this.logger.info(`MCP 服务「${this.serverName}」已连接`);
        this.client = client;
        return client;
      })().finally(() => {
        this.connecting = null;
      });
    }
    return this.connecting;
  }

  async listTools(signal?: AbortSignal): Promise<ToolDefinition[]> {
    const client = await this.ensure();
    const res = await client.listTools(undefined, sigOpts(signal));
    return res.tools.map((t) => ({
      name: t.name,
      description: t.description ?? '',
      parameters: t.inputSchema ?? { type: 'object', properties: {} },
    }));
  }

  async callTool(name: string, argsJson: string, signal?: AbortSignal): Promise<string> {
    let args: Record<string, unknown> = {};
    if (argsJson.trim()) {
      try {
        args = JSON.parse(argsJson) as Record<string, unknown>;
      } catch {
        return `参数不是合法 JSON：${argsJson.slice(0, 200)}。请给出合法 JSON 参数。`;
      }
    }
    const client = await this.ensure();
    const res = await client.callTool({ name, arguments: args }, undefined, sigOpts(signal));
    return extractText(res.content) + (res.isError ? '\n（服务端标记为错误结果）' : '');
  }

  dispose(): void {
    void this.client?.close().catch(() => undefined);
    this.client = null;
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

  dispose(): void {
    for (const p of this.ports.values()) p.dispose();
    this.ports.clear();
  }
}
