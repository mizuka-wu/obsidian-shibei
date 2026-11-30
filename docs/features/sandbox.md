# 沙箱：microsandbox 微 VM（P1，C-007）

## 三种后端

`sandboxBackend`：`auto`（默认，优先微 VM，失败回退直跑）/ `micro`（强制隔离）/ `direct`（开发调试直跑）。

## 工程要点（踩坑实录）

- 用 microsandbox 0.8.3 **原生 CJS addon**（`microsandbox/native/index.cjs`），不走 ESM 包装链——Electron 是 CJS 宿主
- 32MB addon 不放 vault（iCloud 会被同步撑爆），由 `lazy.ts` 按需装到 `~/Library/Application Support/shibei/microsandbox-runtime`
- pnpm 不装可选原生依赖要显式 add；builder 有 workdir 校验；`.args()` 必填
- 取消执行只 kill exec，**不拆 VM**（复用省启动）
- `NetworkPolicyBuilder` 等 native 对象只认 serde 外标 `policyJson`

## 网络白名单三件套

msb 的 deny 策略带"DNS 回答地址守卫"——只放行域名不够，DNS 解析出的地址本身也要在允许集内。完整白名单必须三条规则成组（serde 外标写法）：

```json
{ "direction":"egress", "destination":{ "group":"host" }, "protocols":["udp","tcp"], "ports":[{"start":53,"end":53}], "action":"allow" }
{ "destination":{ "domain":"example.com" }, ... }
{ "destination":{ "cidr":"93.184.216.34/32" }, ... }   // host 预解析，v6 用 /128
```

已知限制：本机 Clash fake-ip 透明代理环境下，白名单内 HTTPS 最后一跳会被重置（`198.18` 段劫持）；策略层与 DNS 层执行本身已验证正确，干净网络无此问题。

## 密钥注入

设置 `sandboxSecretsJson`（`{"gh_token":"..."}`）+ 技能 `secretRefs` → 仅注入 guest 环境变量。不进上下文、不进日志、不进 vault。
