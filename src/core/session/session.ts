// core/session —— 会话与多轮历史（规范 §2.2 session/）
import type { ChatMessage } from '../ports/model';

export interface Session {
  id: string;
  createdAt: number;
  messages: ChatMessage[];
}

export class SessionStore {
  private readonly sessions = new Map<string, Session>();

  constructor(private readonly now: () => number) {}

  getOrCreate(id: string): Session {
    let s = this.sessions.get(id);
    if (!s) {
      s = { id, createdAt: this.now(), messages: [] };
      this.sessions.set(id, s);
    }
    return s;
  }

  append(id: string, msg: ChatMessage): void {
    this.getOrCreate(id).messages.push(msg);
  }

  history(id: string): ChatMessage[] {
    return [...(this.sessions.get(id)?.messages ?? [])];
  }

  clear(id: string): void {
    this.sessions.delete(id);
  }

  /** 回退最后一轮（重新生成用，C-017）：撤掉尾部 assistant+user 各一条，成功返回 true */
  rewindLastTurn(id: string): boolean {
    const msgs = this.sessions.get(id)?.messages;
    if (!msgs || msgs.length === 0) return false;
    if (msgs[msgs.length - 1].role === 'assistant') msgs.pop();
    if (msgs.length === 0 || msgs[msgs.length - 1].role !== 'user') return false;
    msgs.pop();
    return true;
  }

  dispose(): void {
    this.sessions.clear();
  }
}
