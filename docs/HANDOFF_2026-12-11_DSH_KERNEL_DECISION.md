# 交接：Bluejay 全面转向 DSH 内核（2026-12-11 决策）

> 交接对象：新会话的 Agent
> 日期：2026-12-11 · 分支：`main` · HEAD：`79571b1` (v1.7.3)
> 状态：**决策已定，尚未动工**。本文是唯一上下文来源，读完即可开工。

---

## 0. 一句话结论

**Bluejay = DSH 内核 + 我们的插件**，不是「我们的服务调用 DSH」。产品本身跑在 DSH 上，管理能力以插件形式挂入。品牌与名称保留 Bluejay。

---

## 1. 已定的决策（用户已确认）

| # | 决策 | 内容 |
| --- | --- | --- |
| 1 | 架构形态 | 全面基于 DSH 内核构建，**不做桥接层**（不要「控制面 + DSH 子进程」这种多跑一层的方案） |
| 2 | 功能接入方式 | 我们的管理能力写成 DSH 插件（plugin），挂进自定义 profile |
| 3 | 品牌 | 保留 Bluejay 名称与品牌符号；应用名不改 |
| 4 | 现有未提交改动 | **不用管**（见 §6），重构后会被丢弃 |
| 5 | 红线变更 | 用户已授权修改 `AGENTS.md:25`（原条文禁止 DSH 作为运行时强依赖） |

---

## 2. 为什么是这个方向（已验证的事实）

### 2.1 DSH 许可证与能力

- **MIT**（`deepseek-ai/deepseek-harness`），可商用、可闭源分发、可自有品牌
- npm 包 `@deepseek-ai/dsh@0.2.2-rc.5`，**无 Anthropic 商业载荷**（只有 MIT 的 `@anthropic-ai/sdk`）
- 架构：**everything-is-a-plugin**，基于 Cordis 内核
- PoC 实测能力（`tmp/dsh-probe/` 可复现）：
  - 真实 agent loop：自主多轮、**29 个工具**、思考链可见
  - 沙箱 + 审批链路（`workspace-write` / `ask`）
  - append-only 会话日志，支持 resume / fork / replay
  - 零外链可控（patch 关遥测 + 工具白名单）
  - 内网模型路由（`dsh-llm-pi-ai` + `baseURL`）

### 2.2 现有代码为什么必须换

| 维度 | 现状 | DSH |
| --- | --- | --- |
| `taskEngine.ts` | **2199 行**单文件，职责失控 | 插件化，职责分离 |
| 模型调用 | 每轮一次 HTTP（`planTask`/`generateStep`） | 多轮自主 agent loop |
| 工具 | 无。`mcp:local-filesystem:readonly` 是写死字符串 | 29 个真实工具 + 注册表 |
| 决策 | 手写 `for (const step of steps)` | 模型自主决定下一步 |
| 上下文记忆 | **曾完全失效**（`planTask` prompt 无历史对话字段） | 会话日志原生支持 |

数据量极小，无迁移负担：`tasks=28`、`session_events=290`、`approvals=8`、`ai_employees=4`，23 张表。

---

## 3. 四个硬约束（开工前必须知道）

### 3.1 DSH 不支持库模式嵌入

`docs/architecture.md` 原文：

> Vendored CLIs, build-only and test-only executables, **direct in-process plugin mounting**, and the private browser WebWorker preview **are not Harness application launchers**.

→ 只能跑 `dsh --profile xxx` 进程。所谓「内核 + 插件」的真实形态是**自定义 profile**：

```
Bluejay = 自定义 profile（一个 dsh 进程）
  ├─ dsh-base      （模型/工具/会话/沙箱，官方）
  ├─ 我们的插件     （管理能力：认证/策略/审计/资产）
  └─ 我们的 Web UI  （替换 dsh-web-app）
```

### 3.2 DSH 没有企业多租户

`dsh-anonymous-user-id` README：标识是**每个 harness home 一个匿名 UUID**，存 `$DSH_HOME/.anonymous-user-id`，「cannot join records across homes」。设计上是单用户单机。

→ 多用户需自选方案（见 §4 待决事项）。

### 3.3 会话默认只在内存

`dsh-session` README：「Sessions remain in memory unless a persistence backend is added」。

→ 审计/会话历史必须自己写持久化插件订阅 `session/event`，不能指望开箱即用。

### 3.4 凭证与 agent 同权限

`dsh-credentials-local` README：「Only your OS user can read the file, but **agent tool processes run as that same user**, so this store cannot isolate secrets from the agent」。

→ 内网私有化下可接受，但要清楚这个边界。

---

## 4. 待决事项（新会话需要用户拍板）

### 4.1 多用户形态

