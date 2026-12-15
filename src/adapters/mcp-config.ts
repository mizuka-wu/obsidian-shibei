// adapters/mcp-config —— C-035：MCP 配置文件化（用户定向「mcp 也是一个大的 mcp.json」）
// 真源 = <vault>/.obsidian/plugins/shibei/mcp.json，格式对齐 VS Code：
//   { "servers": { "<名>": { "type": "stdio|http|sse", "command"/"args"/"url"/"headers"/"oauth", "enabled" } } }
// 读取兼容三种形态：VS Code servers 键 / Claude mcpServers 键 / 旧拾贝数组；写出统一 servers 形态。
import type { McpServerConfig } from './mcp/manager';

/** 真源路径：配置目录跟随 Vault#configDir（lint: hardcoded-config-path） */
export function mcpConfigRel(configDir: string): string {
  return `${configDir}/plugins/shibei/mcp.json`;
}

type AnyMap = Record<string, unknown>;

/** 任意形态 → 拾贝数组（保 enabled 等扩展字段） */
export function parseMcpConfig(text: string): McpServerConfig[] {
  let raw: unknown;
  try {
    raw = JSON.parse(text || '{}');
  } catch {
    return [];
  }
  let entries: Array<[string, AnyMap]> = [];
  if (Array.isArray(raw)) {
    entries = raw.map<[string, AnyMap]>((x) => {
      const nm = (x as AnyMap)['name'];
      return [typeof nm === 'string' ? nm : '', (x as AnyMap) ?? {}];
    });
  } else if (raw && typeof raw === 'object') {
    const obj = raw as AnyMap;
    const map = (obj['servers'] ?? obj['mcpServers']) as AnyMap | undefined;
    if (map && typeof map === 'object') entries = Object.entries(map) as Array<[string, AnyMap]>;
    else entries = Object.entries(obj) as Array<[string, AnyMap]>; // 裸 map 也认
  }
  const out: McpServerConfig[] = [];
  for (const [name, v] of entries) {
    if (!name || !v || typeof v !== 'object') continue;
    const type = v['type'] === 'http' || v['type'] === 'sse' ? v['type'] : 'stdio';
    out.push({
      name,
      type,
      command: typeof v['command'] === 'string' ? v['command'] : undefined,
      args: Array.isArray(v['args']) ? v['args'].map(String) : [],
      env: (v['env'] as Record<string, string>) ?? undefined,
      url: typeof v['url'] === 'string' ? v['url'] : undefined,
      headers: (v['headers'] as Record<string, string>) ?? undefined,
      oauth: v['oauth'] === true,
      enabled: v['enabled'] !== false,
    });
  }
  return out;
}

/** 拾贝数组 → VS Code servers 形态（name 为键，enabled:false 保留为扩展字段） */
export function serializeMcpConfig(list: McpServerConfig[]): string {
  const servers: AnyMap = {};
  for (const s of list) {
    const v: AnyMap = { type: s.type ?? 'stdio' };
    if (s.type === 'stdio' || !s.type) {
      v['command'] = s.command ?? '';
      if (s.args && s.args.length > 0) v['args'] = s.args;
      if (s.env) v['env'] = s.env;
    } else {
      v['url'] = s.url ?? '';
      if (s.headers && Object.keys(s.headers).length > 0) v['headers'] = s.headers;
      if (s.oauth) v['oauth'] = true;
    }
    if (s.enabled === false) v['enabled'] = false;
    servers[s.name] = v;
  }
  return JSON.stringify({ servers }, null, 2);
}
