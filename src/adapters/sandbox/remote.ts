// adapters/sandbox/remote —— Cloudflare Workers / sandboxd 远程后端实现（变更记录 C-020，规范 §11.6）
// 远端（Worker 或直连 sandboxd）负责跑沙箱与密钥注入，本机只走 HTTP：
// 同一套 SandboxPort 调用代码零改动切换；取消经 AbortSignal→fetch 中断，远端 watch 断连撤杀。
// 协议（docs/features/remote-sandbox.md）：POST /v1/session{,/:id/run,:id/files} DELETE /v1/session/:id
import type {
  SandboxCreateOptions,
  SandboxFileStat,
  SandboxHandle,
  SandboxPort,
  SandboxRunOptions,
  SandboxRunResult,
} from '../../core/ports/sandbox';
import { AppError, isAbortError } from '../../core/ports/errors';
import { L } from '../../shared/locale';

interface RemoteConfig {
  baseUrl: string; // http(s)://host:port
  token: string; // Bearer 鉴权（网关与 sandboxd 同一把）
}

async function call<T>(cfg: RemoteConfig, path: string, init: RequestInit, signal?: AbortSignal): Promise<T> {
  if (!cfg.baseUrl) throw new AppError('config', L.sandbox.remoteNoUrl, { nextStep: L.sandbox.remoteNoUrlHint, retriable: false });
  let res: Response;
  try {
    res = await window.fetch(cfg.baseUrl.replace(/\/+$/, '') + path, {
      ...init,
      headers: { 'content-type': 'application/json', ...(cfg.token ? { authorization: 'Bearer ' + cfg.token } : {}) },
      signal,
    });
  } catch (e) {
    if (isAbortError(e)) throw e; // 取消原样上抛
    throw new AppError('network', L.sandbox.remoteFail(String((e as Error)?.message ?? e)), { retriable: true });
  }
  if (res.status === 401) throw new AppError('network', L.sandbox.remoteAuth, { nextStep: L.sandbox.remoteAuthHint, retriable: false });
  if (!res.ok) {
    let msg = res.status + ' ' + res.statusText;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) msg = body.error;
    } catch {
      /* 非 JSON 错误体用状态码 */
    }
    throw new AppError('network', msg, { retriable: res.status >= 500 });
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export class RemoteSandbox implements SandboxPort {
  constructor(private readonly cfg: () => RemoteConfig) {}

  async create(options: SandboxCreateOptions, signal?: AbortSignal): Promise<SandboxHandle> {
    const r = await call<{ id: string }>(
      this.cfg(),
      '/v1/session',
      { method: 'POST', body: JSON.stringify({ image: options.image, resources: options.resources, network: options.network, reuse: options.reuse }) },
      signal,
    );
    return { id: r.id };
  }

  async run(
    handle: SandboxHandle,
    cmd: string,
    args: string[],
    opts?: SandboxRunOptions,
    signal?: AbortSignal,
  ): Promise<SandboxRunResult> {
    return call<SandboxRunResult>(
      this.cfg(),
      `/v1/session/${handle.id}/run`,
      { method: 'POST', body: JSON.stringify({ cmd, args, opts }) },
      signal,
    );
  }

  files = {
    read: async (h: SandboxHandle, p: string, s?: AbortSignal): Promise<string> =>
      (await call<{ content: string }>(this.cfg(), `/v1/session/${h.id}/files`, { method: 'POST', body: JSON.stringify({ op: 'read', path: p }) }, s)).content,
    write: async (h: SandboxHandle, p: string, c: string, s?: AbortSignal): Promise<void> => {
      await call<undefined>(this.cfg(), `/v1/session/${h.id}/files`, { method: 'POST', body: JSON.stringify({ op: 'write', path: p, content: c }) }, s);
    },
    list: async (h: SandboxHandle, p: string, s?: AbortSignal): Promise<string[]> =>
      (await call<{ entries: string[] }>(this.cfg(), `/v1/session/${h.id}/files`, { method: 'POST', body: JSON.stringify({ op: 'list', path: p }) }, s)).entries,
    stat: async (h: SandboxHandle, p: string, s?: AbortSignal): Promise<SandboxFileStat | null> =>
      (await call<{ stat: SandboxFileStat | null }>(this.cfg(), `/v1/session/${h.id}/files`, { method: 'POST', body: JSON.stringify({ op: 'stat', path: p }) }, s)).stat,
  };

  /** 幂等：远端 404（已没了）也算成功 */
  async destroy(handle: SandboxHandle, signal?: AbortSignal): Promise<void> {
    const cfg = this.cfg();
    if (!cfg.baseUrl) throw new AppError('config', L.sandbox.remoteNoUrl, { retriable: false });
    try {
      const res = await window.fetch(cfg.baseUrl.replace(/\/+$/, '') + `/v1/session/${handle.id}`, {
        method: 'DELETE',
        headers: cfg.token ? { authorization: 'Bearer ' + cfg.token } : {},
        signal,
      });
      if (!res.ok && res.status !== 404 && res.status !== 401) throw new AppError('network', L.sandbox.remoteFail(res.status + ''), { retriable: true });
    } catch (e) {
      if (isAbortError(e)) throw e;
      if (e instanceof AppError) throw e;
      throw new AppError('network', L.sandbox.remoteFail(String((e as Error)?.message ?? e)), { retriable: true });
    }
  }
}
