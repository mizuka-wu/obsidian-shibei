# AGENTS.md —— 拾贝 Shibei 编码代理作业规范

项目：Obsidian 插件「拾贝 Shibei」（id `shibei`），右侧栏 AI + 独立页面 + Skills/MCP/沙箱。
完整开发规范见 `docs/`（规范 v2.0）与本文件冲突时以 docs 为准，但**发布铁律以本文件为准**。

## 发布铁律（踩过两次坑，违反即事故）

1. **tag 名 == manifest version，裸三段数字，绝对禁止 `v` 前缀**（如 `0.21.0`）。
   Obsidian 社区机器人只认裸 tag；带 v 的 tag 不会触发 data.json 更新，
   且 `/releases/download/<version>/…` 资产路径找不到，用户端表现为「无法安装/更新无反应」。
2. **发布唯一入口：`npm run release -- "标题"`**。它会断言裸版本号、manifest==package.json
   版本一致、工作区干净、无幽灵 v-tag，然后 build→裸 tag→release 挂三资产→curl 逐项验 200。
   禁止手敲 `git tag` / `gh release create`。
3. release 资产必须齐 `main.js manifest.json styles.css` 三件，少一件都是 404 事故。
4. bump 版本 = 同步改 `manifest.json` + `package.json`，并写 `docs/CHANGES.md`（C-xxx 条目：
   动机/实现/实测/踩坑），commit 后 tag 才指向含完整变更记录的提交。

## 本地部署与验证（不要猜路径）

- vault 真实路径在 `~/Library/Application Support/obsidian/obsidian.json`（当前为 iCloud 库
  `~/Library/Mobile Documents/iCloud~md~obsidian/Documents/mizuka`）。
  **`Application Support/obsidian/vaults/` 是配置目录不是 vault**，往里 cp 会报 Not a directory。
- 部署 = cp `main.js styles.css manifest.json` 到 `<vault>/.obsidian/plugins/shibei/`。
  该 vault 与 iPhone/iPad 共享（iCloud），部署即同步全设备。
- 热重载：**disable+enable 会在 Obsidian UI 层崩（appendChild null）**，用 CDP 执行
  `app.commands.executeCommandById('app:reload')` 整窗重载。
- CDP 验证：DevTools 在 `127.0.0.1:9222`，选页面必须 `url.startsWith('app://')`
  （about:blank 会抢住第一页导致 eval 跑错上下文）。设置页 DOM 检查要先
  `app.setting.open()+openTabById('shibei')`，再从 `app.setting.activeTab.containerEl` 查。

## 代码约定

- `src/core/**` 禁止 import obsidian（`npm run lint` 有门禁）；UI 在 `src/ui/**`，适配层 `src/adapters/**`。
- 文案集中在 `src/shared/locale.ts` 的 `L` 对象；设置项定义在 `src/shared/types.ts`
  （新字段必须同时进 `DEFAULT_SETTINGS`），渲染在 `src/ui/settings/settings.ts`（六 Tab 分组）。
- 含密钥字面量的脚本会被显示层涂抹污染源码：**密钥一律变量引用/拆开拼写**，
  写入密钥文件后必须回读断言。
- 改动完成判据：`npm run build` 全绿 + CDP 实测行为，之后才允许 CHANGES 记账与发布。
