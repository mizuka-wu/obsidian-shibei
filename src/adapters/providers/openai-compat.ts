// adapters/providers/openai-compat —— 模型接入实现（规范 §7）。
// v0.1.1 变更（docs/CHANGES.md C-001）：流式解析与各家格式差异不再手写，
// 改由 Vercel AI SDK（ai + @ai-sdk/openai-compatible）承担；ModelPort 契约保持不变，core 零改动。
// 本文件只剩三件事：端口↔SDK 的转换、状态码到四类错误的映射、取消信号的传递。
import { streamText, jsonSchema } from 'ai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type {
  ChatMessage,
  ChatOptions,
  ModelChatResult,
  ModelPort,
  ModelProviderConfig,
  ModelStreamDelta,
  ToolCall,
} from '../../core/ports/model';
import { AppError, isAbortError } from '../../core/ports/errors';
import { httpOnce } from '../http-client';
import { L } from '../../shared/locale';

function safeJsonParse(s: string): Record<string, unknown> {
  try {
    return JSON.parse(s) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/**
 * core ChatMessage[] → ai SDK model messages（C-005）。
 * assistant 的工具调用与 tool 结果按 SDK 的 part 结构映射；SDK 版本类型漂移用结构对齐。
 */
function toSdkMessages(rest: ChatMessage[]): never[] {
  return rest.map((m) => {
    if (m.role === 'user') return { role: 'user', content: m.content };
    if (m.role === 'tool')
      return {
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: m.toolCallId ?? '',
            toolName: m.toolName ?? '',
            output: { type: 'text', value: m.content },
          },
        ],
      };
    // assistant：文本 part + 工具调用 part
    const parts: unknown[] = [];
    if (m.content) parts.push({ type: 'text', text: m.content });
    for (const tc of m.toolCalls ?? []) {
      parts.push({ type: 'tool-call', toolCallId: tc.id, toolName: tc.name, input: safeJsonParse(tc.argsJson) });
    }
    return { role: 'assistant', content: parts.length > 0 ? parts : m.content || ' ' };
  }) as never[];
}

/** core ToolDefinition[] → ai tools 记录（不给 execute：执行循环在 core，SDK 只负责协议编解码） */
function toSdkTools(tools: NonNullable<ChatOptions['tools']>): Record<string, { description?: string; inputSchema: ReturnType<typeof jsonSchema> }> {
  const out: Record<string, { description?: string; inputSchema: ReturnType<typeof jsonSchema> }> = {};
  for (const t of tools) {
    out[t.name] = { description: t.description, inputSchema: jsonSchema(t.parameters as object) };
  }
  return out;
}

function mapStatusToError(status: number, bodyText: string): AppError {
  const snippet = bodyText.slice(0, 300);
  if (status === 401 || status === 403) {
    return new AppError('config', `鉴权失败（HTTP ${status}）`, {
      hint: 'API key 无效或没有该模型权限',
      nextStep: '到设置页检查 API Key 与模型名。',
      retriable: false,
    });
  }
  if (status === 404) {
    return new AppError('config', '接口或模型不存在（HTTP 404）', {
      hint: 'baseURL 结尾通常应带 /v1；模型名要与服务端列表一致',
      nextStep: '检查 baseURL 与模型名后重试。',
      retriable: false,
    });
  }
  if (status === 400 && /context|token|length/i.test(snippet)) {
    return new AppError('content', '模型端报上下文超限（HTTP 400）', {
      hint: snippet,
      nextStep: '缩小 @笔记 或文件夹范围。本插件不做静默截断。',
      retriable: false,
    });
  }
  if (status === 429 || status >= 500) {
    return new AppError('network', L.error.network(status), {
      hint: status === 429 ? '触发限流' : '服务端异常',
      nextStep: '稍后重试（已自动做指数退避，封顶三次）。',
    });
  }
  return new AppError('network', L.error.network(status), { hint: snippet, nextStep: '检查网络与 baseURL。' });
}

