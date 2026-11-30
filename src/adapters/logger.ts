// adapters/logger.ts —— Logger 实现（规范 §3.2：不得输出 key 与笔记全文）
import type { Logger } from '../core/ports/system';

const PREFIX = '[ai-sidebar]';

export class ConsoleLogger implements Logger {
  /** A10：日志里不得出现 key。写入前统一做脱敏替换 */
  private secret = '';

  setSecret(secret: string): void {
    this.secret = secret;
  }

  private scrub(meta?: Record<string, unknown>): unknown {
    if (!this.secret) return meta;
    try {
      const json = JSON.stringify(meta ?? {});
      if (json.includes(this.secret)) {
        return { redacted: json.split(this.secret).join('***') };
      }
      return meta;
    } catch {
      return { note: 'meta 无法序列化，已省略' };
    }
  }

  debug(msg: string, meta?: Record<string, unknown>): void {
    console.debug(PREFIX, msg, this.scrub(meta));
  }
  info(msg: string, meta?: Record<string, unknown>): void {
    console.info(PREFIX, msg, this.scrub(meta));
  }
  warn(msg: string, meta?: Record<string, unknown>): void {
    console.warn(PREFIX, msg, this.scrub(meta));
  }
  error(msg: string, meta?: Record<string, unknown>): void {
    console.error(PREFIX, msg, this.scrub(meta));
  }
}
