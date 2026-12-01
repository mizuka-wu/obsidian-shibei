// adapters/editor-writeback —— WritebackPort 的 Obsidian 实现。
// 红线（规范 §4.3）：写回一律走 editor API 保撤销；新建笔记走 vault.create；路径必须规范化。
import { MarkdownView, TFile, normalizePath, type App, type Editor, type Vault } from 'obsidian';
import type {
  ActiveEditorInfo,
  AppliedOperation,
  WritebackOperation,
  WritebackPort,
} from '../core/ports/writeback';
import { normalizeVaultPath } from '../core/patch/path';
import { AppError } from '../core/ports/errors';
import { WRITEBACK_MARKER_PREFIX } from '../shared/constants';
import { L } from '../shared/locale';

/** 写回正文里的可识别标记：HTML 注释，含时间与操作类型，不影响渲染（规范 §6.2） */
export function writebackMarker(kind: string, now: number): string {
  return `<!-- ${WRITEBACK_MARKER_PREFIX} ${new Date(now).toISOString()} ${kind} -->`;
}

/** 字符偏移 → Obsidian 编辑器位置（{line,ch} 0 基）。手算不依赖 editor API，打开/未打开两条路共用 */
export function offsetToPos(content: string, offset: number): { line: number; ch: number } {
  let line = 0;
  let lineStart = 0;
  for (let i = 0; i < offset; i++) {
    if (content.charCodeAt(i) === 10 /* \n */) {
      line++;
      lineStart = i + 1;
    }
  }
  return { line, ch: offset - lineStart };
}

export class EditorWriteback implements WritebackPort {
  constructor(
    private readonly app: App,
    private readonly vault: Vault,
    private readonly clock: () => number,
  ) {}

  private activeEditor(): { view: MarkdownView; editor: Editor; file: TFile } | null {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (view?.editor && view.file instanceof TFile) return { view, editor: view.editor, file: view.file };
    return null;
  }

  async getActiveEditorInfo(): Promise<ActiveEditorInfo | null> {
    const active = this.activeEditor();
    if (!active) return null;
    const selectionText = active.editor.getSelection();
    return {
      notePath: active.file.path,
      hasSelection: selectionText.length > 0,
      selectionText,
    };
  }

  async applyOperations(ops: WritebackOperation[], signal?: AbortSignal): Promise<AppliedOperation[]> {
    const results: AppliedOperation[] = [];
    for (const op of ops) {
      signal?.throwIfAborted();
      try {
        await this.applyOne(op);
        results.push({ opId: op.opId, ok: true });
      } catch (e) {
        results.push({
          opId: op.opId,
          ok: false,
          error: e instanceof AppError ? e.toUserText() : e instanceof Error ? e.message : String(e),
        });
      }
    }
    return results;
  }

