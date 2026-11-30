#!/usr/bin/env node
// 拾贝 Shibei ACP 桥（变更记录 C-012）：Agent Client Protocol（agent 侧）over stdio
// 外部编辑器（Zed 等）spawn 本进程 → stdio JSON-RPC（LSP 帧）→ 转发 Obsidian 拾贝页面服务 /api/run SSE。
// 环境变量：SHIBEI_URL（默认 http://127.0.0.1:38477）、SHIBEI_TOKEN（= 拾贝设置里的访问令牌）
'use strict';
const http = require('node:http');

const BASE = process.env.SHIBEI_URL || 'http://127.0.0.1:38477';
const TOKEN = process.env.SHIBEI_TOKEN || '';
const PROTOCOL_VERSION = 1;

// ── stdio：LSP 帧解析与写出 ──
let buf = Buffer.alloc(0);
function writeMsg(obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  process.stdout.write(`Content-Length: ${body.length}\r\n\r\n`);
  process.stdout.write(body);
}
function reply(id, result) { writeMsg({ jsonrpc: '2.0', id, result }); }
function replyErr(id, code, message) { writeMsg({ jsonrpc: '2.0', id, error: { code, message } }); }
function notify(method, params) { writeMsg({ jsonrpc: '2.0', method, params }); }

process.stdin.on('data', (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  for (;;) {
    const sep = buf.indexOf('\r\n\r\n');
    if (sep < 0) return;
    const header = buf.slice(0, sep).toString('latin1');
    const m = /content-length:\s*(\d+)/i.exec(header);
    if (!m) { buf = buf.slice(sep + 4); continue; }
    const len = Number(m[1]);
    if (buf.length < sep + 4 + len) return;
    const body = buf.slice(sep + 4, sep + 4 + len).toString('utf8');
    buf = buf.slice(sep + 4 + len);
    let msg;
    try { msg = JSON.parse(body); } catch { continue; }
    void handle(msg);
  }
});

// ── 会话状态：一个桥进程服务一个编辑器客户端，允许多会话但同一会话同时只跑一个 prompt ──
const sessions = new Set();
let sessionSeq = 0;
const active = new Map(); // sessionId -> { shibeiRequestId }

// ── page-server HTTP ──
function httpRequest(path, payload) {
  return new Promise((resolve, reject) => {
    const u = new URL(BASE);
    const body = JSON.stringify(payload);
    const req = http.request(
      {
        hostname: u.hostname,
        port: u.port,
        path,
        method: 'POST',
        headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'x-shibei-token': TOKEN },
      },
      (res) => resolve(res),
    );
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

/** 消费 /api/run 的 SSE 流；每个事件回调一次 */
function consumeSse(res, onEvent) {
  return new Promise((resolve, reject) => {
    let text = '';
    res.setEncoding('utf8');
    res.on('data', (d) => {
      text += d;
      let idx;
      while ((idx = text.indexOf('\n\n')) >= 0) {
        const frame = text.slice(0, idx);
        text = text.slice(idx + 2);
        for (const line of frame.split('\n')) {
          if (!line.startsWith('data:')) continue;
          try { onEvent(JSON.parse(line.slice(5).trim())); } catch { /* 忽略坏帧 */ }
        }
      }
    });
    res.on('end', resolve);
    res.on('error', reject);
  });
}

async function handle(msg) {
  if (msg.id === undefined) {
    // 通知：只关心取消
    if (msg.method === 'session/cancel') {
      const a = active.get(msg.params && msg.params.sessionId);
      if (a && a.shibeiRequestId) {
        try { await httpRequest('/api/stop', { requestId: a.shibeiRequestId }); } catch { /* 尽力而为 */ }
      }
    }
    return;
  }
  const { id, method, params } = msg;
  try {
    if (method === 'initialize') {
      reply(id, {
        protocolVersion: PROTOCOL_VERSION,
        agentCapabilities: {
          loadSession: false,
          prompt: { image: false, audio: false, embeddedContext: true },
        },
        authMethods: [],
      });
      return;
    }
    if (method === 'session/new') {
      if (!TOKEN) return replyErr(id, -32000, 'SHIBEI_TOKEN 未设置：拾贝设置页复制访问令牌');
      reply(id, { sessionId: `acp-${++sessionSeq}` });
      sessions.add(`acp-${sessionSeq}`);
      return;
    }
    if (method === 'session/prompt') {
      const sid = params.sessionId;
      const input = (params.prompt || [])
        .filter((b) => b.type === 'text')
        .map((b) => b.text)
        .join('\n');
      if (!input.trim()) return replyErr(id, -32602, '空 prompt');
      const a = { shibeiRequestId: null };
      active.set(sid, a);
      let stopReason = 'end_turn';
      let errText = '';
      let streamed = false;
      const emitChunk = (text) => {
        if (!text) return;
        streamed = true;
        notify('session/update', {
          sessionId: sid,
          update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } },
        });
      };
      try {
        const res = await httpRequest('/api/run', {
          sessionId: sid,
          input,
          context: {},
          mode: 'chat',
        });
        if (res.statusCode === 401) throw new Error('拾贝访问令牌不对（401）');
        if (res.statusCode !== 200) throw new Error(`拾贝服务返回 ${res.statusCode}`);
        await consumeSse(res, (e) => {
          if (e.requestId && !a.shibeiRequestId) a.shibeiRequestId = e.requestId;
          if (e.type === 'token') emitChunk(e.text);
          else if (e.type === 'tool') {
            notify('session/update', {
              sessionId: sid,
              update: {
                sessionUpdate: 'tool_call',
                toolCallId: `${sid}-t${Date.now()}`,
                title: `${e.server}/${e.tool}`,
                kind: 'other',
                status: e.status === 'start' ? 'pending' : e.status === 'done' ? 'completed' : 'failed',
              },
            });
          } else if (e.type === 'stage') {
            notify('session/update', {
              sessionId: sid,
              update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: `[阶段] ${e.stage}\n` } },
            });
          } else if (e.type === 'done') {
            const r = e.result || {};
            if (!streamed && r.replyText) emitChunk(r.replyText);
            if (r.finish === 'cancelled') stopReason = 'cancelled';
            if (r.plan) emitChunk(`\n\n（拾贝生成了写回计划：${r.plan.summary}——回 Obsidian 侧栏确认后应用，ACP 侧不自动写库）`);
          } else if (e.type === 'error') {
            stopReason = 'refusal';
            errText = (e.error && e.error.message) || '未知错误';
          }
        });
      } catch (err) {
        active.delete(sid);
        return replyErr(id, -32000, `拾贝服务不可达：${err.message}（Obsidian 开着吗？拾贝页面服务开启了吗？）`);
      }
      active.delete(sid);
      if (stopReason === 'refusal' && errText) return replyErr(id, -32000, errText);
      reply(id, { stopReason });
      return;
    }
    replyErr(id, -32601, `方法未实现：${method}`);
  } catch (err) {
    replyErr(id, -32000, String(err && err.message ? err.message : err));
  }
}

process.stdin.on('end', () => process.exit(0));
