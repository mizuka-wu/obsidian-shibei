// core/ports/tools —— 工具端口（变更 C-005）：一组工具的提供方（如一个 MCP 服务）。
// core 只认这个契约；MCP/内置工具/builtin 都是 adapters 提供的实现。权限门控在 pipeline。
import type { ToolDefinition } from './model';

export interface ToolPort {
  /** 工具来源类别（C-026）：vault=内置笔记只读工具（Skill 须 read 权限）；缺省=mcp（须 mcp 权限） */
  readonly kind?: 'vault' | 'mcp' | 'agent';
  /** 服务名（工具命名空间前缀，避免不同服务重名） */
  readonly serverName: string;
  listTools(signal?: AbortSignal): Promise<ToolDefinition[]>;
  /** 入参为模型给的 JSON 字符串原文——解析失败也返回给模型的错误文本，不抛崩管线 */
  callTool(name: string, argsJson: string, signal?: AbortSignal): Promise<string>;
  dispose(): void;
}
