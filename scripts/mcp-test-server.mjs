// scripts/mcp-test-server.mjs —— 联调用最小 stdio MCP 服务（C-005 测试件，可留作回归工具）
// 工具：vault_ping → 固定 pong-42；current_time → 当前时间。用于验证拾贝的工具调用循环。
// 注：直连 SDK esm 产物，绕开 Node CJS 条件导出与打包器解析不一致的历史坑。
import { Server } from '../node_modules/@modelcontextprotocol/sdk/dist/esm/server/index.js';
import { StdioServerTransport } from '../node_modules/@modelcontextprotocol/sdk/dist/esm/server/stdio.js';
import { ListToolsRequestSchema, CallToolRequestSchema } from '../node_modules/@modelcontextprotocol/sdk/dist/esm/types.js';

const server = new Server({ name: 'shibei-test', version: '1.0.0' }, { capabilities: { tools: {} } });

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'vault_ping',
      description: '连通性测试工具，返回 pong-42',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    },
    {
      name: 'current_time',
      description: '返回当前日期时间',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const name = req.params.name;
  if (name === 'vault_ping') return { content: [{ type: 'text', text: 'pong-42' }] };
  if (name === 'current_time') return { content: [{ type: 'text', text: new Date().toISOString() }] };
  return { content: [{ type: 'text', text: 'unknown tool' }], isError: true };
});

await server.connect(new StdioServerTransport());
