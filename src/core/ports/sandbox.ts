// core/ports/sandbox —— 沙箱端口：只暴露五件事，两端差异收敛在实现内部（规范 §11.2/§11.3）
// P0 定接口 + 直跑实现（无隔离）；P1 接 microsandbox；P2 Cloudflare Workers 远程后端。

/** 网络策略统一为两种表达：完全断网 / 允许域名列表。三档策略的翻译由实现完成 */
export type SandboxNetworkPolicy = { offline: true } | { allowedDomains: string[] };

export interface SandboxResources {
  cpu?: number;
  memoryMb?: number;
  diskMb?: number;
}

export interface SandboxCreateOptions {
  /** OCI 镜像；直跑实现可忽略 */
  image?: string;
  resources?: SandboxResources;
  network: SandboxNetworkPolicy;
  /** 单次操作超时 ms */
  timeoutMs?: number;
  /** 是否复用实例；默认取保守端（不复用） */
  reuse?: boolean;
}

export interface SandboxHandle {
  id: string;
}

export interface SandboxRunOptions {
  cwd?: string;
  /**
   * 密钥只以引用名传入：env 名 -> 密钥引用名。
   * 业务代码永远不持有明文；具体注入方式（本地网络层替换等）由实现决定。
   */
  secretRefs?: Record<string, string>;
  timeoutMs?: number;
  /** 输出截断上限（字节）；两端同一套截断规则与标记 */
  maxOutputBytes?: number;
}

export interface SandboxRunResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  /** 是否触发统一截断（标记文本见 constants） */
  truncated: boolean;
}

export interface SandboxFileStat {
  path: string;
  size: number;
  isDirectory: boolean;
  mtimeMs: number;
}

export interface SandboxFiles {
  /** path 必须规范化，禁止上级目录穿越 */
  read(handle: SandboxHandle, path: string, signal?: AbortSignal): Promise<string>;
  write(handle: SandboxHandle, path: string, content: string, signal?: AbortSignal): Promise<void>;
  list(handle: SandboxHandle, path: string, signal?: AbortSignal): Promise<string[]>;
  stat(handle: SandboxHandle, path: string, signal?: AbortSignal): Promise<SandboxFileStat | null>;
}

export interface SandboxPort {
  create(options: SandboxCreateOptions, signal?: AbortSignal): Promise<SandboxHandle>;
  run(
    handle: SandboxHandle,
    cmd: string,
    args: string[],
    opts?: SandboxRunOptions,
    signal?: AbortSignal,
  ): Promise<SandboxRunResult>;
  files: SandboxFiles;
  /** 必须幂等，重复调用不得报错 */
  destroy(handle: SandboxHandle, signal?: AbortSignal): Promise<void>;
}
