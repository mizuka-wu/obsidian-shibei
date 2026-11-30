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

// ── 逐块回退（C-011，规范 P2）：diff 切成独立块，用户挑着还原 ──

export interface DiffOp {
  k: 'ctx' | 'del' | 'add';
  hunk?: string;
  text: string;
}

export interface DiffHunk {
  id: string;
  /** 旧侧（现文件）起始行号，0 基 */
  oldStart: number;
  newStart: number;
  oldLines: string[];
  newLines: string[];
}

/** 把 lineDiff 的连续改动行段归并成块；ctx 行不属于任何块 */
export function diffHunks(oldText: string, newText: string): { ops: DiffOp[]; hunks: DiffHunk[] } {
  const lines = lineDiff(oldText, newText);
  const ops: DiffOp[] = [];
  const hunks: DiffHunk[] = [];
  let oldNo = 0;
  let newNo = 0;
  let cur: DiffHunk | null = null;
  for (const d of lines) {
    if (d.type === 'ctx') {
      ops.push({ k: 'ctx', text: d.text });
      oldNo++;
      newNo++;
      cur = null;
      continue;
    }
    if (!cur) {
      cur = { id: `h${hunks.length}`, oldStart: oldNo, newStart: newNo, oldLines: [], newLines: [] };
      hunks.push(cur);
    }
    if (d.type === 'del') {
      cur.oldLines.push(d.text);
      oldNo++;
    } else {
      cur.newLines.push(d.text);
      newNo++;
    }
    ops.push({ k: d.type, hunk: cur.id, text: d.text });
  }
  return { ops, hunks };
}

/** 选择性重建：picked 块取新侧（快照），未选块保留旧侧（现文件），ctx 恒保留 */
export function reconstructPicked(ops: DiffOp[], picked: Set<string>): string {
  const out: string[] = [];
  for (const op of ops) {
    if (op.k === 'ctx') out.push(op.text);
    else if (op.k === 'del') {
      if (!picked.has(op.hunk ?? '')) out.push(op.text);
    } else if (picked.has(op.hunk ?? '')) out.push(op.text);
  }
  return out.join('\n');
}

/** djb2 轻哈希：预览时效守卫（现文件变了就拒绝按旧预览应用） */
export function textHash(t: string): string {
  let h = 5381;
  for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) >>> 0;
  return h.toString(16);
}
