// ui/sidebar/view.ts —— 右侧栏视图（规范 §2.2 ui/sidebar）。只订阅 core 事件、不介入流程（§3.3）
import { ItemView, Notice, WorkspaceLeaf } from 'obsidian';
import type { AgentService } from '../../core/service';
import type { RunEvent } from '../../core/ports/events';
import type { RunRequest, RunResult, WritebackPlan } from '../../core/ports/index';
import type { ContextSelector } from '../../core/context/assembler';
import { VIEW_TYPE_AI_SIDEBAR } from '../../shared/constants';
import { L } from '../../shared/locale';

/** 本插件只有一个主会话；清空按钮重开 */
const MAIN_SESSION = 'main';

export class SidebarView extends ItemView {
  private messagesEl!: HTMLElement;
  private stageEl!: HTMLElement;
  private inputEl!: HTMLTextAreaElement;
  private rewriteToggle!: HTMLInputElement;
  private sendBtn!: HTMLButtonElement;
  private planCardEl!: HTMLElement;
  private unlisten: (() => void) | null = null;
  private controller: AbortController | null = null;
  private streamEl: HTMLElement | null = null;
  private lastRequest: RunRequest | null = null;
  private skillSelect!: HTMLSelectElement;
  /** main 的 rewrite-selection 命令置位，打开视图时消费 */
  pendingRewrite = false;

