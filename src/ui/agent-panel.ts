// ui/agent-panel —— C-055 常驻 agent 面板（侧栏双 Tab 的「Agent」面）
// 形态：会话条（新会话/会话列表/停止）+ 消息流（工具活动行在上，答案在下）+ composer。
// 审批走 Modal（omp rpc-ui 把工具审批投递成 extension_ui_request(select, approval:true)）；
// 写回安全：write/edit 工具执行前先存快照（snapshot-store），可回滚。
import { MarkdownRenderer, Modal, type App, type Component } from 'obsidian';

import { OmpRpcBackend, type OmpEvent, type OmpUiRequest } from '../adapters/agent-backends/omp-rpc';
import type { AgentSessionMeta, AgentSessionsStore } from '../adapters/agent-sessions-store';
import { L } from '../shared/locale';

export interface AgentPanelDeps {
  component: Component;
  vaultBasePath: string;
  snapshot: { save(notePath: string, content: string): Promise<{ id: string }> };
  store: AgentSessionsStore;
}

type PanelState = 'idle' | 'starting' | 'running' | 'approval' | 'error';

export class AgentPanel {
  private backend: OmpRpcBackend | null = null;
  private meta: AgentSessionMeta | null = null;
  private state: PanelState = 'idle';
  private messagesEl!: HTMLElement;
  private statusEl!: HTMLElement;
  private inputEl!: HTMLTextAreaElement;
  private sendBtn!: HTMLButtonElement;
  private stopBtn!: HTMLButtonElement;
  private streamEl: HTMLElement | null = null;
  private toolRows = new Map<string, HTMLElement>();
  private modal: ApprovalModal | null = null;
  private disposed = false;

  constructor(
    private readonly app: App,
    private readonly hostEl: HTMLElement,
    private readonly deps: AgentPanelDeps,
  ) {}

