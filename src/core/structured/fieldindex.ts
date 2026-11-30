// core/structured/fieldindex —— 字段索引：从条目笔记 frontmatter 抽字段做筛选/列出（规范：不落额外存储）
import type { CoreDeps } from '../deps';
import { parseFrontmatter } from '../skills/frontmatter';
import { BUILTIN_TEMPLATES, ENTRY_MARKER, findTemplate } from './templates';

export interface EntryRow {
  path: string;
  templateId: string;
  templateName: string;
  title: string;
  /** 模板声明过的字段（缺省为空数组） */
  fields: Record<string, string[]>;
}

export interface EntryQuery {
  templateId?: string;
  /** 字段等值筛选（list 字段命中任一元素） */
  where?: Record<string, string>;
  /** 标题包含 */
  match?: string;
}

function rowFrom(path: string, content: string): EntryRow | null {
  const { data } = parseFrontmatter(content);
  const marker = data[ENTRY_MARKER];
  if (typeof marker !== 'string') return null;
  const tpl = findTemplate(marker);
  if (!tpl) return null;
  const fields: Record<string, string[]> = {};
  for (const f of tpl.fields) {
    const raw = data[f.key];
    if (typeof raw === 'string') fields[f.key] = raw ? [raw] : [];
    else if (Array.isArray(raw)) fields[f.key] = raw.map(String);
    else fields[f.key] = [];
  }
  return {
    path,
    templateId: tpl.id,
    templateName: tpl.name,
    title: fields.title?.[0] ?? path,
    fields,
  };
}

export async function queryEntries(deps: CoreDeps, q: EntryQuery, signal?: AbortSignal): Promise<EntryRow[]> {
  const entryRoot = (deps.settings().entryRoot ?? '条目').replace(/\/+$/, '');
  const tpls = q.templateId ? [findTemplate(q.templateId)].filter(Boolean) : BUILTIN_TEMPLATES;
  const rows: EntryRow[] = [];
  for (const tpl of tpls) {
    signal?.throwIfAborted();
    const folder = `${entryRoot}/${tpl!.subfolder}`;
    let paths: string[] = [];
    try {
      paths = await deps.reader.list(folder, signal);
    } catch {
      continue; // 目录还没建过
    }
    for (const p of paths) {
      if (!p.toLowerCase().endsWith('.md')) continue;
      const note = await deps.reader.read(p, signal);
      if (!note) continue;
      const row = rowFrom(p, note.content);
      if (row) rows.push(row);
    }
  }
  return rows.filter((r) => {
    if (q.match && !r.title.toLowerCase().includes(q.match.toLowerCase())) return false;
    for (const [k, v] of Object.entries(q.where ?? {})) {
      if (!r.fields[k]?.includes(v)) return false;
    }
    return true;
  });
}
