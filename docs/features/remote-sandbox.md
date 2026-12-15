# 远程沙箱后端（sandboxd / Cloudflare Worker）

拾贝的沙箱执行除了本机 microVM（microsandbox）外，还可以指向**任意一台远端机器**：设置页「沙箱后端 → 远程后端」填地址和令牌即可，其余（技能权限门控、密钥引用、超时取消、输出截断）行为与本机完全一致——一致性由仓库自带的一致性套件（`npm run parity`）保证。

## 拓扑

```
Obsidian 插件 ──HTTPS──> Cloudflare Worker（网关：鉴权 + 密钥引用名白名单）
                              │
                              └──> sandboxd（计算端：真正跑命令的地方）
Obsidian 插件 ──局域网HTTP──> sandboxd（直连模式，跳过网关）
```

**为什么 Worker 不亲自跑命令**：Workers 是 V8 isolate，没有子进程、没有 KVM、没有文件系统，microsandbox 这类 microVM 根本装不进去。所以云端形态拆两层：Worker 做门卫，计算端（sandboxd）做手脚。sandboxd 可以跑在任何一台机器上——NAS、第二台 Mac、云主机。

## 协议（v1）

全部 `application/json`，鉴权 `Authorization: Bearer <token>`。

| 方法 | 路径 | 语义 |
| --- | --- | --- |
| POST | `/v1/session` | 创建会话（body：`{image?,resources?,network,reuse?}`）→ `{id}` |
| POST | `/v1/session/:id/run` | 执行（`{cmd,args,opts?}`）→ `{stdout,stderr,exitCode,truncated}` |
| POST | `/v1/session/:id/files` | 文件：`{op:'read'|'write'|'list'|'stat',path,content?}` |
| DELETE | `/v1/session/:id` | 销毁，幂等 |

- **取消跨链路**：客户端 fetch 一断，sandboxd 侧立即 AbortSignal 撤杀底层进程（不是只丢结果）。
- **密钥只传引用名**：客户端发 `{ENV名: "引用名"}`，真值只存在 sandboxd 端表里（`SHIBEI_SANDBOX_SECRETS`）；经 Worker 时还要过 `ALLOWED_SECRET_REFS` 白名单，名单外的引用名 403。
- **闲置回收**：sandboxd 默认 15 分钟无活动自动销毁会话。

## 安全口径（2026-12-15 用户拍板：沙箱≠worker）
- **直连模式（局域网）**：无鉴权，不设令牌——sandboxd 不再强制 `SHIBEI_SANDBOXD_TOKEN`。
- **经 Worker（公网）**：鉴权在 Worker 门卫层（访问控制/密钥引用白名单）；sandboxd 端的令牌只在显式设置时作为第二道（`SHIBEI_SANDBOXD_TOKEN` 设了才校验，客户端对应字段已从设置页移除，仅配置文件可填）。

## 跑一个 sandboxd

```bash
cd <仓库> && npm run sandboxd            # 生成 dist/sandboxd.mjs
SHIBEI_SANDBOXD_TOKEN='***' \
SHIBEI_SANDBOX_SECRETS='{"GITHUB_TOKEN":"ghp_…"}' \
node dist/sandboxd.mjs 39411
```

## 部署 Worker 网关（可选，公网入口才需要）

```bash
cd worker
wrangler secret put SHIBEI_WORKER_TOKEN   # 插件端填同一把令牌
wrangler secret put UPSTREAM_URL          # sandboxd 的公网地址（内网段会被拦并提示）
wrangler secret put UPSTREAM_TOKEN        # = sandboxd 的 SHIBEI_SANDBOXD_TOKEN
wrangler secret put ALLOWED_SECRET_REFS   # 逗号分隔引用名白名单，可留空（=禁一切密钥引用）
wrangler deploy
```

当前实例：`https://shibei-sandbox.mizuka-wu.workers.dev`（`/health` 可探活）。

## 直连模式（内网最省事）

sandboxd 跑在 NAS 上，插件「远程后端地址」直接填 `http://192.168.3.99:39411` + 同一把令牌，不需要 Worker。令牌照配——局域网也要有门。

## 验证

- `npm run parity`：direct 与 remote（真起 sandboxd 走 HTTP）同一套断言（执行/文件/穿越拒绝/截断/取消/幂等/鉴权），两端行为必须一致。
- Worker 层语义：health、401、引用名 403、内网上游人话报错，均已对真实 workerd 运行时验过（A29）。
