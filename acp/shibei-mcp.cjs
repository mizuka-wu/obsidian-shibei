#!/usr/bin/env node
// 拾贝 MCP stdio 桥（C-037）：stdio-only 客户端 → 拾贝 /mcp（Streamable HTTP）。
// 配置：command=node args=[本文件] env: SHIBEI_MCP_URL（默认 http://127.0.0.1:8899/mcp）、SHIBEI_TOKEN（可选）。
const { createInterface } = require('readline');

const URL_ = process.env.SHIBEI_MCP_URL || 'http://127.0.0.1:8899/mcp';
const TOKEN = process.env.SHIBEI_TOKEN || '';

const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
  const text = line.trim();
  if (!text) return;
  let msg = null;
  try { msg = JSON.parse(text); } catch { return; }
  const headers = { 'content-type': 'application/json' };
  if (TOKEN) headers['x-shibei-token'] = TOKEN;
  fetch(URL_, { method: 'POST', headers, body: text })
    .then((r) => (r.status === 202 ? null : r.json()))
    .then((j) => {
      if (j) process.stdout.write(JSON.stringify(j) + '\n');
    })
    .catch((e) => {
      const id = msg && msg.id !== undefined ? msg.id : null;
      if (id !== null) {
        process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message: String((e && e.message) || e) } }) + '\n');
      }
    });
});
