# Bluejay on DSH（step-1：单用户只读对话闭环）

> 依据：`docs/HANDOFF_2026-12-11_DSH_KERNEL_DECISION.md`
> 结论：**Bluejay = DSH 内核 + 我们的插件**，不做桥接层。产品跑在自定义 DSH profile 上，管理能力以插件挂入，品牌保留 Bluejay。

## 已确认决策（2026-12-12）
| # | 决策 | 选择 |
| --- | --- | --- |
| §4.1 多用户形态 | 每用户独立 DSH 进程 + 独立 `DSH_HOME`（A） | 隔离干净；N 用户 ≈ N×200–400MB |
| §4.2 管理端接法 | 保留 `apps/admin-web` + 插件暴露管理 API（A） | 复用现有前端与部署 |
| §4.3 品牌替换 | 先做 A（仅换标识：名称/logo/标题/启动），不满意再转 C（自研 Web UI） | 本目录已铺 A 的骨架 |
| 红线 | 授权修改 `AGENTS.md:25`，允许 DSH 作为运行时内核 | 已改 |

## 架构（step-1）
```
Bluejay = 自定义 DSH profile（一个 dsh 进程/用户）
  ├─ @deepseek-ai/dsh-base     （模型/工具/会话/沙箱）
  ├─ @deepseek-ai/dsh-web-app  （浏览器界面）
  └─ bluejay.generated.yml      （我们的补丁层：零外链 + 内网模型 + 只读工具面 + 去官方品牌）
```

## 目录
- `src/profile.mjs` — 补丁生成器：零外链行、工具分组禁用、内网模型路由；`findExternalHosts` 越界检测。
- `src/config.mjs` — 解析 dsh CLI / 每用户 `DSH_HOME` / 网关参数 / 品牌环境变量。
- `bin/bluejay.mjs` — 每用户启动器：材料化 profile → 生成 overlay → 注入凭证环境 → 启动 `dsh --profile bluejay`。
- `src/supervisor.mjs` + `bin/supervisor.mjs` — **多用户编排（§4.1 A）**：每用户一进程/一端口/一 DSH_HOME，端口分配 + 健康检查 + 统一启停。
- `scripts/verify.mjs` — 自检：`--dump-config` 断言零外链 / 工具全禁用 / 内网模型 / 官方品牌已禁。
- `scripts/verify-firstscreen.mjs` — **首屏可输入 e2e（无人值守）**：CDP 直连无头 Edge，自动断言弹窗关闭/未遮挡/可输入/模型回复/无报错。
- `scripts/verify-supervisor.mjs` — 编排自检：起两个独立实例 → 端口就绪 → 关停。
- `scripts/e2e-readonly.mjs` — **真机只读对话 e2e**：真实引擎 + 内网模型，断言「零工具 + 正文回复」。
- `src/proxy.mjs` + `bin/gateway.mjs` — **对内统一入口网关**：按 `/u/<user>/` 把多用户实例路由到单一入口，HTTP + **WebSocket 隧道**转发。
- `scripts/verify-proxy.mjs` — 代理自检（mock 上游）：按用户路由、未知用户 404、WS 双向回显。
- `policy/`（`store.mjs` / `assets.mjs` / `mgmtApi.mjs` / `adminCompat.mjs` / `push.mjs`）+ `scripts/verify-policy.mjs` — **策略/资产下发**：三层策略合并 + locked_fields 强制、AI 员工资产发布与可见性、管理 API（admin token + 会话下发）。
- `sso/`（`oidc.mjs` / `local.mjs` / `session.mjs` / `auth.mjs`）+ `scripts/verify-sso.mjs` — **企业 SSO 认证**：本地口令与 OIDC（授权码+PKCE，RS256 真验签）双模式，HMAC 会话 cookie，按会话路由到用户实例。
- `audit-plugin/`（`@bluejay/audit-pg`）+ `scripts/verify-audit.mjs` — **持久化审计插件**：订阅 `session/event`，append-only 落 PG（含篡改拒绝触发器）；自检跑真实对话断言事件入库。
- `brand-plugin/` — **Bluejay 品牌客户端插件（已构建）**：替换侧栏 logo+名称、强制浏览器标题；`scripts/build-brand.mjs` 构建。

