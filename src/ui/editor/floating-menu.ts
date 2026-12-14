// ui/editor/floating-menu.ts —— 编辑器选区浮动菜单（C-017）：选中文字浮出小工具条，
// 动作全部路由到侧栏既有流程（问拾贝 / 原地改写 / 摘要 / 翻译预填），不新开写回路径。
import { MarkdownView, type App } from 'obsidian';
import type { QuoteRef } from '../../shared/types';
import type { AISidebarPlugin } from '../../main';
import { L } from '../../shared/locale';

export interface FloatingHooks {
  ask(): void;
  rewrite(): void;
  prefill(text: string): void;
  /** C-032：选中原样放进输入框（不预设改写） */
  fill(text: string, ref?: QuoteRef): void;
}

const BTN_TOP_GAP = 34;

export class FloatingSelectionMenu {
  private el: HTMLElement | null = null;
  private lastText = '';
  private lastRef: QuoteRef | undefined;
  private dismissedText = '';
  private lastHiddenAt = 0;

  constructor(
    private readonly app: App,
    private readonly plugin: AISidebarPlugin,
    private readonly hooks: FloatingHooks,
  ) {}

  register(): void {
    this.plugin.registerDomEvent(activeDocument, 'mousedown', (e) => {
      if (!(e.target as HTMLElement).closest('.sb-float')) this.hide();
    });
    this.plugin.registerDomEvent(activeDocument, 'mouseup', () => {
      // 两次重试：窗口未聚焦/滚动中时 CM6 视口可能还没测出坐标
      window.setTimeout(() => this.sync(), 120);
      window.setTimeout(() => this.sync(), 450);
    });
    this.plugin.registerDomEvent(window, 'scroll', () => this.hide(), true);
    this.plugin.registerDomEvent(window, 'resize', () => this.hide());
  }

  private hide(): void {
    if (this.el) this.dismissedText = this.lastText;
    this.el?.detach();
    this.el = null;
    this.lastText = '';
    this.lastHiddenAt = Date.now();
  }

  private sync(): void {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    const text = view?.editor.getSelection() ?? '';
    if (view) {
      // C-040：选区定位随身带（tag=文件名:行:字）
      const from = view.editor.getCursor('from');
      this.lastRef = { path: view.file?.path, line: from.line + 1, ch: from.ch + 1 };
    }
    if (!view || text.trim().length === 0) {
      this.hide();
      return;
    }
    if (this.el && text === this.lastText) return; // 同一选区不重画
    // 刚被用户点掉：同一段选区的迟到 sync 不许复活（换选区才允许再出）
    if (!this.el && text === this.dismissedText && Date.now() - this.lastHiddenAt < 600) return;
    const rect = this.selectionRect(view);
    if (!rect) {
      this.hide();
      return;
    }
    this.el?.detach();
    const el = activeDocument.body.createDiv({ cls: 'sb-float' });
    // 按住工具条不塌缩选区（mousedown 全局监听已放行 .sb-float）
    el.addEventListener('mousedown', (e) => e.preventDefault());
    const mk = (label: string, fn: () => void): void => {
      const b = el.createEl('button', { text: label, cls: 'sb-float__btn' });
      b.addEventListener('click', () => {
        this.hide();
        fn();
      });
    };
    mk(L.float.ask, () => this.hooks.ask());
    mk(L.float.rewrite, () => this.hooks.rewrite());
    mk(L.float.fill, () => this.hooks.fill(this.lastText, this.lastRef));
    mk(L.float.summarize, () => this.hooks.prefill(L.float.summarizePrompt));
    mk(L.float.translate, () => this.hooks.prefill(L.float.translatePrompt));
    const w = el.getBoundingClientRect().width || 240;
    el.style.top = `${Math.max(8, rect.top - BTN_TOP_GAP)}px`;
    el.style.left = `${Math.min(Math.max(8, rect.left), window.innerWidth - w - 8)}px`;
    this.el = el;
    this.lastText = text;
  }

  /** 选区首端视口坐标：CM6 coordsAtPos → 原生 Range → 选区所在行元素，逐级兜底。
   *  CM6 在窗口未聚焦/未布局时 coordsAtPos 会直接抛（不是返回 null），必须包起来。 */
  private selectionRect(view: MarkdownView): DOMRect | null {
    const line = view.editor.getCursor('from').line;
    const cm = (
      view.editor as unknown as {
        cm?: {
          coordsAtPos(pos: number): { top: number; left: number } | null;
          state?: { doc: { line(n: number): { from: number } } };
        };
      }
    ).cm;
    if (cm?.coordsAtPos && cm.state) {
      try {
        // CM6 coordsAtPos 要文档偏移量：先按行换算（CM6 行号从 1 起）
        const l = cm.state.doc.line(line + 1);
        const p = cm.coordsAtPos(l.from + view.editor.getCursor('from').ch);
        if (p && p.top > 0) return new DOMRect(p.left, p.top, 0, 0);
      } catch {
        /* 未布局：落到下面兜底 */
      }
    }
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
      const r = sel.getRangeAt(0).getBoundingClientRect();
      if (r.width > 0 || r.height > 0) return r;
    }
    if (/^\s*$/.test(view.editor.getLine(line))) return null; // 选的是空行，不打扰
    const lineEl = view.contentEl.querySelector<HTMLElement>(`.cm-line:nth-child(${line + 1})`);
    if (lineEl) {
      const r = lineEl.getBoundingClientRect();
      if (r.height > 0) return new DOMRect(r.left, r.top, 0, 0);
    }
    return null;
  }

  destroy(): void {
    this.hide();
  }
}
