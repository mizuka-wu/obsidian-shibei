// core/slash —— C-050 行首「/」技能与命令解析（纯函数，零 UI 依赖、零正则）
// 零正则是硬约束：工具传输层数错反斜杠层数会把转义写坏（C-026/C-050 实锤），字符判定一律 charCodeAt。
// 行为对齐 Claude Code（调研定稿）：/ 开头唤出技能+命令菜单，选中回填 /token 文本；
// 发送时技能=显式命中（skillId 直通现有管道）、命令=拦截执行不进模型、未知=/ 开头的普通文本照发。
import type { SkillSummary } from './skills/types';

export interface SlashItem {
  kind: 'skill' | 'command';
  /** 技能 id（显式命中）或命令 id（executeCommandById） */
  id: string;
  name: string;
  desc: string;
  /** 回填与匹配用的无空白 token：名称含空白退回 id */
  token: string;
}

/** 空白字符判定（零正则） */
export function isSpaceChar(c: string): boolean {
  const n = c.charCodeAt(0);
  return n === 32 || n === 9 || n === 10 || n === 13;
}

export function hasSpace(s: string): boolean {
  for (let i = 0; i < s.length; i++) if (isSpaceChar(s[i])) return true;
  return false;
}

export function slashToken(name: string, id: string): string {
  return hasSpace(name) ? id : name;
}

export function skillSlashItems(skills: SkillSummary[]): SlashItem[] {
  return skills.map((s) => ({
    kind: 'skill',
    id: s.id,
    name: s.name,
    desc: s.description,
    token: slashToken(s.name, s.id),
  }));
}

/** 输入框开头「/」过滤词；null=不触发（光标前整段必须是 /token，token 内无空白） */
export function slashQuery(beforeCaret: string): string | null {
  if (!beforeCaret.startsWith('/')) return null;
  for (let i = 1; i < beforeCaret.length; i++) if (isSpaceChar(beforeCaret[i])) return null;
  return beforeCaret.slice(1);
}

export interface SlashHit {
  item: SlashItem;
  /** 命中前缀之外的剩余文本（已去前导空白） */
  rest: string;
}

/** 发送时解析行首 /技能|/命令：token/名称/id 三种命中（须到词尾，最长优先） */
export function matchSlash(raw: string, items: SlashItem[]): SlashHit | null {
  if (!raw.startsWith('/')) return null;
  let best: { item: SlashItem; len: number } | null = null;
  for (const it of items) {
    for (const key of [it.token, it.name, it.id]) {
      const p = '/' + key;
      if (!raw.startsWith(p)) continue;
      if (raw.length > p.length && !isSpaceChar(raw[p.length])) continue; // 必须到词尾
      if (!best || p.length > best.len) best = { item: it, len: p.length };
    }
  }
  if (!best) return null;
  return { item: best.item, rest: raw.slice(best.len).trim() };
}
