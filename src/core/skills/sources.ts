// core/skills/sources —— 内置两个 Skill 源（规范 §4.2 扩展点：内置也走注册 API）
// file 源：设置目录内含 SKILL.md 的文件夹；note 源：frontmatter 带 ai-skill: true 的笔记。
import type { NoteReader } from '../ports/note';
import { parseFrontmatter, asString, asStringArray } from './frontmatter';
import type { SkillPermission, SkillSourceProvider, SkillSummary } from './types';

export const SKILL_FILE_NAME = 'SKILL.md';
export const NOTE_SKILL_MARKER = 'ai-skill';

const VALID_PERMISSIONS: SkillPermission[] = ['read', 'write-current', 'create-note', 'mcp'];

function parsePermissions(raw: string | string[] | undefined): SkillPermission[] {
  const items = asStringArray(raw).flatMap((s) => s.split(',').map((x) => x.trim()));
  const perms = items.filter((p): p is SkillPermission => (VALID_PERMISSIONS as string[]).includes(p));
  return perms.length > 0 ? perms : ['read'];
}

/** 索引只读 frontmatter 与首段（规范 §5.2），指令正文按需再读 */
function summarizeFromFrontmatter(
  data: Record<string, string | string[]>,
  sourceType: 'file' | 'note',
  path: string,
): SkillSummary | null {
  const description = asString(data['description']);
  if (!description) return null; // description 必填，缺失即不是合法 Skill
  const name = asString(data['name']) || (path.split('/').slice(-2)[0] ?? path);
  return {
    id: `${sourceType}:${path}`,
    name,
    description,
    sourceType,
    path,
    tags: asStringArray(data['tags']),
    permissions: parsePermissions(data['permissions']),
  };
}

export function createFileSkillSource(reader: NoteReader, getDirs: () => string[]): SkillSourceProvider {
  return {
    type: 'file',
    async load(signal) {
      const summaries: SkillSummary[] = [];
      for (const dir of getDirs()) {
        const clean = dir.replace(/\/+$/, '');
        const files = await reader.searchByPathPrefix(`${clean}/`, signal);
        for (const f of files) {
          if (!f.endsWith(`/${SKILL_FILE_NAME}`)) continue;
          const note = await reader.read(f, signal);
          if (!note) continue;
          const { data } = parseFrontmatter(note.content);
          const s = summarizeFromFrontmatter(data, 'file', f);
          if (s) summaries.push(s);
        }
      }
      return summaries;
    },
    async readInstructions(summary, signal) {
      const note = await reader.read(summary.path, signal);
      if (!note) return '';
      return parseFrontmatter(note.content).body.trim();
    },
  };
}

export function createNoteSkillSource(reader: NoteReader): SkillSourceProvider {
  return {
    type: 'note',
    async load(signal) {
      const summaries: SkillSummary[] = [];
      const all = await reader.list('', signal);
      for (const p of all) {
        const note = await reader.read(p, signal);
        if (!note) continue;
        // 首行不是 --- 的笔记大概率没 frontmatter，跳过省解析
        if (!note.content.startsWith('---')) continue;
        const { data } = parseFrontmatter(note.content);
        const marker = asString(data[NOTE_SKILL_MARKER]).toLowerCase();
        if (marker !== 'true' && marker !== 'yes') continue;
        const s = summarizeFromFrontmatter(data, 'note', p);
        if (s) summaries.push(s);
      }
      return summaries;
    },
    async readInstructions(summary, signal) {
      const note = await reader.read(summary.path, signal);
      if (!note) return '';
      return parseFrontmatter(note.content).body.trim();
    },
  };
}
