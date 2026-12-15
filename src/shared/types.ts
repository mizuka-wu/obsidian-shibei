// shared/types —— 跨层纯类型与设置（规范 §2.2：shared 放类型、常量、日志）

/** 设置项保持极简，P0 只有五项（规范 §4.3） */
/** C-040：选区定位（引用胶囊标签显示 文件名:行:字，参考 Cursor） */
export interface QuoteRef {
  path?: string;
  line: number;
  ch: number;
}

/** C-051 定时触发器规格 */
export interface TriggerSpec {
  id: string;
  name: string;
  /** daily=每天 HH:MM；weekly=每周 weekday(0=周日) HH:MM */
  kind: 'daily' | 'weekly';
  hour: number;
  minute: number;
  /** weekly 用：0=周日 */
  weekday?: number;
  /** 到点要跑的指令 */
  prompt: string;
  /** 可选显式技能 */
  skillId?: string;
  enabled: boolean;
  /** 上次运行时刻（ms）；新建=创建时刻，防秒触发 */
  lastRun: number;
}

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
  /** 云扩展部署用的 wrangler 可执行文件路径（留空按常见位置探测，C-021） */
  cloudWorkerBin: string;
  /** 云扩展部署平台（C-022）：cloudflare=wrangler；custom=自建 worker-host 协议 */
  extPlatform: 'cloudflare' | 'custom';
  extCustomUrl: string;
  /** 仅本机存储，随 data.json 明文，同其他密钥口径 */
  extCustomToken: string;
  /** 独立页面访问令牌（首次启用自动生成） */
  pageToken: string;
  /** 允许模型调用内置 vault 只读工具（C-026：读/搜/列笔记，默认开） */
  vaultTools: boolean;
  /** C-039 协作 agent 表（JSON 数组：name/type(acp|exec)/command/args/env/timeoutMs）；空=不启用 run_agent */
  agentsJson: string;
  /** 记忆笔记路径（C-030：每次对话自动注入，模型可用 memory_save 沉淀；空=关） */
  memoryNote: string;
  /** C-051 定时触发器（到点自动跑指令，结果落主会话） */
  triggers: TriggerSpec[];
  /** C-054：选区入聊天快捷键（如 Mod+Shift+L；Mod=⌘/Ctrl；留空=停用）。可配置以避开 no-default-hotkeys 静态注册警告 */
  selectionHotkey: string;
  /** 允许模型调用 MCP 工具（C-005，默认关） */
  mcpEnabled: boolean;
  /** MCP 服务列表 JSON：[{name,command,args?,env?,enabled?}]（设置页文本编辑） */
  mcpServersJson: string;
  /** 沙箱后端（C-007/C-020）：auto=优先 microsandbox 失败回退直跑；micro=强制隔离；direct=开发调试；remote=HTTP 远程后端（sandboxd 或经 CF Worker 网关） */
  sandboxBackend: 'auto' | 'micro' | 'direct' | 'remote';
  /** 远程后端地址（remote 用）：http(s)://host:port 或 Worker 域名 */
  sandboxRemoteUrl: string;
  /** 沙箱默认 OCI 镜像 */
  sandboxImage: string;
  /** 微 VM 资源上限 */
  sandboxCpus: number;
  sandboxMemoryMb: number;
  sandboxDiskMb: number;
  /** C-024：启动时自动在右侧栏挂载视图（右轨出现常驻图标） */
  sidebarAutoOpen: boolean;
  /** 沙箱密钥：引用名 -> 明文值（secretRefs 解析用，仅本机存储不进日志） */
  sandboxSecretsJson: string;
  /** 远程沙箱后端访问令牌（C-020；实际值存 secrets 束，这里是透传字段） */
  sandboxRemoteToken: string;
  /** 结构化条目根目录（vault 相对路径，其下按模板分子文件夹） */
  entryRoot: string;
  /** 自动语义检索：手动上下文之外，BM25+模型重排自动补相关笔记（C-009） */
  autoSemantic: boolean;
  /** C-048：编辑器内联补全（Cursor Tab 式幽灵建议） */
  autocomplete: boolean;
  /** ACP 编辑器接入：开启后拉起本地服务，外部编辑器经 acp/shibei-acp.cjs 桥对话（C-012） */
  acpEnabled: boolean;
  /** 已安装的内置技能 slug（C-016：内置=目录，装了的才生效；vault 技能不受此表约束） */
  installedBundled: string[];
  /** 侧栏最近使用的会话 id（C-019） */
  lastSessionId: string;
}

/** 敏感字段束（变更记录 C-013）：存 ~/.config/shibei/secrets.json（0600），不再进 vault 的 data.json */
export interface SecretBundle {
  apiKey: string;
  pageToken: string;
  mcpServersJson: string;
  sandboxSecretsJson: string;
  /** 远程沙箱后端的访问令牌（C-020，仅本机存储） */
  sandboxRemoteToken: string;
}

export const DEFAULT_SETTINGS: PluginSettings = {
  baseUrl: '',
  apiKey: '',
  model: '',
  skillDirs: [],
  autoSnapshot: true,
  standalonePage: false,
  sidebarAutoOpen: true,
  standalonePort: 38477,
  pageToken: '',
  vaultTools: true,
  agentsJson: '[{"name":"codex","type":"exec","command":"codex","args":["exec","--skip-git-repo-check","{task}"]}]',
  memoryNote: '拾贝记忆.md',
  triggers: [],
  selectionHotkey: 'Mod+Shift+L',
  mcpEnabled: false,
  mcpServersJson: '[]',
  sandboxBackend: 'auto',
  sandboxRemoteUrl: '',
  sandboxRemoteToken: '',
  sandboxImage: 'python:3.12-slim',
  sandboxCpus: 1,
  sandboxMemoryMb: 512,
  sandboxDiskMb: 1024,
  sandboxSecretsJson: '{}',
  entryRoot: '条目',
  autoSemantic: true,
  autocomplete: true,
  acpEnabled: false,
  installedBundled: [],
  lastSessionId: 'main',
  cloudWorkerBin: '',
  extPlatform: 'cloudflare',
  extCustomUrl: '',
  extCustomToken: '',
};
