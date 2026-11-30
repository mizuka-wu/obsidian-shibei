# 密钥存储（C-013）

## 为什么不在 data.json

Obsidian `saveData` 写进 vault 的 `.obsidian/plugins/shibei/data.json`——mizuka vault 在 iCloud 上，等于**密钥跟着同步上云**，违反规范"仅本机明文存储"红线。规范原文没预料 iCloud vault 场景，这里补牢。

## 现状

`adapters/secret-store.ts`，敏感四项落 `~/.config/shibei/secrets.json`：

- 目录 `0700`，文件 `0600`（写后 chmod 强制）
- 四项：`apiKey / pageToken / mcpServersJson / sandboxSecretsJson`
- 首次加载：secrets 文件为准合并；data.json 残留旧值 → 一次性搬家 + 清零重写（本地清零后 iCloud 副本被同步覆盖）
- 无 node fs 的环境（移动端）回退旧写法

用户定向原话：**「就用户目录的 .config 啊」**——否决 Application Support 方案。

## provider 收口到 magpie

推荐配置：baseUrl `http://127.0.0.1:3425/v1`（本机 magpie 网关）、key 填 magpie 网关 key、模型名带 `omlx/` 前缀。**真实模型密钥只存 magpie 一家**，拾贝的白捡配额统计、模型热切、跨机 lanKey 共享。MCP 暂由 magpie 之外的口直连（magpie 无 MCP 托管），server 密钥同样进 secrets 文件收口。

## 日志脱敏

`adapters/logger.ts` 对已知密钥做 scrub；密钥永不进入模型上下文。
