// 拾贝 MCP 服务端（C-037）：把拾贝能力以 MCP 协议开给外部 agent（Claude/VS Code/magpie…）。
// 传输 = Streamable HTTP 最小子集（POST JSON 进 JSON 出，A37 mock 同款姿势）；stdio 客户端走 acp/shibei-mcp.cjs 桥。
// 工具面：chat（问拾贝：技能+记忆全开）+ 内置 vault 只读工具 + memory_save；写回计划只产不改（应用仍须 Obsidian 确认）。
import type { AgentService } from '../core/service';
import type { NoteReader } from '../core/ports/note';
import { createVaultToolPort, type MemoryOpts } from './vault-tools';

export interface McpServerDeps {
  service: AgentService;
  reader: NoteReader;
  memory?: MemoryOpts;
}

const VERSION = '0.25.0';

interface JsonRpcMsg {
  jsonrpc?: string;
  id?: number | string | null;
  method?: string;
  params?: Record<string, unknown>;
}

const CHAT_TOOL = {
  name: 'chat',
  description: '问拾贝（Obsidian 内置助手）：走它的技能与记忆，返回回答文本。给它当「最懂这个 vault 的同事」用。',
  inputSchema: {
    type: 'object',
    properties: {
      text: { type: 'string', description: '要问/要交代的事' },
      session: { type: 'string', description: '会话名（默认 mcp，多路对话可自定）' },
    },
    required: ['text'],
  },
};

function ok(id: JsonRpcMsg['id'], result: unknown) {
  return { jsonrpc: '2.0', id, result };
}

function err(id: JsonRpcMsg['id'], code: number, message: string) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

function asText(text: string) {
  return { content: [{ type: 'text', text }] };
}

export async function handleMcpRpc(deps: McpServerDeps, msg: JsonRpcMsg): Promise<object | null> {
  const { id, method, params } = msg;

  if (method === 'notifications/initialized' || (id === undefined && method?.startsWith('notifications/'))) return null;

  if (method === 'initialize') {
    return ok(id, {
      protocolVersion: (params?.protocolVersion as string) ?? '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'shibei', version: VERSION },
    });
  }
  if (method === 'ping') return ok(id, {});

  const port = createVaultToolPort(deps.reader, deps.memory);

  if (method === 'tools/list') {
    return ok(id, { tools: [CHAT_TOOL, ...(await port.listTools())] });
  }

  if (method === 'tools/call') {
    const nameRaw = params?.name;
    const name = typeof nameRaw === 'string' ? nameRaw : '';
    const args = (params?.arguments ?? {}) as Record<string, unknown>;
    try {
      if (name === 'chat') {
        const ctl = new AbortController();
        const out = await deps.service.run(
          {
            sessionId: typeof args.session === 'string' ? args.session : 'mcp',
            input: typeof args.text === 'string' ? args.text : '',
            context: {},
            mode: 'chat',
          },
          ctl.signal,
        );
        return ok(id, asText(out.replyText));
      }
      const out = await port.callTool(name, JSON.stringify(args));
      return ok(id, asText(out));
    } catch (e) {
      return ok(id, asText(`[工具 ${name} 出错] ${(e as Error).message}`));
    }
  }

  return err(id, -32601, `未知方法 ${method ?? ''}`);
}

/** Streamable HTTP 最小面：POST JSON（单条或批）→ JSON 响应。 */
export async function handleMcpHttp(deps: McpServerDeps, body: unknown): Promise<object | null> {
  if (Array.isArray(body)) {
    return (await Promise.all(body.map((m) => handleMcpRpc(deps, m as JsonRpcMsg)))).filter(Boolean);
  }
  return handleMcpRpc(deps, body as JsonRpcMsg);
}
