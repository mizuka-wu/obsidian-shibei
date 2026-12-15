// ui/commands.ts —— 命令注册（规范 §2.2 ui/commands.ts）
import { MarkdownView, Notice, TFile, type App } from 'obsidian';
import type { AISidebarPlugin } from '../main';
import { L } from '../shared/locale';
import { RollbackBlocksModal } from './sidebar/rollback-blocks-modal';
import { runEntryCreateFlow, EntryListModal } from './sidebar/entry-modal';
import { ExtNameModal, ExtPickModal } from './cloud-ext-modals';
import { deployCustom, deployExt, findWrangler, listExts } from '../adapters/worker-deploy';
import { ManagerModal } from './manager-modal';

export function registerCommands(plugin: AISidebarPlugin, app: App): void {
  plugin.addCommand({
    id: 'send-selection-to-input',
    name: L.command.sendSelection,
    // C-054：默认快捷键改为设置项（selectionHotkey）动态生效——静态 hotkeys 注册会被
    // 社区扫描器的 no-default-hotkeys 点名（警告挂 Scorecard），故这里不再声明 hotkeys。
    callback: () => {
      const view = plugin.app.workspace.getActiveViewOfType(MarkdownView);
      const sel = view?.editor.getSelection() ?? '';
      if (!sel.trim() || !view) {
        new Notice(L.command.noSelection);
        return;
      }
      const from = view.editor.getCursor('from');
      const path = view.file?.path;
      void plugin.sidebarView().then((v) =>
        v?.prefillInput(sel, false, path, { path, line: from.line + 1, ch: from.ch + 1 }),
      );
    },
  });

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

  // C-033：技能 / MCP 管理器（VS Code 扩展管理式），命令面板直达
  plugin.addCommand({
    id: 'manage-skills',
    name: L.command.manageSkills,
    callback: () => new ManagerModal(app, plugin, 'skills').open(),
  });
  plugin.addCommand({
    id: 'manage-mcp',
    name: L.command.manageMcp,
    callback: () => new ManagerModal(app, plugin, 'mcp').open(),
  });

  // C-021 云扩展：脚手架创建 + wrangler 部署（形态学自 Notion Workers：AI 写代码，用户点两下）
  plugin.addCommand({
    id: 'create-cloud-ext',
    name: L.cloudExt.createCmd,
    callback: () => new ExtNameModal(app, plugin.settings.extPlatform, (slug) => new Notice(L.cloudExt.created.replace('{slug}', slug))).open(),
  });

  plugin.addCommand({
    id: 'deploy-cloud-ext',
    name: L.cloudExt.deployCmd,
    callback: () => {
      const names = listExts(app.vault);
      if (names.length === 0) {
        new Notice(L.cloudExt.noExt);
        return;
      }
      new ExtPickModal(app, names, (name) => void deployFlow(name)).open();
    },
  });

  async function deployFlow(name: string): Promise<void> {
    const st = plugin.settings;
    new Notice(L.cloudExt.deployStart.replace('{name}', name));
    let res;
    if (st.extPlatform === 'custom') {
      if (!st.extCustomUrl || !st.extCustomToken) {
        new Notice(L.cloudExt.needCustom);
        return;
      }
      res = await deployCustom(app.vault, name, st.extCustomUrl, st.extCustomToken, (l) => new Notice(l, 2500));
    } else {
      const bin = findWrangler(st.cloudWorkerBin, process.env.HOME ?? '');
      if (!bin) {
        new Notice(L.cloudExt.needWrangler);
        return;
      }
      res = await deployExt(app.vault, name, bin, (l) => new Notice(l, 2500));
    }
    new Notice(res.ok ? L.cloudExt.deployOk.replace('{name}', name).replace('{url}', res.url ? '：' + res.url : '') : L.cloudExt.deployFail.replace('{name}', name));
  }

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
      void plugin.activateView(true);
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

  // C-023 magpie 接入热切换：接入/切模型/断开后免重启 Obsidian
  plugin.addCommand({
    id: 'reload-magpie-wiring',
    name: '拾贝：重新载入 magpie 接入',
    callback: () => {
      const owned = plugin.applyMagpieWiring();
      new Notice(owned ? `magpie 托管中：${plugin.settings.model}` : 'magpie 未接入，使用本地配置');
    },
  });
}
