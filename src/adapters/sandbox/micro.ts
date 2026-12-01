// adapters/sandbox/micro —— P1 microsandbox 微 VM 后端（默认隔离形态，规范 §11.5）。
// 只依赖 microsandbox 的原生 CJS addon（运行时从插件目录的 node_modules 解析），
// 绕开 ESM 包装链以兼容 Electron/obsidian 的 CJS 宿主；首次使用自动安装 msb runtime。
// 隔离语义：命令/文件全在 guest 内，网络缺省全断，资源限制、超时、取消由 msb 强制执行。
import { createRequire } from 'node:module';
import { promises as dns } from 'node:dns';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type {
  SandboxCreateOptions,
  SandboxFileStat,
  SandboxHandle,
  SandboxPort,
  SandboxRunOptions,
  SandboxRunResult,
} from '../../core/ports/sandbox';
import { AppError, isAbortError } from '../../core/ports/errors';
import { SANDBOX_MAX_OUTPUT_BYTES, SANDBOX_OUTPUT_TRUNCATED_MARK } from '../../shared/constants';
import { L } from '../../shared/locale';

/**
 * native addon 无打包环境类型声明，形状以 scripts/msb-smoke.mjs 实测为准（C-021 类型化）。
 * 只声明本文件实际触碰的方法面，避免 any 掩盖拼写错误。
 */
interface MsbFs {
  readString(p: string): Promise<string>;
  write(p: string, data: Buffer): Promise<void>;
  mkdir(p: string): Promise<void>;
  list(p: string): Promise<{ path: string }[]>;
  stat(p: string): Promise<{ kind: string; size: number; modified?: number | Date | null }>;
}

interface MsbExecEvent {
  eventType: string;
  data?: Buffer;
  code?: number;
}

interface MsbExecHandle {
  recv(): Promise<MsbExecEvent | null>;
  wait(): Promise<{ code?: number }>;
  kill(): Promise<void>;
}

interface MsbExecOptionsBuilder {
  stdinNull(): MsbExecOptionsBuilder;
  cwd(p: string): MsbExecOptionsBuilder;
  args(a: string[]): MsbExecOptionsBuilder;
  timeoutMilliseconds(ms: number): MsbExecOptionsBuilder;
  env(name: string, value: string): MsbExecOptionsBuilder;
}

interface MsbSandbox {
  readonly id: string;
  exec(cmd: string, args: string[]): Promise<unknown>;
  execStreamWithBuilder(cmd: string, b: MsbExecOptionsBuilder): Promise<MsbExecHandle>;
  fs(): MsbFs;
  kill(): Promise<void>;
  destroy(keepVolume: null): Promise<void>;
}

interface MsbNetworkBuilder {
  enabled(on: boolean): MsbNetworkBuilder;
  policyJson(json: string): MsbNetworkBuilder;
}

interface MsbSandboxBuilder {
  image(ref: string): MsbSandboxBuilder;
  cpus(n: number): MsbSandboxBuilder;
  memory(mb: number): MsbSandboxBuilder;
  rootDisk(mb: number): MsbSandboxBuilder;
  replace(): MsbSandboxBuilder;
  disableNetwork(): MsbSandboxBuilder;
  network(apply: (b: MsbNetworkBuilder) => void): MsbSandboxBuilder;
  create(): Promise<MsbSandbox>;
}

interface MsbContext {
  sandboxBuilder(name: string): MsbSandboxBuilder;
}

interface MsbNative {
  isRuntimeInstalled(marker: string): boolean;
  ensureRuntime(a: string, b: string): Promise<void>;
  configuredContext(): MsbContext;
  ExecOptionsBuilder: new () => MsbExecOptionsBuilder;
}

/** policyJson 外标格式的単条规则（serde 无 kind 包装，实测见 scripts/msb-net-policy.mjs） */
interface MsbNetRule {
  direction: 'egress';
  destination: { group?: string; domain?: string; cidr?: string };
  protocols: string[];
  ports: { start: number; end: number }[];
  action: 'allow';
}

/**
 * addon 解析锚点（按序）：① 插件目录 node_modules（自定义装法）；
 * ② ~/Library/Application Support/shibei/microsandbox-runtime（install-vault 默认落点，
 * 避开 iCloud vault 同步 32MB 二进制）。布局均为 <anchor>/node_modules/microsandbox/。
 */
