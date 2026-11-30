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

  dispose(): void {
    this.sessions.clear();
  }
}
