// core/versioning/diff —— 行级简化 diff，自己写，不引全量包（规范 §2.3）。回滚确认展示用（§6.3）
import type { DiffLine } from '../ports/index';

/**
 * LCS 行级 diff。超大文件退化为"整删整加"，避免 O(n*m) 爆内存——
 * 回滚预览只要让用户看清会丢哪些改动，不追求逐行最优。
 */
export function lineDiff(oldText: string, newText: string): DiffLine[] {
  const a = oldText.split('\n');
  const b = newText.split('\n');
  if (a.length * b.length > 4_000_000) {
    return [
      ...a.map((text) => ({ type: 'del' as const, text })),
      ...b.map((text) => ({ type: 'add' as const, text })),
    ];
  }
  // LCS DP
  const n = a.length;
  const m = b.length;
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ type: 'ctx', text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ type: 'del', text: a[i] });
      i++;
    } else {
      out.push({ type: 'add', text: b[j] });
      j++;
    }
  }
  while (i < n) out.push({ type: 'del', text: a[i++] });
  while (j < m) out.push({ type: 'add', text: b[j++] });
  return compactContext(out, 3);
}

/** 连续未变化的上下文行压缩到最多 keep 行，中间折叠 */
function compactContext(lines: DiffLine[], keep: number): DiffLine[] {
  const out: DiffLine[] = [];
  let ctxRun: DiffLine[] = [];
  const flush = (tail: boolean) => {
    if (ctxRun.length <= keep * 2 || out.length === 0 || tail) {
      out.push(...ctxRun);
    } else {
      out.push(...ctxRun.slice(0, keep));
      out.push({ type: 'ctx', text: `… ${ctxRun.length - keep * 2} 行未变化 …` });
      out.push(...ctxRun.slice(-keep));
    }
    ctxRun = [];
  };
  for (const l of lines) {
    if (l.type === 'ctx') ctxRun.push(l);
    else {
      flush(false);
      out.push(l);
    }
  }
  flush(true);
  return out;
}
