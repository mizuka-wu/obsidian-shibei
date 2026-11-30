// core/ports/system —— 可注入的系统能力，便于测试替换（规范 §3.2）
export interface Logger {
  /** 约定：任何日志不得输出 API key 与笔记全文 */
  debug(msg: string, meta?: Record<string, unknown>): void;
  info(msg: string, meta?: Record<string, unknown>): void;
  warn(msg: string, meta?: Record<string, unknown>): void;
  error(msg: string, meta?: Record<string, unknown>): void;
}

export interface Clock {
  now(): number;
}

export interface IdGen {
  newId(): string;
}
