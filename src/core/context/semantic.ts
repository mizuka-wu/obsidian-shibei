// core/context/semantic —— 自动语义检索（规范 P2）：BM25（中文 bigram）候选 + 本地模型重排
// 无外部依赖、无额外数据库；索引驻内存按 mtime 失效。embedding 通道留待 provider 支持后接入。
import type { NoteReader } from '../ports/note';
import type { ModelPort } from '../ports/model';
import type { ContextBlock } from './assembler';
import { L } from '../../shared/locale';

const K1 = 1.2;
const B = 0.75;
const MAX_DOCS = 3000;
const CAND_LIMIT = 30;

export function tokenize(text: string): string[] {
  const out: string[] = [];
  const lower = text.toLowerCase();
  for (const m of lower.matchAll(/[a-z0-9_]+/g)) out.push(m[0]);
  for (const run of lower.matchAll(/[\u4e00-\u9fff]+/g)) {
    const s = run[0];
    if (s.length === 1) out.push(s);
    else for (let i = 0; i + 1 < s.length; i++) out.push(s.slice(i, i + 2));
  }
  return out;
}

interface DocEntry {
  path: string;
  title: string;
  /** 目录页用一行摘要 */
  summary: string;
  len: number;
  tf: Map<string, number>;
  titleSet: Set<string>;
}

export interface Candidate {
  path: string;
  title: string;
  score: number;
}

function buildDoc(path: string, content: string): DocEntry {
  const title = path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '');
  const tokens = tokenize(`${title}\n${title}\n${content}`);
  const tf = new Map<string, number>();
  for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
  // 目录页摘要：跳过 frontmatter/标题/空行后的第一行正文
  let summary = '';
  let inFm = false;
  for (const line of content.split(/\r?\n/)) {
    const s = line.trim();
    if (!inFm && s === '---') { inFm = true; continue; }
    if (inFm) { if (s === '---') inFm = false; continue; }
    if (!s || s.startsWith('#')) continue;
    summary = s.replace(/^[-*>\d.\s\[\]]+/, '').slice(0, 90);
    break;
  }
  return { path, title, summary, len: tokens.length, tf, titleSet: new Set(tokenize(title)) };
}

export class SemanticIndex {
  private docs = new Map<string, { mtime: number; entry: DocEntry }>();
  private built = false;

  /** 增量维护：新文件建、改动重建、删除移除 */
  async ensure(reader: NoteReader, signal?: AbortSignal): Promise<void> {
    const paths = (await reader.list('', signal)).filter((p) => !p.startsWith('.')).slice(0, MAX_DOCS);
    const live = new Set(paths);
    for (const p of [...this.docs.keys()]) if (!live.has(p)) this.docs.delete(p);
    for (const p of paths) {
      signal?.throwIfAborted();
      const m = reader.mtime ? await reader.mtime(p, signal) : null;
      const have = this.docs.get(p);
      if (have && (m === null || have.mtime === m)) continue;
      const note = await reader.read(p, signal);
      if (note) this.docs.set(p, { mtime: m ?? 0, entry: buildDoc(p, note.content) });
    }
    this.built = true;
  }

  get size(): number {
    return this.docs.size;
  }

  /** agent-wiki 目录页条目（按路径排序，稳定输出利于缓存直觉） */
  entries(): { path: string; title: string; summary: string }[] {
    return [...this.docs.values()].map((d) => ({ path: d.entry.path, title: d.entry.title, summary: d.entry.summary })).sort((a, b) => a.path.localeCompare(b.path));
  }

  search(query: string, limit = CAND_LIMIT): Candidate[] {
    if (!this.built || this.docs.size === 0) return [];
    const qTokens = [...new Set(tokenize(query))].filter((t) => t.length >= 1);
    if (qTokens.length === 0) return [];
    const N = this.docs.size;
    let avgLen = 0;
    for (const d of this.docs.values()) avgLen += d.entry.len;
    avgLen = Math.max(1, avgLen / N);
    const scored: Candidate[] = [];
    for (const { entry: d } of this.docs.values()) {
      let s = 0;
      for (const t of qTokens) {
        const f = d.tf.get(t);
        if (!f) continue;
        const df = this.df(t);
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        s += idf * ((f * (K1 + 1)) / (f + K1 * (1 - B + B * (d.len / avgLen))));
        if (d.titleSet.has(t)) s += idf * 2;
      }
      if (s > 0) scored.push({ path: d.path, title: d.title, score: s });
    }
    scored.sort((a, b) => b.score - a.score);
    const top = scored.slice(0, limit);
    return top;
  }

