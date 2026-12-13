// core/ports/events —— 一次请求的三类事件（规范 §3.3）：token 增量 / 阶段变化 / 结束或出错
// 界面层只订阅事件、不介入流程。
import type { ErrorPayload } from './errors';
import type { RunResult } from './index';

export type RunStage = 'assemble-context' | 'match-skill' | 'call-model' | 'make-plan';

export type RunEvent =
  | { type: 'stage'; requestId: string; stage: RunStage }
  | { type: 'token'; requestId: string; text: string }
  | { type: 'tool'; requestId: string; server: string; tool: string; status: 'start' | 'done' | 'error'; detail?: string; args?: string }
  | { type: 'done'; requestId: string; result: RunResult }
  | { type: 'error'; requestId: string; error: ErrorPayload };

export type RunEventListener = (e: RunEvent) => void;
