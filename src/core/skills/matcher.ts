// core/skills/matcher —— Skill 匹配（规范 §5.2）
// 显式选择直接命中；未选择时把描述列表交给模型做轻量选择；匹配失败按普通对话处理，不报错。
import type { ModelPort } from '../ports/model';
import type { SkillSummary } from './types';
import { MODEL_MATCH_CANDIDATE_LIMIT, DEFAULT_TEMPERATURE } from '../../shared/constants';

export async function matchSkill(
  input: string,
  explicitId: string | undefined,
  index: SkillSummary[],
  models: ModelPort,
  model: string,
  signal?: AbortSignal,
): Promise<SkillSummary | undefined> {
  if (explicitId) {
    const s = index.find((x) => x.id === explicitId);
    if (s) return s;
    // 显式指定的 Skill 已消失（被改名/删除）：按普通对话继续，不报错
  }
  if (index.length === 0) return undefined;

  // 数量多时先按标签/目录粗筛压到 20 个以内（规范 §5.2 第4条）。P0 粗筛 = 输入词命中 name/tags/path
  let candidates = index;
  if (candidates.length > MODEL_MATCH_CANDIDATE_LIMIT) {
    const words = input.split(/\s+/).filter((w) => w.length > 1);
    const scored = candidates
      .map((s) => {
        const hay = `${s.name} ${s.path} ${s.tags.join(' ')}`;
        const score = words.reduce((n, w) => n + (hay.includes(w) ? 1 : 0), 0);
        return { s, score };
      })
      .sort((a, b) => b.score - a.score);
    candidates = scored.slice(0, MODEL_MATCH_CANDIDATE_LIMIT).map((x) => x.s);
  }

  const listing = candidates.map((s) => `- ${s.id}: ${s.description}`).join('\n');
  const prompt =
    `你是技能路由器。根据用户输入，从以下技能中选出唯一合适的技能。\n\n${listing}\n\n` +
    `用户输入：${input}\n\n` +
    `规则：只能回复一个技能 id 原样返回；没有合适技能时回复 NONE。不要解释。`;

  try {
    const res = await models.chat(
      {
        model,
        messages: [{ role: 'user', content: prompt }],
        temperature: DEFAULT_TEMPERATURE,
        maxOutputTokens: 128,
      },
      () => undefined,
      signal,
    );
    const answer = res.text.trim();
    if (!answer || answer.toUpperCase().startsWith('NONE')) return undefined;
    const hit = candidates.find((s) => answer.includes(s.id) || answer === s.name);
    return hit; // 未命中按普通对话处理（规范 §5.2 第3条）
  } catch {
    return undefined; // 匹配用的轻量调用失败不打扰用户，按普通对话处理
  }
}
