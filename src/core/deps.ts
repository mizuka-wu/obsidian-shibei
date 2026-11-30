// core/deps —— core 的门面依赖注入表。具体实现全部来自 adapters（规范 §3.2）
import type { NoteReader } from './ports/note';
import type { WritebackPort } from './ports/writeback';
import type { SnapshotStore } from './ports/snapshot';
import type { ModelPort, ModelProviderConfig } from './ports/model';
import type { SandboxPort } from './ports/sandbox';
import type { ToolPort } from './ports/tools';
import type { Logger, Clock, IdGen } from './ports/system';
import type { PluginSettings } from '../shared/types';
import type { Registry } from './registry';
import type { SkillSourceProvider } from './skills/types';
import type { OperationExecutor } from './patch/executors';
import type { SessionStore } from './session/session';
import type { SkillIndexer } from './skills/indexer';

/** 模型提供方扩展点（规范 §4.2）：id + factory，新提供方只加文件 */
export interface ModelProviderEntry {
  factory: (cfg: ModelProviderConfig) => ModelPort;
}

export interface CoreDeps {
  reader: NoteReader;
  writeback: WritebackPort;
  snapshots: SnapshotStore;
  sandbox: SandboxPort;
  logger: Logger;
  clock: Clock;
  ids: IdGen;
  settings: () => PluginSettings;
  sessions: SessionStore;
  indexer: SkillIndexer;
  skillSources: Registry<SkillSourceProvider>;
  modelProviders: Registry<ModelProviderEntry>;
  writebackOps: Registry<OperationExecutor>;
  /** 工具提供方（C-005：MCP 等）；解析失败可返回空表，不阻塞对话 */
  toolPorts(signal?: AbortSignal): Promise<ToolPort[]>;
  /** 按当前设置解析 provider（缓存，设置改了自动换）—— A7 不重启切模型 */
  resolveModelProvider(): ModelPort;
}
