// core/patch/executors —— 写回操作执行器：三种操作各是注册表里的一个 executor，不写大函数 switch（规范 §6.1/§4.2）
import type { AppliedOperation, WritebackOperation, WritebackPort } from '../ports/writeback';
import type { NoteReader } from '../ports/note';
import type { Logger } from '../ports/system';
import { AppError, isAbortError } from '../ports/errors';
import type { Registry } from '../registry';

export interface OperationExecutorContext {
  reader: NoteReader;
  writeback: WritebackPort;
  logger: Logger;
}

export type OperationExecutor = (
  op: WritebackOperation,
  ctx: OperationExecutorContext,
  signal?: AbortSignal,
) => Promise<AppliedOperation>;

async function runSingle(
  op: WritebackOperation,
  ctx: OperationExecutorContext,
  signal?: AbortSignal,
): Promise<AppliedOperation> {
  try {
    const [result] = await ctx.writeback.applyOperations([op], signal);
    return result ?? { opId: op.opId, ok: false, error: '适配层没有返回结果' };
  } catch (e) {
    if (isAbortError(e)) throw e;
    const msg = e instanceof AppError ? e.toUserText() : e instanceof Error ? e.message : String(e);
    return { opId: op.opId, ok: false, error: msg };
  }
}

export function registerBuiltinWritebackOps(reg: Registry<OperationExecutor>): void {
  // 选区替换：位置有效性已在 validate 保证，这里只管执行
  reg.register('replace-selection', (op, ctx, signal) => runSingle(op, ctx, signal));
  reg.register('replace-anchor', (op, ctx, signal) => runSingle(op, ctx, signal));
  reg.register('append-to-end', (op, ctx, signal) => runSingle(op, ctx, signal));
  reg.register('create-note', (op, ctx, signal) => runSingle(op, ctx, signal));
}
