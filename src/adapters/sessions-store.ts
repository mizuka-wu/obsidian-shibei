// 会话持久化（变更记录 C-019）：多会话历史落插件 data 目录（隐藏，不进 vault 正文），
// 只存会话本身（内容不含密钥；密钥本就在 secrets.json）。防抖写盘，重启灌回。
import { normalizePath, type Vault } from 'obsidian';
import { PLUGIN_ID } from '../shared/constants';

export interface SessionsFile {
  version: 1;
  sessions: unknown[];
}

export class SessionsStore {
  private readonly file: string;

  constructor(private readonly vault: Vault) {
    this.file = normalizePath(`${vault.configDir}/plugins/${PLUGIN_ID}/sessions.json`);
  }

  async load(): Promise<SessionsFile | null> {
    try {
      if (!(await this.vault.adapter.exists(this.file))) return null;
      const raw = await this.vault.adapter.read(this.file);
      const parsed = JSON.parse(raw) as SessionsFile;
      return parsed && parsed.version === 1 && Array.isArray(parsed.sessions) ? parsed : null;
    } catch {
      return null; // 坏文件不让插件起不来，下次写盘自然覆盖
    }
  }

  async save(data: SessionsFile): Promise<boolean> {
    try {
      await this.vault.adapter.write(this.file, JSON.stringify(data));
      return true;
    } catch {
      return false;
    }
  }
}
