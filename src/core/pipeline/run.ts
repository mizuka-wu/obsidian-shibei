// core/pipeline/run —— 一次请求的完整编排（规范 §2.2 pipeline/、§3.3、§4.4）
// 阶段：装配上下文 → 匹配 Skill → 调用模型 → 生成写回计划。全部接受 AbortSignal 并传到底层。
import type { RunRequest, RunResult } from '../ports/index';
import type { RunEventListener, RunStage } from '../ports/events';
import { AppError, isAbortError } from '../ports/errors';
import type { CoreDeps } from '../deps';
import { assembleContext } from '../context/assembler';
import { matchSkill } from '../skills/matcher';
import { buildMessages } from './prompt';
import { parseReplyPlan, buildSelectionRewritePlan } from '../patch/plan';
import type { WritebackPlan } from '../ports/writeback';
import { DEFAULT_TEMPERATURE, DEFAULT_MAX_OUTPUT_TOKENS, DEFAULT_CONTEXT_CHAR_BUDGET, NETWORK_MAX_RETRIES } from '../../shared/constants';
import { L } from '../../shared/locale';

/** 带取消的 sleep：重试指数退避用；signal 中断时立刻抛 AbortError */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(new DOMException('Aborted', 'AbortError'));
      },
      { once: true },
    );
  });
}

export async function executeRun(
  deps: CoreDeps,
  request: RunRequest,
  requestId: string,
  emit: RunEventListener,
  signal?: AbortSignal,
): Promise<RunResult> {
  const settings = deps.settings();
  // 配置守卫：缺配置不发请求（规范 §4.4 配置错误）
  if (!settings.baseUrl.trim()) throw new AppError('config', L.error.configMissing('baseURL'), { nextStep: '打开设置页填写接口 baseURL。' });
  if (!settings.apiKey.trim()) throw new AppError('config', L.error.configMissing('API Key'), { nextStep: '打开设置页填写密钥。' });
  if (!settings.model.trim()) throw new AppError('config', L.error.configMissing('模型名'), { nextStep: '打开设置页填写模型名。' });

  const stage = (s: RunStage) => emit({ type: 'stage', requestId, stage: s });
  const session = deps.sessions.getOrCreate(request.sessionId);
  const modelPort = deps.resolveModelProvider();

  // 1. 装配上下文（超限会抛 content 错误，绝不静默截断）
  stage('assemble-context');
  const ctx = await assembleContext(
    request.context,
    { reader: deps.reader, writeback: deps.writeback },
    DEFAULT_CONTEXT_CHAR_BUDGET,
    signal,
  );

  // 2. Skill 匹配（失败按普通对话继续）
  stage('match-skill');
  const summary = await matchSkill(request.input, request.skillId, deps.indexer.list(), modelPort, settings.model, signal);
  const skill = summary ? await deps.indexer.loadFull(summary.id, signal) : undefined;

  // 3. 调模型（流式 + 网络类错误指数退避重试封顶）
  stage('call-model');
  const messages = buildMessages(session.messages, ctx.blocks, skill, request.mode, request.input);
  let modelText = '';
  let finish: RunResult['finish'] = 'stop';
  let usage: RunResult['usage'];
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await modelPort.chat(
        {
          model: settings.model,
          messages,
          temperature: DEFAULT_TEMPERATURE,
          maxOutputTokens: DEFAULT_MAX_OUTPUT_TOKENS,
        },
        (d) => {
          if (d.type === 'text') {
            modelText += d.text;
            emit({ type: 'token', requestId, text: d.text });
          }
          // tool_call 增量：P0 不消费，接口已留位
        },
        signal,
      );
      modelText = res.text;
      usage = res.usage;
      finish = res.finish;
      break;
    } catch (e) {
      if (isAbortError(e)) {
        finish = 'cancelled';
        break;
      }
      if (e instanceof AppError && e.cls === 'network' && e.retriable && attempt < NETWORK_MAX_RETRIES) {
        deps.logger.warn('模型调用网络错误，准备重试', { attempt: attempt + 1, message: e.message });
        await sleep(500 * 2 ** attempt, signal);
        continue;
      }
      throw e; // 配置/内容/写回类与超限重试直接上抛，由 service 转事件
    }
  }

  // 4. 生成写回计划
  stage('make-plan');
  let replyText = modelText;
  let plan: WritebackPlan | undefined;
  if (finish === 'cancelled') {
    // 取消保留已收到的部分文本，不生成计划
  } else if (request.mode === 'rewrite-selection') {
    const active = await deps.writeback.getActiveEditorInfo(signal);
    if (active?.hasSelection) {
      plan = buildSelectionRewritePlan(active.notePath, modelText.trim(), deps.ids);
      replyText = `已生成选区改写，请在下方确认应用。（Ctrl+Z 可撤销）\n\n${modelText.trim()}`;
    }
  } else {
    const parsed = parseReplyPlan(modelText, deps.ids);
    replyText = parsed.cleanText;
    plan = parsed.plan;
    if (plan) {
      // 计划生成阶段就校验 Skill 权限与位置有效性（规范 §6.1），不合法直接报错
      const { validatePlan } = await import('../patch/validate');
      plan = await validatePlan(plan, skill, { reader: deps.reader, writeback: deps.writeback }, signal);
    }
  }

  // 会话历史：存展示文本与原始输入，多轮指代保持（A1）
  deps.sessions.append(request.sessionId, { role: 'user', content: request.input });
  if (finish !== 'cancelled' && replyText) {
    deps.sessions.append(request.sessionId, { role: 'assistant', content: replyText });
  }

  return { requestId, replyText, skillId: skill?.id, plan, usage, finish };
}
