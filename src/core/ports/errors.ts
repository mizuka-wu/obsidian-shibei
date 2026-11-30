// core/ports/errors —— 错误四类，不允许混成笼统的"出错了"（规范 §4.4）
export type ErrorClass = 'config' | 'network' | 'content' | 'writeback';

/** 对外可见的错误负载（事件与 RunResult 里传这个，不传 Error 实例） */
export interface ErrorPayload {
  cls: ErrorClass;
  message: string;
  hint?: string;
  nextStep?: string;
  retriable: boolean;
}

export class AppError extends Error {
  readonly cls: ErrorClass;
  readonly hint?: string;
  readonly nextStep?: string;
  /** 仅网络类默认可重试，重试封顶与退避由 pipeline 执行 */
  readonly retriable: boolean;

  constructor(cls: ErrorClass, message: string, opts?: { hint?: string; nextStep?: string; retriable?: boolean }) {
    super(message);
    this.name = 'AppError';
    this.cls = cls;
    this.hint = opts?.hint;
    this.nextStep = opts?.nextStep;
    this.retriable = opts?.retriable ?? cls === 'network';
  }

  /** 面向用户的文案：发生了什么、可能原因、下一步怎么做 */
  toUserText(): string {
    const parts = [this.message];
    if (this.hint) parts.push(`可能原因：${this.hint}`);
    if (this.nextStep) parts.push(`下一步：${this.nextStep}`);
    return parts.join('　');
  }

  toPayload(): ErrorPayload {
    return {
      cls: this.cls,
      message: this.toUserText(),
      hint: this.hint,
      nextStep: this.nextStep,
      retriable: this.retriable,
    };
  }

  static fromPayload(p: ErrorPayload): AppError {
    return new AppError(p.cls, p.message, { hint: p.hint, nextStep: p.nextStep, retriable: p.retriable });
  }
}

export function isAbortError(e: unknown): boolean {
  return e instanceof Error && (e.name === 'AbortError' || e.name === 'TimeoutError');
}