## 运行
```bash
# 依赖：apps/bluejay-dsh 下 pnpm install（提供 @deepseek-ai/dsh 0.2.2-rc.5）
# 开发期也可复用 tmp/dsh-probe 已装的包（config.mjs 自动回退），或设 BLUEJAY_DSH_BIN。

# 自检（不需要密钥）
node scripts/verify.mjs

# 启动（需注入内网网关密钥；不写进任何配置文件）
INTRANET_LLM_API_KEY=<网关密钥> node bin/bluejay.mjs --port 8080
# 多用户：每用户各自独立 home
node bin/bluejay.mjs --user alice --port 8081

# 多用户编排（一进程一用户一端口，Ctrl+C 统一停服）
INTRANET_LLM_API_KEY=<密钥> node bin/supervisor.mjs --users alice,bob --base-port 8800

# 真机只读对话 e2e（真实模型，需网关密钥）
INTRANET_LLM_API_KEY=<密钥> node scripts/e2e-readonly.mjs

# 统一入口网关：每用户一实例，按 /u/<user>/ 路由（含 WS）
INTRANET_LLM_API_KEY=<密钥> node bin/gateway.mjs --users alice,bob --entry-port 8899 --base-port 18000

# 带登录的统一入口（本地口令 / OIDC，见 sso/README.md）
BLUEJAY_AUTH_PG_URL=<pg> BLUEJAY_SSO_SECRET=<密钥> node bin/gateway.mjs --users alice,bob --auth local
# 访问 http://<entry>:8899/u/alice/ 、/u/bob/

# 审计插件自检（真实对话 → 落 PG → 断言；pg 从 control-plane 解析）
# 可用隔离测试库：BLUEJAY_AUDIT_PG_HOST/PORT/USER/PASSWORD/DB 覆盖
INTRANET_LLM_API_KEY=<密钥> node scripts/verify-audit.mjs
```
环境变量：
- `INTRANET_LLM_API_KEY` — 内网网关密钥（必填，仅进子进程环境）。
- `BLUEJAY_DSH_HOME` — 覆盖每用户 home（默认 `%LOCALAPPDATA%\\Bluejay\\dsh-home\\<user>`）。
- `BLUEJAY_LLM_BASE_URL` / `BLUEJAY_LLM_MODEL` — 覆盖网关地址/模型（默认 `http://192.168.31.143:3425/v1` / `auto/deepseek-v4.1-flash`）。
- `DSH_CLIENT_BUILD_PROFILE` / `DSH_CLIENT_TITLE` — 品牌（默认 `bluejay` / `Bluejay`）。

## 验证状态
- ✅ `--dump-config`：零外链（`externalHosts=[]`）、21 个真实工具行全禁用（`toolLeaks=[]`）、`provider=intranet`、`ui-brand-official` 已禁用。
- ✅ 真机启动：`dsh web` 干净启动、无 pending 控制器、打印带 token 的本地 URL（裸 URL 401 为浏览器信任门，预期）。
- ✅ 多用户编排（§4.1 A）：alice@18801 / bob@18802 各自独立进程存活、独立 `DSH_HOME`（各自 `profiles/bluejay`）、干净关停（`scripts/verify-supervisor.mjs` → `ok:true`）。
- ✅ **首屏可输入（无人值守 e2e）**：`verify:firstscreen` → `ok:true`（6/6，连续两次）；详见 `docs/FIRSTSCREEN_INPUT_FIX.md`。
- ✅ **策略自动下发**：`scripts/verify-policy-push.mjs` → `ok:true`（18/18：写入/幂等/受管块、真实 dump 工具面收敛、`/mgmt/push` 鉴权、启动加载生效）。详见 `policy/PUSH.md`（HMR 实测未命中，故以「启动加载 + 可选重启」为权威生效路径）。
- ✅ **管理端对接 + 策略注入**：`scripts/verify-admin-bridge.mjs` → `ok:true`（21/21：admin-web 扁平↔嵌套契约、逐字段 sources、策略→工具面在真实 profile 补丁中生效且 web/plugin_manager 永久禁用）。
- ✅ **策略/资产下发**：`scripts/verify-policy.mjs` → `ok:true`（18/18：公司 locked 强制、部门覆盖未锁定项、资产 company/department/private 可见性、唯一活跃版本、管理 API 含 401/下发）。
- ✅ **企业 SSO 认证**：`scripts/verify-sso.mjs` → `ok:true`（18/18）；实机冒烟 `/`→303 到登录页、`/login`→200「Bluejay · 登录」、未登录 `/u/alice/`→303。
- ✅ **持久化审计插件**：`scripts/verify-audit.mjs` → `ok:true`（真实对话事件 19 行 append-only 落 PG，含 turn/start~turn/end；UPDATE/DELETE 被触发器拒绝 `tamperRejected:true`）。
- ✅ **反向代理网关**：`scripts/verify-proxy.mjs` → `ok:true`（alice/bob 命中各自上游、未知用户 404、WS 双向回显）；实机冒烟 `/u/alice/`→401、`/u/bob/`→401、`/u/carol/`→404（入口 8899，实例 18801/18802）。
- ✅ **真机只读对话（真实模型 + 内网网关）**：`scripts/e2e-readonly.mjs` → `ok:true`；模型回复「当前没有可用工具」、**零 tool 事件**、`turnEnd=completed`、真实计费（≈2.8k tokens）。证明工具面收敛在真实引擎上生效。
- ⏳ 侧栏品牌 slot 插件：脚手架就绪，待构建/安装（见 `brand-plugin/README.md`）。

## 下一步（按 §7 逐步加插件）
1. ~~真机只读对话 e2e~~ ✅ 已完成（`scripts/e2e-readonly.mjs`）。
2. 构建并安装 `brand-plugin` → 侧栏显示 Bluejay logo/名称。
3. 持久化审计插件（订阅 `session/event` 落 PG；web profile 已带 `session-persistence-jsonl`）。
4. 认证插件（企业 SSO）→ 策略/资产插件 → 接回 `apps/admin-web` 管理 API。
5. 多用户编排：进程编排 `bin/supervisor.mjs` + 反向代理 `bin/gateway.mjs` 均已就绪（按 `/u/<user>/` 路由，含 WS）。待补：TLS 终止、鉴权前置、会话粘滞与实例健康摘除。
6. 最后切换桌面端，废弃旧控制面；新目录独立，随时可回退 v1.7.3。
