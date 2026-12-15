// core/service —— 核心门面（规范 §3.1）：core 对外只暴露这一个对象，UI 只跟它打交道
import type {
  CoreService,
  RunRequest,
  RunResult,
  ApplyPlanResult,
  RollbackPreview,
  RollbackBlocksPreview,
  RollbackResult,
} from './ports/index';
import type { RunEventListener, RunEvent } from './ports/events';
import type { WritebackPlan } from './ports/writeback';
import type { ChatMessage } from './ports/model';
import type { SkillSummary } from './skills/types';
import { AppError } from './ports/errors';
import type { CoreDeps } from './deps';
import { executeRun, semanticIndexFor } from './pipeline/run';
import { validatePlan } from './patch/validate';
import { lineDiff, diffHunks, reconstructPicked, textHash } from './versioning/diff';
import { SNAPSHOT_KEEP } from '../shared/constants';
import { L } from '../shared/locale';
import { BUILTIN_TEMPLATES, findTemplate } from './structured/templates';
import { proposeEntry, uniquePath, parseEntryMarkdown, renderEntryMarkdown } from './structured/create';
import type { EntryProposal } from './structured/create';
import { queryEntries } from './structured/fieldindex';
import type { EntryQuery } from './structured/fieldindex';

export class AgentService implements CoreService {
  private readonly listeners = new Set<RunEventListener>();
  private readonly inFlight = new Map<string, AbortController>();
  /** planId -> 命中的 Skill id：apply 时复查操作范围 */
  private readonly planSkill = new Map<string, string>();
  private disposed = false;

  constructor(private readonly deps: CoreDeps) {}

  // ===== 结构化条目（C-008）=====

  listTemplates() {
    return BUILTIN_TEMPLATES.map((t) => ({ id: t.id, name: t.name, subfolder: t.subfolder, fields: t.fields }));
  }

  async proposeEntry(templateId: string, sourceText: string, signal?: AbortSignal): Promise<EntryProposal> {
    return proposeEntry(this.deps, templateId, sourceText, this.deps.settings().entryRoot, signal);
  }

  /** UI 编辑过的 Markdown：重解析 → 重算唯一路径 → 走 create-note 写回落盘（与写回同一门禁链路） */
  async applyEntry(templateId: string, markdown: string, signal?: AbortSignal): Promise<ApplyPlanResult> {
    const tpl = findTemplate(templateId);
    if (!tpl) throw new AppError('config', L.structured.unknownTemplate(templateId), { retriable: false });
    const parsed = parseEntryMarkdown(tpl, markdown);
    const content = renderEntryMarkdown(tpl, parsed.fields, parsed.sections);
    const dir = `${(this.deps.settings().entryRoot ?? '条目').replace(/\/+$/, '')}/${tpl.subfolder}`;
    const path = await uniquePath(this.deps, dir, parsed.fields.title?.[0] ?? '未命名条目', signal);
    const plan: WritebackPlan = {
      planId: this.deps.ids.newId(),
      summary: `创建${tpl.name}条目：${path}`,
      operations: [{ opId: this.deps.ids.newId(), kind: 'create-note', notePath: path, locationHint: dir, content }],
    };
    return this.apply(plan, signal);
  }

  async queryEntries(q: EntryQuery, signal?: AbortSignal) {
    return queryEntries(this.deps, q, signal);
  }

  /** 语义检索直查（C-009）：确保索引后返回 BM25 候选（不经模型重排，调试与验收用） */
  async searchNotes(query: string, limit = 10, signal?: AbortSignal) {
    const idx = semanticIndexFor(this.deps);
    await idx.ensure(this.deps.reader, signal);
    return idx.search(query, limit);
  }

  onEvent(cb: RunEventListener): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private emit(e: RunEvent): void {
    for (const cb of this.listeners) {
      try {
        cb(e);
      } catch {
        // 单个监听器异常不影响主流程
      }
    }
  }

  /** C-048：内联补全（Cursor Tab 式）——轻量单发续写，不走 agent 管线/不落会话 */
  async complete(before: string, after: string, signal?: AbortSignal): Promise<string> {
    const model = this.deps.resolveModelProvider();
    let out = '';
    await model.chat(
      {
        model: this.deps.settings().model,
        messages: [
          {
            role: 'user',
            content:
              '续写下面的 Markdown 笔记文本。只输出续写内容本身（最多两三行），不要解释、不要重复已有文本、不要代码块围栏。' +
              (after ? `\n[光标后文（保持原样勿改写勿重复）：]\n${after}` : '') +
              `\n[从这里续写：]\n${before}`,
          },
        ],
        temperature: 0.3,
        maxOutputTokens: 256,
      },
      (d) => {
        if (d.type === 'text') out += d.text;
      },
      signal,
    );
    return out.trim();
  }

