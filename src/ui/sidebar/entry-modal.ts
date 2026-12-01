// ui/sidebar/entry-modal —— 结构化条目：模板选择 → 提取提案（可编辑）→ 落盘；条目清单筛选
import {
  FuzzySuggestModal,
  MarkdownView,
  Modal,
  Notice,
  SuggestModal,
  TFile,
  normalizePath,
  type App,
} from 'obsidian';
import type { AISidebarPlugin } from '../../main';
import type { EntryProposal } from '../../core/structured/create';
import type { EntryRow } from '../../core/structured/fieldindex';
import { L } from '../../shared/locale';

/** 提案确认弹窗：Markdown 可编辑后应用（编辑后按内容重算字段与路径） */
class EntryFormModal extends Modal {
  constructor(
    app: App,
    private readonly plugin: AISidebarPlugin,
    private readonly proposal: EntryProposal,
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('sb-entry');
    contentEl.createEl('h3', { text: L.entry.formTitle(this.proposal.templateName) });
    contentEl.createEl('p', { text: L.entry.targetPath(this.proposal.path), cls: 'sb-entry__path' });
    for (const w of this.proposal.warnings) {
      contentEl.createEl('p', { text: `⚠ ${w}`, cls: 'sb-entry__warn' });
    }
    const editor = contentEl.createEl('textarea', { cls: 'sb-entry__editor' });
    editor.value = this.proposal.markdown;
    editor.rows = 18;

    const btnRow = contentEl.createDiv({ cls: 'sb-entry__buttons' });
    const cancelBtn = btnRow.createEl('button', { text: L.rollback.cancel });
    cancelBtn.addEventListener('click', () => this.close());
    const okBtn = btnRow.createEl('button', { text: L.entry.apply, cls: 'mod-cta' });
    okBtn.addEventListener('click', () => { void (async () => {
      okBtn.disabled = true;
      try {
        const res = await this.plugin.service.applyEntry(this.proposal.templateId, editor.value);
        const op = res.applied[0];
        if (op?.ok) {
          new Notice(L.entry.created(this.proposal.path));
          this.close();
        } else {
          new Notice(L.entry.applyFailed(op?.error ?? ''));
          okBtn.disabled = false;
        }
      } catch (e) {
        new Notice(L.entry.applyFailed(e instanceof Error ? e.message : String(e)));
        okBtn.disabled = false;
      }
    })(); });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/** 条目清单：按模板筛选（不传=全部），输入即时过滤，回车打开笔记 */
export class EntryListModal extends SuggestModal<EntryRow> {
  private rows: EntryRow[] = [];

  constructor(
    app: App,
    private readonly plugin: AISidebarPlugin,
    private readonly templateId?: string,
  ) {
    super(app);
    this.setPlaceholder(L.entry.listPlaceholder);
    void this.refresh();
  }

  private async refresh(): Promise<void> {
    try {
      this.rows = await this.plugin.service.queryEntries({ templateId: this.templateId });
    } catch {
      this.rows = [];
    }
  }

  getSuggestions(query: string): EntryRow[] {
    const q = query.trim().toLowerCase();
    if (!q) return this.rows;
    if (/^[\w.-]+:/.test(q)) {
      const [k, vRaw] = q.split(':', 2);
      const v = vRaw.trim();
      return this.rows.filter((r) => Object.entries(r.fields).some(([fk, vals]) => fk.startsWith(k) && vals.some((x) => x.toLowerCase().includes(v))));
    }
    return this.rows.filter((r) => `${r.title} ${r.path}`.toLowerCase().includes(q));
  }

  renderSuggestion(row: EntryRow, el: HTMLElement): void {
    const summary = Object.entries(row.fields)
      .filter(([k]) => k !== 'title')
      .flatMap(([k, v]) => (v.length ? [`${k}=${v.join(',')}`] : []))
      .join(' · ');
    el.createDiv({ text: `[${row.templateName}] ${row.title}`, cls: 'sb-entry__row-title' });
    el.createEl('small', { text: summary ? `${summary} — ${row.path}` : row.path });
  }

  onChooseSuggestion(row: EntryRow): void {
    const file = this.app.vault.getAbstractFileByPath(normalizePath(row.path));
    if (file instanceof TFile) {
      void this.app.workspace.getLeaf(true).openFile(file);
    } else {
      new Notice(L.entry.noteMissing(row.path));
    }
  }
}

/** 新建条目全流程：模板选择 → 取来源（选中文本优先，其次整篇当前笔记）→ 模型提取 → 确认弹窗 */
export function runEntryCreateFlow(plugin: AISidebarPlugin, app: App): void {
  const templates = plugin.service.listTemplates();

  class TemplatePicker extends FuzzySuggestModal<{ id: string; name: string }> {
    getItems(): { id: string; name: string }[] {
      return templates;
    }
    getItemText(item: { id: string; name: string }): string {
      return item.name;
    }
    onChooseItem(item: { id: string; name: string }): void {
      void createFrom(item.id);
    }
  }

  async function createFrom(templateId: string): Promise<void> {
    const view = app.workspace.getActiveViewOfType(MarkdownView);
    let source = view?.editor?.getSelection() ?? '';
    if (!source.trim() && view?.file instanceof TFile) {
      source = await app.vault.cachedRead(view.file);
    }
    if (!source.trim()) {
      new Notice(L.entry.noSource);
      return;
    }
    const notice = new Notice(L.entry.extracting, 0);
    try {
      const proposal = await plugin.service.proposeEntry(templateId, source);
      notice.hide();
      new EntryFormModal(app, plugin, proposal).open();
    } catch (e) {
      notice.hide();
      new Notice(L.entry.extractFailed(e instanceof Error ? e.message : String(e)));
    }
  }

  new TemplatePicker(app).open();
}
