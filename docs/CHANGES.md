# 变更记录（规范 §10 变更流程）

## C-001 · 2026-11-30 · 模型接入层实现改用 Vercel AI SDK

- **改动内容**：`adapters/providers/openai-compat.ts` 的流式解析、SSE 分块拼接、工具调用格式归一，从手写实现改为委托 Vercel AI SDK（`ai@7` + `@ai-sdk/openai-compatible@3`）。`listModels`（GET /models 发现）仍由本层直接实现。
- **原因**：用户决策——provider 直接走 ai 库，按供应商模型类型自行适配，避免重复造各家兼容轮子。
- **波及模块**：仅 adapters 层内部。`ModelPort` 接口签名、事件结构、错误四类分类均不变，core 与 ui 零改动（这正是端口抽象的意义）。
- **规范偏离说明**（§2.3"避免引入体积大的库"）：AI SDK 引入约百 KB 级 bundle 体积，属于"建议"级偏离，按 §2.3 要求在提交说明记录：换来的是各家 provider 差异的官方维护实现。
- **配套**：`@ai-sdk` 的 API 错误经鸭子类型（statusCode）映射回四类错误；`finish_reason=length` 显式报 overflow，不做静默处理。
