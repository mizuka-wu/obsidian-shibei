// core/structured/create —— 从来源文本提取字段 → 生成条目提案 → 渲染 Markdown（复用 create-note 写回落盘）
import type { CoreDeps } from '../deps';
import { AppError } from '../ports/errors';
import type { ChatMessage } from '../ports/model';
import { L } from '../../shared/locale';
import type { EntryTemplate } from './templates';
import { ENTRY_MARKER, findTemplate } from './templates';
import { parseFrontmatter } from '../skills/frontmatter';

export interface EntryProposal {
  templateId: string;
  templateName: string;
  /** 目标 vault 路径（含 .md） */
  path: string;
  fields: Record<string, string[]>;
  sections: { title: string; body: string }[];
  /** 渲染好的完整 Markdown，UI 里可编辑后再应用 */
  markdown: string;
  warnings: string[];
}

const ILLEGAL_FILENAME = /[\\/:#^[\]|]/g;

function safeFileName(title: string): string {
  const cleaned = title.replace(ILLEGAL_FILENAME, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  return cleaned || '未命名条目';
}

function yamlScalar(v: string): string {
  return `"${v.replace(/"/g, '\\"')}"`;
}

/** 条目 frontmatter 的 YAML 子集渲染（字符串带引号，列表用流式） */
export function renderEntryFrontmatter(tpl: EntryTemplate, fields: Record<string, string[]>): string {
  const lines: string[] = ['---', `${ENTRY_MARKER}: ${tpl.id}`];
  for (const f of tpl.fields) {
    const vals = fields[f.key] ?? [];
    if (vals.length === 0) continue;
    if (f.kind === 'list') {
      lines.push(`${f.key}: [${vals.map(yamlScalar).join(', ')}]`);
    } else {
      lines.push(`${f.key}: ${yamlScalar(vals[0])}`);
    }
  }
  lines.push('---');
  return lines.join('\n');
}

export function renderEntryMarkdown(tpl: EntryTemplate, fields: Record<string, string[]>, sections: { title: string; body: string }[]): string {
  const title = (fields.title?.[0] ?? '').trim() || '未命名条目';
  const parts = [renderEntryFrontmatter(tpl, fields), '', `# ${title}`];
  for (const s of sections) {
    parts.push('', `## ${s.title}`, '', s.body.trim());
  }
  return parts.join('\n').trimEnd() + '\n';
}

export function parseEntryMarkdown(tpl: EntryTemplate, markdown: string): { fields: Record<string, string[]>; sections: { title: string; body: string }[] } {
  const { data, body } = parseFrontmatter(markdown);
  const fields: Record<string, string[]> = {};
  for (const f of tpl.fields) {
    const raw = data[f.key];
    if (typeof raw === 'string') fields[f.key] = raw ? [raw] : [];
    else if (Array.isArray(raw)) fields[f.key] = raw.map(String);
  }
  const sections: { title: string; body: string }[] = [];
  let current: { title: string; lines: string[] } | null = null;
  for (const line of body.split(/\r?\n/)) {
    const m = /^##\s+(.+)$/.exec(line);
    if (m) {
      if (current) sections.push({ title: current.title, body: current.lines.join('\n').trim() });
      current = { title: m[1].trim(), lines: [] };
    } else if (current) current.lines.push(line);
  }
  if (current) sections.push({ title: current.title, body: current.lines.join('\n').trim() });
  return { fields, sections };
}

function buildExtractPrompt(tpl: EntryTemplate, sourceText: string): string {
  const fieldSpec = tpl.fields
    .map((f) => `- ${f.key}（${f.label}${f.required ? '，必填' : ''}）${f.kind === 'enum' ? `，只能取：${f.options?.join('/')}` : f.kind === 'date' ? '，格式 YYYY-MM-DD' : f.kind === 'list' ? '，字符串数组' : ''}`)
    .join('\n');
  return [
    `你是结构化条目提取器。从用户给的来源文本里提取「${tpl.name}」条目字段与正文分节。`,
    `字段：\n${fieldSpec}`,
    `正文分节（JSON 的 sections 用对象，键是这些标题原文）：\n${tpl.sections.map((s) => `- ${s.title}：${s.hint}`).join('\n')}`,
    '只输出一个 JSON 对象，不要围栏、不要解释。形如：',
    `{"fields":{"title":"…","status":"…","tags":["…"]},"sections":{"${tpl.sections[0]?.title ?? '分节'}":"…"}}`,
    '规则：无法确定的字段留空字符串或空数组；不要编造来源文本里没有的事实；正文用中文 Markdown，简洁。',
    `今天日期：${new Date().toISOString().slice(0, 10)}。`,
  ].join('\n') + `\n\n===来源文本开始===\n${sourceText.slice(0, 12000)}\n===来源文本结束===`;
}

const JSON_BLOCK_RE = /\{[\s\S]*\}/;

function coerceFields(tpl: EntryTemplate, raw: Record<string, unknown>): { fields: Record<string, string[]>; warnings: string[] } {
  const fields: Record<string, string[]> = {};
  const warnings: string[] = [];
  for (const f of tpl.fields) {
    const v = raw[f.key];
    let vals: string[] = [];
    if (typeof v === 'string') vals = v.trim() ? [v.trim()] : [];
    else if (Array.isArray(v)) vals = v.map((x) => String(x)).filter(Boolean);
    if (f.kind === 'enum' && vals.length && !f.options?.includes(vals[0])) {
      warnings.push(L.structured.badEnum(f.label, vals[0], f.def ?? f.options?.[0] ?? ''));
      vals = f.def ? [f.def] : [];
    }
    if (!vals.length && f.kind === 'enum' && f.def) vals = [f.def];
    fields[f.key] = vals;
  }
  if (!fields.title?.length) {
    warnings.push(L.structured.missingTitle);
    fields.title = ['未命名条目'];
  }
  return { fields, warnings };
}

export async function uniquePath(deps: CoreDeps, dir: string, title: string, signal?: AbortSignal): Promise<string> {
  const base = safeFileName(title);
  for (let i = 0; i < 100; i++) {
    const p = `${dir}/${i === 0 ? base : `${base}-${i}`}.md`;
    const exists = await deps.reader.read(p, signal);
    if (!exists) return p;
  }
  throw new AppError('writeback', L.structured.pathExhausted(dir), { retriable: false });
}

/** 模型提取生成提案；模型返回烂 JSON 也尽量救回（找不到 JSON 才报错） */
export async function proposeEntry(
  deps: CoreDeps,
  templateId: string,
  sourceText: string,
  entryRoot: string,
  signal?: AbortSignal,
): Promise<EntryProposal> {
  const tpl = findTemplate(templateId);
  if (!tpl) throw new AppError('config', L.structured.unknownTemplate(templateId), { retriable: false });
  if (!sourceText.trim()) throw new AppError('content', L.structured.emptySource, { retriable: false });

  const model = deps.resolveModelProvider();
  const messages: ChatMessage[] = [
    { role: 'system', content: buildExtractPrompt(tpl, sourceText) },
    { role: 'user', content: '请提取。' },
  ];
  let text: string;
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await model.chat({ model: deps.settings().model, messages, temperature: 0.2, maxOutputTokens: 8192 }, () => undefined, signal);
      text = res.text;
      break;
    } catch (e) {
      // 推理模型偶尔想太多撑爆上限：给它一次重试机会
      if (attempt > 0 || !/max_tokens|截断/.test(e instanceof Error ? e.message : String(e))) throw e;
    }
  }
  const m = JSON_BLOCK_RE.exec(text);
  if (!m) throw new AppError('content', L.structured.badModelJson, { retriable: true });
  let parsed: { fields?: unknown; sections?: unknown };
  try {
    parsed = JSON.parse(m[0]) as { fields?: unknown; sections?: unknown };
  } catch {
    throw new AppError('content', L.structured.badModelJson, { retriable: true });
  }
  const { fields, warnings } = coerceFields(tpl, (parsed.fields ?? {}) as Record<string, unknown>);
  const rawSections = (parsed.sections ?? {}) as Record<string, unknown>;
  const sections = tpl.sections.map((s) => ({
    title: s.title,
    body: typeof rawSections[s.title] === 'string' ? (rawSections[s.title] as string) : '',
  }));
  const dir = `${entryRoot.replace(/\/+$/, '')}/${tpl.subfolder}`;
  const path = await uniquePath(deps, dir, fields.title[0], signal);
  return {
    templateId: tpl.id,
    templateName: tpl.name,
    path,
    fields,
    sections,
    markdown: renderEntryMarkdown(tpl, fields, sections),
    warnings,
  };
}
