// ui/manager-modal —— C-033：技能 / MCP 管理器（VS Code 扩展管理风格，用户定向「参考 vscode」）
// 顶栏切换 + 搜索 + 卡片列表；技能=安装开关（内置目录）/ 只读展示（目录·笔记技能）；
// MCP=启用开关 / 删除 / 表单添加（JSON 文本框降级为「高级」入口）。
import { Modal, Notice, type App } from 'obsidian';
import type { AISidebarPlugin } from '../main';
import { L } from '../shared/locale';
import { BUNDLED_SKILLS } from '../core/skills/builtin';

type Tab = 'skills' | 'mcp';

interface RawMcpServer {
  name: string;
  type?: string;
  command?: string;
  args?: string[];
  url?: string;
  headers?: Record<string, string>;
  oauth?: boolean;
  enabled?: boolean;
}

export class ManagerModal extends Modal {
  private tab: Tab;
  private query = '';

  constructor(
    app: App,
    private readonly plugin: AISidebarPlugin,
    tab: Tab = 'skills',
  ) {
    super(app);
    this.tab = tab;
  }

  onOpen(): void {
    this.render();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private render(): void {
    this.contentEl.empty();
    this.contentEl.addClass('sb-manager');
    this.contentEl.createDiv({ text: L.manager.title, cls: 'sb-manager__title' });

    // 顶栏：tab 切换 + 搜索（VS Code 扩展管理同款布局）
    const bar = this.contentEl.createDiv({ cls: 'sb-manager__bar' });
    for (const [key, label] of [
      ['skills', L.manager.tabSkills],
      ['mcp', L.manager.tabMcp],
    ] as Array<[Tab, string]>) {
      const b = bar.createEl('button', { text: label, cls: 'sb-manager__tab' + (this.tab === key ? ' is-active' : '') });
      b.addEventListener('click', () => {
        this.tab = key;
        this.query = '';
        this.render();
      });
    }
    const search = bar.createEl('input', { cls: 'sb-manager__search', type: 'search', placeholder: L.manager.search });
    search.value = this.query;
    search.addEventListener('input', () => {
      this.query = search.value;
      this.renderList();
    });

    this.contentEl.createDiv({ cls: 'sb-manager__list' });
    this.renderList();
  }

  private renderList(): void {
    const host = this.contentEl.querySelector('.sb-manager__list') as HTMLElement | null;
    if (!host) return;
    host.empty();
    if (this.tab === 'skills') void this.renderSkills(host);
    else this.renderMcp(host);
  }

  /** 技能：内置目录（可装/卸）+ 目录·笔记技能（只读） */
  private async renderSkills(host: HTMLElement): Promise<void> {
    const q = this.query.trim().toLowerCase();
    const installed = new Set(this.plugin.settings.installedBundled);
    const hit = (s: { name: string; description?: string }) => !q || s.name.toLowerCase().includes(q) || (s.description ?? '').toLowerCase().includes(q);

    host.createDiv({ text: L.manager.builtinSection, cls: 'sb-manager__section' });
    const bundled = BUNDLED_SKILLS.filter(hit);
    for (const b of bundled) {
      const card = host.createDiv({ cls: 'sb-manager__card' });
      const main = card.createDiv({ cls: 'sb-manager__card-main' });
      main.createDiv({ text: b.name, cls: 'sb-manager__card-name' });
      main.createDiv({ text: b.description, cls: 'sb-manager__card-desc' });
      const perms = b.permissions.length > 0 ? b.permissions.join('/') : L.manager.noPerms;
      main.createDiv({ text: perms, cls: 'sb-manager__card-badge' });
      const on = installed.has(b.slug);
      const btn = card.createEl('button', { text: on ? L.manager.uninstall : L.manager.install, cls: 'sb-manager__card-btn' + (on ? ' is-on' : '') });
      btn.addEventListener('click', async () => {
        const cur = new Set(this.plugin.settings.installedBundled);
        if (cur.has(b.slug)) cur.delete(b.slug);
        else cur.add(b.slug);
        this.plugin.settings.installedBundled = [...cur];
        await this.plugin.saveSettings();
        await this.plugin.rescanSkills();
        new Notice(on ? `${b.name} ${L.manager.uninstalled}` : `${b.name} ${L.manager.installed}`);
        this.renderList();
      });
    }
    if (bundled.length === 0) host.createDiv({ text: L.manager.empty, cls: 'sb-manager__empty' });

    let others: Array<{ name: string; description: string; sourceType: string; id: string }> = [];
    try {
      others = (await this.plugin.service.loadSkills()).filter((s: { name: string; description?: string; sourceType: string; id: string }) => s.sourceType !== 'bundled' && hit(s));
    } catch {
      /* 索引失败只影响展示 */
    }
    if (others.length > 0) {
      host.createDiv({ text: L.manager.otherSection, cls: 'sb-manager__section' });
      for (const s of others) {
        const card = host.createDiv({ cls: 'sb-manager__card' });
        const main = card.createDiv({ cls: 'sb-manager__card-main' });
        main.createDiv({ text: s.name, cls: 'sb-manager__card-name' });
        main.createDiv({ text: s.description, cls: 'sb-manager__card-desc' });
        main.createDiv({ text: `${L.manager.source}：${s.sourceType}`, cls: 'sb-manager__card-badge' });
      }
    }
  }

  /** MCP：启用开关 / 删除 / 表单添加（JSON 编辑降级为高级入口） */
  private renderMcp(host: HTMLElement): void {
    let list: RawMcpServer[] = [];
    try {
      list = JSON.parse(this.plugin.settings.mcpServersJson || '[]') as RawMcpServer[];
    } catch {
      host.createDiv({ text: L.settings.mcpJsonBad, cls: 'sb-manager__empty' });
      return;
    }
    const q = this.query.trim().toLowerCase();
    const shown = list.filter((s) => !q || s.name.toLowerCase().includes(q));

    for (const s of shown) {
      const card = host.createDiv({ cls: 'sb-manager__card' });
      const main = card.createDiv({ cls: 'sb-manager__card-main' });
      main.createDiv({ text: s.name, cls: 'sb-manager__card-name' });
      main.createDiv({ text: s.type === 'http' || s.type === 'sse' ? String(s.url ?? '') : String(s.command ?? ''), cls: 'sb-manager__card-desc' });
      main.createDiv({ text: s.type ?? 'stdio', cls: 'sb-manager__card-badge' });
      const on = s.enabled !== false;
      const toggle = card.createEl('button', { text: on ? L.manager.disable : L.manager.enable, cls: 'sb-manager__card-btn' + (on ? ' is-on' : '') });
      toggle.addEventListener('click', async () => {
        s.enabled = !on;
        await this.saveMcp(list);
        this.renderList();
      });
      const del = card.createEl('button', { text: L.manager.del, cls: 'sb-manager__card-btn is-danger' });
      del.addEventListener('click', async () => {
        await this.saveMcp(list.filter((x) => x.name !== s.name));
        this.renderList();
      });
    }
    if (shown.length === 0) host.createDiv({ text: L.manager.empty, cls: 'sb-manager__empty' });

    // 添加服务表单
    const form = host.createDiv({ cls: 'sb-manager__form' });
    const nameIn = form.createEl('input', { placeholder: L.manager.addName, cls: 'sb-manager__f-in' });
    const typeSel = form.createEl('select', { cls: 'sb-manager__f-in' });
    typeSel.createEl('option', { text: 'stdio', value: 'stdio' });
    typeSel.createEl('option', { text: 'http', value: 'http' });
    typeSel.createEl('option', { text: 'sse', value: 'sse' });
    const valIn = form.createEl('input', { placeholder: L.manager.addValue, cls: 'sb-manager__f-in sb-manager__f-wide' });
    const addBtn = form.createEl('button', { text: L.manager.add, cls: 'sb-manager__card-btn' });
    addBtn.addEventListener('click', async () => {
      const name = nameIn.value.trim();
      const val = valIn.value.trim();
      if (!name || !val) {
        new Notice(L.manager.addHint);
        return;
      }
      const type = typeSel.value;
      const item: RawMcpServer = type === 'stdio' ? { name, command: val, enabled: true } : { name, type, url: val, enabled: true };
      await this.saveMcp([...list.filter((x) => x.name !== name), item]);
      this.renderList();
    });

    const adv = host.createEl('button', { text: L.manager.advanced, cls: 'sb-manager__adv' });
    adv.addEventListener('click', () => {
      this.close();
      const s = (this.app as unknown as { setting: { open(): void; openTabById(id: string): void } }).setting;
      s.open();
      s.openTabById('shibei');
    });
  }

  private async saveMcp(list: RawMcpServer[]): Promise<void> {
    this.plugin.settings.mcpServersJson = JSON.stringify(list);
    await this.plugin.saveSettings();
    new Notice(L.manager.saved);
  }
}
