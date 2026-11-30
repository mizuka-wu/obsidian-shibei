// core/structured/templates —— 结构化条目模板（规范 P2 增补：模板+字段索引，不做真数据库）
// 模板字段是本模块的默认提案（规范遗留待定项之一），改这里即改全站。

export type TemplateFieldKind = 'text' | 'date' | 'enum' | 'list';

export interface TemplateFieldDef {
  key: string;
  label: string;
  kind: TemplateFieldKind;
  required?: boolean;
  options?: string[];
  /** enum 缺省值 */
  def?: string;
}

export interface EntryTemplate {
  id: string;
  name: string;
  /** 相对设置里条目根目录的子文件夹 */
  subfolder: string;
  fields: TemplateFieldDef[];
  /** 正文分节（H2 标题 + 给模型的提示） */
  sections: { title: string; hint: string }[];
}

export const ENTRY_MARKER = 'shibei-entry';

export const BUILTIN_TEMPLATES: EntryTemplate[] = [
  {
    id: 'task',
    name: '任务',
    subfolder: '任务',
    fields: [
      { key: 'title', label: '标题', kind: 'text', required: true },
      { key: 'status', label: '状态', kind: 'enum', options: ['未开始', '进行中', '已完成', '已取消'], def: '未开始' },
      { key: 'priority', label: '优先级', kind: 'enum', options: ['高', '中', '低'], def: '中' },
      { key: 'due', label: '截止日', kind: 'date' },
      { key: 'tags', label: '标签', kind: 'list' },
    ],
    sections: [
      { title: '描述', hint: '要做什么、为什么做，两三句话' },
      { title: '验收标准', hint: '怎样算完成，逐条列出' },
    ],
  },
  {
    id: 'meeting',
    name: '会议',
    subfolder: '会议',
    fields: [
      { key: 'title', label: '标题', kind: 'text', required: true },
      { key: 'date', label: '日期', kind: 'date', required: true },
      { key: 'attendees', label: '参会人', kind: 'list' },
      { key: 'tags', label: '标签', kind: 'list' },
    ],
    sections: [
      { title: '议题', hint: '讨论了什么，按话题分小段' },
      { title: '结论', hint: '达成了什么决定' },
      { title: '行动项', hint: '谁、做什么、什么时候，逐条 - [ ]' },
    ],
  },
  {
    id: 'card',
    name: '资料卡',
    subfolder: '资料卡',
    fields: [
      { key: 'title', label: '标题', kind: 'text', required: true },
      { key: 'source', label: '来源', kind: 'text' },
      { key: 'tags', label: '标签', kind: 'list' },
    ],
    sections: [
      { title: '摘要', hint: '这份资料讲了什么，三五句话' },
      { title: '要点', hint: '值得记住的点，逐条' },
      { title: '我的想法', hint: '联系已有笔记的联想；没有就留空' },
    ],
  },
];

export function findTemplate(id: string): EntryTemplate | undefined {
  return BUILTIN_TEMPLATES.find((t) => t.id === id);
}