  constructor(leaf: WorkspaceLeaf, private readonly service: AgentService) {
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

    this.messagesEl = root.createDiv({ cls: 'sb-messages' });
    this.messagesEl.createDiv({ text: L.sidebar.emptyHint, cls: 'sb-empty' });
    this.stageEl = root.createDiv({ cls: 'sb-stage' });
    this.planCardEl = root.createDiv({ cls: 'sb-plan-card' });
    this.planCardEl.hide();

    const inputRow = root.createDiv({ cls: 'sb-input-row' });
    this.inputEl = inputRow.createEl('textarea', { cls: 'sb-input' });
    this.inputEl.placeholder = L.sidebar.inputPlaceholder;
    this.inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        void this.send();
      }
    });

    const btnRow = root.createDiv({ cls: 'sb-btn-row' });
    const label = btnRow.createEl('label', { cls: 'sb-toggle' });
    this.rewriteToggle = label.createEl('input', { type: 'checkbox' });
    label.appendText(' ' + L.sidebar.rewriteMode);
    label.title = L.sidebar.rewriteModeHint;
    // Skill 显式选择（C-005 深化）：默认自动匹配，可点名某个 Skill
    this.skillSelect = btnRow.createEl('select', { cls: 'sb-skill-select' });
    this.skillSelect.addClass('dropdown');
    void this.populateSkillOptions();
    btnRow.createDiv({ cls: 'sb-btn-spacer' });
    this.sendBtn = btnRow.createEl('button', { text: L.sidebar.send, cls: 'mod-cta' });
    this.sendBtn.addEventListener('click', () => void this.send());
    const stopBtn = btnRow.createEl('button', { text: L.sidebar.stop });
    stopBtn.addEventListener('click', () => this.controller?.abort());

    this.unlisten = this.service.onEvent((e) => this.onRunEvent(e));

    // 视图重建后回放会话历史气泡（会话记忆本就在 core，C-002）
    const history = this.service.history(MAIN_SESSION);
    if (history.length > 0) {
      this.messagesEl.querySelector('.sb-empty')?.detach();
      for (const m of history) {
        this.messagesEl.createDiv({
          text: m.content,
          cls: m.role === 'user' ? 'sb-msg sb-msg--user' : 'sb-msg sb-msg--assistant',
        });
      }
      this.messagesEl.scrollTo({ top: this.messagesEl.scrollHeight });
    }

    if (this.pendingRewrite) {
      this.rewriteToggle.checked = true;
      this.pendingRewrite = false;
      this.inputEl.focus();
    }
  }

  async onClose(): Promise<void> {
    // 视图关闭 = 用户离开：取消进行中请求，真取消到底层（A8）
    this.controller?.abort();
    this.unlisten?.();
    this.unlisten = null;
    this.containerEl.empty();
  }

  /** 技能下拉：默认自动匹配 + 索引里的全部 Skill（本地读，onOpen 即可填） */
  private async populateSkillOptions(): Promise<void> {
    const sel = this.skillSelect;
    const prev = sel.value;
    sel.empty();
    sel.createEl('option', { value: '', text: L.sidebar.skillAuto });
    try {
      for (const s of await this.service.loadSkills()) {
        sel.createEl('option', { value: s.id, text: s.sourceType === 'bundled' ? `${s.name} ·内置` : s.name });
      }
    } catch {
      /* 索引失败只留自动匹配 */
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

  private renderUserMessage(text: string): void {
    this.messagesEl.querySelector('.sb-empty')?.detach();
    this.messagesEl.createDiv({ text, cls: 'sb-msg sb-msg--user' });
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
    const raw = this.inputEl.value.trim();
    if (!raw) return;
    const { input, context } = this.parseInput(raw);
    if (!input) {
      new Notice(L.sidebar.emptyHint);
      return;
    }
    if (this.rewriteToggle.checked && context.selection === false) context.selection = true;

    const request: RunRequest = {
      sessionId: MAIN_SESSION,
      input,
      context,
      skillId: this.skillSelect?.value || undefined,
      mode: this.rewriteToggle.checked ? 'rewrite-selection' : 'chat',
    };
    this.lastRequest = request;
    this.inputEl.value = '';
    this.renderUserMessage(raw);
    this.streamEl = this.messagesEl.createDiv({ cls: 'sb-msg sb-msg--assistant' });
    this.planCardEl.hide();
    this.setRunning(true);

    this.controller = new AbortController();
    try {
      await this.service.run(request, this.controller.signal); // 结果经事件流出
    } finally {
      this.controller = null;
      this.setRunning(false);
      this.stageEl.setText('');
    }
  }

  private setRunning(running: boolean): void {
    this.sendBtn.disabled = running;
    this.inputEl.disabled = running;
  }

  private onRunEvent(e: RunEvent): void {
    switch (e.type) {
      case 'stage':
        this.stageEl.setText(L.sidebar.stage[e.stage]);
        break;
      case 'token':
        if (this.streamEl) {
          this.streamEl.appendText(e.text);
          this.messagesEl.scrollTo({ top: this.messagesEl.scrollHeight });
        }
        break;
      case 'tool':
        if (e.status === 'start') this.stageEl.setText(`🔌 ${L.sidebar.toolCalling} ${e.tool}…`);
        else if (e.status === 'done') this.stageEl.setText(`✓ ${e.tool}${e.detail ? '：' + e.detail : ''}`);
        else this.stageEl.setText(`✗ ${e.tool}${e.detail ? '：' + e.detail : ''}`);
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
    if (result.finish === 'cancelled') {
      this.stageEl.setText(L.sidebar.cancelled);
      if (this.streamEl && result.replyText) this.messagesEl.appendChild(this.streamEl);
    } else if (result.finish === 'error' && result.error) {
      this.showError(result.error.message, result.error.retriable);
    } else if (this.streamEl) {
      // 最终文本以 result 为准（可能剥掉了 writeback 计划块）
      this.streamEl.setText(result.replyText);
      if (result.autoContext?.length) {
        this.messagesEl.createDiv({
          text: L.context.injectedLine(result.autoContext.map((h) => h.path)),
          cls: 'sb-usage',
        });
      }
      if (result.usage?.promptTokens !== undefined && result.usage.completionTokens !== undefined) {
        this.messagesEl.createDiv({
          text: L.sidebar.tokenUsage(result.usage.promptTokens, result.usage.completionTokens),
          cls: 'sb-usage',
        });
      }
    }
    this.streamEl = null;
    if (result.plan) this.showPlan(result.plan);
    this.messagesEl.scrollTo({ top: this.messagesEl.scrollHeight });
  }

  private showError(message: string, retriable: boolean): void {
    this.streamEl?.detach();
    this.streamEl = null;
    const box = this.messagesEl.createDiv({ cls: 'sb-msg sb-msg--error' });
    box.createSpan({ text: `${L.sidebar.errorPrefix}：${message}` });
    if (retriable && this.lastRequest) {
      const retry = box.createEl('button', { text: L.sidebar.retry, cls: 'sb-retry' });
      retry.addEventListener('click', () => {
        box.detach();
        void this.sendRequestAgain();
      });
    }
    this.messagesEl.scrollTo({ top: this.messagesEl.scrollHeight });
  }

  private async sendRequestAgain(): Promise<void> {
    const req = this.lastRequest;
    if (!req || this.controller) return;
    this.streamEl = this.messagesEl.createDiv({ cls: 'sb-msg sb-msg--assistant' });
    this.setRunning(true);
    this.controller = new AbortController();
    try {
      await this.service.run(req, this.controller.signal);
    } finally {
      this.controller = null;
      this.setRunning(false);
      this.stageEl.setText('');
    }
  }

  /** 写回计划卡片：执行前用户看得见（规范 §6 核心思路） */
  private showPlan(plan: WritebackPlan): void {
    this.planCardEl.empty();
    this.planCardEl.show();
    this.planCardEl.createDiv({ text: L.sidebar.planTitle, cls: 'sb-plan-title' });
    const lines = plan.operations
      .map((op) => `${op.kind} → ${op.notePath}${op.locationHint ? `（${op.locationHint}）` : ''}`)
      .join('\n');
    this.planCardEl.createEl('pre', { text: (plan.summary ? plan.summary + '\n' : '') + lines, cls: 'sb-plan-ops' });
    const row = this.planCardEl.createDiv({ cls: 'sb-plan-buttons' });
    const applyBtn = row.createEl('button', { text: L.sidebar.planApply, cls: 'mod-cta' });
    applyBtn.addEventListener('click', async () => {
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
    });
    const ignoreBtn = row.createEl('button', { text: L.sidebar.planIgnore });
    ignoreBtn.addEventListener('click', () => this.planCardEl.hide());
  }
}
