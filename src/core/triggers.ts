// core/triggers —— C-051 定时触发器：调度数学 + 上下文装配（纯函数，零 obsidian import）
// 行为：到点（含 Obsidian 关着错过的槽位）自动跑一轮指令，上下文=改动过的笔记+未完成任务，
// 结果经 service.run 落主会话。错过只补一轮不堆叠；新建 lastRun=创建时刻防秒触发。
import type { TriggerSpec } from '../shared/types';

/** from 之后的第一个应跑时刻（ms）；参数坏返回 Infinity */
export function nextRunAfter(t: TriggerSpec, from: number): number {
  for (let i = 0; i <= 8; i++) {
    const d = new Date(from);
    d.setDate(d.getDate() + i);
    d.setHours(t.hour, t.minute, 0, 0);
    const ts = d.getTime();
    if (ts <= from) continue;
    if (t.kind === 'weekly' && d.getDay() !== (t.weekday ?? 0)) continue;
    return ts;
  }
  return Number.POSITIVE_INFINITY;
}

/** 到点判定：启用 + 上次运行后的下一个槽位已过（天然含错过补跑） */
export function shouldFire(t: TriggerSpec, now: number): boolean {
  return t.enabled && nextRunAfter(t, t.lastRun) <= now;
}

/** 未完成任务行：'- [ ]' / '* [ ]' 开头（零正则） */
export function extractOpenTasks(content: string): string[] {
  const out: string[] = [];
  for (const line of content.split('\n')) {
    const s = line.trim();
    if (s.startsWith('- [ ]') || s.startsWith('* [ ]')) out.push(s.slice(5).trim());
  }
  return out;
}

export interface TriggerChange {
  path: string;
  mtime: number;
}

function pad2(n: number): string {
  return n < 10 ? '0' + n : String(n);
}

/** 装配触发器输入：改动清单 + 未完成任务 + 触发器指令（模型可再用 vault 工具翻原文） */
export function buildTriggerInput(
  spec: TriggerSpec,
  changed: TriggerChange[],
  tasks: { path: string; text: string }[],
  now: number,
): string {
  const d = new Date(now);
  const stamp = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const lines: string[] = [];
  lines.push(`【定时触发器：${spec.name}】`);
  lines.push(`当前时间：${stamp}`);
  lines.push('');
  if (changed.length > 0) {
    lines.push(`自上次运行以来有改动的笔记（${changed.length} 篇，新的在前）：`);
    for (const c of changed) {
      const cd = new Date(c.mtime);
      lines.push(`- ${c.path}（${pad2(cd.getMonth() + 1)}-${pad2(cd.getDate())} ${pad2(cd.getHours())}:${pad2(cd.getMinutes())}）`);
    }
  } else {
    lines.push('自上次运行以来没有笔记改动。');
  }
  lines.push('');
  if (tasks.length > 0) {
    lines.push(`未完成任务（${tasks.length} 条）：`);
    for (const t of tasks) lines.push(`- [ ] ${t.text}（${t.path}）`);
  } else {
    lines.push('没有未完成任务。');
  }
  lines.push('');
  lines.push(`【任务】${spec.prompt}`);
  lines.push('（上下文没有的细节用工具翻原文再总结，不要编造。）');
  return lines.join('\n');
}
