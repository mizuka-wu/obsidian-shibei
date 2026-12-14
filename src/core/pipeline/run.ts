// core/pipeline/run —— 一次请求的完整编排（规范 §2.2 pipeline/、§3.3、§4.4）
// 阶段：装配上下文 → 匹配 Skill → 调用模型 → 生成写回计划。全部接受 AbortSignal 并传到底层。
import type { RunRequest, RunResult } from '../ports/index';
import type { RunEventListener, RunStage } from '../ports/events';
import { AppError, isAbortError } from '../ports/errors';
import type { CoreDeps } from '../deps';
import { assembleContext } from '../context/assembler';
import { retrieveSemantic, SemanticIndex } from '../context/semantic';
import type { SemanticHit } from '../context/semantic';
import { matchSkill } from '../skills/matcher';
import { buildMessages } from './prompt';
import { parseReplyPlan, buildSelectionRewritePlan } from '../patch/plan';
import type { WritebackPlan } from '../ports/writeback';
import { DEFAULT_TEMPERATURE, DEFAULT_MAX_OUTPUT_TOKENS, DEFAULT_CONTEXT_CHAR_BUDGET, NETWORK_MAX_RETRIES, MAX_TOOL_ROUNDS, TOOL_RESULT_MAX_CHARS } from '../../shared/constants';
import type { ToolPort } from '../ports/tools';
import type { ToolDefinition, ChatMessage, ToolCall } from '../ports/model';
import type { Skill } from '../skills/types';
import { L } from '../../shared/locale';

/** 带取消的 sleep：重试指数退避用；signal 中断时立刻抛 AbortError */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = window.setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        window.clearTimeout(t);
        reject(new DOMException('Aborted', 'AbortError'));
      },
      { once: true },
    );
  });
}

interface ToolRoute {
  port: ToolPort;
  realName: string;
}

/**
 * 收集本轮可用工具（C-005/C-026）。门控按工具类别：
 * ① 全局开关：mcp 类看 mcpEnabled，vault 类（内置笔记只读工具）看 vaultTools；
 * ② 命中 Skill 且其声明了 permissions 时：vault 工具须 'read'、MCP 工具须 'mcp'
 * （规范 §6.1 精神：能力不超出 Skill 声明的范围）。工具名加 `服务名__` 前缀防重名。
 * 单个服务枚举失败只警告跳过，不阻塞对话。
 */
async function collectTools(
  deps: CoreDeps,
  settings: ReturnType<CoreDeps['settings']>,
  skill: Skill | undefined,
  signal?: AbortSignal,
): Promise<{ defs: ToolDefinition[]; routes: Map<string, ToolRoute> }> {
  const routes = new Map<string, ToolRoute>();
  const defs: ToolDefinition[] = [];
  if (!settings.mcpEnabled && !settings.vaultTools && !settings.agentsJson) return { defs, routes };
  for (const port of await deps.toolPorts(signal)) {
    const kind = port.kind ?? 'mcp';
    if (kind === 'vault' && !settings.vaultTools) continue;
    if (kind === 'mcp' && !settings.mcpEnabled) continue;
    if (kind === 'agent' && !settings.agentsJson) continue;
    const need = kind === 'vault' ? 'read' : 'mcp';
    if (skill && skill.permissions.length > 0 && !skill.permissions.includes(need)) continue;
    try {
      for (const t of await port.listTools(signal)) {
        const prefixed = `${port.serverName}__${t.name}`;
        routes.set(prefixed, { port, realName: t.name });
        defs.push({ ...t, name: prefixed });
      }
    } catch (e) {
      deps.logger.warn(`MCP 服务「${port.serverName}」枚举工具失败，本轮跳过`, { error: String(e) });
    }
  }
  if (defs.length > 0) deps.logger.info(`本轮可用工具 ${defs.length} 个`);
  return { defs, routes };
}

