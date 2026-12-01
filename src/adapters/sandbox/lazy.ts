// adapters/sandbox/lazy —— 后端装配代理（C-007）：默认 microsandbox 隔离后端；
// auto 模式加载/初始化失败时告警回退直跑，保证 UI 可用；设置里换后端即时生效。
import { Notice } from 'obsidian';
import type {
  SandboxCreateOptions,
  SandboxFileStat,
  SandboxHandle,
  SandboxPort,
  SandboxRunOptions,
  SandboxRunResult,
} from '../../core/ports/sandbox';
import type { PluginSettings } from '../../shared/types';
import { L } from '../../shared/locale';
import { DirectSandbox } from './direct';
import { MicroSandbox } from './micro';
import { RemoteSandbox } from './remote';

type BackendKind = 'micro' | 'direct' | 'remote';

function parseJson<T>(text: string, fallback: T): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

export class LazySandbox implements SandboxPort {
  private port?: Promise<SandboxPort>;
  private activeKind?: BackendKind;
  private micro?: MicroSandbox;

  constructor(
    private readonly settings: () => PluginSettings,
    private readonly logger: { info(m: string): void; warn(m: string): void },
  ) {}

  private async pick(): Promise<SandboxPort> {
    const backend = this.settings().sandboxBackend;
    const wantMicro = backend === 'auto' || backend === 'micro';
    const wantKind: BackendKind = backend === 'remote' ? 'remote' : wantMicro ? 'micro' : 'direct';
    if (this.port && this.activeKind === wantKind) return this.port;

    // 后端切换：先静默回收旧实例
    const old = this.micro;
    this.micro = undefined;
    this.port = (async () => {
      if (old) await old.disposeAll().catch(() => undefined);
      // remote（C-020）：显式选择就显式失败，不做静默回退（云端行为必须看得见）
      if (wantKind === 'remote') {
        this.activeKind = 'remote';
        return new RemoteSandbox(() => ({
          baseUrl: this.settings().sandboxRemoteUrl,
          token: this.settings().sandboxRemoteToken,
        }));
      }
      if (!wantMicro) {
        this.activeKind = 'direct';
        return new DirectSandbox();
      }
      try {
        this.micro = await MicroSandbox.bootstrap(
          () => ({
            image: this.settings().sandboxImage,
            cpus: this.settings().sandboxCpus,
            memoryMb: this.settings().sandboxMemoryMb,
            diskMb: this.settings().sandboxDiskMb,
            secrets: parseJson<Record<string, string>>(this.settings().sandboxSecretsJson, {}),
          }),
          this.logger,
        );
        this.activeKind = 'micro';
        return this.micro;
      } catch (e) {
        const msg = String((e as Error)?.message ?? e);
        this.logger.warn(L.sandbox.microFallbackWarn(msg));
        new Notice(L.sandbox.microFallbackWarn(msg), 8000);
        // 记录为"当前设置已解析"：避免每次调用都重试；改设置或重载插件即重试 micro
        this.activeKind = 'micro';
        return new DirectSandbox();
      }
    })();
    return this.port;
  }

  async create(options: SandboxCreateOptions, signal?: AbortSignal): Promise<SandboxHandle> {
    return (await this.pick()).create(options, signal);
  }

  async run(
    handle: SandboxHandle,
    cmd: string,
    args: string[],
    opts?: SandboxRunOptions,
    signal?: AbortSignal,
  ): Promise<SandboxRunResult> {
    return (await this.pick()).run(handle, cmd, args, opts, signal);
  }

  files = {
    read: async (h: SandboxHandle, p: string, s?: AbortSignal): Promise<string> => (await this.pick()).files.read(h, p, s),
    write: async (h: SandboxHandle, p: string, c: string, s?: AbortSignal): Promise<void> =>
      (await this.pick()).files.write(h, p, c, s),
    list: async (h: SandboxHandle, p: string, s?: AbortSignal): Promise<string[]> => (await this.pick()).files.list(h, p, s),
    stat: async (h: SandboxHandle, p: string, s?: AbortSignal): Promise<SandboxFileStat | null> =>
      (await this.pick()).files.stat(h, p, s),
  };

  async destroy(handle: SandboxHandle, signal?: AbortSignal): Promise<void> {
    const port = await this.pick();
    await port.destroy(handle, signal);
  }
}
