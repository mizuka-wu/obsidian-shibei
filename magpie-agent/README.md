# shibei-magpie-agent

magpie 的 agent 适配插件：给 magpie 的 **Agents 页**加一行「拾贝 Shibei」
（[Obsidian AI 插件 拾贝](https://github.com/mizuka-wu/obsidian-shibei)，本仓库主目录）。

接上后：模型在 magpie 里选（订阅/API key/local 模型都在），请求走 magpie 网关，
Usage 页按 `shibei` 计账；断开自动恢复拾贝原来的本地配置。

## 装

```
magpie plugin add @mizuka-wu/magpie-agent-shibei
```

（未发布 npm 时从源码装：`magpie plugin add <本仓库 clone>/magpie-agent`）

## 用

1. magpie 的 Agents 页出现「拾贝 Shibei」行 → Connect → 挑一个 magpie 模型
2. 回到 Obsidian 运行命令 **「拾贝：重新载入 magpie 接入」**（免重启；不跑则下次启动 Obsidian 生效）
3. 之后在 magpie 切模型，同样跑一下重载命令即可

## 原理

插件声明拾贝的托管文件 `~/.config/shibei/magpie.json`（json）：magpie 连接时写入
`{ baseUrl, model, apiKey }`（key 为 `magpie-shibei`，网关按此计账），断开时恢复原样。
拾贝端（≥ 对应版本）启动与重载命令时读它，存在即覆盖 vault 配置；文件没了自动回退。
拾贝的模型走 OpenAI-compatible provider，`/v1` 端点与 CORS（`app://obsidian.md`）均被 magpie 网关原生支持。
