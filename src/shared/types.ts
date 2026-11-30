// shared/types —— 跨层纯类型与设置（规范 §2.2：shared 放类型、常量、日志）

/** 设置项保持极简，P0 只有五项（规范 §4.3） */
export interface PluginSettings {
  /** OpenAI 兼容接口 baseURL */
  baseUrl: string;
  /** 用户自填 key，本机明文存储，不代转 */
  apiKey: string;
  /** 模型名 */
  model: string;
  /** Skill 目录路径，可多个（vault 内相对路径） */
  skillDirs: string[];
  /** 写回前自动快照 */
  autoSnapshot: boolean;
  /** 独立页面服务（C-003：localhost 第二客户端，默认关） */
  standalonePage: boolean;
  /** 独立页面端口 */
  standalonePort: number;
  /** 独立页面访问令牌（首次启用自动生成） */
  pageToken: string;
  /** 允许模型调用 MCP 工具（C-005，默认关） */
  mcpEnabled: boolean;
  /** MCP 服务列表 JSON：[{name,command,args?,env?,enabled?}]（设置页文本编辑） */
  mcpServersJson: string;
}

export const DEFAULT_SETTINGS: PluginSettings = {
  baseUrl: '',
  apiKey: '',
  model: '',
  skillDirs: [],
  autoSnapshot: true,
  standalonePage: false,
  standalonePort: 38477,
  pageToken: '',
  mcpEnabled: false,
  mcpServersJson: '[]',
};
