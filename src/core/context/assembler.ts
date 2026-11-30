// core/context —— 上下文装配与裁剪（规范 §2.2）。P0 纯手动指定：当前笔记 / 选中 / @笔记 / 文件夹
import type { NoteReader } from '../ports/note';
import type { WritebackPort } from '../ports/writeback';
import { AppError } from '../ports/errors';
import { L } from '../../shared/locale';

export interface ContextSelector {
  /** 当前活动笔记全文 */
  currentNote?: boolean;
  /** 当前选中文本 */
  selection?: boolean;
  /** @指定笔记（vault 相对路径） */
  notePaths?: string[];
  /** 文件夹范围（含其下若干篇） */
  folder?: string;
}

export interface ContextBlock {
  label: string;
  path?: string;
  content: string;
}

export interface AssembledContext {
  blocks: ContextBlock[];
  charCount: number;
}

export interface ContextDeps {
  reader: NoteReader;
  writeback: WritebackPort;
}

/**
 * 装配上下文。超限返回 over-budget 信息交由调用方报内容错误——
 * 禁止静默截断：要么全给，要么明确告知超限与缩小范围的策略（规范 §风险）。
 */
export async function assembleContext(
  selector: ContextSelector,
  deps: ContextDeps,
  budget: number,
  signal?: AbortSignal,
): Promise<AssembledContext> {
  const blocks: ContextBlock[] = [];
  const active = await deps.writeback.getActiveEditorInfo(signal);

  if (selector.currentNote && active) {
    const note = await deps.reader.read(active.notePath, signal);
    if (note) blocks.push({ label: `当前笔记：${note.path}`, path: note.path, content: note.content });
  }
  if (selector.selection && active?.hasSelection) {
    blocks.push({ label: `选中文本（来自 ${active.notePath}）`, path: active.notePath, content: active.selectionText });
  }
  for (const p of selector.notePaths ?? []) {
    const note = await deps.reader.read(p, signal);
    if (note) blocks.push({ label: `引用笔记：${note.path}`, path: note.path, content: note.content });
    else blocks.push({ label: `引用笔记（未找到）：${p}`, path: p, content: '' });
  }
  if (selector.folder) {
    const folder = selector.folder.replace(/\/+$/, '');
    const paths = await deps.reader.list(folder, signal);
    for (const p of paths) {
      const note = await deps.reader.read(p, signal);
      if (note) blocks.push({ label: `文件夹 ${folder}：${note.path}`, path: note.path, content: note.content });
    }
  }

  const charCount = blocks.reduce((n, b) => n + b.content.length + b.label.length, 0);
  if (charCount > budget) {
    throw new AppError('content', L.error.ctxOverflow(charCount, budget), {
      hint: `共装配 ${blocks.length} 个上下文块`,
      nextStep: '减少 @笔记 或改用更小的文件夹；需要时先让 AI 总结再追问。',
      retriable: false,
    });
  }
  return { blocks, charCount };
}
