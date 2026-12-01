// adapters/worker-deploy —— 云扩展脚手架与部署（变更记录 C-021，参照 Notion Workers 的产品形态）
// 一个云扩展 = vault 里「拾贝云扩展/<name>/」下的 index.ts + wrangler.toml 两个文件；
// AI 按内置技能改写 index.ts 的占位段，部署 = 本机 spawn wrangler deploy（GUI 启动 PATH 干净，
// 所以 wrangler 路径可在设置页指定，留空按常见位置探测）。
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { L } from '../shared/locale';
import { normalizePath, requestUrl, TFile, TFolder, type Vault } from 'obsidian';

export const EXT_ROOT = '拾贝云扩展';

/** 云扩展部署平台（C-022）：加第三个平台 = 加一个 case */
export type ExtPlatform = 'cloudflare' | 'custom';

/** 模板里给 AI 留的占位块：技能教模型用整块做 replace-anchor 锚 */
export const TODO_START = '// [TODO-START 实现写这里]';
export const TODO_END = '// [TODO-END]';

function indexTemplate(name: string): string {
  return [
    `// 云扩展「${name}」——Cloudflare Worker，单文件、无原生依赖、无 npm 包`,
    '// 三种能力按需实现：fetch（HTTP 接口/接外部回调）、scheduled（定时任务）、可加 KV/D1 绑定存取数据',
    '// 密钥用 wrangler secret put 注入 env（写-only），代码里永远不写明文；定时改 wrangler.toml 的 [triggers]',
    'export default {',
    '  // HTTP 入口（外部服务回调、被别处调用都走这里）',
    `  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    ${TODO_START}
    return new Response('${name} 还没实现，对拾贝说"帮我实现这个云扩展"让 AI 写');
    ${TODO_END}
  },
  // 定时任务（wrangler.toml 里 [triggers] crons 启用后生效；不需要就删掉本函数）
  async scheduled(_event: ScheduledEvent, env: Env, _ctx: ExecutionContext): Promise<void> {
    // 例：每天把外部数据取回，写进 KV，拾贝经网关 API 读取
  },
};
`,
    'interface Env {',
    '  // 部署前用 wrangler 绑定资源后在这里声明，例：MY_KV: KVNamespace',
    '}',
    '',
  ].join('\n');
}

function tomlTemplate(name: string): string {
  return [
    `name = "shibei-ext-${name}"`,
    'main = "index.ts"',
    'compatibility_date = "2026-11-01"',
    '',
    '# 定时任务示例（取消注释启用）：',
    '# [triggers]',
    '# crons = ["0 1 * * *"]',
    '',
    '# KV 绑定示例：先 wrangler kv namespace create MY_DATA，再把返回的 id 填这里：',
    '# [[kv_namespaces]]',
    '# binding = "MY_DATA"',
    '# id = "<创建返回的 id>"',
    '',
  ].join('\n');
}

function customIndexTemplate(name: string): string {
  return [
    `// 云扩展「${name}」——自建宿主平台（worker-host）——与 Cloudflare Worker 同接口，之后可原样搬去 CF`,
    '// 纯 JavaScript 单文件、无 npm 包；HTTP 入口 fetch(req, env, ctx)',
    '// 密钥放宿主数据目录 <名字>.env.json（宿主读成 env 注入，代码里永远不写明文）',
    "export const crons = []; // 例 ['0 8 * * *']：到点调下面 scheduled",
    'export default {',
    '  async fetch(req, env, ctx) {',
    '    const url = new URL(req.url);',
    `    ${TODO_START}`,
    `    return new Response('${name} 还没实现，对拾贝说"帮我实现这个云扩展"让 AI 写');`,
    `    ${TODO_END}`,
    '  },',
    '  async scheduled(event, env, ctx) {',
    '    // 到 crons 点被调；例：抓外部数据存进宿主数据目录或转发出去',
    '  },',
    '};',
    '',
  ].join('\n');
}

export function extPath(name: string): string {
  return normalizePath(`${EXT_ROOT}/${name}`);
}

/** 创建脚手架；重名报错。走 vault API 保住 Obsidian 事件与同步 */
export async function createExt(vault: Vault, name: string, platform: ExtPlatform): Promise<string> {
  const slug = name.trim().toLowerCase().replace(/[^a-z0-9-\u4e00-\u9fff]+/g, '-').replace(/^-+|-+$/g, '');
  if (!slug) throw new Error(L.cloudExt.badName);
  const dir = extPath(slug);
  if (vault.getAbstractFileByPath(dir)) throw new Error(L.cloudExt.exists.replace('{name}', slug));
  if (!vault.getAbstractFileByPath(EXT_ROOT)) await vault.createFolder(EXT_ROOT);
  await vault.createFolder(dir);
  if (platform === 'custom') {
    await vault.create(`${dir}/index.js`, customIndexTemplate(slug));
  } else {
    await vault.create(`${dir}/index.ts`, indexTemplate(slug));
    await vault.create(`${dir}/wrangler.toml`, tomlTemplate(slug));
  }
  return slug;
}

