// core/session —— 会话与多轮历史（规范 §2.2 session/）
// C-019：多会话列表 + 序列化（持久化落盘归适配层，core 只管形状与上限）
import type { ChatMessage } from '../ports/model';

export interface Session {
  id: string;
  createdAt: number;
  updatedAt: number;
  /** 列表标题：首条用户输入截断，可改名 */
  title: string;
  messages: ChatMessage[];
}

export interface SessionMeta {
  id: string;
  title: string;
  updatedAt: number;
  msgCount: number;
}

export interface SessionsSnapshot {
  version: 1;
  sessions: Session[];
}

/** 上限防失控：留最近 N 个会话、每会话最多 M 条 */
const MAX_SESSIONS = 30;
const MAX_MESSAGES = 200;

function titleFrom(msgs: ChatMessage[]): string {
  const first = msgs.find((m) => m.role === 'user');
  const t = (first?.content ?? '新会话').replace(/\s+/g, ' ').trim();
  return t.length > 24 ? t.slice(0, 24) + '…' : t;
}

export class SessionStore {
  private readonly sessions = new Map<string, Session>();

  constructor(private readonly now: () => number) {}

  getOrCreate(id: string): Session {
    let s = this.sessions.get(id);
    if (!s) {
      s = { id, createdAt: this.now(), updatedAt: this.now(), title: '新会话', messages: [] };
      this.sessions.set(id, s);
    }
    return s;
  }

  append(id: string, msg: ChatMessage): void {
    const s = this.getOrCreate(id);
    s.messages.push(msg);
    if (s.messages.length > MAX_MESSAGES) s.messages.splice(0, s.messages.length - MAX_MESSAGES);
    s.updatedAt = this.now();
    if (msg.role === 'user' && s.title === '新会话') s.title = titleFrom(s.messages);
  }

  history(id: string): ChatMessage[] {
    return [...(this.sessions.get(id)?.messages ?? [])];
  }

  /** 列表（updatedAt 新在前），不含消息体 */
  list(): SessionMeta[] {
    return [...this.sessions.values()]
      .map((s) => ({ id: s.id, title: s.title, updatedAt: s.updatedAt, msgCount: s.messages.length }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  rename(id: string, title: string): void {
    const s = this.sessions.get(id);
    if (s && title.trim()) s.title = title.trim().slice(0, 60);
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

  serialize(): SessionsSnapshot {
    return {
      version: 1,
      sessions: [...this.sessions.values()].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_SESSIONS),
    };
  }

  /** 启动灌回（旧的先进，Map 同 id 后写覆盖无碍）；超限截断 */
  hydrate(snap: Partial<SessionsSnapshot> | null): void {
    const rawSessions = snap?.sessions;
    const list = Array.isArray(rawSessions) ? rawSessions : [];
    for (const s of [...list].reverse()) {
      if (!s || typeof s.id !== 'string' || !Array.isArray(s.messages)) continue;
      this.sessions.set(s.id, {
        id: s.id,
        createdAt: typeof s.createdAt === 'number' ? s.createdAt : this.now(),
        updatedAt: typeof s.updatedAt === 'number' ? s.updatedAt : this.now(),
        title: typeof s.title === 'string' && s.title ? s.title : titleFrom(s.messages),
        messages: s.messages.slice(-MAX_MESSAGES),
      });
    }
    while (this.sessions.size > MAX_SESSIONS) {
      const oldest = [...this.sessions.values()].sort((a, b) => a.updatedAt - b.updatedAt)[0];
      if (!oldest) break;
      this.sessions.delete(oldest.id);
    }
  }

  dispose(): void {
    this.sessions.clear();
  }
}
