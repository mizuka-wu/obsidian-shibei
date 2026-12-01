// ui/cloud-ext-modals —— 云扩展创建/选择弹层（C-021）
import { App, FuzzySuggestModal, Modal, Notice, Setting } from 'obsidian';
import { L } from '../shared/locale';
import { createExt, type ExtPlatform } from '../adapters/worker-deploy';

export class ExtNameModal extends Modal {
  constructor(app: App, private platform: ExtPlatform, private onDone: (name: string) => void) {
    super(app);
  }
  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl('h3', { text: L.cloudExt.createTitle });
    const input = contentEl.createEl('input', { type: 'text' });
    input.placeholder = L.cloudExt.nameHint;
    input.style.width = '100%';
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') (contentEl.querySelector('.mod-cta') as HTMLButtonElement | null)?.click();
    });
    new Setting(contentEl).addButton((b) =>
      b.setButtonText(L.cloudExt.create).setCta().onClick(async () => {
        try {
          const slug = await createExt(this.app.vault, input.value, this.platform);
          this.close();
          this.onDone(slug);
        } catch (e) {
          new Notice(String((e as Error).message ?? e));
        }
      }),
    );
  }
  onClose(): void {
    this.contentEl.empty();
  }
}

export class ExtPickModal extends FuzzySuggestModal<string> {
  constructor(app: App, private items: string[], private onPick: (name: string) => void) {
    super(app);
    this.setPlaceholder(L.cloudExt.pickHint);
  }
  getItems(): string[] {
    return this.items;
  }
  getItemText(name: string): string {
    return name;
  }
  onChooseItem(name: string): void {
    this.onPick(name);
  }
}
