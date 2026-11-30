// core/ports/snapshot —— 轻量版本快照端口（规范 §6.2：存插件 data 目录，不进 vault，自动淘汰）
export interface SnapshotInfo {
  /** 不透明 id */
  id: string;
  notePath: string;
  /** epoch ms */
  createdAt: number;
}

export interface SnapshotStore {
  /** 保存失败必须抛错，调用方据此中止写回（不允许先改后存） */
  save(notePath: string, content: string, signal?: AbortSignal): Promise<SnapshotInfo>;
  /** 按 createdAt 降序 */
  list(notePath: string, signal?: AbortSignal): Promise<SnapshotInfo[]>;
  read(notePath: string, id: string, signal?: AbortSignal): Promise<string>;
  /** 只保留最近 keep 份，返回删除数；自动淘汰不弹窗 */
  prune(notePath: string, keep: number, signal?: AbortSignal): Promise<number>;
}
