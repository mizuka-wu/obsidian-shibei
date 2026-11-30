// shared/constants —— 全局常量。请求参数收敛为固定默认值，不开放给用户（规范 §7）
export const PLUGIN_ID = 'shibei';
export const VIEW_TYPE_AI_SIDEBAR = 'shibei-view';

/** 模型请求的固定默认参数（规范 §7：温度、最大输出做成固定默认值） */
export const DEFAULT_TEMPERATURE = 0.7;
export const DEFAULT_MAX_OUTPUT_TOKENS = 4096;

/** 上下文字符预算。超限必须明确提示，禁止静默截断（规范 §风险） */
export const DEFAULT_CONTEXT_CHAR_BUDGET = 96_000;

/** 每篇笔记快照保留份数，超出自动淘汰（规范 §6.2） */
export const SNAPSHOT_KEEP = 20;

/** vault 变化后重扫 Skill 索引的防抖 */
export const SKILL_RESCAN_DEBOUNCE_MS = 800;

/** 网络错误重试封顶（规范 §4.4） */
export const NETWORK_MAX_RETRIES = 3;
/** C-005 工具循环：一次请求内模型可连续请求工具的最大轮数（防模型不收敛死循环） */
export const MAX_TOOL_ROUNDS = 6;
/** 单个工具结果回填给模型前的截断上限（字符） */
export const TOOL_RESULT_MAX_CHARS = 16_000;

/** 交给模型做 Skill 选择前，候选压缩上限（规范 §5.2） */
export const MODEL_MATCH_CANDIDATE_LIMIT = 20;

/** 写回正文中的可识别标记前缀（HTML 注释，规范 §6.2） */
export const WRITEBACK_MARKER_PREFIX = 'shibei:writeback';

/** 直跑沙箱输出截断上限（字节），两端统一截断规则（规范 §11.3） */
export const SANDBOX_MAX_OUTPUT_BYTES = 256 * 1024;
export const SANDBOX_OUTPUT_TRUNCATED_MARK = '\n[shibei] 输出超出上限，已截断';
