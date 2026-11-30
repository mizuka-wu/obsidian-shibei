# 开发工作流

## 环境

- Node 22 + pnpm（仓库锁 `pnpm-lock.yaml`，CI 用 pnpm）
- `pnpm install` 后原生依赖（microsandbox addon）落在 `node_modules`，装机时由脚本搬到运行时目录

## 日常循环

```bash
pnpm build          # tsc --noEmit + core 纯净检查 + esbuild production
pnpm install:vault  # main.js / manifest.json / styles.css + acp 桥 → vault 插件目录
pnpm typecheck      # 只查类型
pnpm lint           # 只查 core 禁 import obsidian
pnpm smoke          # 沙箱端口冒烟
```

`install:vault` 装进的是 **iCloud 上的 mizuka vault**，写完记得在 Obsidian 里 disable/enable 插件热重载。

## CDP 联调（验收的主力手法）

1. 用 `--remote-debugging-port=9222` 启动 Obsidian
2. 写一次性脚本 `stepNN.js`（在 scratch 目录），内容是一段浏览器表达式，通过 `cdp-eval.mjs` 注入运行
3. 脚本里 `window.app.plugins.plugins['shibei']` 拿到实例，**只走 `plugin.service` 门面**，别伸手进 core 内部
4. 返回结构化 JSON：`{ pass: boolean, ...断言明细, failAt: '哪一步' }`
5. fixture 建在独立测试目录（如 `拾贝验收条目/`），当场清干净

**热重载模板**（几乎每个脚本开头）：

```js
await window.app.plugins.disablePlugin('shibei');
await new Promise((r) => setTimeout(r, 500));
await window.app.plugins.enablePlugin('shibei');
await new Promise((r) => setTimeout(r, 800));
const p = window.app.plugins.plugins['shibei'];
```

## 验收与记账（每个功能四步，缺一不可）

1. **A 编号**：验收表加一行（README），断言全绿才算完成
2. **C 编号**：`docs/CHANGES.md` 记改动内容、原因、踩坑、实测，用户原话定向要引原文
3. **文档**：README 加章节 + 路线图状态同步
4. **版本三处同步**：`package.json` / `manifest.json` / `versions.json`

## 发版

```bash
git add -A && git commit -m "feat(x): … (C-0NN, vX.Y.Z)"
git push origin main && git tag vX.Y.Z && git push origin vX.Y.Z
gh release create vX.Y.Z -t "vX.Y.Z — 一句话" \
  --notes-file <notes.md> \
  main.js manifest.json styles.css acp/shibei-acp.cjs
```

发版后必做：Obsidian 热重载一次并断言 loaded，保证运行副本 = 发布副本。

## 红线清单

- 写回不 fs 覆写，必须 editor API；快照失败即中止
- API key 不进上下文、不进日志（Logger 会 scrub）
- 改动 Obsidian 宿主（重启/pkill）先征得用户同意
- 破坏性/批量操作先列清单等明确授权
