// core/patch/validate —— 计划执行前校验（规范 §6.1）：路径、位置仍有效、Skill 允许此操作
import type { WritebackPlan } from '../ports/writeback';
import type { NoteReader } from '../ports/note';
import type { WritebackPort } from '../ports/writeback';
import type { Skill } from '../skills/types';
import { KIND_TO_PERMISSION } from '../skills/types';
import { AppError } from '../ports/errors';
import { normalizeVaultPath } from './path';
import { L } from '../../shared/locale';

export interface ValidateDeps {
  reader: NoteReader;
  writeback: WritebackPort;
}

/** 校验通过返回规范化后的新计划（路径已 normalize）；任一操作不过 → 抛错，整个计划不执行 */
export async function validatePlan(
  plan: WritebackPlan,
  skill: Skill | undefined,
  deps: ValidateDeps,
  signal?: AbortSignal,
): Promise<WritebackPlan> {
  const active = await deps.writeback.getActiveEditorInfo(signal);
  const operations = plan.operations.map((op) => ({ ...op }));

  for (const op of operations) {
    // Skill 声明范围校验：超范围在计划生成/校验阶段拒绝，不等到执行（规范 §4.3）
    if (skill) {
      const required = KIND_TO_PERMISSION[op.kind];
      if (required && !skill.permissions.includes(required)) {
        throw new AppError('writeback', L.error.skillScopeDenied(skill.name, op.kind), { retriable: false });
      }
    }

    op.notePath = normalizeVaultPath(op.notePath);

    switch (op.kind) {
      case 'replace-selection': {
        // 位置是否仍有效：选区必须还在、且就在目标笔记上
        if (!active || !active.hasSelection || active.notePath !== op.notePath) {
          throw new AppError('writeback', L.error.noSelection, {
            hint: '生成计划后选区变了或笔记切换了',
            nextStep: '重新选中目标文本后再应用。',
            retriable: false,
          });
        }
        break;
      }
      case 'append-to-end': {
        const exists = await deps.reader.read(op.notePath, signal);
        if (!exists) {
          throw new AppError('writeback', `目标笔记不存在：${op.notePath}`, {
            nextStep: '若要新建笔记请改用「新建」操作。',
            retriable: false,
          });
        }
        break;
      }
      case 'create-note': {
        const exists = await deps.reader.read(op.notePath, signal);
        if (exists) {
          throw new AppError('writeback', `新建目标已存在：${op.notePath}`, {
            hint: '避免覆盖已有笔记',
            nextStep: '换一个文件名再应用。',
            retriable: false,
          });
        }
        break;
      }
    }
  }
  return { ...plan, operations };
}