- **A（推荐）**：每用户独立 DSH 进程 + 独立 `$DSH_HOME`。隔离干净，但 N 用户 = N 进程，每个估计 200-400MB 内存
- **B**：单进程多会话，靠插件做用户隔离。省资源，但违背 DSH 设计，安全边界要自己扛

### 4.2 管理端接法

- **A（推荐）**：保留现有 `apps/admin-web`，新增插件暴露管理 API（策略/审计/资产）
- **B**：管理端也重写成 DSH Web UI 的扩展页面

### 4.3 品牌替换细节

`DSH_CLIENT_BUILD_PROFILE` 非 `official` 时不显示 DeepSeek 侧栏作品；`dsh-client-ui-brand-official` 可禁用/替换。需确认 Bluejay 品牌资源（logo、名称）替换范围。

---

## 5. 与现有需求的差距清单

| 我们要的 | DSH 现状 | 要做什么 |
| --- | --- | --- |
| 企业 SSO 登录 | 无（单用户） | 写认证插件或前置网关 |
| 部门/策略下发 | 无 | 写插件 |
| 审计不可篡改 | 会话日志 append-only（内存） | 写持久化插件落 PG |
| 管理端后台 | 无 | 保留现有 admin-web + 插件 API |
| 多用户隔离 | 无 | 见 §4.1 |
| 成本归属 | DSH 返回 token 不返回 CNY | 按 `usage` 折算或网关对账 |

**有利条件**：DSH 的 `dsh-api-gateway` + `dsh-api-remotes` 提供完整 Typert RPC 双向框架，管理功能可写成标准插件，不用另造协议。

---

## 6. 当前仓库状态

### 6.1 未提交改动（用户已确认「不用管」，重构后丢弃）

```
M apps/control-plane/src/services/dshRuntime.ts     # DSH 审批改 allowed-once
M apps/control-plane/src/services/llm.ts            # planTask 加 conversation 字段（记忆修复）
M apps/control-plane/src/services/taskEngine.ts     # 审批全部取消 + 记忆窗口 + 助手消息承载正文
M apps/desktop-client/src/renderer/src/index.css    # 深色优先 + 提高对比度
M apps/desktop-client/src/renderer/src/pages/WorkbenchPage.tsx  # 回答进气泡，步骤留右栏
M apps/desktop-client/src/renderer/src/store.ts     # 默认主题改 dark
```

这些是旧架构上的修补，**新架构下大部分会被丢弃**。用户明确说不用管。

### 6.2 环境改动（不在 git 里）

- `.env` 新增 `CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173`（dev 模式 Vite 跨域放行，**生产勿带**）
- 客户端配置 `client-config.json` 的 `controlPlaneUrl` 改为 `http://localhost`（原 `http://localhost:3001` 宿主机未暴露）
- 三个演示账号口令改为 `123456`（数据库直接改的，容器重建后回退到 `.env` 的 `SEED_ADMIN_PASSWORD`）

### 6.3 可用环境

- **DSH PoC**：`tmp/dsh-probe/`（668 包，锁 `0.2.2-rc.5`），内含验证脚本可参考
- **容器**：control-plane / gateway / postgres / redis 全部健康
- **pnpm**：已装全局 `pnpm 9.15.9`；但 `C:\Program Files\nodejs\pnpm{,.cmd,.ps1}` 是破损垫片（指向不存在的 corepack），PATH 里排在前面，**需管理员删除**才能直接用 `pnpm`
  - 临时绕过：`$env:PATH='D:\apps\npm-global;' + $env:PATH`

---

## 7. 建议的开工方式

1. **新建 `apps/bluejay-dsh/`**，不动现有代码，跑通最小闭环：
   单用户 DSH + Bluejay 品牌 + 内网模型 + 只读对话
2. 验证通过后再逐步加插件：持久化审计 → 认证 → 策略 → 资产
3. 最后切换桌面端，废弃旧控制面

**回退保障**：新架构独立目录，出问题随时回退到 v1.7.3。

---

## 8. 相关文档

- `docs/DSH_KERNEL_MIGRATION_PLAN.md` — 旧方案（桥接式 M1，**已被本次决策推翻**，仅供了解 PoC 细节）
- `docs/HANDOFF_1.7.2_DSH_M1.md` — 旧交接（同上）
- `reference-docs/标杆软件（DSH  WorkBuddy  Claude Code）逆向分析（REA）与借鉴矩阵.md` — DSH 设计参照

---

## 9. 开工前 checklist

- [ ] 确认 §4.1 多用户形态（A/B）
- [ ] 确认 §4.2 管理端接法（A/B）
- [ ] 确认 §4.3 品牌替换范围
- [ ] 确认授权修改 `AGENTS.md:25`
- [ ] （可选）管理员删除破损 pnpm 垫片
