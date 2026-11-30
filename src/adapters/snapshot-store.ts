// adapters/snapshot-store —— 快照持久化：插件 data 目录，按笔记路径哈希分目录，绝不进 vault 正文区（规范 §6.2）
import { createHash } from 'node:crypto';
import { normalizePath, type DataAdapter, type Vault } from 'obsidian';
import type { SnapshotInfo, SnapshotStore } from '../core/ports/snapshot';
import type { Clock, IdGen } from '../core/ports/system';
import { AppError } from '../core/ports/errors';
import { PLUGIN_ID } from '../shared/constants';

interface MetaFile {
  id: string;
  notePath: string;
  createdAt: number;
}

export class VaultSnapshotStore implements SnapshotStore {
  private readonly rootDir: string;

  constructor(
    private readonly adapter: DataAdapter,
    vault: Vault,
    private readonly clock: Clock,
    private readonly ids: IdGen,
  ) {
    // 插件 data 目录（.obsidian/plugins/ai-sidebar/snapshots）：隐藏目录，不污染用户的库
    this.rootDir = normalizePath(`${vault.configDir}/plugins/${PLUGIN_ID}/snapshots`);
  }

  private dirFor(notePath: string): string {
    const hash = createHash('sha1').update(notePath).digest('hex').slice(0, 16);
    return `${this.rootDir}/${hash}`;
  }

  private async ensureDir(dir: string): Promise<void> {
    if (!(await this.adapter.exists(dir))) await this.adapter.mkdir(dir);
  }

  async save(notePath: string, content: string, signal?: AbortSignal): Promise<SnapshotInfo> {
    signal?.throwIfAborted();
    const dir = this.dirFor(notePath);
    await this.ensureDir(dir);
    const info: MetaFile = { id: this.ids.newId(), notePath, createdAt: this.clock.now() };
    const stem = `${info.createdAt}--${info.id}`;
    await this.adapter.write(`${dir}/${stem}.md`, content);
    // 内容写成功才写 meta；meta 是索引，缺了等于快照不存在
    await this.adapter.write(`${dir}/${stem}.json`, JSON.stringify(info));
    return info;
  }

  async list(notePath: string, signal?: AbortSignal): Promise<SnapshotInfo[]> {
    signal?.throwIfAborted();
    const dir = this.dirFor(notePath);
    if (!(await this.adapter.exists(dir))) return [];
    const { files } = await this.adapter.list(dir);
    const metas: SnapshotInfo[] = [];
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      try {
        metas.push(JSON.parse(await this.adapter.read(f)) as MetaFile);
      } catch {
        // 孤儿/损坏 meta 直接忽略，不影响其余快照可见
      }
    }
    return metas.sort((a, b) => b.createdAt - a.createdAt);
  }

  async read(notePath: string, id: string, signal?: AbortSignal): Promise<string> {
    signal?.throwIfAborted();
    const dir = this.dirFor(notePath);
    const { files } = await this.adapter.list(dir);
    const hit = files.find((f) => f.endsWith(`--${id}.md`));
    if (!hit) throw new AppError('writeback', `快照不存在：${notePath} #${id}`);
    return this.adapter.read(hit);
  }

  async prune(notePath: string, keep: number, signal?: AbortSignal): Promise<number> {
    signal?.throwIfAborted();
    const all = await this.list(notePath, signal);
    let removed = 0;
    for (const old of all.slice(keep)) {
      const dir = this.dirFor(notePath);
      const stem = `${old.createdAt}--${old.id}`;
      try {
        await this.adapter.remove(`${dir}/${stem}.md`);
        await this.adapter.remove(`${dir}/${stem}.json`);
        removed++;
      } catch {
        // 淘汰失败不阻塞业务，留到下次
      }
    }
    return removed;
  }
}
