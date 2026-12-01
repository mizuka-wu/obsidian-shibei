// adapters/sandbox/direct —— P0 直跑实现（无隔离）：接通调用链，让界面先能用（规范 §11.5）。
// 只保证端口语义：取消传到底层、输出统一截断、路径禁穿越、destroy 幂等。
// P1 会被 microsandbox 后端替换并成默认，此实现降级为开发调试用。
import { spawn } from 'node:child_process';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import type {
  SandboxCreateOptions,
  SandboxFileStat,
  SandboxFiles,
  SandboxHandle,
  SandboxPort,
  SandboxRunOptions,
  SandboxRunResult,
} from '../../core/ports/sandbox';
import { AppError, isAbortError } from '../../core/ports/errors';
import { SANDBOX_MAX_OUTPUT_BYTES, SANDBOX_OUTPUT_TRUNCATED_MARK } from '../../shared/constants';
import { L } from '../../shared/locale';

interface DirectState {
  opts: SandboxCreateOptions;
  /** 直跑实现的"沙箱根"= 进程工作目录（无隔离仅直连，见文件头注释） */
  root: string;
}

function guardPath(root: string, p: string): string {
  if (p.includes('..')) throw new AppError('content', L.sandbox.pathEscape(p), { retriable: false });
  const abs = resolve(root, p.replace(/^\/+/, ''));
  if (abs !== root && !abs.startsWith(root + sep)) {
    throw new AppError('content', L.sandbox.pathEscape(p), { retriable: false });
  }
  return abs;
}

function truncate(text: string, maxBytes: number): { text: string; truncated: boolean } {
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return { text, truncated: false };
  // 按字节上限粗切（保留 UTF-8 边界由 slice 保证不了，直跑实现用保守字符级近似）
  const approxChars = Math.floor(maxBytes / 4);
  return { text: text.slice(0, approxChars) + SANDBOX_OUTPUT_TRUNCATED_MARK, truncated: true };
}

export class DirectSandbox implements SandboxPort {
  private readonly states = new Map<string, DirectState>();

  async create(options: SandboxCreateOptions, signal?: AbortSignal): Promise<SandboxHandle> {
    signal?.throwIfAborted();
    const id = `direct-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    this.states.set(id, { opts: options, root: process.cwd() });
    return { id };
  }

  private state(handle: SandboxHandle): DirectState {
    const s = this.states.get(handle.id);
    if (!s) throw new AppError('content', `沙箱句柄无效或已销毁：${handle.id}`, { retriable: false });
    return s;
  }

  run(
    handle: SandboxHandle,
    cmd: string,
    args: string[],
    opts?: SandboxRunOptions,
    signal?: AbortSignal,
  ): Promise<SandboxRunResult> {
    const st = this.state(handle);
    const maxBytes = opts?.maxOutputBytes ?? SANDBOX_MAX_OUTPUT_BYTES;
    const timeoutMs = opts?.timeoutMs ?? st.opts.timeoutMs ?? 30_000;
    // secretRefs 在直跑实现里不解析（无网络层替换能力），只透传空环境——业务代码本来就拿不到明文
    if (opts?.secretRefs && Object.keys(opts.secretRefs).length > 0) {
      // 记录但不注入：直跑实现没有安全注入路径，宁可不给也不能给错
    }
    return new Promise<SandboxRunResult>((resolveP, rejectP) => {
      const child = spawn(cmd, args, {
        cwd: opts?.cwd ? guardPath(st.root, opts.cwd) : st.root,
        env: { PATH: process.env.PATH ?? '' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      let truncated = false;
      const timer = window.setTimeout(() => {
        truncated = true;
        child.kill('SIGKILL');
      }, timeoutMs);
      const onAbort = () => child.kill('SIGKILL');
      signal?.addEventListener('abort', onAbort, { once: true });

      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (d: string) => {
        stdout += d;
        if (Buffer.byteLength(stdout, 'utf8') > maxBytes * 2) child.stdout.destroy();
      });
      child.stderr.on('data', (d: string) => {
        stderr += d;
        if (Buffer.byteLength(stderr, 'utf8') > maxBytes * 2) child.stderr.destroy();
      });
      child.on('error', (e) => {
        window.clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        rejectP(new AppError('content', `命令启动失败：${e.message}`, { retriable: false }));
      });
      child.on('close', (code) => {
        window.clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        if (signal?.aborted) {
          rejectP(new DOMException('Aborted', 'AbortError'));
          return;
        }
        const o = truncate(stdout, maxBytes);
        const er = truncate(stderr, maxBytes);
        resolveP({
          stdout: o.text,
          stderr: er.text,
          exitCode: code ?? (truncated ? 124 : -1),
          truncated: o.truncated || er.truncated || truncated,
        });
      });
    });
  }

  files: SandboxFiles = {
    read: async (handle, path, signal) => {
      signal?.throwIfAborted();
      const st = this.state(handle);
      return readFile(guardPath(st.root, path), 'utf8');
    },
    write: async (handle, path, content, signal) => {
      signal?.throwIfAborted();
      const st = this.state(handle);
      const abs = guardPath(st.root, path);
      await mkdir(dirname(abs), { recursive: true });
      await writeFile(abs, content, 'utf8');
    },
    list: async (handle, path, signal) => {
      signal?.throwIfAborted();
      const st = this.state(handle);
      const abs = guardPath(st.root, path);
      const entries = await readdir(abs, { withFileTypes: true });
      return entries.map((e) => join(path.replace(/\/+$/, ''), e.name) || e.name);
    },
    stat: async (handle, path, signal): Promise<SandboxFileStat | null> => {
      signal?.throwIfAborted();
      const st = this.state(handle);
      const abs = guardPath(st.root, path);
      try {
        const s = await stat(abs);
        return { path, size: s.size, isDirectory: s.isDirectory(), mtimeMs: s.mtimeMs };
      } catch (e) {
        if (isAbortError(e)) throw e;
        return null;
      }
    },
  };

  /** 幂等：重复 destroy 不报错（规范 §11.2） */
  async destroy(handle: SandboxHandle, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    this.states.delete(handle.id);
  }
}
