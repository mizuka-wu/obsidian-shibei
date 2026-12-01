// core/patch/plan —— 写回计划的生成与外部数据边界校验（规范 §6.1、§9：外部数据先在边界校验再进 core）
import type { WritebackKind, WritebackOperation, WritebackPlan } from '../ports/writeback';
import type { Clock, IdGen } from '../ports/system';
import { AppError } from '../ports/errors';
import { normalizeVaultPath } from './path';
import { L } from '../../shared/locale';

const KINDS: WritebackKind[] = ['replace-selection', 'replace-anchor', 'append-to-end', 'create-note'];

/** 模型在回复里嵌入计划的方式：```writeback 围栏内的 JSON ``` */
const PLAN_BLOCK_RE = /```writeback\s*\r?\n([\s\S]*?)```/;

interface RawOp {
  kind?: unknown;
  notePath?: unknown;
  locationHint?: unknown;
  anchor?: unknown;
  content?: unknown;
}
interface RawPlan {
  summary?: unknown;
  operations?: unknown;
}

export interface ParsedReply {
  /** 剥掉计划块后展示给用户的文本 */
  cleanText: string;
  plan?: WritebackPlan;
}

/** 解析（可能没有）嵌入的写回计划块。JSON 不合法 → 内容错误，不静默吞 */
export function parseReplyPlan(reply: string, ids: IdGen): ParsedReply {
  const m = PLAN_BLOCK_RE.exec(reply);
  if (!m) return { cleanText: reply.trim() };
  const cleanText = reply.replace(PLAN_BLOCK_RE, '').trim();
  let raw: RawPlan;
  try {
    raw = JSON.parse(m[1]) as RawPlan;
  } catch {
    throw new AppError('content', L.error.parse, {
      hint: '```writeback 块里的 JSON 无法解析',
      nextStep: '让模型重试，或在回复里手动指定目标位置。',
      retriable: false,
    });
  }
  const ops = Array.isArray(raw.operations) ? (raw.operations as RawOp[]) : [];
  if (ops.length === 0) {
    throw new AppError('content', L.error.parse, { hint: 'writeback 计划里没有 operations', retriable: false });
  }
  const operations: WritebackOperation[] = ops.map((op) => {
    if (typeof op.kind !== 'string' || !KINDS.includes(op.kind as WritebackKind)) {
      throw new AppError('content', L.error.parse, { hint: `未知操作类型 ${String(op.kind)}`, retriable: false });
    }
    if (typeof op.content !== 'string') {
      throw new AppError('content', L.error.parse, { hint: '操作缺少 content', retriable: false });
    }
    return {
      opId: ids.newId(),
      kind: op.kind as WritebackKind,
      notePath: typeof op.notePath === 'string' ? normalizeVaultPath(op.notePath) : '',
      locationHint: typeof op.locationHint === 'string' ? op.locationHint : '',
      anchor: typeof op.anchor === 'string' ? op.anchor : undefined,
      content: op.content,
    };
  });
  return {
    cleanText,
    plan: {
      planId: ids.newId(),
      summary: typeof raw.summary === 'string' ? raw.summary : '',
      operations,
    },
  };
}

/** rewrite-selection 模式：模型输出直接构成替换选区计划 */
export function buildSelectionRewritePlan(
  notePath: string,
  content: string,
  ids: IdGen,
): WritebackPlan {
  return {
    planId: ids.newId(),
    summary: `原地改写「${notePath}」的选中文本`,
    operations: [
      {
        opId: ids.newId(),
        kind: 'replace-selection',
        notePath,
        locationHint: '当前选区',
        content,
      },
    ],
  };
}

export type { Clock };
