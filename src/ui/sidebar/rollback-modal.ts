// ui/sidebar/rollback-modal —— 回滚确认弹窗：diff 必须先看清再确认（规范 §6.3）
import { Modal, Notice, type App } from 'obsidian';
import type { RollbackPreview } from '../../core/ports/index';
import type { AgentService } from '../../core/service';
import { L } from '../../shared/locale';

export class RollbackModal extends Modal {
  constructor(
    app: App,
    private readonly service: AgentService,
    private readonly preview: RollbackPreview,
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('sb-rollback');
    contentEl.createEl('h3', { text: L.rollback.title });
    const ts = new Date(this.preview.snapshotCreatedAt).toLocaleString();
    contentEl.createEl('p', { text: L.rollback.desc(this.preview.notePath, ts), cls: 'sb-rollback__desc' });

    const diffBox = contentEl.createDiv({ cls: 'sb-rollback__diff' });
    for (const line of this.preview.diff) {
      const prefix = line.type === 'add' ? '+ ' : line.type === 'del' ? '- ' : '  ';
      diffBox.createDiv({
        text: prefix + line.text,
        cls: `sb-rollback__line sb-rollback__line--${line.type}`,
      });
    }

    const btnRow = contentEl.createDiv({ cls: 'sb-rollback__buttons' });
    const cancelBtn = btnRow.createEl('button', { text: L.rollback.cancel });
    cancelBtn.addEventListener('click', () => this.close());
    const okBtn = btnRow.createEl('button', { text: L.rollback.confirm, cls: 'mod-cta' });
    okBtn.addEventListener('click', async () => {
      okBtn.disabled = true;
      try {
        await this.service.applyRollback(this.preview.notePath, this.preview.snapshotId);
        new Notice(L.rollback.done);
        this.close();
      } catch (e) {
        new Notice(`回滚失败：${e instanceof Error ? e.message : String(e)}`);
        okBtn.disabled = false;
      }
    });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
