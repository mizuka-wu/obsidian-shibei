// ui/sidebar/view.ts —— 右侧栏视图（规范 §2.2 ui/sidebar）。只订阅 core 事件、不介入流程（§3.3）
// C-017 交互重做（参考 assistant-ui 的线程交互模式）：
// · 气泡渲染 Markdown；hover 动作条：用户=复制/重填，回答=复制/重新生成（仅末条）
// · 自动检索来源变可点 chips → NotePeekModal 速览+追问
// · 生成中输入框锁定、停止键只在生成中出现
import { App, ItemView, MarkdownRenderer, Modal, Notice, WorkspaceLeaf, setIcon } from 'obsidian';
import { AgentPanel } from '../agent-panel';
import { AgentSessionsStore } from '../../adapters/agent-sessions-store';
import { SystemClock, UuidIdGen } from '../../adapters/clock';
import { VaultSnapshotStore } from '../../adapters/snapshot-store';
import type { AgentService } from '../../core/service';
import type { RunEvent } from '../../core/ports/events';
import type { RunRequest, RunResult, WritebackPlan } from '../../core/ports/index';
import type { ContextSelector } from '../../core/context/assembler';
import { VIEW_TYPE_AI_SIDEBAR } from '../../shared/constants';
import type { QuoteRef } from '../../shared/types';
import { L } from '../../shared/locale';
import { NotePeekModal } from '../peek-modal';
import { matchSlash, slashQuery, slashToken, skillSlashItems, isSpaceChar, type SlashItem } from '../../core/slash';
import type { SkillSummary } from '../../core/skills/types';

/** 默认主会话 id（C-019 起只是会话列表里的普通一员） */
const MAIN_SESSION = 'main';

/** 工具活动行的参数摘要：取 JSON 参数里第一个标量（如 path/query） */
function summarizeArgs(args?: string): string {
  if (!args) return '';
  try {
    const o = JSON.parse(args) as Record<string, unknown>;
    for (const v of Object.values(o)) {
      if (typeof v === 'string' && v) return v.length > 40 ? v.slice(0, 40) + '…' : v;
      if (typeof v === 'number') return String(v);
    }
    return '';
  } catch {
    return '';
  }
}

/** main 注入的持久化通道：会话变化即时落盘 + 记住当前会话 */
export interface SessionHost {
  schedulePersist(): void;
  rememberActive(id: string): void;
  /** 上次使用（settings.lastSessionId） */
  activeId(): string;
  /** 会话数据灌回完成（首开重绘必须等它，防抢跑空历史） */
  ready(): Promise<void>;
}

