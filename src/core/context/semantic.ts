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
const TOP_K = 5;
const MIN_SCORE = 55;
const SNIPPET_CHARS = 260;
const BLOCK_CHARS = 1200;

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
  len: number;
  tf: Map<string, number>;
  titleSet: Set<string>;
}

export interface Candidate {
  path: string;
  title: string;
  score: number;
  snippet: string;
}

function buildDoc(path: string, content: string): DocEntry {
  const title = path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '');
  const tokens = tokenize(`${title}\n${title}\n${content}`);
  const tf = new Map<string, number>();
  for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
  return { path, title, len: tokens.length, tf, titleSet: new Set(tokenize(title)) };
}

/** 从正文里取命中最靠前的查询词附近窗口做摘要 */
function makeSnippet(content: string, queryTokens: string[]): string {
  let best = -1;
  const lower = content.toLowerCase();
  for (const t of queryTokens) {
    if (t.length < 2) continue;
    const idx = lower.indexOf(t);
    if (idx >= 0 && (best < 0 || idx < best)) best = idx;
  }
  if (best < 0) return content.slice(0, SNIPPET_CHARS);
  const start = Math.max(0, best - 80);
  return (start > 0 ? '…' : '') + content.slice(start, start + SNIPPET_CHARS).trim() + '…';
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
      if (s > 0) scored.push({ path: d.path, title: d.title, score: s, snippet: '' });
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

/** 检索全链路：确保索引 → BM25 候选 → 模型重排 → 读正文成块（budget 内），失败由调用方兜底 */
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
  const cands = index.search(query);
  if (cands.length === 0) return { blocks: [], hits: [] };

  // 补 snippet（只读入围候选，省 IO）
  for (const c of cands) {
    const note = await reader.read(c.path, signal);
    c.snippet = note ? makeSnippet(note.content, tokenize(query)) : '';
  }

  const listText = cands.map((c, i) => `#${i + 1} ${c.path}\n${c.snippet.replace(/\n/g, ' ')}`).join('\n\n');
  const prompt = [
    '你是笔记检索重排器。判断每篇候选与用户问题的相关度（0-100，100=直接回答所需）。',
    '只输出 JSON 数组，元素形如 {"i":1,"s":85}，按相关度降序，不要解释。',
    `===用户问题===\n${query.slice(0, 1000)}`,
    '===候选开始===',
    listText.slice(0, 12000),
    '===候选结束===',
  ].join('\n');

  let hits: SemanticHit[] = [];
  try {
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
        .filter((x) => Number.isFinite(x.i) && Number.isFinite(x.s) && x.i >= 1 && x.i <= cands.length && x.s >= MIN_SCORE)
        .sort((a, b) => b.s - a.s)
        .slice(0, TOP_K)
        .map((x) => ({ path: cands[x.i - 1].path, title: cands[x.i - 1].title, score: x.s }));
    }
  } catch (e) {
    // 重排失败退回 BM25 前 3（宁缺毋滥：分数门槛交给候选原始名次）
    hits = cands.slice(0, 3).map((c) => ({ path: c.path, title: c.title, score: Math.round(c.score * 10) }));
    void e;
  }

  const blocks: ContextBlock[] = [];
  let used = 0;
  for (const h of hits) {
    if (used >= budget) break;
    const note = await reader.read(h.path, signal);
    if (!note) continue;
    const body = note.content.slice(0, Math.min(BLOCK_CHARS, budget - used));
    blocks.push({ label: L.context.autoRetrieved(h.path, h.score), path: h.path, content: body });
    used += body.length;
  }
  return { blocks, hits };
}
