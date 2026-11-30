// ui/page/embed-view.ts —— Obsidian 内嵌标签页（C-004）：iframe 加载 page-server 的独立页面。
// 引擎与会话仍在插件（core 门面）手里，这个视图只是个壳；主题跟随 Obsidian 明暗。
import { ItemView, WorkspaceLeaf } from 'obsidian';
import { L } from '../../shared/locale';

export const VIEW_TYPE_PAGE = 'shibei-page-view';

export interface PageEmbedHost {
  /** 需要时把服务拉起来（不改变 standalonePage 设置） */
  ensurePageServer(): Promise<boolean>;
  /** 服务在跑时返回 http://127.0.0.1:port/?token=*** */
  pageUrl(): string | null;
}

export class PageEmbedView extends ItemView {
  constructor(leaf: WorkspaceLeaf, private readonly host: PageEmbedHost) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE_PAGE;
  }
  getDisplayText(): string {
    return L.page.embedTitle;
  }
  getIcon(): string {
    return 'sparkles';
  }

  async onOpen(): Promise<void> {
    const root = this.containerEl.children[1] as HTMLElement;
    root.empty();
    root.addClass('sb-page-embed');

    const ok = await this.host.ensurePageServer();
    const base = ok ? this.host.pageUrl() : null;
    if (!base) {
      root.createDiv({ cls: 'sb-page-error', text: L.page.serverFailed });
      return;
    }
    const dark = this.app.workspace.containerEl.hasClass('theme-dark');
    const frame = root.createEl('iframe', {
      cls: 'sb-page-frame',
      attr: { src: `${base}&theme=${dark ? 'dark' : 'light'}` },
    });
    frame.setAttribute('allow', '');
  }

  async onClose(): Promise<void> {
    this.containerEl.empty();
  }
}
