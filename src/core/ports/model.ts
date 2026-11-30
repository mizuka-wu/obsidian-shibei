// core/ports/model —— 模型端口：流式回调 + 取消传到底层（规范 §3.2 ModelPort、§7）
export type ChatRole = 'system' | 'user' | 'assistant' | 'tool';

export interface ChatMessage {
  role: ChatRole;
  content: string;
  /** assistant 专用：模型请求的工具调用（C-005 工具循环；与会话展示历史无关，仅管线内使用） */
  toolCalls?: ToolCall[];
  /** tool 消息专用：对应的调用 id 与工具名 */
  toolCallId?: string;
  toolName?: string;
}

/** 工具定义：P0 保留在签名里但不启用（MCP/工具调用是 P2，接口留位不扩参数） */
export interface ToolDefinition {
  name: string;
  description: string;
  /** JSON Schema */
  parameters: unknown;
}

export interface ToolCall {
  id: string;
  name: string;
  /** 累积完整后的 JSON 字符串，结构校验在 core 边界做 */
  argsJson: string;
}

/** 流式增量。各家格式差异（message 内嵌 vs 独立字段）由 provider 适配层抹平 */
export type ModelStreamDelta =
  | { type: 'text'; text: string }
  | { type: 'tool_call'; id: string; name?: string; argsJsonChunk?: string };

export interface Usage {
  promptTokens?: number;
  completionTokens?: number;
}

export type FinishReason = 'stop' | 'cancelled' | 'overflow' | 'error';

export interface ModelChatResult {
  text: string;
  toolCalls: ToolCall[];
  usage?: Usage;
  finish: FinishReason;
}

export interface ChatOptions {
  model: string;
  messages: ChatMessage[];
  tools?: ToolDefinition[];
  temperature: number;
  maxOutputTokens: number;
}

export interface ModelPort {
  /** 必须流式；signal 取消必须中断底层请求，不允许只丢结果 */
  chat(opts: ChatOptions, onDelta: (d: ModelStreamDelta) => void, signal?: AbortSignal): Promise<ModelChatResult>;
  /** 读取当前提供方可用模型（仅用户点击时调用，onload 禁止网络） */
  listModels(signal?: AbortSignal): Promise<string[]>;
}

/** provider 工厂：注册扩展点用（规范 §4.2） */
export interface ModelProviderConfig {
  baseUrl: string;
  apiKey: string;
}
