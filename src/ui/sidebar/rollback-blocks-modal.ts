// ui/sidebar/rollback-blocks-modal —— 逐块回退确认（C-011）：每块一个勾选框，挑着还原
import { Modal, Notice, type App } from 'obsidian';
import type { RollbackBlocksPreview } from '../../core/ports/index';
import type { AgentService } from '../../core/service';
import { L } from '../../shared/locale';

const SHOW_LINES = 6;

export class RollbackBlocksModal extends Modal {
  private readonly boxes: HTMLInputElement[] = [];
  private countEl: HTMLElement | null = null;

  constructor(
    app: App,
    private readonly service: AgentService,
    private readonly preview: RollbackBlocksPreview,
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('sb-rollback', 'sb-rollback--blocks');
    contentEl.createEl('h3', { text: L.rollback.blocksTitle });

    if (this.preview.hunks.length === 0) {
      contentEl.createEl('p', { text: L.rollback.blocksIdentical });
      const close = contentEl.createEl('button', { text: L.rollback.cancel });
      close.addEventListener('click', () => this.close());
      return;
    }

    const ts = new Date(this.preview.snapshotCreatedAt).toLocaleString();
    contentEl.createEl('p', {
      text: L.rollback.blocksDesc(this.preview.notePath, ts, this.preview.hunks.length),
      cls: 'sb-rollback__desc',
    });

    this.preview.hunks.forEach((h, i) => {
      const box = contentEl.createDiv({ cls: 'sb-rollback__hunk' });
      const label = box.createEl('label');
      const cb = label.createEl('input', { type: 'checkbox', attr: { checked: 'true' } });
      cb.checked = true;
      this.boxes.push(cb);
      label.createSpan({ text: ` ${L.rollback.hunkLabel(i + 1, h.currentStart, h.snapshotStart)}`, cls: 'sb-rollback__hunk-title' });
      this.renderSide(box, L.rollback.sideCurrent, h.currentLines, 'del');
      this.renderSide(box, L.rollback.sideSnapshot, h.snapshotLines, 'add');
      cb.addEventListener('change', () => this.refreshCount());
    });

    const btnRow = contentEl.createDiv({ cls: 'sb-rollback__buttons' });
    this.countEl = btnRow.createSpan({ text: '', cls: 'sb-rollback__hint' });
    const cancelBtn = btnRow.createEl('button', { text: L.rollback.cancel });
    cancelBtn.addEventListener('click', () => this.close());
    const okBtn = btnRow.createEl('button', { text: '', cls: 'mod-cta' });
    okBtn.addEventListener('click', () => { void (async () => {
      const ids = this.preview.hunks.filter((_, i) => this.boxes[i]?.checked).map((h) => h.id);
      if (ids.length === 0) {
        new Notice(L.rollback.noneSelected);
        return;
      }
      okBtn.disabled = true;
      try {
        await this.service.applyRollbackBlocks(this.preview.notePath, this.preview.snapshotId, ids, this.preview.currentHash);
        new Notice(L.rollback.done);
        this.close();
      } catch (e) {
        new Notice(e instanceof Error ? e.message : String(e));
        okBtn.disabled = false;
      }
    })(); });
    this.refreshCount = () => {
      const n = this.boxes.filter((b) => b.checked).length;
      if (this.countEl) this.countEl.setText(n > 0 ? L.rollback.pickHint : L.rollback.noneSelected);
      okBtn.setText(L.rollback.applyN(n));
      okBtn.disabled = n === 0;
    };
    this.refreshCount();
  }

  private refreshCount: () => void = () => undefined;

  private renderSide(parent: HTMLElement, side: string, lines: string[], cls: 'add' | 'del'): void {
    if (lines.length === 0) return;
    const prefix = cls === 'add' ? '+ ' : '- ';
    const shown = lines.slice(0, SHOW_LINES);
    const row = parent.createDiv({ cls: 'sb-rollback__side' });
    row.createDiv({ text: `${side}：${shown[0] ?? ''}`, cls: `sb-rollback__line sb-rollback__line--${cls}` });
    for (const t of shown.slice(1)) row.createDiv({ text: prefix + t, cls: `sb-rollback__line sb-rollback__line--${cls}` });
    if (lines.length > SHOW_LINES) row.createDiv({ text: L.rollback.moreLines(lines.length - SHOW_LINES), cls: 'sb-rollback__more' });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