function loaderAnchors(): string[] {
  const anchors: string[] = [];
  if (typeof __filename === 'string') anchors.push(path.dirname(__filename));
  try {
    anchors.push(path.join(os.homedir(), 'Library', 'Application Support', 'shibei', 'microsandbox-runtime'));
  } catch {
    /* 拿不到 home 就用现有锚点 */
  }
  return anchors;
}

export interface MicroDefaults {
  image: string;
  cpus: number;
  memoryMb: number;
  diskMb: number;
  /** 引用名 -> 明文值（用户自填，仅注入 guest env，不落日志） */
  secrets: Record<string, string>;
}

const GUEST_WORKDIR = '/workspace';

function guardGuestPath(p: string): string {
  if (p.includes('..')) throw new AppError('content', L.sandbox.pathEscape(p), { retriable: false });
  const abs = path.posix.resolve(GUEST_WORKDIR, p.replace(/^\/+/, ''));
  if (abs !== GUEST_WORKDIR && !abs.startsWith(GUEST_WORKDIR + '/')) {
    throw new AppError('content', L.sandbox.pathEscape(p), { retriable: false });
  }
  return abs;
}

function appendCapped(chunks: Buffer[], total: { n: number; truncated: boolean }, data: Buffer, cap: number): void {
  const remain = cap - total.n;
  if (remain <= 0) {
    total.truncated = true;
    return;
  }
  const take = data.subarray(0, remain);
  chunks.push(Buffer.from(take));
  total.n += take.length;
  if (data.length > remain) total.truncated = true;
}

/** 运行时加载：native addon + msb runtime。失败抛 AppError，由装配层决定回退策略。 */
export async function loadMsbNative(logger?: { info(m: string): void; warn(m: string): void }): Promise<MsbNative> {
  let native: MsbNative | undefined;
  const errors: string[] = [];
  for (const anchor of loaderAnchors()) {
    try {
      const req = createRequire(pathToFileURL(path.join(anchor, 'anchor.cjs')));
      native = req('microsandbox/native') as MsbNative;
      break;
    } catch (e) {
      errors.push(`${anchor}: ${(e as Error)?.message?.split('\n')[0] ?? e}`);
    }
  }
  if (!native) {
    throw new AppError('config', L.sandbox.microLoadFailed(errors.join('；')), { retriable: false });
  }
  try {
    if (!native.isRuntimeInstalled('{}')) {
      logger?.info(L.sandbox.microInstallingRuntime);
      await native.ensureRuntime('{}', '{}');
    }
  } catch (e) {
    throw new AppError('config', L.sandbox.microRuntimeFailed((e instanceof Error ? e.message : String(e))), { retriable: false });
  }
  return native;
}

interface MicroState {
  sbx: MsbSandbox;
  opts: SandboxCreateOptions;
}

export class MicroSandbox implements SandboxPort {
  private readonly states = new Map<string, MicroState>();
  /** reuse=true 时按选项指纹复用实例 */
  private readonly reusable = new Map<string, MicroState>();
  private readonly ctx: MsbContext;

  private constructor(
    private readonly native: MsbNative,
    private readonly defaults: () => MicroDefaults,
  ) {
    this.ctx = native.configuredContext();
  }

  static async bootstrap(defaults: () => MicroDefaults, logger?: { info(m: string): void; warn(m: string): void }): Promise<MicroSandbox> {
    const native = await loadMsbNative(logger);
    return new MicroSandbox(native, defaults);
  }