  mount(): void {
    this.hostEl.empty();
    this.hostEl.addClass('sba-host');

    const bar = this.hostEl.createDiv({ cls: 'sba-bar' });
    this.statusEl = bar.createDiv({ cls: 'sba-status', text: L.agent.statusIdle });
    const newBtn = bar.createEl('button', { text: L.agent.newSession, cls: 'sba-bar-btn' });
    newBtn.addEventListener('click', () => void this.newSession());
    const listBtn = bar.createEl('button', { text: L.agent.sessionList, cls: 'sba-bar-btn' });
    listBtn.addEventListener('click', () => void this.openSessionList());
    this.stopBtn = bar.createEl('button', { text: L.agent.stop, cls: 'sba-bar-btn' });
    this.stopBtn.hide();
    this.stopBtn.addEventListener('click', () => this.stop());

    this.messagesEl = this.hostEl.createDiv({ cls: 'sba-messages' });
    this.messagesEl.createDiv({ cls: 'sba-empty', text: L.agent.noSession });

    const composer = this.hostEl.createDiv({ cls: 'sba-composer' });
    this.inputEl = composer.createEl('textarea', {
      cls: 'sba-input',
      attr: { placeholder: L.agent.inputPlaceholder, rows: '3' },
    });
    this.inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        void this.send();
      }
    });
    this.sendBtn = composer.createEl('button', { text: L.agent.send, cls: 'sba-send-btn mod-cta' });
    this.sendBtn.addEventListener('click', () => void this.send());

    void this.openLatestSession();
  }

  dispose(): void {
    this.disposed = true;
    this.modal?.close();
    this.modal = null;
    void this.backend?.dispose();
    this.backend = null;
  }

  // ─────────────────────────── 会话生命周期 ───────────────────────────

  private async openLatestSession(): Promise<void> {
    const all = await this.deps.store.load();
    if (all.length > 0) await this.openSession(all[0]);
  }

  private async newSession(): Promise<void> {
    await this.teardownBackend();
    this.meta = null;
    this.messagesEl.empty();
    this.messagesEl.createDiv({ cls: 'sba-empty', text: L.agent.noSession });
    this.setState('idle');
  }

  private async openSession(meta: AgentSessionMeta): Promise<void> {
    await this.teardownBackend();
    this.meta = meta;
    this.messagesEl.empty();
    this.setState('starting');
    try {
      await this.ensureBackend();
      await this.replayHistory();
      this.setState('idle');
    } catch (err) {
      this.addNotice(L.agent.startFailed + this.errText(err));
      this.setState('error');
    }
  }

  private async openSessionList(): Promise<void> {
    new AgentSessionListModal(this.app, await this.deps.store.load(), (m) => void this.openSession(m)).open();
  }

  private async ensureBackend(): Promise<OmpRpcBackend> {
    if (this.backend?.isRunning()) return this.backend;
    const now = Date.now();
    if (!this.meta) {
      this.meta = {
        id: `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        ompSessionId: crypto.randomUUID().toLowerCase(),
        name: `${L.agent.sessionPrefix}${new Date(now).toLocaleString()}`,
        cwd: this.deps.vaultBasePath,
        createdAt: now,
        lastActiveAt: now,
      };
      await this.deps.store.upsert(this.meta);
    }
    const backend = new OmpRpcBackend({
      sessionId: this.meta.ompSessionId,
      cwd: this.meta.cwd,
      onEvent: (e) => this.onEvent(e),
    });
    await backend.start();
    this.backend = backend;
    return backend;
  }

  private async teardownBackend(): Promise<void> {
    const b = this.backend;
    this.backend = null;
    if (b) await b.dispose();
  }

  /** 续接重放：把 omp 会话里的历史消息灌回面板（只取文本，工具历史不重放） */
  private async replayHistory(): Promise<void> {
    if (!this.backend) return;
    try {
      const data = await this.backend.request({ type: 'get_messages' });
      const messages = (data.messages ?? (data as unknown as { entries?: unknown[] }).entries ?? []) as Array<{
        role?: string;
        content?: Array<{ type?: string; text?: string }>;
      }>;
      this.messagesEl.empty();
      let any = false;
      for (const m of messages) {
        const text = (m.content ?? [])
          .filter((c) => c.type === 'text')
          .map((c) => c.text ?? '')
          .join('\n')
          .trim();
        if (!text) continue;
        if (m.role === 'user') {
          this.renderUser(text);
          any = true;
        } else if (m.role === 'assistant') {
          const el = this.messagesEl.createDiv({ cls: 'sba-turn' });
          const body = el.createDiv({ cls: 'sba-md' });
          void this.renderMd(body, text);
          any = true;
        }
      }
      if (!any) this.messagesEl.createDiv({ cls: 'sba-empty', text: L.agent.noSession });
    } catch {
      // 历史重放失败不影响续接（上下文在 omp 侧，照常可聊）
    }
  }

  // ─────────────────────────── 发送与事件 ───────────────────────────

  private async send(): Promise<void> {
    const text = this.inputEl.value.trim();
    if (!text) return;
    if (this.state === 'starting' || this.state === 'running' || this.state === 'approval') return;
    this.inputEl.value = '';
    this.renderUser(text);
    this.setState('starting');
    try {
      const backend = await this.ensureBackend();
      backend.prompt(text);
      this.setState('running');
    } catch (err) {
      this.addNotice(L.agent.startFailed + this.errText(err));
      this.setState('error');
    }
  }

  private stop(): void {
    this.backend?.abort();
  }

  private onEvent(e: OmpEvent): void {
    if (this.disposed) return;
    switch (e.t) {
      case 'ready':
        break;
      case 'text_delta':
        this.appendStream(e.delta);
        break;
      case 'thinking_delta':
        break; // 思考流暂不进面板（对话区保持干净）
      case 'tool_call':
      case 'tool_start': {
        const row = this.ensureToolRow(e.callId, e.name, e.args);
        if (e.t === 'tool_start') {
          row.addClass('is-running');
          void this.snapshotFor(e.name, e.args);
        }
        break;
      }
      case 'tool_end': {
        const row = this.toolRows.get(e.callId);
        if (row) {
          row.removeClass('is-running');
          row.addClass(e.ok ? 'is-done' : 'is-err');
          const st = row.querySelector('.sba-tool__state');
          if (st) st.setText(e.ok ? L.agent.toolDone : L.agent.toolFailed);
          if (e.summary) row.setAttribute('title', e.summary);
        }
        break;
      }
      case 'message_end':
        if (e.role === 'assistant') this.finishStream(e.text);
        else if (e.role === 'toolResult' && e.text) {
          const last = Array.from(this.toolRows.values()).pop();
          if (last && !last.getAttribute('title')) last.setAttribute('title', e.text);
        }
        break;
      case 'prompt_result': {
        if (e.status === 'error') this.addNotice(L.agent.runFailed + (e.error ?? ''));
        this.setState('idle');
        break;
      }
      case 'ui_request':
        this.onUiRequest(e.req);
        break;
      case 'ui_cancel':
        this.modal?.cancelByTarget(e.targetId ?? '');
        break;
      case 'notice':
        if (e.message) this.addNotice(e.message);
        break;
      case 'exit':
        this.backend = null;
        if (this.state === 'running' || this.state === 'starting' || this.state === 'approval') {
          this.setState('idle');
          this.addNotice(L.agent.processExited);
        }
        break;
    }
  }

  private onUiRequest(req: OmpUiRequest): void {
    if (req.method === 'notify' || req.method === 'setStatus' || req.method === 'setWidget' || req.method === 'setTitle' || req.method === 'set_editor_text' || req.method === 'open_url') {
      if (req.method === 'notify' && req.message) this.addNotice(req.message);
      return; // 展示类帧不需要回执
    }
    if (req.method === 'cancel') {
      this.modal?.cancelByTarget(req.targetId ?? '');
      return;
    }
    if (this.state === 'running' || this.state === 'starting') this.setState('approval');
    // Modal 跟 activeDocument 走：先聚焦面板自家窗口，防审批弹窗开进游离弹出窗
    this.hostEl.ownerDocument.defaultView?.focus?.();
    const modal = new ApprovalModal(this.app, req, (payload) => {
      this.modal = null;
      this.backend?.answerUi(req.id, payload);
      if (this.state === 'approval') this.setState('running');
    });
    this.modal = modal;
    modal.open();
  }

  // ─────────────────────────── 渲染 ───────────────────────────

  private renderUser(text: string): void {
    this.clearEmpty();
    const bubble = this.messagesEl.createDiv({ cls: 'sba-msg sba-msg--user' });
    bubble.createDiv({ cls: 'sba-md' }).setText(text);
    this.scrollDown();
  }

  private appendStream(delta: string): void {
    this.clearEmpty();
    if (!this.streamEl) {
      const turn = this.messagesEl.createDiv({ cls: 'sba-turn' });
      this.streamEl = turn.createDiv({ cls: 'sba-md is-streaming' });
    }
    this.streamEl.setText((this.streamEl.textContent ?? '') + delta);
    this.scrollDown();
  }

  private finishStream(finalText: string): void {
    const el = this.streamEl;
    this.streamEl = null;
    if (!el) return;
    el.removeClass('is-streaming');
    el.setText('');
    void this.renderMd(el, finalText || '');
    this.scrollDown();
  }

  private ensureToolRow(callId: string, name: string, args: Record<string, unknown>): HTMLElement {
    let row = this.toolRows.get(callId);
    if (row) return row;
    this.clearEmpty();
    const turn = this.messagesEl.lastElementChild?.hasClass('sba-turn')
      ? (this.messagesEl.lastElementChild as HTMLElement)
      : this.messagesEl.createDiv({ cls: 'sba-turn' });
    row = turn.createDiv({ cls: 'sba-tool' });
    row.createDiv({ cls: 'sba-tool__name', text: name });
    row.createDiv({ cls: 'sba-tool__args', text: this.argsPreview(args) });
    row.createDiv({ cls: 'sba-tool__state', text: L.agent.toolRunning });
    this.toolRows.set(callId, row);
    this.scrollDown();
    return row;
  }

  private addNotice(text: string): void {
    this.clearEmpty();
    this.messagesEl.createDiv({ cls: 'sba-notice', text });
    this.scrollDown();
  }

  private clearEmpty(): void {
    this.messagesEl.querySelector('.sba-empty')?.remove();
  }

  private scrollDown(): void {
    this.hostEl.scrollTop = this.hostEl.scrollHeight;
    this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
  }

  private setState(s: PanelState): void {
    this.state = s;
    const label = s === 'running' ? L.agent.statusRunning : s === 'approval' ? L.agent.statusApproval : s === 'starting' ? L.agent.statusStarting : s === 'error' ? L.agent.statusError : L.agent.statusIdle;
    this.statusEl.setText(label);
    this.statusEl.toggleClass('is-running', s === 'running' || s === 'starting');
    this.statusEl.toggleClass('is-approval', s === 'approval');
    this.stopBtn.style.display = s === 'running' || s === 'starting' ? '' : 'none';
  }

  private argsPreview(args: Record<string, unknown>): string {
    try {
      return JSON.stringify(args).slice(0, 120);
    } catch {
      return '';
    }
  }

  private errText(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
  }

  private async renderMd(el: HTMLElement, src: string): Promise<void> {
    try {
      await MarkdownRenderer.render(this.app, src, el, '', this.deps.component);
    } catch {
      el.setText(src);
    }
  }

  /** write/edit 工具执行前快照目标文件（vault 内才存）——回滚材料 */
  private async snapshotFor(toolName: string, args: Record<string, unknown>): Promise<void> {
    if (toolName !== 'write' && toolName !== 'edit') return;
    const path = typeof args.path === 'string' ? args.path : typeof args.file_path === 'string' ? args.file_path : '';
    if (!path) return;
    const base = this.deps.vaultBasePath.replace(/\/+$/, '');
    // 相对路径=相对 agent cwd（vault 根）；绝对路径必须落在 vault 内
    let notePath: string;
    if (path.startsWith(base + '/')) notePath = path.slice(base.length + 1);
    else if (!path.startsWith('/')) notePath = path;
    else return; // vault 外的写入不归拾贝快照管
    try {
      const content = await this.app.vault.adapter.read(notePath);
      await this.deps.snapshot.save(notePath, content);
    } catch {
      // 文件不存在（新建）或读失败：无可快照内容，跳过
    }
  }
}

// ─────────────────────────── 审批/对话框 Modal ───────────────────────────

class ApprovalModal extends Modal {
  private answered = false;

  constructor(
    app: App,
    private readonly req: OmpUiRequest,
    private readonly onAnswer: (payload: Record<string, unknown>) => void,
  ) {
    super(app);
  }

  onOpen(): void {
    const el = this.contentEl;
    el.createEl('h3', { cls: 'sba-approve-title', text: this.req.title || (this.req.approval ? L.agent.approvalTitle : L.agent.dialogTitle) });
    if (this.req.message) el.createEl('p', { cls: 'sba-approve-msg', text: this.req.message });

    const method = this.req.method;
    if (method === 'select') {
      const opts = this.req.options ?? [];
      opts.forEach((opt, i) => {
        const b = el.createEl('button', { cls: 'sba-approve-btn' + (i === 0 && this.req.approval ? ' mod-cta' : ''), text: opt });
        const desc = this.req.optionDetails?.[i]?.description;
        if (desc) b.createDiv({ cls: 'sba-approve-desc', text: desc });
        b.addEventListener('click', () => this.answer({ value: opt }));
      });
    } else if (method === 'confirm') {
      const row = el.createDiv({ cls: 'sba-approve-row' });
      const ok = row.createEl('button', { text: L.agent.confirm, cls: 'mod-cta' });
      ok.addEventListener('click', () => this.answer({ confirmed: true }));
      const no = row.createEl('button', { text: L.agent.cancel });
      no.addEventListener('click', () => this.answer({ confirmed: false }));
    } else if (method === 'input') {
      const input = el.createEl('input', { type: 'text', cls: 'sba-approve-input' });
      const row = el.createDiv({ cls: 'sba-approve-row' });
      const ok = row.createEl('button', { text: L.agent.confirm, cls: 'mod-cta' });
      ok.addEventListener('click', () => this.answer({ value: input.value }));
      const no = row.createEl('button', { text: L.agent.cancel });
      no.addEventListener('click', () => this.answer({ cancelled: true }));
    } else if (method === 'editor') {
      const ta = el.createEl('textarea', { cls: 'sba-approve-input', attr: { rows: '6' } });
      const row = el.createDiv({ cls: 'sba-approve-row' });
      const ok = row.createEl('button', { text: L.agent.confirm, cls: 'mod-cta' });
      ok.addEventListener('click', () => this.answer({ value: ta.value }));
      const no = row.createEl('button', { text: L.agent.cancel });
      no.addEventListener('click', () => this.answer({ cancelled: true }));
    } else if (method === 'ask') {
      const picks = new Map<string, Set<string>>();
      for (const q of this.req.questions ?? []) {
        el.createDiv({ cls: 'sba-approve-q', text: q.question });
        const picked = new Set<string>();
        for (const opt of q.options) {
          const label = el.createEl('label', { cls: 'sba-approve-opt' });
          const box = label.createEl('input', { type: q.multi ? 'checkbox' : 'radio', attr: { name: `sba-q-${q.id}` } });
          label.appendText(' ' + opt.label);
          if (q.recommended === q.options.indexOf(opt)) box.checked = true;
          box.addEventListener('change', () => {
            if (!q.multi) picked.clear();
            if (box.checked) picked.add(opt.label);
            else picked.delete(opt.label);
          });
          if (box.checked) picked.add(opt.label);
        }
        picks.set(q.id, picked);
      }
      const row = el.createDiv({ cls: 'sba-approve-row' });
      const ok = row.createEl('button', { text: L.agent.confirm, cls: 'mod-cta' });
      ok.addEventListener('click', () => {
        const out = Array.from(picks.entries()).map(([id, set]) => ({ id, selectedOptions: Array.from(set) }));
        this.answer({ answers: out });
      });
      const no = row.createEl('button', { text: L.agent.cancel });
      no.addEventListener('click', () => this.answer({ cancelled: true }));
    } else {
      // form 等宿主没有渲染器的对话框：协议要求作答——答 cancelled（文档：host without a form renderer must cancel）
      el.createDiv({ cls: 'sba-notice', text: L.agent.formUnsupported });
      this.answer({ cancelled: true });
    }
  }

  /** omp 侧撤回（cancel 帧 targetId 命中）：关掉不算答复 */
  cancelByTarget(targetId: string): void {
    if (targetId && this.req.id !== targetId) return;
    this.answered = true;
    this.close();
  }

  answer(payload: Record<string, unknown>): void {
    if (this.answered) return;
    this.answered = true;
    this.onAnswer(payload);
    this.close();
  }

  onClose(): void {
    this.contentEl.empty();
    if (!this.answered) this.answer({ cancelled: true }); // 兜底必答，防 agent 永久阻塞
  }
}

// ─────────────────────────── 会话列表 Modal ───────────────────────────

class AgentSessionListModal extends Modal {
  constructor(
    app: App,
    private readonly sessions: AgentSessionMeta[],
    private readonly onPick: (m: AgentSessionMeta) => void,
  ) {
    super(app);
  }

  onOpen(): void {
    const el = this.contentEl;
    el.createEl('h3', { text: L.agent.sessionList });
    if (this.sessions.length === 0) {
      el.createDiv({ cls: 'sba-notice', text: L.agent.noSession });
      return;
    }
    for (const s of this.sessions) {
      const row = el.createDiv({ cls: 'sba-sess-row' });
      row.createDiv({ cls: 'sba-sess-name', text: s.name });
      row.createDiv({ cls: 'sba-sess-date', text: new Date(s.lastActiveAt).toLocaleString() });
      const btn = row.createEl('button', { text: L.agent.continueSession, cls: 'mod-cta' });
      btn.addEventListener('click', () => {
        this.close();
        this.onPick(s);
      });
    }
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
