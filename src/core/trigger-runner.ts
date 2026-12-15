// core/trigger-runner —— C-051 触发器执行器：60s 心跳扫描到点槽位 → 装配上下文 → service.run 落主会话
// 串行执行（busy 门闸），lastRun 先记后跑（失败不空转重试刷屏，错误在会话里可见）。
import type { AgentService } from './service';
import type { TriggerSpec } from '../shared/types';
import { buildTriggerInput, extractOpenTasks, shouldFire } from './triggers';

export interface TriggerDeps {
  now: () => number;
  /** vault 内全部 markdown（路径 + mtime 毫秒） */
  listMarkdown: () => { path: string; mtime: number }[];
  readNote: (path: string) => Promise<string | null>;
  log: (msg: string) => void;
}

const MAX_CHANGED = 20;
const MAX_TASK_READ = 10;
const MAX_TASKS = 30;

export class TriggerScheduler {
  private timer: ReturnType<typeof setInterval> | null = null;
  private busy = false;

  constructor(
    private readonly service: AgentService,
    private readonly deps: TriggerDeps,
    private readonly specs: () => TriggerSpec[],
    private readonly persist: () => void,
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), 60_000);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** 心跳：扫到点的触发器逐个跑（含错过补跑；补一轮即止，lastRun 前移到当前） */
  async tick(): Promise<void> {
    if (this.busy) return;
    for (const t of this.specs()) {
      if (!shouldFire(t, this.deps.now())) continue;
      await this.fire(t, false);
    }
  }

  /** 立即运行（设置页 ▶ 按钮）；同样前移 lastRun 防紧随其后的槽位二连发 */
  async runNow(id: string): Promise<boolean> {
    const t = this.specs().find((x) => x.id === id);
    if (!t || this.busy) return false;
    await this.fire(t, true);
    return true;
  }

  private async fire(t: TriggerSpec, manual: boolean): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const now = this.deps.now();
      const since = t.lastRun;
      t.lastRun = now;
      this.persist();
      const changed = this.deps
        .listMarkdown()
        .filter((f) => f.mtime > since)
        .sort((a, b) => b.mtime - a.mtime)
        .slice(0, MAX_CHANGED);
      const tasks: { path: string; text: string }[] = [];
      for (const f of changed.slice(0, MAX_TASK_READ)) {
        const c = await this.deps.readNote(f.path);
        if (!c) continue;
        for (const text of extractOpenTasks(c)) tasks.push({ path: f.path, text });
        if (tasks.length >= MAX_TASKS) break;
      }
      const input = buildTriggerInput(t, changed, tasks.slice(0, MAX_TASKS), now);
      this.deps.log(`定时触发器「${t.name}」运行（${manual ? '手动' : '到点'}）：改动 ${changed.length} 篇 / 任务 ${tasks.length} 条`);
      await this.service.run({
        sessionId: 'main',
        input,
        context: { currentNote: false, selection: false },
        skillId: t.skillId || undefined,
        mode: 'chat',
      });
    } catch (e) {
      this.deps.log(`定时触发器「${t.name}」运行失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      this.busy = false;
    }
  }
}
