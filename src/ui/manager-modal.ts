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
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  oauth?: boolean;
  enabled?: boolean;
}

export class ManagerModal extends Modal {
  private tab: Tab;
  private query = '';
  private editing: RawMcpServer | null = null; // C-035：表单编辑态（新增=空对象；编辑=拷贝）
  private editingName = ''; // 编辑前的原名（改名时用于替换）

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

  /** MCP：启用开关 / 编辑 / 删除 + magpie 式一项项表单（新增与编辑共用） */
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
      const edit = card.createEl('button', { text: L.manager.edit, cls: 'sb-manager__card-btn' });
      edit.addEventListener('click', () => {
        this.editing = { ...s };
        this.editingName = s.name;
        this.renderList();
      });
      const del = card.createEl('button', { text: L.manager.del, cls: 'sb-manager__card-btn is-danger' });
      del.addEventListener('click', async () => {
        await this.saveMcp(list.filter((x) => x.name !== s.name));
        this.renderList();
      });
    }
    if (shown.length === 0) host.createDiv({ text: L.manager.empty, cls: 'sb-manager__empty' });

    if (this.editing) {
      this.renderForm(host, list);
    } else {
      const addBtn = host.createEl('button', { text: L.manager.add, cls: 'sb-manager__card-btn' });
      addBtn.addEventListener('click', () => {
        this.editing = { name: '', type: 'stdio', enabled: true };
        this.editingName = '';
        this.renderList();
      });
    }

    const adv = host.createEl('button', { text: L.manager.advanced, cls: 'sb-manager__adv' });
    adv.addEventListener('click', () => {
      this.close();
      const s = (this.app as unknown as { setting: { open(): void; openTabById(id: string): void } }).setting;
      s.open();
      s.openTabById('shibei');
    });
  }

  /** magpie 式一项项输入：名称/类型/命令·参数 或 URL·请求头·OAuth/启用（新增与编辑共用） */
  private renderForm(host: HTMLElement, list: RawMcpServer[]): void {
    const e = this.editing!;
    const form = host.createDiv({ cls: 'sb-manager__form' });
    form.createDiv({ text: this.editingName ? L.manager.editing : L.manager.adding, cls: 'sb-manager__section' });
    const row = (label: string) => {
      const r = form.createDiv({ cls: 'sb-manager__frow' });
      r.createDiv({ text: label, cls: 'sb-manager__flabel' });
      return r;
    };
    const nameIn = row(L.manager.addName).createEl('input', { cls: 'sb-manager__f-in' });
    nameIn.value = e.name ?? '';
    const typeSel = row(L.manager.fType).createEl('select', { cls: 'sb-manager__f-in' });
    for (const [val, label] of [
      ['stdio', L.manager.tStdio],
      ['http', L.manager.tHttp],
      ['sse', L.manager.tSse],
    ] as Array<[string, string]>) {
      typeSel.createEl('option', { text: label, value: val });
    }
    typeSel.value = e.type ?? 'stdio';
    typeSel.addEventListener('change', () => {
      this.editing = { ...e, name: nameIn.value, type: typeSel.value as RawMcpServer['type'] };
      this.renderList();
    });

    let cmdIn: HTMLInputElement | null = null;
    let argsTa: HTMLTextAreaElement | null = null;
    let urlIn: HTMLInputElement | null = null;
    let headTa: HTMLTextAreaElement | null = null;
    let envTa: HTMLTextAreaElement | null = null;
    if ((e.type ?? 'stdio') === 'stdio') {
      cmdIn = row(L.manager.fCommand).createEl('input', { cls: 'sb-manager__f-in' });
      cmdIn.value = e.command ?? '';
      cmdIn.placeholder = 'node / npx / python …（绝对路径最稳）';
      argsTa = row(L.manager.fArgs).createEl('textarea', { cls: 'sb-manager__f-in sb-manager__f-wide' });
      argsTa.value = (e.args ?? []).join('\n');
      argsTa.rows = 2;
      argsTa.placeholder = '-y\n@mcp/server-xxx';
      envTa = row(L.manager.fEnv).createEl('textarea', { cls: 'sb-manager__f-in sb-manager__f-wide' });
      envTa.value = Object.entries(e.env ?? {})
        .map(([k, v]) => `${k}=${v}`)
        .join('\n');
      envTa.rows = 2;
      envTa.placeholder = 'KEY=value';
    } else {
      urlIn = row(L.manager.fUrl).createEl('input', { cls: 'sb-manager__f-in' });
      urlIn.value = e.url ?? '';
      urlIn.placeholder = (e.type === 'sse' ? 'https://…/sse' : 'https://…/mcp');
      headTa = row(L.manager.fHeaders).createEl('textarea', { cls: 'sb-manager__f-in sb-manager__f-wide' });
      headTa.value = Object.entries(e.headers ?? {})
        .map(([k, v]) => `${k}: ${v}`)
        .join('\n');
      headTa.rows = 2;
    }
    let oauthIn: HTMLInputElement | null = null;
    if ((e.type ?? 'stdio') !== 'stdio') {
      oauthIn = row(L.manager.fOauth).createEl('input', { type: 'checkbox' });
      oauthIn.checked = e.oauth === true;
    }
    const onIn = row(L.manager.fEnabled).createEl('input', { type: 'checkbox' });
    onIn.checked = e.enabled !== false;

    const btns = form.createDiv({ cls: 'sb-manager__fbtns' });
    const save = btns.createEl('button', { text: L.manager.save, cls: 'sb-manager__card-btn' });
    save.addEventListener('click', async () => {
      const type = (typeSel.value || 'stdio') as RawMcpServer['type'];
      const item: RawMcpServer = { name: nameIn.value.trim(), type, enabled: onIn.checked };
      if (type === 'stdio') {
        item.command = (cmdIn?.value ?? '').trim();
        item.args = (argsTa?.value ?? '')
          .split('\n')
          .map((x) => x.trim())
          .filter(Boolean);
        const env: Record<string, string> = {};
        for (const line of (envTa?.value ?? '').split('\n')) {
          const i = line.indexOf('=');
          if (i > 0) env[line.slice(0, i).trim()] = line.slice(i + 1).trim();
        }
        if (Object.keys(env).length > 0) item.env = env;
      } else {
        item.url = (urlIn?.value ?? '').trim();
        const headers: Record<string, string> = {};
        for (const line of (headTa?.value ?? '').split('\n')) {
          const i = line.indexOf(':');
          if (i > 0) headers[line.slice(0, i).trim()] = line.slice(i + 1).trim();
        }
        if (Object.keys(headers).length > 0) item.headers = headers;
        if (oauthIn && oauthIn.checked) item.oauth = true;
      }
      if (!item.name || (type === 'stdio' ? !item.command : !item.url)) {
        new Notice(L.manager.addHint);
        return;
      }
      const next = list.filter((x) => x.name !== (this.editingName || item.name));
      next.push(item);
      await this.saveMcp(next);
      this.editing = null;
      this.editingName = '';
      this.renderList();
    });
    const cancel = btns.createEl('button', { text: L.manager.cancel, cls: 'sb-manager__card-btn is-on' });
    cancel.addEventListener('click', () => {
      this.editing = null;
      this.editingName = '';
      this.renderList();
    });
  }

  private async saveMcp(list: RawMcpServer[]): Promise<void> {
    this.plugin.settings.mcpServersJson = JSON.stringify(list);
    await this.plugin.saveSettings();
    new Notice(L.manager.saved);
  }
}