  private dfCache = new Map<string, number>();
  private dfCacheSize = -1;
  private df(token: string): number {
    if (this.dfCacheSize !== this.docs.size) {
      this.dfCache = new Map();
      this.dfCacheSize = this.docs.size;
    }
    const hit = this.dfCache.get(token);
    if (hit !== undefined) return hit;
    let n = 0;
    for (const { entry: d } of this.docs.values()) if (d.tf.has(token)) n++;
    this.dfCache.set(token, n);
    return n;
  }
}

const JSON_ARRAY_RE = /\[[\s\S]*\]/;

export interface SemanticHit {
  path: string;
  title: string;
  score: number;
}

/** 目录页超过这个字数先 BM25 剪枝，防大库目录撑爆导航调用 */
const INDEX_PRESELECT_AT = 600;
const INDEX_TEXT_LIMIT = 20000;
const PRUNE_TO = 80;
const NAV_TOP = 8;
const PAGE_CHARS = 1500;
const NAV_MIN_SCORE = 60;

/**
 * agent-wiki 目录导航检索（C-010，参考 agent-wiki/obsidian-wiki 模式自研）：
 * 自动目录页（路径+一行摘要）→ 模型当导航员挑页（≥60 分，≤8 篇）→ 整页注入。
 * 零 embedding、零外部依赖；大库先 BM25 剪枝目录。失败由调用方兜底。
 */
export async function retrieveSemantic(
  reader: NoteReader,
  index: SemanticIndex,
  model: ModelPort,
  modelName: string,
  query: string,
  budget: number,
  signal?: AbortSignal,
): Promise<{ blocks: ContextBlock[]; hits: SemanticHit[] }> {
  await index.ensure(reader, signal);
  if (index.size === 0) return { blocks: [], hits: [] };

  let lines = index.entries();
  const render = (ls: { path: string; summary: string }[]) =>
    ls.map((e, i) => `#${i + 1} ${e.path}${e.summary ? ` — ${e.summary}` : ''}`).join('\n');
  let indexText = render(lines);
  if (lines.length > INDEX_PRESELECT_AT || indexText.length > INDEX_TEXT_LIMIT) {
    const byPath = new Map(lines.map((e) => [e.path, e]));
    lines = index
      .search(query, PRUNE_TO)
      .map((c) => byPath.get(c.path))
      .filter((e): e is { path: string; title: string; summary: string } => !!e);
    indexText = render(lines);
  }

  const prompt = [
    '你是笔记库的目录导航员。给定全库目录（编号 路径 — 摘要）与用户问题，选出回答问题需要的页面。',
    '宁缺毋滥：只选确有关联的，最多 8 篇；纯关键词撞脸但主题无关的不选。',
    '只输出 JSON 数组，元素形如 {"i":3,"s":85}（i=编号，s=相关度 0-100），按相关度降序，不要解释。',
    `===用户问题===\n${query.slice(0, 1000)}`,
    `===目录开始（共 ${lines.length} 页）===`,
    indexText,
    '===目录结束===',
  ].join('\n');

  let hits: SemanticHit[] = [];
  const res = await model.chat(
    {
      model: modelName,
      messages: [
        { role: 'system', content: prompt },
        { role: 'user', content: '输出JSON。' },
      ],
      temperature: 0,
      maxOutputTokens: 8192,
    },
    () => undefined,
    signal,
  );
  const m = JSON_ARRAY_RE.exec(res.text);
  if (m) {
    const arr = JSON.parse(m[0]) as { i?: unknown; s?: unknown }[];
    hits = arr
      .map((x) => ({ i: Number(x.i), s: Number(x.s) }))
      .filter((x) => Number.isFinite(x.i) && Number.isFinite(x.s) && x.i >= 1 && x.i <= lines.length && x.s >= NAV_MIN_SCORE)
      .sort((a, b) => b.s - a.s)
      .slice(0, NAV_TOP)
      .map((x) => ({ path: lines[x.i - 1].path, title: lines[x.i - 1].title, score: x.s }));
  }

  const blocks: ContextBlock[] = [];
  let used = 0;
  for (const h of hits) {
    if (used >= budget) break;
    const note = await reader.read(h.path, signal);
    if (!note) continue;
    const body = note.content.slice(0, Math.min(PAGE_CHARS, budget - used));
    blocks.push({ label: L.context.autoRetrieved(h.path, h.score), path: h.path, content: body });
    used += body.length;
  }
  return { blocks, hits };
}
