// ui/peek-modal.ts —— 笔记速览交互窗（C-017，assistant-ui 式「引用即入口」）：
// 回答里引用的笔记可点开：预览渲染正文，可跳原笔记，也可一键带着这篇回提问框。
import { MarkdownRenderer, Modal, Notice, TFile, type App, type Component } from 'obsidian';
import { L } from '../shared/locale';

const PREVIEW_CAP = 8000;

export class NotePeekModal extends Modal {
  constructor(
    app: App,
    private readonly notePath: string,
    private readonly component: Component,
    private readonly onAsk: (path: string) => void,
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.addClass('sb-peek');
    const head = contentEl.createDiv({ cls: 'sb-peek__head' });
    head.createDiv({ text: this.notePath, cls: 'sb-peek__title' });
    const body = contentEl.createDiv({ cls: 'sb-peek__body' });
    body.setText(L.peek.loading);

    void (async () => {
      try {
        const f = this.app.vault.getAbstractFileByPath(this.notePath);
        if (!(f instanceof TFile)) {
          body.setText(L.peek.missing);
          return;
        }
        const raw = await this.app.vault.cachedRead(f);
        body.empty();
        await MarkdownRenderer.render(this.app, raw.slice(0, PREVIEW_CAP), body, this.notePath, this.component);
        if (raw.length > PREVIEW_CAP) body.createDiv({ text: '…', cls: 'sb-peek__more' });
      } catch (e) {
        body.setText(e instanceof Error ? e.message : String(e));
      }
    })();

    const row = contentEl.createDiv({ cls: 'sb-peek__actions' });
    const openBtn = row.createEl('button', { text: L.peek.open, cls: 'mod-cta' });
    openBtn.addEventListener('click', () => {
      const f = this.app.vault.getAbstractFileByPath(this.notePath);
      if (f instanceof TFile) {
        void this.app.workspace.getLeaf(false).openFile(f);
        this.close();
      } else new Notice(L.peek.missing);
    });
    const askBtn = row.createEl('button', { text: L.peek.ask });
    askBtn.addEventListener('click', () => {
      this.close();
      this.onAsk(this.notePath);
    });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