  async create(options: SandboxCreateOptions, signal?: AbortSignal): Promise<SandboxHandle> {
    signal?.throwIfAborted();
    const d = this.defaults();
    let reusedKey: string | undefined;
    if (options.reuse) {
      reusedKey = JSON.stringify([options.image ?? d.image, options.network, options.resources ?? null]);
      const hit = this.reusable.get(reusedKey);
      if (hit) {
        const id = `micro-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
        this.states.set(id, hit);
        return { id };
      }
    }

    const name = `shibei-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    let b = this.ctx
      .sandboxBuilder(name)
      .image(options.image ?? d.image)
      .cpus(options.resources?.cpu ?? d.cpus)
      .memory(options.resources?.memoryMb ?? d.memoryMb)
      .replace(); // workdir 不在 builder 设：镜像里不存在会被启动前校验拒绝，改为开机 mkdir + exec 显式 cwd
    if (options.resources?.diskMb) b = b.rootDisk(options.resources.diskMb);
    if ('offline' in options.network) {
      b = b.disableNetwork();
    } else {
      // 实测（scripts/msb-net-policy.mjs）：deny 策略下 DNS 需网关放行规则；
      // 域名规则要搭配 host 侧预解析的 CIDR 白名单才能过"回答地址守卫"。
      // native NetworkBuilder 只认 policyJson（serde 外标格式，destination 无 kind 包装）。
      const rules: MsbNetRule[] = [
        { direction: 'egress', destination: { group: 'host' }, protocols: ['udp', 'tcp'], ports: [{ start: 53, end: 53 }], action: 'allow' },
      ];
      for (const host of options.network.allowedDomains) {
        rules.push({ direction: 'egress', destination: { domain: host }, protocols: [], ports: [], action: 'allow' });
        try {
          for (const ip of await dns.resolve4(host)) {
            rules.push({ direction: 'egress', destination: { cidr: `${ip}/32` }, protocols: [], ports: [], action: 'allow' });
          }
          for (const ip of await dns.resolve6(host).catch(() => [] as string[])) {
            rules.push({ direction: 'egress', destination: { cidr: `${ip}/128` }, protocols: [], ports: [], action: 'allow' });
          }
        } catch {
          // 解析失败退化为仅域名规则：DNS 层仍按白名单执行，连接层可能更严不会放宽
        }
      }
      b = b.network((nb: MsbNetworkBuilder): void => {
            nb.enabled(true);
            nb.policyJson(JSON.stringify({ defaultEgress: 'deny', defaultIngress: 'allow', rules }));
          });
    }

    const creating = b.create();
    let sbx: MsbSandbox;
    try {
      sbx = await creating;
    } catch (e) {
      throw new AppError('config', L.sandbox.microCreateFailed((e instanceof Error ? e.message : String(e))), { retriable: true });
    }
    if (signal?.aborted) {
      await this.forceRemove(sbx);
      throw signal.reason instanceof Error ? signal.reason : new Error('aborted');
    }
    try {
      await sbx.exec('mkdir', ['-p', GUEST_WORKDIR]);
    } catch {
      /* workdir 若由镜像自带则 mkdir 已存在，忽略 */
    }
    const state: MicroState = { sbx, opts: options };
    this.states.set(sbx.id, state);
    if (reusedKey) this.reusable.set(reusedKey, state);
    return { id: sbx.id };
  }

  private state(handle: SandboxHandle): MicroState {
    const s = this.states.get(handle.id);
    if (!s) throw new AppError('content', L.sandbox.badHandle(handle.id), { retriable: false });
    return s;
  }

  async run(
    handle: SandboxHandle,
    cmd: string,
    args: string[],
    opts?: SandboxRunOptions,
    signal?: AbortSignal,
  ): Promise<SandboxRunResult> {
    const st = this.state(handle);
    const cap = opts?.maxOutputBytes ?? SANDBOX_MAX_OUTPUT_BYTES;
    const b = new this.native
      .ExecOptionsBuilder()
      .stdinNull()
      .cwd(opts?.cwd ? guardGuestPath(opts.cwd) : GUEST_WORKDIR)
      .args(args);
    if (opts?.timeoutMs) b.timeoutMilliseconds(opts.timeoutMs);
    if (opts?.secretRefs) {
      const secrets = this.defaults().secrets;
      for (const [envName, ref] of Object.entries(opts.secretRefs)) {
        const value = secrets[ref];
        if (value === undefined) {
          throw new AppError('content', L.sandbox.secretRefMissing(ref), { retriable: false });
        }
        b.env(envName, value);
      }
    }

    const handleExec = await st.sbx.execStreamWithBuilder(cmd, b);
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    const outT = { n: 0, truncated: false };
    const errT = { n: 0, truncated: false };
    const abort = () => {
      void handleExec.kill().catch(() => undefined);
    };
    signal?.addEventListener('abort', abort, { once: true });
    let exitCode = -1;
    try {
      for (;;) {
        const ev = await handleExec.recv();
        if (!ev) break;
        if (ev.eventType === 'stdout' && ev.data) appendCapped(out, outT, Buffer.from(ev.data), cap);
        else if (ev.eventType === 'stderr' && ev.data) appendCapped(err, errT, Buffer.from(ev.data), cap);
        else if (ev.eventType === 'exited') exitCode = ev.code ?? -1;
      }
      const status = await handleExec.wait();
      exitCode = typeof status?.code === 'number' ? status.code : exitCode;
    } catch (e) {
      if (signal?.aborted) throw new AppError('content', L.sandbox.aborted, { retriable: false });
      throw new AppError('content', L.sandbox.microRunFailed((e instanceof Error ? e.message : String(e))), { retriable: true });
    } finally {
      signal?.removeEventListener('abort', abort);
      // 取消只杀该 exec 进程（abort 监听里已 kill），VM 保留给后续命令复用
    }
    if (signal?.aborted) throw new AppError('content', L.sandbox.aborted, { retriable: false });

    let stdout = Buffer.concat(out).toString('utf8');
    let stderr = Buffer.concat(err).toString('utf8');
    const truncated = outT.truncated || errT.truncated;
    if (outT.truncated) stdout += SANDBOX_OUTPUT_TRUNCATED_MARK;
    if (errT.truncated) stderr += SANDBOX_OUTPUT_TRUNCATED_MARK;
    return { stdout, stderr, exitCode, truncated };
  }

  files = {
    read: async (handle: SandboxHandle, p: string): Promise<string> => {
      const st = this.state(handle);
      try {
        return await st.sbx.fs().readString(guardGuestPath(p));
      } catch (e) {
        if (isAbortError(e)) throw e;
        throw new AppError('content', L.sandbox.microFileReadFailed((e instanceof Error ? e.message : String(e))), { retriable: false });
      }
    },
    write: async (handle: SandboxHandle, p: string, content: string): Promise<void> => {
      const st = this.state(handle);
      const abs = guardGuestPath(p);
      const dir = path.posix.dirname(abs);
      if (dir !== '/' && dir !== GUEST_WORKDIR) await st.sbx.fs().mkdir(dir).catch(() => undefined);
      await st.sbx.fs().write(abs, Buffer.from(content, 'utf8'));
    },
    list: async (handle: SandboxHandle, p: string): Promise<string[]> => {
      const st = this.state(handle);
      const entries = await st.sbx.fs().list(guardGuestPath(p));
      return entries.map((e) => path.posix.basename(e.path));
    },
    stat: async (handle: SandboxHandle, p: string): Promise<SandboxFileStat | null> => {
      const st = this.state(handle);
      const abs = guardGuestPath(p);
      try {
        const m = await st.sbx.fs().stat(abs);
        const mtime = m.modified instanceof Date ? m.modified.getTime() : typeof m.modified === 'number' ? m.modified : 0;
        return { path: p, size: m.size, isDirectory: m.kind === 'directory', mtimeMs: mtime };
      } catch {
        return null;
      }
    },
  };

  private async forceRemove(sbx: MsbSandbox): Promise<void> {
    await sbx.kill().catch(() => undefined);
    await sbx.destroy(null).catch(() => undefined);
  }

  async destroy(handle: SandboxHandle): Promise<void> {
    const st = this.states.get(handle.id);
    this.states.delete(handle.id);
    if (!st) return; // 幂等：重复销毁静默成功
    for (const [k, v] of this.reusable) if (v === st) this.reusable.delete(k);
    if (st.opts.reuse) return; // 复用实例由持有者统一释放（disposeAll）
    await this.forceRemove(st.sbx);
  }

  /** 插件卸载/后端切换时统一回收复用实例 */
  async disposeAll(): Promise<void> {
    const all = new Set<MsbSandbox>();
    for (const s of this.states.values()) all.add(s.sbx);
    for (const s of this.reusable.values()) all.add(s.sbx);
    this.states.clear();
    this.reusable.clear();
    for (const sbx of all) await this.forceRemove(sbx);
  }
}