export class SidebarView extends ItemView {
  private messagesEl!: HTMLElement;
  private stageEl!: HTMLElement;
  private inputEl!: HTMLDivElement; // C-038：contenteditable（原子引用胶囊）
  private rewriteToggle!: HTMLInputElement;
  private sendBtn!: HTMLButtonElement;
  private stickBottom = true; // C-029：贴底跟随（离开底部就不打扰）
  private scrollPill!: HTMLElement;
  private planCardEl!: HTMLElement;
  private unlisten: (() => void) | null = null;
  private controller: AbortController | null = null;
  private mdHost: HTMLElement | null = null; // 当前流式回答的渲染容器
  private toolLineEl: HTMLElement | null = null; // 当前轮最后一条工具活动行（start 建行，done/error 回填）
  private lastTurnEl: HTMLElement | null = null; // 当前/最近一个回答轮
  private lastRequest: RunRequest | null = null;
  private lastUserInput = '';
  private skillSelect!: HTMLSelectElement;
  /** C-050：技能索引缓存（/ 菜单与发送解析用） */
  private skillCache: SkillSummary[] = [];
  /** 技能索引是否就绪（冷启动几秒内 / 菜单显示「加载中」） */
  private skillCacheReady = false;
  private sessBtn!: HTMLButtonElement;
  private activeSession = MAIN_SESSION;
  /** C-055：常驻 agent 面板（双 Tab 的「Agent」面，首次切换时懒建） */
  private agentPanel: AgentPanel | null = null;
  /** main 的 rewrite-selection 命令置位，打开视图时消费 */
  pendingRewrite = false;
  /** 浮动菜单预填（视图未开时排队） */
  private pendingPrefill: { text: string; rewrite: boolean; sourcePath?: string; ref?: QuoteRef } | null = null;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly service: AgentService,
    private readonly host: SessionHost,
  ) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE_AI_SIDEBAR;
  }
  getDisplayText(): string {
    return L.sidebar.displayName;
  }
  getIcon(): string {
    return 'message-square';
  }

  async onOpen(): Promise<void> {
    const root = this.containerEl.children[1] as HTMLElement;
    root.empty();
    root.addClass('sb-root');

    // C-055：双 Tab（聊天 | Agent）——模式条常驻，切「Agent」懒建常驻 agent 面板
    const modeBar = root.createDiv({ cls: 'sb-mode-bar' });
    const chatTab = modeBar.createEl('button', { text: L.agent.tabChat, cls: 'sb-mode-btn is-active' });
    const agentTab = modeBar.createEl('button', { text: L.agent.tabAgent, cls: 'sb-mode-btn' });
    const agentHost = root.createDiv({ cls: 'sb-agent-host' });
    chatTab.addEventListener('click', () => {
      root.removeClass('is-agent-mode');
      chatTab.addClass('is-active');
      agentTab.removeClass('is-active');
    });
    agentTab.addEventListener('click', () => {
      root.addClass('is-agent-mode');
      agentTab.addClass('is-active');
      chatTab.removeClass('is-active');
      if (!this.agentPanel) {
        this.agentPanel = new AgentPanel(this.app, agentHost, {
          component: this,
          vaultBasePath: (this.app.vault.adapter as unknown as { getBasePath(): string }).getBasePath(),
          snapshot: new VaultSnapshotStore(this.app.vault.adapter, this.app.vault, SystemClock, UuidIdGen),
          store: new AgentSessionsStore(this.app.vault),
        });
        this.agentPanel.mount();
      }
    });

    // 会话条（C-019/C-029）：点当前会话名开列表弹层（assistant-ui ThreadList 的 Obsidian 化）
    const sessBar = root.createDiv({ cls: 'sb-sess-bar' });
    this.sessBtn = sessBar.createEl('button', { cls: 'sb-sess-btn sb-sess-current' });
    this.sessBtn.title = L.session.bar;
    this.sessBtn.addEventListener('click', () => this.openSessionList());
    const newBtn = sessBar.createEl('button', { text: '＋', cls: 'sb-sess-btn' });
    newBtn.title = L.session.new;
    newBtn.addEventListener('click', () => this.newSession());
    const gearBtn = sessBar.createEl('button', { cls: 'sb-sess-btn sb-gear' });
    setIcon(gearBtn, 'settings');
    gearBtn.title = L.settings.openSettings;
    gearBtn.addEventListener('click', () => {
      const s = (this.app as unknown as { setting: { open(): void; openTabById(id: string): void } }).setting;
      s.open();
      s.openTabById('shibei');
    });

    this.messagesEl = root.createDiv({ cls: 'sb-messages' });
    this.renderEmpty();
    this.stageEl = root.createDiv({ cls: 'sb-stage' });
    this.planCardEl = root.createDiv({ cls: 'sb-plan-card' });
    this.planCardEl.hide();

    // C-029：assistant-ui 式 Composer——工具条在上，卡片化输入区，圆钮启停一体
    const toolbar = root.createDiv({ cls: 'sb-toolbar' });
    const label = toolbar.createEl('label', { cls: 'sb-toggle' });
    this.rewriteToggle = label.createEl('input', { type: 'checkbox' });
    label.appendText(' ' + L.sidebar.rewriteMode);
    label.title = L.sidebar.rewriteModeHint;
    // Skill 显式选择（C-005 深化）：默认自动匹配，可点名某个 Skill
    this.skillSelect = toolbar.createEl('select', { cls: 'sb-skill-select' });
    this.skillSelect.addClass('dropdown');
    void this.populateSkillOptions();

    const composer = root.createDiv({ cls: 'sb-composer' });
    this.inputEl = composer.createDiv({ cls: 'sb-input' });
    this.inputEl.setAttribute('contenteditable', 'true');
    this.inputEl.setAttribute('data-placeholder', L.sidebar.inputPlaceholder);
    // 粘贴只收纯文本（富文本会把 chip 结构带乱）
    this.inputEl.addEventListener('paste', (e) => {
      e.preventDefault();
      const ptext = e.clipboardData?.getData('text/plain') ?? '';
      const sel = activeDocument.getSelection();
      if (sel && sel.rangeCount > 0) {
        const r = sel.getRangeAt(0);
        r.deleteContents();
        const tn = activeDocument.createTextNode(ptext);
        r.insertNode(tn);
        r.setStartAfter(tn);
        r.collapse(true);
        sel.removeAllRanges();
        sel.addRange(r);
      }
    });
    this.inputEl.addEventListener('input', () => {
      this.snapMentionAfterCaret(); // C-040：打完 @路径+空格 → 自动成颗（不许一个个字抠）
      this.autosize();
      this.updateSuggest();
    });
    this.inputEl.addEventListener('keydown', (e) => {
      if (e.isComposing || e.key === 'Process') return; // 输入法组字中不触发（Process=现代 229）
      if (this.slashEl && this.slashItems.length > 0) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          this.moveSlash(1);
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          this.moveSlash(-1);
          return;
        }
        if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
          e.preventDefault();
          this.pickSlash(this.slashIdx);
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          this.closeSlash();
          return;
        }
      }
      if (this.suggestEl && this.suggestItems.length > 0) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          this.moveSuggest(1);
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          this.moveSuggest(-1);
          return;
        }
        if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
          e.preventDefault();
          this.pickSuggest(this.suggestIdx);
          return;
        }
        if (e.key === 'Escape') {
          this.closeSuggest();
          return;
        }
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        void this.send();
      }
    });
    this.inputEl.addEventListener('blur', () => this.closeSlash()); // 焦点丢失即收起 / 菜单
    this.sendBtn = composer.createEl('button', { cls: 'sb-send' });
    setIcon(this.sendBtn, 'arrow-up');
    this.sendBtn.addEventListener('click', () => {
      if (this.controller) this.controller.abort();
      else void this.send();
    });

    // 贴底跟随 + 回到底部 pill（assistant-ui scroll-to-bottom 交互）
    this.scrollPill = root.createDiv({ cls: 'sb-scroll-pill', text: '↓' });
    this.scrollPill.title = L.sidebar.scrollBottom;
    this.scrollPill.hide();
    this.scrollPill.addEventListener('click', () => {
      this.stickBottom = true;
      this.scrollPill.hide();
      this.messagesEl.scrollTo({ top: this.messagesEl.scrollHeight });
    });
    this.messagesEl.addEventListener('scroll', () => {
      const el = this.messagesEl;
      const near = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      this.stickBottom = near;
      if (near) this.scrollPill.hide();
      else this.scrollPill.show();
    });

    this.unlisten = this.service.onEvent((e) => this.onRunEvent(e));

    // 视图重建后回放会话历史气泡（会话记忆本就在 core，C-002；C-019 多会话）
    // 热重载/重启后本视图可能在插件就绪前打开：等灌回完成再重绘，防抢跑
    this.activeSession = this.hostRestoreSession();
    this.populateSessions();
    this.redraw();
    await this.host.ready();
    if (this.activeSession === MAIN_SESSION) this.activeSession = this.hostRestoreSession();
    this.populateSessions();
    this.redraw();

    if (this.pendingRewrite) {
      this.rewriteToggle.checked = true;
      this.pendingRewrite = false;
      this.inputEl.focus();
    }
    if (this.pendingPrefill) {
      this.applyPrefill(this.pendingPrefill);
      this.pendingPrefill = null;
    }
  }

  async onClose(): Promise<void> {
    this.agentPanel?.dispose();
    this.agentPanel = null;
    // 视图关闭 = 用户离开：取消进行中请求，真取消到底层（A8）
    this.controller?.abort();
    this.unlisten?.();
    this.unlisten = null;
    this.containerEl.empty();
  }

  // ===== 多会话（C-019）=====

  private hostRestoreSession(): string {
    return this.host.activeId() || MAIN_SESSION; // 不在列表由 populateSessions 回落
  }

  private populateSessions(): void {
    const list = this.service.listSessions();
    if (!list.some((s) => s.id === this.activeSession)) this.activeSession = list[0]?.id ?? MAIN_SESSION;
    const cur = list.find((s) => s.id === this.activeSession);
    this.sessBtn.setText(cur ? cur.title : this.activeSession);
  }

  /** 重绘当前会话气泡（切换/重建共用） */
  private redraw(): void {
    this.messagesEl.empty();
    this.lastTurnEl = null;
    this.mdHost = null;
    this.lastRequest = null;
    this.lastUserInput = '';
    const history = this.service.history(this.activeSession);
    if (history.length === 0) {
      this.renderEmpty();
      return;
    }
    for (const m of history) {
      if (m.role === 'user') {
        this.lastUserInput = m.content;
        this.renderUserBubble(m.content);
      } else {
        this.beginTurn();
        if (this.mdHost) void this.renderMarkdown(m.content, this.mdHost);
      }
    }
    this.refreshRegenAffordance();
    this.messagesEl.scrollTo({ top: this.messagesEl.scrollHeight });
  }

  private switchSession(id: string): void {
    if (id === this.activeSession) return;
    this.controller?.abort();
    this.activeSession = id;
    this.host.rememberActive(id);
    this.planCardEl.hide();
    this.stageEl.setText('');
    this.redraw();
  }

  private newSession(): void {
    this.controller?.abort();
    const id = this.service.newSession();
    this.activeSession = id;
    this.host.rememberActive(id);
    this.host.schedulePersist();
    this.populateSessions();
    this.redraw();
    this.inputEl.focus();
    new Notice(L.session.created);
  }

  private openSessionList(): void {
    new SessionListModal(this.app, this.service.listSessions(), this.activeSession, {
      onSwitch: (id) => this.switchSession(id),
      onCreate: () => this.newSession(),
      onRemove: (id) => {
        if (this.controller && id === this.activeSession) return; // 跑着的会话不许删
        const list = this.service.listSessions();
        const cur = list.find((s) => s.id === id);
        new ConfirmModal(this.app, L.session.delConfirm(cur?.title ?? id), () => {
          this.service.deleteSession(id);
          if (this.activeSession === id) {
            this.activeSession = this.service.listSessions()[0]?.id ?? MAIN_SESSION;
            this.host.rememberActive(this.activeSession);
            this.redraw();
          }
          this.host.schedulePersist();
          this.populateSessions();
          new Notice(L.session.deleted);
        }).open();
      },
    }).open();
  }

  /** 技能下拉：默认自动匹配 + 索引里的全部 Skill（本地读，onOpen 即可填） */
  private async populateSkillOptions(): Promise<void> {
    const sel = this.skillSelect;
    const prev = sel.value;
    sel.empty();
    sel.createEl('option', { value: '', text: L.sidebar.skillAuto });
    try {
      const skills = await this.service.loadSkills();
      this.skillCache = skills;
      for (const s of skills) {
        sel.createEl('option', { value: s.id, text: s.sourceType === 'bundled' ? `${s.name} ·内置` : s.name });
      }
    } catch {
      /* 索引失败只留自动匹配 */
    }
    this.skillCacheReady = true;
    // C-050：/ 菜单开着就地补渲染（从「加载中」变出技能分组）
    if (this.slashEl) {
      const q = slashQuery(this.caretBeforeText());
      if (q !== null) this.updateSlash(q);
    }
    sel.value = prev;
    if (!sel.value) sel.value = '';
  }

  /** 供 main 调：进入原地改写模式（视图已开则直接勾选，未开则 onOpen 时消费） */
  enterRewriteMode(): void {
    if (this.rewriteToggle) {
      this.rewriteToggle.checked = true;
      this.inputEl.focus();
    } else {
      this.pendingRewrite = true;
    }
  }

  /** C-038：序列化输入框——胶囊还原为 @path / 引用原文，文本原样，<br>→换行 */
  private serializeComposer(): string {
    const out: string[] = [];
    const walk = (n: Node): void => {
      if (n.nodeType === Node.TEXT_NODE) {
        out.push(n.nodeValue ?? '');
        return;
      }
      if (n.nodeType !== Node.ELEMENT_NODE) return;
      const el = n as HTMLElement;
      if (el.tagName === 'BR') {
        out.push('\n');
        return;
      }
      if (el.classList.contains('sb-cchip')) {
        const t = el.getAttribute('data-type');
        out.push(t === 'mention' ? `@${el.getAttribute('data-path') ?? ''}` : el.getAttribute('data-text') ?? '');
        return;
      }
      for (const c of Array.from(el.childNodes)) walk(c);
    };
    for (const c of Array.from(this.inputEl.childNodes)) walk(c);
    return out.join('');
  }

  private setInputText(text: string): void {
    this.inputEl.empty();
    if (text) this.inputEl.appendText(text);
  }

  /** 在光标处插原子胶囊（contenteditable=false：退格整体删，不许一个字抠） */
  private insertChipEl(chip: HTMLElement): void {
    chip.setAttribute('contenteditable', 'false');
    this.inputEl.focus();
    const sel = window.getSelection();
    const space = activeDocument.createTextNode(' ');
    if (sel && sel.rangeCount > 0 && this.inputEl.contains(sel.anchorNode)) {
      const range = sel.getRangeAt(0);
      range.deleteContents();
      range.insertNode(space);
      range.insertNode(chip);
      range.setStartAfter(space);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
    } else {
      this.inputEl.appendChild(chip);
      this.inputEl.appendChild(space);
    }
    this.autosize();
  }

  private makeMentionChip(path: string): HTMLElement {
    const chip = createSpan({ cls: 'sb-cchip', text: '@' + (path.split('/').pop() ?? path) });
    chip.setAttribute('contenteditable', 'false'); // 原子性出厂即带，任何入口都漏不掉
    chip.setAttribute('data-type', 'mention');
    chip.setAttribute('data-path', path);
    chip.title = path;
    return chip;
  }

  private makeQuoteChip(path: string, text: string, ref?: QuoteRef): HTMLElement {
    // C-040：标签=文件名:行:字（参考 Cursor）；无定位退回摘要式
    const label = ref
      ? `${path.split('/').pop() ?? path}:${ref.line}:${ref.ch}`
      : `「${text.slice(0, 12).replace(/\n/g, ' ')}${text.length > 12 ? '…' : ''}」`;
    const chip = createSpan({ cls: 'sb-cchip sb-cchip--quote', text: label });
    chip.setAttribute('contenteditable', 'false');
    chip.setAttribute('data-type', 'quote');
    chip.setAttribute('data-text', text);
    chip.title = `${path} 选段（${text.length} 字）\n${text.slice(0, 200)}`;
    return chip;
  }

  /** 供 main/浮动菜单调：预填提问文本（可带改写模式；带来源路径的选段转引用胶囊） */
  prefillInput(text: string, rewrite: boolean, sourcePath?: string, ref?: QuoteRef): void {
    if (this.inputEl) this.applyPrefill({ text, rewrite, sourcePath, ref });
    else this.pendingPrefill = { text, rewrite, sourcePath, ref };
  }

  private applyPrefill(p: { text: string; rewrite: boolean; sourcePath?: string; ref?: QuoteRef }): void {
    this.rewriteToggle.checked = p.rewrite;
    if (!p.rewrite && p.sourcePath) {
      this.inputEl.focus();
      this.insertChipEl(this.makeQuoteChip(p.sourcePath, p.text, p.ref));
    } else {
      this.setInputText(p.text);
      this.inputEl.focus();
    }
  }

  /** 供浮动菜单「问拾贝」调：这是提问不是改写——清改写勾选，光落到输入框 */
  focusInput(): void {
    this.rewriteToggle.checked = false;
    this.inputEl.focus();
  }

  /** 供 main 调（引用追问入口）：带着某篇笔记回到提问框 */
  focusWithNoteRef(path: string): void {
    this.inputEl.focus();
    const chip = this.makeMentionChip(path);
    this.inputEl.prepend(chip, activeDocument.createTextNode(' '));
    const sel = window.getSelection();
    if (sel) {
      const r = activeDocument.createRange();
      r.setStartAfter(chip.nextSibling ?? chip);
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
    }
    this.autosize();
  }

  /** C-029 空态：标题 + 可点建议 chips（assistant-ui welcome 的 Obsidian 化） */
  private renderEmpty(): void {
    const box = this.messagesEl.createDiv({ cls: 'sb-empty' });
    box.createDiv({ text: L.sidebar.emptyHint, cls: 'sb-empty__title' });
    const row = box.createDiv({ cls: 'sb-empty__chips' });
    for (const s of L.sidebar.suggest) {
      const b = row.createEl('button', { text: s, cls: 'sb-chip' });
      b.addEventListener('click', () => {
        this.setInputText(s);
        this.autosize();
        this.inputEl.focus();
      });
    }
  }

  private async renderMarkdown(src: string, el: HTMLElement): Promise<void> {
    el.empty();
    try {
      await MarkdownRenderer.render(this.app, src, el, '', this);
    } catch {
      el.setText(src); // 渲染失败保底原文
    }
  }

  private copyBtn(host: HTMLElement, getText: () => string): HTMLElement {
    const b = host.createEl('button', { cls: 'sb-act sb-act--icon' });
    setIcon(b, 'copy');
    b.title = L.msg.copy;
    b.addEventListener('click', () => {
      void navigator.clipboard.writeText(getText());
      new Notice(L.msg.copied);
    });
    return b;
  }

  private renderUserBubble(raw: string): void {
    this.messagesEl.querySelector('.sb-empty')?.detach();
    const bubble = this.messagesEl.createDiv({ cls: 'sb-msg sb-msg--user' });
    const body = bubble.createDiv({ cls: 'sb-md sb-user-body' });
    // C-031：@引用渲染成 tag 胶囊（纯文本路径太丑），点开速览窗；其余文本 pre-wrap
    const parts = raw.split(/((?:^|\s)@[^\s@]+)/g);
    for (const part of parts) {
      if (!part) continue;
      const m = part.match(/^(\s*)@([^\s@]+)$/);
      if (m) {
        if (m[1]) body.createSpan({ text: m[1] });
        const token = m[2];
        const isFolder = token.endsWith('/');
        const path = isFolder ? token.replace(/\/+$/, '') : token.toLowerCase().endsWith('.md') ? token : `${token}.md`;
        const chip = body.createEl('button', { text: '@' + (path.split('/').pop() ?? path), cls: 'sb-chip sb-mention' });
        chip.title = path;
        if (!isFolder) {
          chip.addEventListener('click', () => {
            new NotePeekModal(this.app, path, this, (p) => this.focusWithNoteRef(p)).open();
          });
        }
      } else {
        body.createSpan({ text: part });
      }
    }
    const acts = bubble.createDiv({ cls: 'sb-msg__acts' });
    this.copyBtn(acts, () => raw);
    const refill = acts.createEl('button', { cls: 'sb-act sb-act--icon' });
    setIcon(refill, 'pencil');
    refill.title = L.msg.refill;
    refill.addEventListener('click', () => {
      this.setInputText(raw);
      this.inputEl.focus();
    });
  }

  /**
   * 新开一个回答轮：上一条摘掉「可重生成」标记。
   * C-032：打字机光标整个删掉（用户拍板「光标也不要了」）；工具行放答案上方（先干活后说话）。
   */
  private beginTurn(): void {
    if (this.lastTurnEl) {
      this.lastTurnEl.removeClass('is-last');
      this.lastTurnEl.querySelector('.sb-act--regen')?.detach();
    }
    this.toolLineEl = null;
    this.lastTurnEl = this.messagesEl.createDiv({ cls: 'sb-turn is-last' });
    this.lastTurnEl.createDiv({ cls: 'sb-tools' }); // 工具活动行（:empty 自隐藏）
    this.mdHost = this.lastTurnEl.createDiv({ cls: 'sb-msg sb-msg--assistant' }).createDiv({ cls: 'sb-md' });
    const acts = this.lastTurnEl.createDiv({ cls: 'sb-msg__acts' });
    this.copyBtn(acts, () => this.mdHost?.textContent ?? '');
    const regen = acts.createEl('button', { cls: 'sb-act sb-act--icon sb-act--regen' });
    setIcon(regen, 'refresh-cw');
    regen.title = L.msg.regen;
    regen.addEventListener('click', () => void this.regenerate());
    this.autoScroll();
  }

  private refreshRegenAffordance(): void {
    // 重放出来的会话也能重新生成：至少要有一个用户输入可用
    if (!this.lastRequest && !this.lastUserInput) this.lastTurnEl?.querySelector('.sb-act--regen')?.detach();
  }

  /** 重新生成（assistant-ui 式）：core 会话回退一轮 → 重发上一次请求 */
  private async regenerate(): Promise<void> {
    if (this.controller || !this.lastTurnEl) return;
    const req: RunRequest | null =
      this.lastRequest ??
      (this.lastUserInput
        ? { sessionId: this.activeSession, input: this.lastUserInput, context: { currentNote: true }, mode: 'chat' }
        : null);
    if (!req) return;
    this.planCardEl.hide();
    this.lastTurnEl.detach();
    this.lastTurnEl = null;
    this.service.rewindLastTurn(this.activeSession);
    this.beginTurn();
    this.setRunning(true);
    this.controller = new AbortController();
    try {
      await this.service.run(req, this.controller.signal);
    } finally {
      this.controller = null;
      this.setRunning(false);
      this.clearCaret(); // 兜底：没等到 done/error 也别留闪烁光标
      this.stageEl.setText('');
    }
  }

  /**
   * 解析输入里的 @引用：`@路径/文件` → notePaths（无 .md 自动补）；
   * `@路径/` （以 / 结尾）→ folder 范围。其余文本作为真正输入。
   */
  private parseInput(raw: string): { input: string; context: ContextSelector } {
    const context: ContextSelector = { currentNote: true, selection: this.rewriteToggle.checked };
    const notePaths: string[] = [];
    let folder: string | undefined;
    const input = raw
      .replace(/(?:^|\s)@([^\s@]+)/g, (_m, token: string) => {
        if (token.endsWith('/')) folder = token.replace(/\/+$/, '');
        else notePaths.push(token.toLowerCase().endsWith('.md') ? token : `${token}.md`);
        return ' ';
      })
      .trim();
    if (notePaths.length > 0) context.notePaths = notePaths;
    if (folder) context.folder = folder;
    return { input, context };
  }

  private async send(): Promise<void> {
    if (this.controller) return; // 一次只跑一个请求
    const raw = this.serializeComposer().trim();
    if (!raw) return;
    this.closeSlash();
    if (!this.skillCacheReady) await this.populateSkillOptions(); // C-050：索引未就绪先等一手，防 /技能名 被当普通文本
    // C-050：行首 /命令=拦截执行不进模型；/技能=显式命中随消息走；未知=/ 开头的普通文本照发
    const hit = matchSlash(raw, [...this.skillItems(), ...this.commandItems()]);
    if (hit?.item.kind === 'command') {
      const ok = (this.app as unknown as { commands: { executeCommandById(id: string): boolean } }).commands.executeCommandById(hit.item.id);
      new Notice(ok ? L.slash.ranCommand(hit.item.name) : L.slash.commandFail(hit.item.name));
      this.setInputText(hit.rest); // 命令后的剩余文本留在输入框，不吞
      this.autosize();
      this.inputEl.focus();
      return;
    }
    const skillHit = hit && hit.item.kind === 'skill' ? hit : null;
    const body = skillHit ? skillHit.rest : raw;
    const { input, context } = this.parseInput(body);
    if (!input) {
      new Notice(skillHit ? L.slash.needQuestion : L.sidebar.emptyHint);
      return;
    }
    if (this.rewriteToggle.checked && context.selection === false) context.selection = true;

    const request: RunRequest = {
      sessionId: this.activeSession,
      input,
      context,
      skillId: skillHit ? skillHit.item.id : this.skillSelect?.value || undefined,
      mode: this.rewriteToggle.checked ? 'rewrite-selection' : 'chat',
    };
    this.lastRequest = request;
    this.lastUserInput = input;
    this.setInputText('');
    this.autosize();
    this.stickBottom = true;
    this.renderUserBubble(raw);
    this.beginTurn();
    this.planCardEl.hide();
    this.setRunning(true);

    this.controller = new AbortController();
    try {
      await this.service.run(request, this.controller.signal); // 结果经事件流出
    } finally {
      this.controller = null;
      this.setRunning(false);
      this.clearCaret(); // 兜底：没等到 done/error 也别留闪烁光标
      this.stageEl.setText('');
    }
  }

  private setRunning(running: boolean): void {
    this.inputEl.setAttribute('contenteditable', running ? 'false' : 'true');
    setIcon(this.sendBtn, running ? 'square' : 'arrow-up');
    this.sendBtn.toggleClass('is-running', running);
    (this.containerEl.children[1] as HTMLElement).toggleClass('sb-running', running);
    if (!running) this.autosize();
  }

  /** C-032：@ 补全——默认最近访问，继续敲字全库过滤；↑↓ 选择 Enter/Tab 采纳 */
  private suggestEl: HTMLElement | null = null;
  private suggestItems: string[] = [];
  private suggestIdx = 0;

  /** C-040：光标前刚打完的 @路径（后跟空白且文件存在）→ 原子胶囊，参考 Cursor 的 @file tag */
  private snapMentionAfterCaret(): void {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || !this.inputEl.contains(sel.anchorNode)) return;
    const node = sel.anchorNode;
    if (!node || node.nodeType !== Node.TEXT_NODE) return;
    const text = node.nodeValue ?? '';
    const pos = sel.anchorOffset;
    const before = text.slice(0, pos);
    const m = before.match(/(^|\s)@([^\s@]+)\s$/);
    if (!m) return;
    const token = m[2];
    // 解析成真实文件：原样 / 补 .md / 文件名唯一匹配
    const cand = [token, `${token}.md`];
    let path: string | null = null;
    for (const c of cand) {
      if (this.app.vault.getAbstractFileByPath(c)) {
        path = c;
        break;
      }
    }
    if (!path) {
      const hits = this.app.vault.getMarkdownFiles().filter((f) => f.basename === token || f.name === token);
      if (hits.length === 1) path = hits[0].path;
    }
    if (!path) return;
    const tokenStart = pos - token.length - 2; // '@' 起点（回溯 token+尾空格+@）
    const t = node as Text;
    const tail = t.splitText(tokenStart); // tail = '@xxx '
    tail.deleteData(0, token.length + 2); // 删掉 '@xxx '（含前导 @ 与尾空格）
    const chip = this.makeMentionChip(path);
    t.parentNode?.insertBefore(chip, tail);
    t.parentNode?.insertBefore(activeDocument.createTextNode(' '), tail);
    const r = activeDocument.createRange();
    r.setStart(tail, 0);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
    this.autosize();
  }

  /** 光标前的纯文本（跨文本节点拼接） */
  private caretBeforeText(): string {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || !this.inputEl.contains(sel.anchorNode)) return this.serializeComposer();
    const r = activeDocument.createRange();
    r.selectNodeContents(this.inputEl);
    r.setEnd(sel.anchorNode!, sel.anchorOffset);
    return r.toString();
  }

  private currentAtQuery(): { start: number; query: string } | null {
    const before = this.caretBeforeText();
    const m = before.match(/(^|\s)@([^\s@]*)$/);
    if (!m) return null;
    return { start: before.length - m[2].length - 1, query: m[2] };
  }

  private updateSuggest(): void {
    // C-050：行首「/」唤出技能与命令菜单（与 @ 菜单互斥；文本中间的 / 不触发）
    const slashQ = slashQuery(this.caretBeforeText());
    if (slashQ !== null) {
      this.closeSuggest();
      this.updateSlash(slashQ);
      return;
    }
    this.closeSlash();
    const at = this.currentAtQuery();
    if (!at) {
      this.closeSuggest();
      return;
    }
    const q = at.query.toLowerCase();
    const recents = this.app.workspace.getLastOpenFiles();
    const hits = q ? this.app.vault.getMarkdownFiles().map((f) => f.path).filter((p) => p.toLowerCase().includes(q)) : recents;
    const merged: string[] = [];
    for (const p of [...recents.filter((x) => x.toLowerCase().includes(q)), ...hits]) {
      if (!merged.includes(p)) merged.push(p);
    }
    this.suggestItems = merged.slice(0, 8);
    if (this.suggestItems.length === 0) {
      this.closeSuggest();
      return;
    }
    this.suggestIdx = 0;
    this.renderSuggest();
  }

  private renderSuggest(): void {
    if (!this.suggestEl) {
      this.suggestEl = this.inputEl.parentElement!.createDiv({ cls: 'sb-suggest' });
    }
    this.suggestEl.empty();
    this.suggestItems.forEach((p, i) => {
      const row = this.suggestEl!.createDiv({ cls: 'sb-suggest__row' + (i === this.suggestIdx ? ' is-active' : '') });
      row.createSpan({ text: p.split('/').pop() ?? p, cls: 'sb-suggest__name' });
      const dir = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
      if (dir) row.createSpan({ text: dir, cls: 'sb-suggest__dir' });
      row.addEventListener('mousedown', (e) => e.preventDefault());
      row.addEventListener('click', () => this.pickSuggest(i));
    });
  }

  private moveSuggest(delta: number): void {
    if (this.suggestItems.length === 0) return;
    this.suggestIdx = (this.suggestIdx + delta + this.suggestItems.length) % this.suggestItems.length;
    this.renderSuggest();
  }

  private pickSuggest(i: number): void {
    const p = this.suggestItems[i];
    const at = p ? this.currentAtQuery() : null;
    if (!p || !at) return;
    // 光标前 @token 的绝对文本位 → DOM 位，整段（含 @）替换成原子胶囊
    const locate = (abs: number): { node: Node; offset: number } => {
      let count = 0;
      const walker = activeDocument.createTreeWalker(this.inputEl, NodeFilter.SHOW_TEXT);
      let n: Node | null;
      while ((n = walker.nextNode())) {
        const len = (n.nodeValue ?? '').length;
        if (count + len >= abs) return { node: n, offset: abs - count };
        count += len;
      }
      return { node: this.inputEl, offset: this.inputEl.childNodes.length };
    };
    const sel = window.getSelection();
    const endR = sel && sel.rangeCount > 0 ? sel.getRangeAt(0).cloneRange() : null;
    const s = locate(at.start);
    const del = activeDocument.createRange();
    del.setStart(s.node, s.offset);
    if (endR) del.setEnd(endR.endContainer, endR.endOffset);
    else del.setEnd(s.node, s.offset);
    del.deleteContents();
    if (sel) {
      del.collapse(true);
      sel.removeAllRanges();
      sel.addRange(del);
    }
    this.insertChipEl(this.makeMentionChip(p));
    this.closeSuggest();
    this.inputEl.focus();
  }

  private closeSuggest(): void {
    this.suggestEl?.remove();
    this.suggestEl = null;
    this.suggestItems = [];
  }

  // ── C-050：行首「/」技能与命令菜单（行为对齐 Claude Code：选中回填 /token，发送时生效）──
  private slashEl: HTMLElement | null = null;
  private slashItems: SlashItem[] = [];
  private slashIdx = 0;

  private commandItems(): SlashItem[] {
    return (this.app as unknown as { commands: { listCommands(): { id: string; name: string }[] } })
      .commands.listCommands()
      .filter((c) => c.id.startsWith('shibei:'))
      .map((c) => {
        // Obsidian 给插件命令名自动加「Shibei: 」前缀，菜单里洗掉（首个 ': ' 之前的部分）
        const name = c.name.includes(': ') ? c.name.slice(c.name.indexOf(': ') + 2) : c.name;
        return { kind: 'command' as const, id: c.id, name, desc: '', token: slashToken(name, c.id) };
      });
  }

  private skillItems(): SlashItem[] {
    return skillSlashItems(this.skillCache);
  }

  private updateSlash(q: string): void {
    const ql = q.toLowerCase();
    const hit = (it: SlashItem): boolean =>
      !ql || it.name.toLowerCase().includes(ql) || it.token.toLowerCase().includes(ql) || it.desc.toLowerCase().includes(ql);
    const rank = (it: SlashItem): number => (ql && it.name.toLowerCase().startsWith(ql) ? 0 : 1);
    const skills = this.skillItems()
      .filter(hit)
      .sort((a, b) => rank(a) - rank(b))
      .slice(0, 5);
    const cmds = this.commandItems()
      .filter(hit)
      .sort((a, b) => rank(a) - rank(b))
      .slice(0, 5);
    this.slashItems = [...skills, ...cmds];
    this.slashIdx = 0;
    this.renderSlash();
  }

  private renderSlash(): void {
    if (!this.slashEl) {
      this.slashEl = this.inputEl.parentElement!.createDiv({ cls: 'sb-suggest sb-slash' });
      this.slashEl.addEventListener('mousedown', (e) => e.preventDefault()); // 点菜单不丢光标
    }
    const el = this.slashEl;
    el.empty();
    if (!this.skillCacheReady) {
      el.createDiv({ cls: 'sb-slash__empty', text: L.slash.loading });
    }
    if (this.slashItems.length === 0) {
      if (this.skillCacheReady) el.createDiv({ cls: 'sb-slash__empty', text: L.slash.noMatch });
      return;
    }
    for (const kind of ['skill', 'command'] as const) {
      const rows = this.slashItems.filter((it) => it.kind === kind);
      if (rows.length === 0) continue;
      el.createDiv({ cls: 'sb-slash__group', text: kind === 'skill' ? L.slash.groupSkill : L.slash.groupCommand });
      for (const it of rows) {
        const idx = this.slashItems.indexOf(it);
        const row = el.createDiv({ cls: 'sb-suggest__row' + (idx === this.slashIdx ? ' is-active' : '') });
        row.createSpan({ text: it.name, cls: 'sb-suggest__name' });
        if (it.desc) row.createSpan({ text: it.desc, cls: 'sb-suggest__dir' });
        if (it.token !== it.name) row.createSpan({ text: it.token, cls: 'sb-slash__tok' });
        row.addEventListener('click', () => this.pickSlash(idx));
      }
    }
  }

  private moveSlash(delta: number): void {
    if (this.slashItems.length === 0) return;
    this.slashIdx = (this.slashIdx + delta + this.slashItems.length) % this.slashItems.length;
    this.renderSlash();
    this.slashEl?.querySelector('.is-active')?.scrollIntoView({ block: 'nearest' });
  }

  /** 选中回填 /token 文本（Claude Code 式：Enter 发送时才生效，删文本即反悔） */
  private pickSlash(i: number): void {
    const it = this.slashItems[i];
    if (!it) return;
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && sel.anchorNode && this.inputEl.contains(sel.anchorNode)) {
      let endNode: Node = sel.anchorNode;
      let endOffset = sel.anchorOffset;
      if (endNode.nodeType === Node.TEXT_NODE) {
        const t = endNode.nodeValue ?? '';
        while (endOffset < t.length && !isSpaceChar(t[endOffset])) endOffset++; // 吞掉同节点内 token 续字（零正则）
      }
      const start = this.locateText(0);
      const del = activeDocument.createRange();
      del.setStart(start.node, start.offset);
      del.setEnd(endNode, endOffset);
      del.deleteContents();
      const tn = activeDocument.createTextNode('/' + it.token + ' ');
      del.insertNode(tn);
      del.setStartAfter(tn);
      del.collapse(true);
      sel.removeAllRanges();
      sel.addRange(del);
    } else {
      this.setInputText('/' + it.token + ' ');
    }
    this.closeSlash();
    this.inputEl.focus();
    this.autosize();
  }

  /** 纯文本绝对位置 → DOM 位（文本节点计数，与 Range.toString() 同口径） */
  private locateText(abs: number): { node: Node; offset: number } {
    let count = 0;
    const walker = activeDocument.createTreeWalker(this.inputEl, NodeFilter.SHOW_TEXT);
    let n: Node | null;
    while ((n = walker.nextNode())) {
      const len = (n.nodeValue ?? '').length;
      if (count + len >= abs) return { node: n, offset: abs - count };
      count += len;
    }
    return { node: this.inputEl, offset: this.inputEl.childNodes.length };
  }

  private closeSlash(): void {
    this.slashEl?.remove();
    this.slashEl = null;
    this.slashItems = [];
  }

  /** Composer 自动增高（上限 180px，还原 assistant-ui 输入区手感） */
  private autosize(): void {
    // 静态样式住 CSS 类（lint: no-static-styles-assignment），量高后动态定高
    this.inputEl.addClass('sb-input--measuring');
    const target = Math.max(56, Math.min(this.inputEl.scrollHeight, 180));
    this.inputEl.removeClass('sb-input--measuring');
    this.inputEl.setCssProps({ height: target + 'px' });
  }

  /** 贴底才自动滚；用户往上翻就绝不打扰 */
  private autoScroll(): void {
    if (this.stickBottom) this.messagesEl.scrollTo({ top: this.messagesEl.scrollHeight });
  }

  private onRunEvent(e: RunEvent): void {
    // C-051：非本视图发起的运行（定时触发器等）不走流式渲染，完成/出错时整段重绘历史
    if (!this.controller) {
      if (e.type === 'done' || e.type === 'error') this.redraw();
      return;
    }
    switch (e.type) {
      case 'stage':
        this.stageEl.setText(L.sidebar.stage[e.stage]);
        break;
      case 'token':
        if (this.mdHost) {
          this.mdHost.appendText(e.text); // 流式期纯文本追加，省每 token 重渲
          this.autoScroll();
        }
        break;
      case 'tool':
        if (e.status === 'start') this.stageEl.setText(`🔌 ${L.sidebar.toolCalling} ${e.tool}…`);
        else if (e.status === 'done') this.stageEl.setText(`✓ ${e.tool}${e.detail ? '：' + e.detail : ''}`);
        else this.stageEl.setText(`✗ ${e.tool}${e.detail ? '：' + e.detail : ''}`);
        this.renderToolLine(e);
        break;
      case 'done':
        this.finishAssistant(e.result);
        break;
      case 'error':
        this.showError(e.error.message, e.error.retriable);
        break;
    }
  }

  private finishAssistant(result: RunResult): void {
    const turn = this.lastTurnEl;
    const host = this.mdHost;
    if (result.finish === 'cancelled') {
      this.stageEl.setText(L.sidebar.cancelled);
    } else if (result.finish === 'error' && result.error) {
      this.showError(result.error.message, result.error.retriable);
      return;
    }
    if (turn && host) {
      this.clearCaret();
      if (result.replyText) void this.renderMarkdown(result.replyText, host);
      if (result.autoContext?.length) this.renderCtxChips(turn, result.autoContext.map((h) => h.path));
      if (result.usage?.promptTokens !== undefined && result.usage.completionTokens !== undefined) {
        turn.createDiv({
          text: L.sidebar.tokenUsage(result.usage.promptTokens, result.usage.completionTokens),
          cls: 'sb-usage',
        });
      }
    }
    this.mdHost = null;
    if (result.plan) this.showPlan(result.plan);
    this.messagesEl.scrollTo({ top: this.messagesEl.scrollHeight });
  }

  /** 自动检索来源 → 可点 chips（点开速览窗，可就地追问，C-017） */
  private renderCtxChips(turn: HTMLElement, paths: string[]): void {
    const row = turn.createDiv({ cls: 'sb-ctx' });
    row.createSpan({ text: `${L.msg.autoCtx} ${paths.length}：`, cls: 'sb-ctx__label' });
    for (const p of paths) {
      const chip = row.createEl('button', { text: p.split('/').pop()?.replace(/\.md$/, '') ?? p, cls: 'sb-chip' });
      chip.title = p;
      chip.addEventListener('click', () => {
        new NotePeekModal(this.app, p, this, (path) => this.focusWithNoteRef(path)).open();
      });
    }
  }

  /**
   * C-026/C-034 工具输出（Codex + assistant-ui 式）：
   * 收起 = 一行低调工作行（mono 工具名 + 参数摘要 + 状态）；
   * 点开 = assistant-ui 式结果块（参数 JSON + 结果全文，灰底等宽）。
   */
  private renderToolLine(e: Extract<RunEvent, { type: 'tool' }>): void {
    const host = this.lastTurnEl?.querySelector('.sb-tools');
    if (!host) return;
    const icon = e.status === 'start' ? '…' : e.status === 'done' ? '✓' : '✗';
    const short = e.tool.includes('__') ? e.tool.slice(e.tool.indexOf('__') + 2) : e.tool;
    const argStr = summarizeArgs(e.args);
    if (e.status === 'start' || !this.toolLineEl || this.toolLineEl.parentElement !== host) {
      const line = host.createDiv({ cls: 'sb-tool-line' + (e.status === 'start' ? ' is-running' : '') });
      this.toolLineEl = line;
      const head = line.createDiv({ cls: 'sb-tool-line__head' });
      head.createSpan({ text: '▸', cls: 'sb-tool-line__chev' }); // 折叠箭头（引用式展开收起）
      head.createSpan({ text: icon, cls: 'sb-tool-line__icon' });
      head.createSpan({ text: short, cls: 'sb-tool-line__name' });
      if (argStr) head.createSpan({ text: argStr, cls: 'sb-tool-line__arg' });
      const body = line.createDiv({ cls: 'sb-tool-line__body' });
      if (e.args) body.createDiv({ text: `${L.tool.argsLabel} ${e.args}`, cls: 'sb-tool-line__code' });
      line.addEventListener('click', () => line.toggleClass('is-open', !line.hasClass('is-open')));
    } else {
      this.toolLineEl.removeClass('is-running');
      const ic = this.toolLineEl.querySelector('.sb-tool-line__icon');
      if (ic) ic.textContent = icon;
    }
    if (e.status !== 'start') {
      const body = this.toolLineEl.querySelector('.sb-tool-line__body');
      if (body && e.detail) body.createDiv({ text: `${L.tool.resultLabel} ${e.detail.slice(0, 2000)}`, cls: 'sb-tool-line__code' });
    }
  }

  /** 打字机光标只属于流式中：任何落定路径（完成/出错/兜底）都摘掉 */
  private clearCaret(): void {
    this.lastTurnEl?.querySelector('.sb-caret')?.removeClass('sb-caret');
  }

  private showError(message: string, retriable: boolean): void {
    this.clearCaret();
    this.mdHost = null;
    const box = this.messagesEl.createDiv({ cls: 'sb-msg sb-msg--error' });
    box.createSpan({ text: `${L.sidebar.errorPrefix}：${message}` });
    if (retriable && (this.lastRequest || this.lastUserInput)) {
      const retry = box.createEl('button', { text: L.sidebar.retry, cls: 'sb-retry' });
      retry.addEventListener('click', () => {
        box.detach();
        void this.regenerate();
      });
    }
    this.autoScroll();
  }

  /** 写回计划卡片：执行前用户看得见（规范 §6 核心思路） */
  private showPlan(plan: WritebackPlan): void {
    this.planCardEl.empty();
    this.planCardEl.show();
    this.planCardEl.createDiv({ text: L.sidebar.planTitle, cls: 'sb-plan-title' });
    const lines = plan.operations
      .map((op) => {
        const anchor = op.kind === 'replace-anchor' && op.anchor ? `，锚「${op.anchor.slice(0, 24)}${op.anchor.length > 24 ? '…' : ''}」` : '';
        return `${op.kind} → ${op.notePath}${op.locationHint ? `（${op.locationHint}）` : ''}${anchor}`;
      })
      .join('\n');
    this.planCardEl.createEl('pre', { text: (plan.summary ? plan.summary + '\n' : '') + lines, cls: 'sb-plan-ops' });
    const row = this.planCardEl.createDiv({ cls: 'sb-plan-buttons' });
    const applyBtn = row.createEl('button', { text: L.sidebar.planApply, cls: 'mod-cta' });
    applyBtn.addEventListener('click', () => { void (async () => {
      applyBtn.disabled = true;
      try {
        const res = await this.service.apply(plan);
        if (res.partialFailure) new Notice(L.error.partialWriteback);
        else new Notice(L.sidebar.planApplied);
        this.planCardEl.hide();
      } catch (e) {
        new Notice(e instanceof Error ? e.message : String(e));
        applyBtn.disabled = false;
      }
    })(); });
    const ignoreBtn = row.createEl('button', { text: L.sidebar.planIgnore });
    ignoreBtn.addEventListener('click', () => this.planCardEl.hide());
  }
}