/** 语义索引随 deps 生命周期驻内存（core 不碰 fs，失效靠 mtime） */
const semanticIndexes = new WeakMap<CoreDeps, SemanticIndex>();
export function semanticIndexFor(deps: CoreDeps): SemanticIndex {
  let idx = semanticIndexes.get(deps);
  if (!idx) {
    idx = new SemanticIndex();
    semanticIndexes.set(deps, idx);
  }
  return idx;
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

  // 1.1 自动语义检索（C-010 agent-wiki 目录导航）：手动上下文之外补相关笔记；失败静默降级绝不断对话
  let autoContext: SemanticHit[] = [];
  if (settings.autoSemantic && request.mode === 'chat') {
    try {
      const remaining = DEFAULT_CONTEXT_CHAR_BUDGET - ctx.charCount;
      if (remaining > 300) {
        const { blocks, hits } = await retrieveSemantic(
          deps.reader, semanticIndexFor(deps), modelPort, settings.model, request.input, remaining, signal,
        );
        for (const b of blocks) {
          ctx.blocks.push(b);
          ctx.charCount += b.content.length;
        }
        autoContext = hits;
        if (hits.length) deps.logger.info(`自动语义检索注入 ${hits.length} 篇`, { paths: hits.map((h) => h.path) });
      }
    } catch (e) {
      if (signal?.aborted) throw e;
      deps.logger.warn('自动语义检索失败，本轮跳过', { error: String(e) });
    }
  }

  // 1.2 长期记忆注入（C-030）：记忆笔记整篇进上下文（截断保护），失败静默跳过
  const memoryPath = settings.memoryNote.trim();
  if (memoryPath) {
    try {
      const note = await deps.reader.read(memoryPath, signal);
      if (note && note.content.trim()) {
        const content = note.content.length > 4000 ? note.content.slice(0, 4000) + '\n…（记忆超长已截断）' : note.content;
        ctx.blocks.push({ label: '用户记忆（长期积累，可用 memory_save 沉淀新记忆）', content });
        ctx.charCount += content.length;
      }
    } catch (e) {
      if (signal?.aborted) throw e;
      deps.logger.warn('记忆笔记读取失败，本轮跳过', { error: String(e) });
    }
  }

  // 2. Skill 匹配（失败按普通对话继续）
  stage('match-skill');
  const summary = await matchSkill(request.input, request.skillId, deps.indexer.list(), modelPort, settings.model, signal);
  const skill = summary ? await deps.indexer.loadFull(summary.id, signal) : undefined;

  // 3. 调模型（流式 + 网络类错误指数退避重试封顶；C-005：模型请求工具调用时进入多轮工具循环）
  stage('call-model');
  const { defs: toolDefs, routes } = await collectTools(deps, settings, skill, signal);
  const messages = buildMessages(session.messages, ctx.blocks, skill, request.mode, request.input, toolDefs.length > 0);
  const working: ChatMessage[] = [...messages];
  let modelText = '';
  let finish: RunResult['finish'];
  let usage: RunResult['usage'];

  // 多轮：模型回 toolCalls → 执行 → 结果回填 → 再调模型；直到纯文本答案或轮次封顶
  for (let round = 0; ; round++) {
    let roundText = '';
    let toolCalls: ToolCall[] = [];
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await modelPort.chat(
          {
            model: settings.model,
            messages: working,
            tools: toolDefs.length > 0 ? toolDefs : undefined,
            temperature: DEFAULT_TEMPERATURE,
            maxOutputTokens: DEFAULT_MAX_OUTPUT_TOKENS,
          },
          (d) => {
            if (d.type === 'text') {
              roundText += d.text;
              emit({ type: 'token', requestId, text: d.text });
            }
            // tool_call 增量由 provider 累积完整后在返回值里给出，这里不消费半截参数
          },
          signal,
        );
        roundText = res.text;
        toolCalls = res.toolCalls;
        usage = res.usage ?? usage;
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
    if (roundText) modelText += (modelText ? '\n' : '') + roundText;
    if (finish === 'cancelled' || toolCalls.length === 0) break;
    if (round >= MAX_TOOL_ROUNDS) {
      throw new AppError('content', `工具调用达到 ${MAX_TOOL_ROUNDS} 轮上限，模型没有收敛。`, {
        hint: '通常是模型反复重试同一个失败工具',
        nextStep: '检查 MCP 服务与工具描述；缩小任务后重试。',
        retriable: false,
      });
    }

    working.push({ role: 'assistant', content: roundText, toolCalls });
    for (const tc of toolCalls) {
      const route = routes.get(tc.name);
      const server = route?.port.serverName ?? tc.name.split('__')[0] ?? '?';
      emit({ type: 'tool', requestId, server, tool: tc.name, status: 'start', args: tc.argsJson.slice(0, 120) });
      let out: string;
      try {
        if (!route) throw new AppError('content', `未知工具 ${tc.name}`, { retriable: false });
        out = await route.port.callTool(route.realName, tc.argsJson, signal);
        emit({ type: 'tool', requestId, server, tool: tc.name, status: 'done', detail: out.slice(0, 120) });
      } catch (e) {
        if (isAbortError(e)) throw e;
        out = `工具调用失败：${e instanceof Error ? e.message : String(e)}`;
        emit({ type: 'tool', requestId, server, tool: tc.name, status: 'error', detail: out.slice(0, 120) });
      }
      if (out.length > TOOL_RESULT_MAX_CHARS) out = `${out.slice(0, TOOL_RESULT_MAX_CHARS)}\n…（结果超限截断）`;
      working.push({ role: 'tool', content: out, toolCallId: tc.id, toolName: route?.realName ?? tc.name });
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

  return { requestId, replyText, skillId: skill?.id, plan, usage, finish, autoContext: autoContext.length ? autoContext : undefined };
}
