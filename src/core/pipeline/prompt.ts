// core/pipeline/prompt —— 消息装配：系统提示 + 上下文块 + Skill 指令 + 历史 + 本轮输入
import type { ChatMessage } from '../ports/model';
import type { ContextBlock } from '../context/assembler';
import type { Skill } from '../skills/types';
import type { RunMode } from '../ports/index';

const BASE_SYSTEM = [
  '你是嵌入 Obsidian 的 AI 助手，帮助用户整理与改写 Markdown 笔记。',
  '回答用中文，直接、简洁。上下文来自用户手动指定的笔记片段。',
  '当且仅当用户明确要求把结果写入笔记时，在回复末尾追加一个 ```writeback 围栏块，内容为 JSON：',
  '{"summary":"一句话说明","operations":[{"kind":"replace-selection|replace-anchor|append-to-end|create-note","notePath":"vault 相对路径.md","locationHint":"位置描述","anchor":"仅 replace-anchor 用：目标文件中要替换的原位文本","content":"要写入的正文"}]}',
  '规则：replace-selection 只用于用户当前选中的文本；replace-anchor 用于修改其他笔记或当前笔记的非选区——anchor 必须是目标文件中**原文连续且唯一**的片段（带足上下文保证唯一），系统会精确替换它为 content；',
  '一次计划可以包含多个操作、跨多篇笔记；create-note 的 notePath 必须是新文件；content 里不要包含 writeback 块本身。',
  '如果不需要写回，就不要输出该块。正文本身要完整可独立阅读。',
].join('\n');

export function buildMessages(
  history: ChatMessage[],
  blocks: ContextBlock[],
  skill: Skill | undefined,
  mode: RunMode,
  input: string,
  hasTools = false,
): ChatMessage[] {
  const parts: string[] = [BASE_SYSTEM];

  if (hasTools) {
    parts.push(
      '【工具】你可以调用工具主动翻阅 vault：read_note 按路径读全文、search_notes 全文搜索、list_folder 列目录。' +
        '工具结果以 tool 消息返回。上下文里没有的笔记内容，先用工具取原文再回答，不要凭记忆编造。',
    );
  }

  if (skill) {
    parts.push(
      `【已加载技能：${skill.name}】\n${skill.instructions}\n` +
        `（该技能声明的操作范围：${skill.permissions.join('、')}；超出范围的操作不会被执行。）`,
    );
  }

  if (blocks.length > 0) {
    const rendered = blocks.map((b, i) => `[上下文 ${i + 1}] ${b.label}\n${b.content}`).join('\n\n');
    parts.push(`【用户指定的上下文】\n${rendered}`);
  }

  if (mode === 'rewrite-selection') {
    parts.push(
      '【本轮模式：原地改写选中】用户已选中一段文本（见上下文中的"选中文本"块）。' +
        '直接输出改写后的完整文本，不要解释、不要代码围栏包裹，不要输出 writeback 块——系统会自动用它替换选区。',
    );
  }

  return [{ role: 'system', content: parts.join('\n\n') }, ...history, { role: 'user', content: input }];
}