  private async applyOne(op: WritebackOperation): Promise<void> {
    const path = normalizeVaultPath(op.notePath);
    const marker = writebackMarker(op.kind, this.clock());

    switch (op.kind) {
      case 'replace-selection': {
        const active = this.activeEditor();
        if (!active || active.file.path !== path) throw new AppError('writeback', L.error.noActiveNote);
        const sel = active.editor.listSelections()[0];
        if (!sel) throw new AppError('writeback', L.error.noSelection);
        // EditorSelection 只有 anchor/head：方向归一化
        const from = { line: Math.min(sel.anchor.line, sel.head.line), ch: sel.anchor.line < sel.head.line || (sel.anchor.line === sel.head.line && sel.anchor.ch <= sel.head.ch) ? sel.anchor.ch : sel.head.ch };
        const to = { line: Math.max(sel.anchor.line, sel.head.line), ch: sel.anchor.line < sel.head.line || (sel.anchor.line === sel.head.line && sel.anchor.ch <= sel.head.ch) ? sel.head.ch : sel.anchor.ch };
        if (from.line === to.line && from.ch === to.ch) throw new AppError('writeback', L.error.noSelection);
        // editor.replaceRange 进撤销栈，Ctrl+Z 可撤销（A3）
        active.editor.replaceRange(`${marker}\n${op.content}`, from, to);
        break;
      }
      case 'append-to-end': {
        const file = this.app.vault.getAbstractFileByPath(normalizePath(path));
        if (!(file instanceof TFile)) throw new AppError('writeback', `目标笔记不存在：${path}`);
        const block = `\n\n${marker}\n${op.content}\n`;
        const active = this.activeEditor();
        if (active && active.file.path === file.path) {
          const last = active.editor.lastLine();
          const end = { line: last, ch: active.editor.getLine(last).length };
          active.editor.replaceRange(block, end);
        } else {
          // 未打开的笔记：vault.process 原子读改，仍触发 vault 事件；快照机制是二次保险
          await this.app.vault.process(file, (content) => content + block);
        }
        break;
      }
      case 'replace-anchor': {
        // C-018 跨文件精确编辑：锚文本替换（validate 已保证唯一，执行时仍复核防竞态）
        const file = this.app.vault.getAbstractFileByPath(normalizePath(path));
        if (!(file instanceof TFile)) throw new AppError('writeback', `目标笔记不存在：${path}`);
        const anchor = op.anchor ?? '';
        if (!anchor) throw new AppError('writeback', 'replace-anchor 缺少 anchor');
        const replacement = `${marker}\n${op.content}`;
        const active = this.activeEditor();
        if (active && active.file.path === file.path) {
          const value = active.editor.getValue();
          const idx = value.indexOf(anchor);
          if (idx < 0 || value.indexOf(anchor, idx + 1) >= 0) {
            throw new AppError('writeback', '锚文本在编辑器当前内容中不唯一或已消失', { retriable: false });
          }
          // editor.replaceRange 进撤销栈（跨文件也保 Ctrl+Z）
          active.editor.replaceRange(replacement, offsetToPos(value, idx), offsetToPos(value, idx + anchor.length));
        } else {
          let applied = false;
          await this.app.vault.process(file, (content) => {
            const idx = content.indexOf(anchor);
            if (idx < 0 || content.indexOf(anchor, idx + 1) >= 0) {
              throw new AppError('writeback', '锚文本在目标文件中不唯一或已消失', { retriable: false });
            }
            applied = true;
            return content.slice(0, idx) + replacement + content.slice(idx + anchor.length);
          });
          if (!applied) throw new AppError('writeback', '替换未执行', { retriable: false });
        }
        break;
      }
      case 'create-note': {
        const finalPath = await this.uniquePath(path);
        await this.ensureFolder(finalPath.slice(0, finalPath.lastIndexOf('/')));
        // 来源标记不能压住 frontmatter（frontmatter 必须从首字节开始，否则 Obsidian 解析不到）
        const fm = /^---\r?\n[\s\S]*?\r?\n---\r?\n/.exec(op.content);
        const body = fm
          ? `${fm[0]}\n${marker}\n${op.content.slice(fm[0].length)}\n`
          : `${marker}\n${op.content}\n`;
        await this.vault.create(normalizePath(finalPath), body);
        break;
      }
    }
  }

  /** Obsidian vault.create 不会自动建父目录（ENOENT 实锤），逐段补建 */
  private async ensureFolder(dir: string): Promise<void> {
    if (!dir || dir === '.') return;
    let cur = '';
    for (const seg of dir.split('/')) {
      cur = cur ? `${cur}/${seg}` : seg;
      const np = normalizePath(cur);
      if (!this.app.vault.getAbstractFileByPath(np)) {
        await this.app.vault.createFolder(np);
      }
    }
  }

  /** 新建目标撞车时自动加序号，避免覆盖（校验层已拦一次，这里防竞态） */
  private async uniquePath(path: string): Promise<string> {
    if (!this.app.vault.getAbstractFileByPath(normalizePath(path))) return path;
    const base = path.slice(0, -3);
    for (let i = 1; i < 100; i++) {
      const candidate = `${base} ${i}.md`;
      if (!this.app.vault.getAbstractFileByPath(normalizePath(candidate))) return candidate;
    }
    throw new AppError('writeback', `无法为 ${path} 找到不冲突的新文件名`);
  }

  async restoreFullContent(notePath: string, content: string, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    const path = normalizeVaultPath(notePath);
    const file = this.app.vault.getAbstractFileByPath(normalizePath(path));
    if (!(file instanceof TFile)) throw new AppError('writeback', `目标笔记不存在：${path}`);
    const active = this.activeEditor();
    if (active && active.file.path === file.path) {
      // 打开着：整体替换 editor 内容，保留撤销栈
      const last = active.editor.lastLine();
      const end = { line: last, ch: active.editor.getLine(last).length };
      active.editor.replaceRange(content, { line: 0, ch: 0 }, end);
    } else {
      await this.app.vault.process(file, () => content);
    }
  }
}