export function listExts(vault: Vault): string[] {
  const root = vault.getAbstractFileByPath(EXT_ROOT);
  if (!(root instanceof TFolder)) return [];
  return root.children.filter((c): c is TFolder => c instanceof TFolder && !!c.children.some((f) => f.name === 'wrangler.toml' || f.name === 'index.js')).map((f) => f.name);
}

/** 设置页可指定；留空按常见位置探测 */
export function findWrangler(configured: string, home: string): string | null {
  if (configured.trim()) return existsSync(configured.trim()) ? configured.trim() : null;
  const cands = [`${home}/Library/pnpm/bin/wrangler`, '/opt/homebrew/bin/wrangler', '/usr/local/bin/wrangler'];
  return cands.find((p) => existsSync(p)) ?? null;
}

export interface DeployResult {
  ok: boolean;
  url?: string;
  tail: string;
}

/** 在扩展目录里跑 wrangler deploy（node 用 wrangler 同目录约定或系统 node），流式回传日志 */
export function deployExt(vault: Vault, name: string, wranglerBin: string, onLine: (line: string) => void): Promise<DeployResult> {
  return new Promise((resolve) => {
    // getFullPath 运行时在 LocalAdapter 上，d.ts 没声明
    const real = (vault.adapter as unknown as { getFullPath(p: string): string }).getFullPath(extPath(name));
    // Obsidian 从 Dock 启动时 PATH 很干净；wrangler 是 env-node 脚本，得把它的目录和常见 node 位置塞进 PATH
    const extra = [wranglerBin.slice(0, wranglerBin.lastIndexOf('/')), '/opt/homebrew/bin', '/usr/local/bin'].join(':');
    const child = spawn(wranglerBin, ['deploy'], {
      cwd: real,
      env: { ...process.env, PATH: `${extra}:${process.env.PATH ?? ''}`, NO_COLOR: '1' },
    });
    let buf = '';
    const lines: string[] = [];
    const eat = (d: Buffer) => {
      buf += d.toString();
      const parts = buf.split('\n');
      buf = parts.pop() ?? '';
      for (const l of parts) {
        lines.push(l);
        onLine(l);
      }
    };
    child.stdout.on('data', eat);
    child.stderr.on('data', eat);
    child.on('close', (code) => {
      if (buf) {
        lines.push(buf);
        onLine(buf);
      }
      const text = lines.join('\n');
      const url = /https:\/\/[a-z0-9.-]+\.workers\.dev/.exec(text)?.[0];
      resolve({ ok: code === 0, url, tail: lines.slice(-6).join('\n') });
    });
    child.on('error', (e) => resolve({ ok: false, tail: String(e.message ?? e) }));
  });
}

/** 自建宿主平台部署（worker-host 协议，见 host/worker-host.mjs）：POST /api/deploy {name, files} */
export async function deployCustom(vault: Vault, name: string, baseUrl: string, token: string, onLine: (line: string) => void): Promise<DeployResult> {
  const folder = vault.getAbstractFileByPath(extPath(name));
  if (!(folder instanceof TFolder)) return { ok: false, tail: L.cloudExt.noExt };
  const files: Record<string, string> = {};
  for (const f of folder.children) {
    if (f instanceof TFile) files[f.name] = await vault.read(f);
  }
  if (!files['index.js']) return { ok: false, tail: L.cloudExt.needIndexJs };
  try {
    onLine(`POST ${baseUrl}/api/deploy`);
    const resp = await requestUrl({
      url: `${baseUrl}/api/deploy`,
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ name, files }),
    });
    const data = resp.json as { ok?: boolean; url?: string; error?: string };
    onLine(JSON.stringify(data));
    return { ok: !!data.ok && resp.status < 400, url: data.ok && data.url ? `${baseUrl}${data.url}` : undefined, tail: data.error ?? 'ok' };
  } catch (e) {
    return { ok: false, tail: String((e as Error).message ?? e) };
  }
}

/** 宿主管理 API（C-023）：状态查询，失败/不识别一律 null，UI 自己提示 */
export interface HostStatus {
  ok: boolean;
  enabled: boolean;
  exts: string[];
  port?: number;
}
export async function hostStatus(baseUrl: string, token: string): Promise<HostStatus | null> {
  try {
    const r = await requestUrl({ url: `${baseUrl}/api/admin/status`, headers: { authorization: `Bearer ${token}` } });
    const d = r.json as HostStatus;
    return d?.ok ? d : null;
  } catch {
    return null;
  }
}

/** 动态开/关宿主（暂停=业务口 503、cron 停；配置会持久化） */
export async function hostSetEnabled(baseUrl: string, token: string, enabled: boolean): Promise<boolean> {
  try {
    const r = await requestUrl({
      url: `${baseUrl}/api/admin/enabled`,
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ enabled }),
    });
    return !!(r.json as { ok?: boolean }).ok;
  } catch {
    return false;
  }
}