/** SDK 抛出的 API 错误带 statusCode（APICallError），鸭子类型识别，避免多引一个包 */
function mapUnknownError(e: unknown): AppError {
  if (
    e instanceof Error &&
    'statusCode' in e &&
    typeof (e as { statusCode?: unknown }).statusCode === 'number'
  ) {
    const status = (e as { statusCode: number }).statusCode;
    return mapStatusToError(status, e.message);
  }
  return new AppError('network', e instanceof Error ? e.message : String(e), {
    hint: '连接失败或超时',
    nextStep: '检查网络与 baseURL。',
  });
}

/** core 的 ChatMessage[] → system 单独提出，其余保持 user/assistant */
function splitMessages(messages: ChatMessage[]): { system: string; rest: ChatMessage[] } {
  const systems = messages.filter((m) => m.role === 'system').map((m) => m.content);
  const rest = messages.filter((m) => m.role !== 'system');
  return { system: systems.join('\n\n'), rest };
}

export function createOpenAiCompatProvider(cfg: ModelProviderConfig): ModelPort {
  const base = cfg.baseUrl.replace(/\/+$/, '');
  const provider = createOpenAICompatible({
    name: 'shibei',
    baseURL: base,
    apiKey: cfg.apiKey,
  });

  async function chat(
    opts: ChatOptions,
    onDelta: (d: ModelStreamDelta) => void,
    signal?: AbortSignal,
  ): Promise<ModelChatResult> {
    let text = '';
    const { system, rest } = splitMessages(opts.messages);

    try {
      const result = streamText({
        model: provider.chatModel(opts.model),
        instructions: system,
        messages: toSdkMessages(rest),
        tools: opts.tools && opts.tools.length > 0 ? toSdkTools(opts.tools) : undefined,
        temperature: opts.temperature,
        maxOutputTokens: opts.maxOutputTokens,
        abortSignal: signal, // 真取消：SDK 中断底层 fetch（A8）
      });

      for await (const delta of result.textStream) {
        text += delta;
        onDelta({ type: 'text', text: delta });
      }

      const usage = await result.usage;
      const finishReason = await result.finishReason;
      const sdkToolCalls = await result.toolCalls;
      const toolCalls: ToolCall[] = sdkToolCalls.map((tc) => ({
        id: tc.toolCallId,
        name: tc.toolName,
        argsJson: JSON.stringify(tc.input ?? {}),
      }));

      // 输出被 max_tokens 截断 → 报 overflow，不假装正常结束（A8 精神：不静默）
      if (finishReason === 'length') {
        throw new AppError('content', '模型输出达到 max_tokens 上限被截断。', {
          hint: '回答太长或任务太重',
          nextStep: '让模型分段输出，或缩小改写范围。',
          retriable: false,
        });
      }
      return {
        text,
        toolCalls,
        usage: { promptTokens: usage.inputTokens, completionTokens: usage.outputTokens },
        finish: 'stop',
      };
    } catch (e) {
      if (signal?.aborted || isAbortError(e)) {
        return { text, toolCalls: [], finish: 'cancelled' }; // 底层已中断，保留已收部分
      }
      if (e instanceof AppError) throw e;
      throw mapUnknownError(e);
    }
  }

  /** 模型列表发现不在 AI SDK 职责内，仍由本层直接 GET /models */
  async function listModels(signal?: AbortSignal): Promise<string[]> {
    const res = await httpOnce(
      {
        url: `${base}/models`,
        method: 'GET',
        headers: { Authorization: `Bearer ${cfg.apiKey}` },
      },
      signal,
    );
    if (res.status >= 400) throw mapStatusToError(res.status, res.bodyText);
    const data = JSON.parse(res.bodyText) as { data?: Array<{ id: string }> };
    return (data.data ?? []).map((m) => m.id).sort();
  }

  return { chat, listModels };
}
