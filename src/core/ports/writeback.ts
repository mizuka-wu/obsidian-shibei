// core/ports/writeback —— 写回端口：一律走 editor API 保可撤销，禁止 fs 直接覆写（规范 §3.2、§6）
export type WritebackKind = 'replace-selection' | 'replace-anchor' | 'append-to-end' | 'create-note';

/** 写回计划：模型不直接改文本，先产出计划，校验后才执行（规范 §6.1） */
export interface WritebackOperation {
  opId: string;
  kind: WritebackKind;
  /** 目标笔记（vault 相对路径，.md）。create-note 时为新路径 */
  notePath: string;
  /** 位置的人读描述，供 UI 展示与"位置是否仍有效"校验 */
  locationHint: string;
  /** replace-anchor 专用：目标文件中必须**唯一出现**的原位文本（C-018 跨文件精确编辑） */
  anchor?: string;
  content: string;
}

export interface WritebackPlan {
  planId: string;
  summary: string;
  operations: WritebackOperation[];
}

export interface AppliedOperation {
  opId: string;
  ok: boolean;
  error?: string;
}

export interface ApplyResult {
  planId: string;
  applied: AppliedOperation[];
  /** 本次涉及笔记的快照 id 列表（autoSnapshot 开启时） */
  snapshotIds: string[];
}

/** 当前活动编辑器状态：路径 + 选区（装配"当前笔记/选中文本"也走它） */
export interface ActiveEditorInfo {
  notePath: string;
  hasSelection: boolean;
  selectionText: string;
}

export interface WritebackPort {
  /** 必须走 editor API 以保留撤销；内部按 op.kind 分发（适配层内部细节） */
  applyOperations(ops: WritebackOperation[], signal?: AbortSignal): Promise<AppliedOperation[]>;
  getActiveEditorInfo(signal?: AbortSignal): Promise<ActiveEditorInfo | null>;
  /** 快照回滚用的整份还原（打开着走 editor，否则 vault 覆写；仍保留撤销） */
  restoreFullContent(notePath: string, content: string, signal?: AbortSignal): Promise<void>;
}
