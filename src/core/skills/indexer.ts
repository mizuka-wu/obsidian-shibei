// core/skills/indexer —— Skill 索引缓存（规范 §5.2：启动扫描建索引，vault 变化防抖重扫，不每次请求全量扫）
import type { SkillSourceProvider, Skill, SkillSummary } from './types';
import { Registry } from '../registry';

export class SkillIndexer {
  private summaries: SkillSummary[] = [];

  constructor(private readonly sources: Registry<SkillSourceProvider>) {}

  /** vault 事件防抖后由 main 调用；重建索引 */
  async reload(signal?: AbortSignal): Promise<SkillSummary[]> {
    const next: SkillSummary[] = [];
    const seen = new Set<string>();
    for (const { value: source } of this.sources.list()) {
      const found = await source.load(signal);
      for (const s of found) {
        if (seen.has(s.id)) continue; // 幂等：同 id 先到先得
        seen.add(s.id);
        next.push(s);
      }
    }
    this.summaries = next;
    return [...next];
  }

  list(): SkillSummary[] {
    return [...this.summaries];
  }

  get(id: string): SkillSummary | undefined {
    return this.summaries.find((s) => s.id === id);
  }

  /** 执行时才加载正文指令，不把整个文件夹倒进上下文（规范 §5.3） */
  async loadFull(id: string, signal?: AbortSignal): Promise<Skill | undefined> {
    const summary = this.get(id);
    if (!summary) return undefined;
    const source = this.sources.get(summary.sourceType);
    if (!source) return undefined;
    const instructions = await source.readInstructions(summary, signal);
    return { ...summary, instructions };
  }

  dispose(): void {
    this.summaries = [];
  }
}
