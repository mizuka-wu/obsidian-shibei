// adapters/agent-sessions-store —— C-055 常驻 agent 会话元数据（agent-sessions.json）
// 与 sessions.json（C-019 聊天会话）分仓：这里只存会话壳（ompSessionId/name/cwd），
// 对话内容真源在 omp 自己的会话文件里（~/.omp/agent/sessions），拾贝不复写。
import { normalizePath, type Vault } from 'obsidian';
import { PLUGIN_ID } from '../shared/constants';

export interface AgentSessionMeta {
  id: string;
  /** omp 侧会话 id（--session-id，小写 UUID）——续接/重放的钥匙 */
  ompSessionId: string;
  name: string;
  cwd: string;
  createdAt: number;
  lastActiveAt: number;
}

export interface AgentSessionsFile {
  version: 1;
  sessions: AgentSessionMeta[];
}

export class AgentSessionsStore {
  private readonly file: string;

  constructor(private readonly vault: Vault) {
    this.file = normalizePath(`${vault.configDir}/plugins/${PLUGIN_ID}/agent-sessions.json`);
  }

  async load(): Promise<AgentSessionMeta[]> {
    try {
      if (!(await this.vault.adapter.exists(this.file))) return [];
      const parsed = JSON.parse(await this.vault.adapter.read(this.file)) as AgentSessionsFile;
      if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.sessions)) return [];
      return parsed.sessions;
    } catch {
      return []; // 坏文件不让面板起不来，下次写盘自然覆盖
    }
  }

  async upsert(meta: AgentSessionMeta): Promise<void> {
    const all = await this.load();
    const idx = all.findIndex((s) => s.id === meta.id);
    if (idx >= 0) all[idx] = meta;
    else all.unshift(meta);
    try {
      await this.vault.adapter.write(this.file, JSON.stringify({ version: 1, sessions: all } satisfies AgentSessionsFile));
    } catch {
      // 写盘失败不影响会话运行（内存态继续），下次保存再试
    }
  }

  async remove(id: string): Promise<void> {
    const all = (await this.load()).filter((s) => s.id !== id);
    try {
      await this.vault.adapter.write(this.file, JSON.stringify({ version: 1, sessions: all } satisfies AgentSessionsFile));
    } catch {
      /* 同上 */
    }
  }
}
