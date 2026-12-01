// core/skills/types —— Skills 双形态（规范 §5）：文件形态（文件夹 + SKILL.md）与笔记形态（frontmatter 标记）

export type SkillSourceType = 'file' | 'note' | 'bundled';

/** Skill 声明的操作范围（规范 §4.3/§5.3）：超出声明范围的操作在计划生成阶段就拒绝 */
export type SkillPermission = 'read' | 'write-current' | 'write-notes' | 'create-note' | 'mcp';

export const KIND_TO_PERMISSION: Record<string, SkillPermission> = {
  'replace-selection': 'write-current',
  'replace-anchor': 'write-notes',
  'append-to-end': 'write-current',
  'create-note': 'create-note',
};

export interface SkillSummary {
  /** 稳定标识：sourceType + ':' + path */
  id: string;
  name: string;
  /** description 是自动匹配的唯一依据（规范 §5.1） */
  description: string;
  sourceType: SkillSourceType;
  /** SKILL.md 路径 或 笔记路径 */
  path: string;
  tags: string[];
  permissions: SkillPermission[];
}

export interface Skill extends SkillSummary {
  /** 正文即指令 */
  instructions: string;
}

/** Skill 源扩展点（规范 §4.2）：type + loader */
export interface SkillSourceProvider {
  type: string;
  /** 只读 frontmatter 与首段建索引，不加载全文指令 */
  load(signal?: AbortSignal): Promise<SkillSummary[]>;
  /** 按需取正文指令（规范 §5.3：只加载 SKILL.md 正文，不倒整个文件夹） */
  readInstructions(summary: SkillSummary, signal?: AbortSignal): Promise<string>;
}
