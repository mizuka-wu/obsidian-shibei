// adapters/vault-fs —— NoteReader 的 Obsidian 实现：只读，不修改任何文件（规范 §3.2）
import { TFile, type App } from 'obsidian';
import type { Note, NoteReader } from '../core/ports/note';

export class VaultNoteReader implements NoteReader {
  constructor(private readonly app: App) {}

  async read(path: string, signal?: AbortSignal): Promise<Note | null> {
    signal?.throwIfAborted();
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile) || file.extension !== 'md') return null;
    const content = await this.app.vault.cachedRead(file);
    signal?.throwIfAborted();
    return { path: file.path, content };
  }

  async list(folder: string, signal?: AbortSignal): Promise<string[]> {
    signal?.throwIfAborted();
    const prefix = folder === '' ? '' : folder.replace(/\/+$/, '') + '/';
    return this.app.vault
      .getMarkdownFiles()
      .map((f) => f.path)
      .filter((p) => p.startsWith(prefix))
      .sort();
  }

  async searchByPathPrefix(prefix: string, signal?: AbortSignal): Promise<string[]> {
    signal?.throwIfAborted();
    return this.app.vault
      .getMarkdownFiles()
      .map((f) => f.path)
      .filter((p) => p.startsWith(prefix))
      .sort();
  }

  async mtime(path: string, signal?: AbortSignal): Promise<number | null> {
    signal?.throwIfAborted();
    const file = this.app.vault.getAbstractFileByPath(path);
    return file instanceof TFile ? file.stat.mtime : null;
  }

  /** C-030 记忆系统：往笔记末尾追加一行（不存在则建）；不动 NoteReader 只读契约，仅供 memory_save */
  async appendLine(path: string, line: string, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    let file = this.app.vault.getAbstractFileByPath(path);
    if (!file) {
      const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
      if (dir && !this.app.vault.getAbstractFileByPath(dir)) {
        await this.app.vault.createFolder(dir);
      }
      await this.app.vault.create(path, `# 记忆\n\n${line}\n`);
      return;
    }
    if (!(file instanceof TFile)) return;
    await this.app.vault.process(file, (data) => `${data.replace(/\n+$/, '')}\n${line}\n`);
  }
}
