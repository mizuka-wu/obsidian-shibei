// ui/commands.ts —— 命令注册（规范 §2.2 ui/commands.ts）
import { MarkdownView, Notice, TFile, type App } from 'obsidian';
import type { AISidebarPlugin } from '../main';
import { L } from '../shared/locale';
import { RollbackBlocksModal } from './sidebar/rollback-blocks-modal';
import { runEntryCreateFlow, EntryListModal } from './sidebar/entry-modal';

export function registerCommands(plugin: AISidebarPlugin, app: App): void {
  plugin.addCommand({
    id: 'open-sidebar',
    name: L.command.open,
    callback: () => plugin.activateView(),
  });

  plugin.addCommand({
    id: 'open-page',
    name: L.command.openPage,
    callback: () => void plugin.activatePageView(),
  });

  // 最先能感受到价值的路径：选中文本原地改写（关键步骤 2）
  plugin.addCommand({
    id: 'rewrite-selection',
    name: L.command.rewriteSelection,
    checkCallback: (checking: boolean) => {
      const view = app.workspace.getActiveViewOfType(MarkdownView);
      const hasSelection = !!view?.editor && view.editor.getSelection().length > 0;
      if (checking) return hasSelection;
      if (!hasSelection) {
        new Notice(L.error.noSelection);
        return;
      }
      plugin.activateView(true);
    },
  });

  plugin.addCommand({
    id: 'rollback-current-note',
    name: L.command.rollbackCurrent,
    checkCallback: (checking: boolean) => {
      const file = app.workspace.getActiveFile();
      const ok = file instanceof TFile && file.extension === 'md';
      if (checking) return ok;
      if (!ok) return;
      void (async () => {
        try {
          const preview = await plugin.service.previewRollbackBlocks(file.path);
          if (!preview) {
            new Notice(L.rollback.empty);
            return;
          }
          new RollbackBlocksModal(app, plugin.service, preview).open();
        } catch (e) {
          new Notice(e instanceof Error ? e.message : String(e));
        }
      })();
    },
  });

  // 结构化条目（C-008）：模板提取落盘 + 字段筛选清单
  plugin.addCommand({
    id: 'create-entry',
    name: L.command.createEntry,
    callback: () => runEntryCreateFlow(plugin, app),
  });

  plugin.addCommand({
    id: 'list-entries',
    name: L.command.entriesList,
    callback: () => new EntryListModal(app, plugin).open(),
  });
}