  async run(request: RunRequest, signal?: AbortSignal): Promise<RunResult> {
    const requestId = this.deps.ids.newId();
    const ctl = new AbortController();
    this.inFlight.set(requestId, ctl);
    const onOuterAbort = () => ctl.abort();
    signal?.addEventListener('abort', onOuterAbort, { once: true });

    const emit = (e: RunEvent) => this.emit(e);
    try {
      const result = await executeRun(this.deps, request, requestId, emit, ctl.signal);
      if (result.plan) this.planSkill.set(result.plan.planId, result.skillId ?? '');
      this.emit({ type: 'done', requestId, result });
      return result;
    } catch (e) {
      const appErr = e instanceof AppError ? e : new AppError('content', e instanceof Error ? e.message : String(e));
      const result: RunResult = {
        requestId,
        replyText: '',
        finish: 'error',
        error: appErr.toPayload(),
      };
      this.emit({ type: 'error', requestId, error: appErr.toPayload() });
      return result;
    } finally {
      signal?.removeEventListener('abort', onOuterAbort);
      this.inFlight.delete(requestId);
    }
  }

  /** 执行写回计划：校验 → 快照 → 逐操作执行 → 淘汰。快照失败即中止（规范 §6.2） */
  async apply(plan: WritebackPlan, signal?: AbortSignal): Promise<ApplyPlanResult> {
    const settings = this.deps.settings();
    const skillId = this.planSkill.get(plan.planId);
    const skill = skillId ? await this.deps.indexer.loadFull(skillId, signal) : undefined;

    const validated = await validatePlan(
      plan,
      skill,
      { reader: this.deps.reader, writeback: this.deps.writeback },
      signal,
    );

    const ctx = { reader: this.deps.reader, writeback: this.deps.writeback, logger: this.deps.logger };
    const executorOf = (kind: string) => {
      const ex = this.deps.writebackOps.get(kind);
      if (!ex) throw new AppError('writeback', `未注册的写回操作类型：${kind}`, { retriable: false });
      return ex;
    };

    // 快照：先存后改。save 抛错则整个写回中止
    const snapshotIds: string[] = [];
    const touched = [...new Set(validated.operations.filter((o) => o.kind !== 'create-note').map((o) => o.notePath))];
    if (settings.autoSnapshot) {
      for (const path of touched) {
        const current = await this.deps.reader.read(path, signal);
        if (!current) continue;
        try {
          const info = await this.deps.snapshots.save(path, current.content, signal);
          snapshotIds.push(info.id);
        } catch (e) {
          this.deps.logger.error('快照失败，写回中止', { path, error: String(e) });
          throw new AppError('writeback', L.error.snapshotFailed, { retriable: false });
        }
      }
    }

    const applied = [];
    for (const op of validated.operations) {
      applied.push(await executorOf(op.kind)(op, ctx, signal));
    }

    for (const path of touched) {
      await this.deps.snapshots.prune(path, SNAPSHOT_KEEP, signal).catch(() => undefined);
    }

    const partialFailure = applied.some((a) => !a.ok);
    if (partialFailure) this.deps.logger.warn('写回部分失败', { planId: plan.planId });
    return { planId: plan.planId, applied, snapshotIds, partialFailure };
  }

  /** 回滚第一步：最近快照 vs 当前内容做行级 diff，展示给用户（规范 §6.3） */
  async previewRollback(notePath: string, signal?: AbortSignal): Promise<RollbackPreview | null> {
    const list = await this.deps.snapshots.list(notePath, signal);
    if (list.length === 0) return null;
    const latest = list[0];
    const snapshotContent = await this.deps.snapshots.read(notePath, latest.id, signal);
    const current = await this.deps.reader.read(notePath, signal);
    return {
      notePath,
      snapshotId: latest.id,
      snapshotCreatedAt: latest.createdAt,
      diff: lineDiff(current?.content ?? '', snapshotContent),
    };
  }

  /** 回滚第二步：用户确认后整份还原（P0 只做整份回滚）。还原前先快照当前，二次保险 */
  async applyRollback(notePath: string, snapshotId: string, signal?: AbortSignal): Promise<RollbackResult> {
    const content = await this.deps.snapshots.read(notePath, snapshotId, signal);
    if (this.deps.settings().autoSnapshot) {
      const current = await this.deps.reader.read(notePath, signal);
      if (current) {
        await this.deps.snapshots.save(notePath, current.content, signal);
        await this.deps.snapshots.prune(notePath, SNAPSHOT_KEEP, signal).catch(() => undefined);
      }
    }
    await this.deps.writeback.restoreFullContent(notePath, content, signal);
    return { notePath, restoredFromSnapshotId: snapshotId, ok: true };
  }

