// core/ports —— 端口汇总。core 访问外部世界的全部能力都在这里定义，由 adapters 实现并注入（规范 §3.2）
export * from './errors';
export * from './note';
export * from './model';
export * from './writeback';
export * from './snapshot';
export * from './sandbox';
export * from './system';
export * from './events';

import type { ContextSelector } from '../context/assembler';
import type { WritebackPlan, AppliedOperation, ApplyResult } from './writeback';
import type { Usage, FinishReason, ChatMessage } from './model';
import type { ErrorPayload } from './errors';
import type { SkillSummary } from '../skills/types';

// ── 核心服务面（规范 §3.1）：core 对外只暴露一个门面对象 ──

export type RunMode = 'chat' | 'rewrite-selection';

export interface RunRequest {
  /** 会话标识；多轮上下文按它保持 */
  sessionId: string;
  /** 用户输入文本 */
  input: string;
  /** 上下文选择器（P0 纯手动指定） */
  context: ContextSelector;
  /** 显式选择的 Skill 标识；空表示自动匹配 */
  skillId?: string;
  mode: RunMode;
}

export interface RunResult {
  requestId: string;
  /** 展示给用户的回复文本（已剥离写回计划块） */
  replyText: string;
  /** 命中的 Skill 标识（可空） */
  skillId?: string;
  /** 写回计划（可空；应用前用户可见） */
  plan?: WritebackPlan;
  usage?: Usage;
  finish: FinishReason;
  error?: ErrorPayload;
  /** 本轮自动语义检索注入的笔记（C-009，透明展示用） */
  autoContext?: { path: string; score: number }[];
}

export interface RollbackPreview {
  notePath: string;
  snapshotId: string;
  snapshotCreatedAt: number;
  /** 行级 diff 条目，展示给用户确认后才还原 */
  diff: DiffLine[];
}

/** 逐块回退（C-011）：一个可独立取舍的改动块 */
export interface RollbackHunkView {
  id: string;
  /** 现文件起始行（1 基，展示用） */
  currentStart: number;
  /** 快照侧起始行（1 基） */
  snapshotStart: number;
  currentLines: string[];
  snapshotLines: string[];
}

export interface RollbackBlocksPreview {
  notePath: string;
  snapshotId: string;
  snapshotCreatedAt: number;
  /** 预览时现文件哈希：应用时不一致就拒绝（防止按旧预览瞎覆盖） */
  currentHash: string;
  hunks: RollbackHunkView[];
}

export interface DiffLine {
  type: 'ctx' | 'add' | 'del';
  text: string;
}

export interface RollbackResult {
  notePath: string;
  restoredFromSnapshotId: string;
  ok: boolean;
}

export type ApplyPlanResult = ApplyResult & { partialFailure: boolean };

export interface CoreService {
  run(request: RunRequest, signal?: AbortSignal): Promise<RunResult>;
  apply(plan: WritebackPlan, signal?: AbortSignal): Promise<ApplyPlanResult>;
  /** 会话历史只读回放（视图重建后恢复气泡用，变更 C-002） */
  history(sessionId: string): ChatMessage[];
  /** 第一步：取最近快照做 diff 预览；用户确认后调 applyRollback */
  previewRollback(notePath: string, signal?: AbortSignal): Promise<RollbackPreview | null>;
  applyRollback(notePath: string, snapshotId: string, signal?: AbortSignal): Promise<RollbackResult>;
  loadSkills(): Promise<SkillSummary[]>;
  listModels(signal?: AbortSignal): Promise<string[]>;
  dispose(): void;
}

export type { WritebackPlan, AppliedOperation, SkillSummary };
