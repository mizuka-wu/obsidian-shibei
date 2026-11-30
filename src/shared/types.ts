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
}

export const DEFAULT_SETTINGS: PluginSettings = {
  baseUrl: '',
  apiKey: '',
  model: '',
  skillDirs: [],
  autoSnapshot: true,
};