  /** 逐块回退预览（C-011）：现文件 vs 快照切成独立块 */
  async previewRollbackBlocks(notePath: string, snapshotId?: string, signal?: AbortSignal): Promise<RollbackBlocksPreview | null> {
    const list = await this.deps.snapshots.list(notePath, signal);
    if (list.length === 0) return null;
    const snap = snapshotId ? list.find((s) => s.id === snapshotId) ?? list[0] : list[0];
    const snapshotContent = await this.deps.snapshots.read(notePath, snap.id, signal);
    const current = await this.deps.reader.read(notePath, signal);
    const currentContent = current?.content ?? '';
    const { hunks } = diffHunks(currentContent, snapshotContent);
    return {
      notePath,
      snapshotId: snap.id,
      snapshotCreatedAt: snap.createdAt,
      currentHash: textHash(currentContent),
      hunks: hunks.map((h) => ({
        id: h.id,
        currentStart: h.oldStart + 1,
        snapshotStart: h.newStart + 1,
        currentLines: h.oldLines,
        snapshotLines: h.newLines,
      })),
    };
  }

  /** 逐块回退应用：只还原勾选的块，其余保持现文件；还原前先快照当前（与整份回滚同规矩） */
  async applyRollbackBlocks(notePath: string, snapshotId: string, hunkIds: string[], expectCurrentHash: string, signal?: AbortSignal): Promise<RollbackResult> {
    const snapshotContent = await this.deps.snapshots.read(notePath, snapshotId, signal);
    const current = await this.deps.reader.read(notePath, signal);
    if (!current) throw new AppError('content', L.rollback.noteGone(notePath), { retriable: false });
    if (textHash(current.content) !== expectCurrentHash) {
      throw new AppError('content', L.rollback.stalePreview, { retriable: true, nextStep: '重新打开回滚预览再选块。' });
    }
    const { ops, hunks } = diffHunks(current.content, snapshotContent);
    const known = new Set(hunks.map((h) => h.id));
    if (hunkIds.some((id) => !known.has(id))) {
      throw new AppError('content', L.rollback.stalePreview, { retriable: true, nextStep: '重新打开回滚预览再选块。' });
    }
    const merged = reconstructPicked(ops, new Set(hunkIds));
    if (merged === current.content) return { notePath, restoredFromSnapshotId: snapshotId, ok: true };
    if (this.deps.settings().autoSnapshot) {
      await this.deps.snapshots.save(notePath, current.content, signal);
      await this.deps.snapshots.prune(notePath, SNAPSHOT_KEEP, signal).catch(() => undefined);
    }
    await this.deps.writeback.restoreFullContent(notePath, merged, signal);
    return { notePath, restoredFromSnapshotId: snapshotId, ok: true };
  }

  /** 会话历史只读回放（视图重建后恢复气泡，变更 C-002） */
  history(sessionId: string): ChatMessage[] {
    return this.deps.sessions.history(sessionId);
  }

  /** 重新生成前置：撤掉最后一轮问答（C-017，assistant-ui 式 regenerate） */
  rewindLastTurn(sessionId: string): boolean {
    return this.deps.sessions.rewindLastTurn(sessionId);
  }

  // ===== 多会话（C-019）=====
  listSessions() {
    return this.deps.sessions.list();
  }
  /** 新建空会话，返回 id */
  newSession(): string {
    const id = `s-${this.deps.ids.newId().slice(0, 8)}`;
    this.deps.sessions.getOrCreate(id);
    return id;
  }
  deleteSession(sessionId: string): void {
    this.deps.sessions.clear(sessionId);
  }
  renameSession(sessionId: string, title: string): void {
    this.deps.sessions.rename(sessionId, title);
  }
  serializeSessions() {
    return this.deps.sessions.serialize();
  }
  hydrateSessions(snap: never): void {
    this.deps.sessions.hydrate(snap);
  }

  async loadSkills(): Promise<SkillSummary[]> {
    return this.deps.indexer.reload();
  }

  async listModels(signal?: AbortSignal): Promise<string[]> {
    return this.deps.resolveModelProvider().listModels(signal);
  }

  /** 取消所有进行中的任务并释放资源（onunload 逆序释放的第一环） */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const ctl of this.inFlight.values()) ctl.abort();
    this.inFlight.clear();
    this.listeners.clear();
    this.planSkill.clear();
    this.deps.sessions.dispose();
    this.deps.indexer.dispose();
  }
}