/** 轻量确认弹窗（Obsidian 风格，替代原生 confirm） */
class ConfirmModal extends Modal {
  constructor(app: App, private readonly msg: string, private readonly onConfirm: () => void) {
    super(app);
  }
  onOpen(): void {
    const { contentEl } = this;
    contentEl.createEl('p', { text: this.msg });
    const row = contentEl.createDiv({ cls: 'sb-confirm__row' });
    row.createEl('button', { text: L.rollback.cancel }).addEventListener('click', () => this.close());
    row.createEl('button', { text: L.session.delYes, cls: 'mod-cta' }).addEventListener('click', () => {
      this.close();
      this.onConfirm();
    });
  }
  onClose(): void {
    this.contentEl.empty();
  }
}

/** C-029：会话列表弹层（assistant-ui ThreadList 的 Obsidian 化）：切换/删除/新建 */
class SessionListModal extends Modal {
  constructor(
    app: App,
    private readonly rows: Array<{ id: string; title: string; updatedAt: number }>,
    private readonly activeId: string,
    private readonly cb: { onSwitch: (id: string) => void; onCreate: () => void; onRemove: (id: string) => void },
  ) {
    super(app);
  }
  onOpen(): void {
    this.contentEl.createDiv({ text: L.session.bar, cls: 'sb-sess-modal__title' });
    const list = this.contentEl.createDiv({ cls: 'sb-sess-modal__list' });
    for (const s of this.rows) {
      const row = list.createDiv({ cls: 'sb-sess-modal__row' + (s.id === this.activeId ? ' is-active' : '') });
      const pick = row.createEl('button', { cls: 'sb-sess-modal__pick' });
      pick.createDiv({ text: s.title, cls: 'sb-sess-modal__name' });
      pick.createDiv({ text: new Date(s.updatedAt).toLocaleString(), cls: 'sb-sess-modal__date' });
      pick.addEventListener('click', () => {
        this.close();
        this.cb.onSwitch(s.id);
      });
      const del = row.createEl('button', { text: '✕', cls: 'sb-sess-modal__del' });
      del.title = L.session.del;
      del.addEventListener('click', () => {
        this.close();
        this.cb.onRemove(s.id);
      });
    }
    const foot = this.contentEl.createDiv({ cls: 'sb-sess-modal__foot' });
    foot.createEl('button', { text: L.session.new, cls: 'mod-cta' }).addEventListener('click', () => {
      this.close();
      this.cb.onCreate();
    });
  }
  onClose(): void {
    this.contentEl.empty();
  }
}
