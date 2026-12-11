# DSH 内核替换方案（基于 PoC 实测）

> 版本：v1.0 · 日期：2026-12-11
> 依据：`tmp/dsh-probe/` 实测（DSH `0.2.2-rc.5`，`--profile sdk` stdio JSON-RPC，内网网关 `192.168.31.143:3425/v1`）
> 结论：**替换执行内核，保留治理层**。不整体推倒，不引入 DSH 作为运行时强依赖（遵守 `AGENTS.md:25` 的"设计参照"精神，改为可替换内核 + 锁版本隔离）。

---

## 0. 为什么必须换

现状不是"对话能力弱"，是**架构上没有 agent loop**：

| 维度 | 现状（`taskEngine.ts`） | DSH 实测 |
| --- | --- | --- |
| 模型调用 | 每轮一次 HTTP（`planTask` / `generateStep`） | 多轮自主循环，`turn/start → step/start ×N → turn/end` |
| 工具 | 无。`mcp:local-filesystem:readonly` 是写死字符串 | 29 个真实工具，注册表 + 作用域 |
| 决策 | 我们手写 `for (const step of steps)`（:1619） | 模型自主决定下一步、调哪个工具、何时停 |
| 思考链 | 无 | 可见（`content[0]` 推理 / `content[1]` 回复） |
| 澄清 | 仅确定性规则（`elicitation.ts` 灰区判定） | `ask_user_question` / `user-question/ask` 原生 |
| 停止条件 | 步数用完 | 模型判断 + 预算 + 审批 |

`chat` 分支（:1597-1616）拿到 `reply` 直接 `finishTask(COMPLETED)` —— 这就是"流程机器人"的根因。

---

## 1. 接入点（精确到函数）

### 1.1 唯一分流点

```
TaskEngine.runTask(taskId)            // taskEngine.ts:986
  ├─ genericManifest → runPlanned(ctx)   // :1554  ← 替换目标
  └─ KNOWN_SKILLS  → SOP 写死路径        // :1089  ← 保留不动
```

**新增并列第三条路径** `runDshKernel(ctx)`，与 `runPlanned` 同级、互斥。不改 `runTask` 前置逻辑（Mandate 加载、租约、`task_started` 事件、多轮 `conversation` 拼装全部复用）。

### 1.2 新增模块

| 文件 | 职责 |
| --- | --- |
| `services/dshRuntime.ts` | 子进程池：`spawn(dsh --profile sdk --patch)`、版本锁、崩溃重启、空闲回收、stdout 只收 JSON-RPC 帧 |
| `services/dshBridge.ts` | JSON-RPC 客户端 + **事件映射表**（DSH `session.event` → 我们的 `SessionEventType` / `StreamEvent`） |
| `services/dshApproval.ts` | `approval/request` → `approvals` 表（复用 `suspendForApproval` + `version` 乐观锁）→ 回写 `allowed-once/rejected/cancelled` |
| `lib/dshProfile.ts` | 运行时生成 `patch.yml`：关遥测、模型路由、**工具白名单**、沙箱预设 |
| `infra/dsh/` | 锁版本清单 + patch 模板 + 部署脚本（注入 `DSH_TELEMETRY_MODE=DISABLED`） |

### 1.3 复用（零改动）

`emitEvent` / `appendSessionEvent` / `persistDeliverables` / `renewLease` / `finishTask` / `guardBlocked` / `suspendForApproval` / `suspendForClarification` / `writeOutput` / `hooks.callLocalTool` / `mandateSignature`。

### 1.4 事件映射（核心）

| DSH 事件 | → 我们的 `SessionEventType` | → `StreamEvent` |
| --- | --- | --- |
| `turn/start` | `task_started`（轮次） | `turn` |
| `step/start` / `step/end` | — | `step`（running/success） |
| `assistant/message` content[1] | `skill_invoked` | `token` 增量 + `deliverable` |
| `tool/call` | `tool_called`（skillRef=`dsh:<tool>`） | `step` |
| `tool/result` | `tool_called`（status） | `step` |
| `approval/asked` | `approval_requested` | `approval` |
| `approval/decided` | `approval_decided` | — |
| `user-question/ask` | `elicitation_requested` | `elicitation` |
| 沙箱拒绝（`[sandbox: ... denied]`） | `guard_blocked` | `step` blocked |
| `turn/end` reason=error | `error` | `status` |

**红线**：DSH 原始事件必须**全量落 `session_events`**（only-append），映射是投影视图，不得只存映射结果。

---

## 2. 保留的治理层（一行不改）

| 层 | 位置 | 为什么保留 |
| --- | --- | --- |
| Mandate 签发/签名/过期 | `lib/mandate.ts`、`mandates` 表 | 企业授权边界，DSH 无对应概念 |
| 审批状态机 + 乐观锁 | `suspendForApproval` / `resumeTask`、`approvals.version` | 并发幂等，DSH 只有单次 `allowed-once` |
| `session_events` only-append | `db/events.ts` + DB 触发器 | 审计真相源，宪法红线 |
| 三层策略下发 | `policyService` / `policy-merge` | locked_fields 覆盖顺序 |
| 预算 / 循环 Guard | `guard.ts`、`budget_per_task_cny`、`max_loops` | DSH 无成本口径 |
| 租约与自愈 | `lease_until`、`recoverInterruptedTasks` | 多实例前提 |
| 桌面 Local Guard | `desktop-client/main/security/*` | 路径沙箱、CLI 白名单、域名白名单 |
| Manifest 契约 | `role-manifest.schema.json` | 岗位定义 + 版本锁 |
| 管理端 / OTA / 通知 / Bug 上报 / 审计 | `apps/admin-web`、`routes/*` | 平台价值，与内核无关 |
| `eval_samples` 评测飞轮 | `evalService` | 黄金评测集门禁 |

**关键原则**：DSH 的沙箱是**第二道**防线，不是唯一防线。我们的 Guard 继续独立执行。

---

## 3. 风险与对策

| # | 风险 | 等级 | 对策 |
| --- | --- | --- | --- |
| R1 | `0.2.2-rc.5` 破坏性变更 | **高** | 锁死版本；独立 `$DSH_HOME`；CI 跑 `--dump-config` 快照比对，配置漂移即阻断发布 |
| R2 | DSH 自述未做安全审计 | **高** | 保留我方 Guard；DSH 沙箱降级为辅助；默认 `read-only` 起步 |
| R3 | 工具面从 3 个暴增到 29 个（含 `pwsh`/`web_fetch`/`subagent`） | **高** | **工具白名单必须由 Manifest `tools.allow` 生成 patch**，未授权工具 `disabled: true`；`web_fetch` 默认永久禁用（零外链） |
| R4 | `web_fetch` / 插件市场 / 账号 / 推荐 引入外链 | **高** | patch 强制 `disabled`；部署脚本注入 `DSH_TELEMETRY_MODE=DISABLED`；CI 校验 `--dump-config` 域名白名单 |
| R5 | Token 成本失控（agent loop 多轮自主） | 中 | `maxTokens` + 我方 `budget_per_task_cny` 双闸；每 `turn/end` 计费落库；超预算强制 `shutdown` |
| R6 | 审批语义差异：DSH `allowed-once` vs 我方 `version` 乐观锁 | 中 | `dshApproval` 桥：DSH 请求先落 `approvals(PENDING)` → 走我方审批卡片/Teams → 决策后回写 DSH；DSH 侧只认单次授权，桥层保证幂等 |
| R7 | 子进程泄漏 / 僵尸 | 中 | 进程池 + `session/wait` 超时 + `shutdown` 兜底 + 任务取消时 kill |
| R8 | stdout 污染（非 JSON 行） | 低 | 只解析 `{` 开头行（PoC 已验证）；禁止 stdout logger |
| R9 | Windows 沙箱 ACL（`SetNamedSecurityInfoW failed`） | 低 | 工作目录必须在用户完全控制路径下；部署前预检 `WRITE_DAC` |
| R10 | 模型路由耦合内网网关 | 低 | `dsh-llm-pi-ai` + `api: openai-completions` + `baseURL` 指向 LiteLLM；密钥经 `apiKeyEnv` 注入，**明文不进配置文件** |
| R11 | 多租户 cwd 逃逸 | 中 | `cwd` 只取任务授权目录；`DSH_PERMISSION_MODE` 固定 `workspace-write`；拒绝 `danger-full-access` |

---

## 4. 分阶段验收标准

### M0 · 冻结与基线（不写业务代码）
- 交付：`infra/dsh/` 锁版本清单、patch 模板、部署脚本；CI 增加 `--dump-config` 域名白名单校验。
- **验收**：`--dump-config` 输出域名仅含内网网关；遥测 `disabled: true`；版本 `0.2.2-rc.5` 精确锁。
- 回滚：无（纯新增）。

### M1 · 只读对话（最小闭环）
- 范围：`runDshKernel` 接入，仅 `chat` 场景；工具白名单 = **空**（全禁用）；`read-only` 沙箱。
- **验收**：① 同一句"你好"走 DSH 路径返回真实回复（非 `planTask` JSON）；② 思考链与回复分别落 `session_events`；③ `token` 流式正常；④ 现有 91 项控制面单测全绿；⑤ 关闭开关后行为与 v1.7 一致。
- 回滚：`AI_EMPLOYEE_RUNTIME` 级开关 `kernel=legacy`。

### M2 · 工具白名单 + MCP 桥
- 范围：Manifest `tools.allow` → patch 工具白名单；本地文件读写走**我方** `hooks.callLocalTool`（DSH 工具仅作决策，副作用仍由我方 Guard 执行）。
- **验收**：① 未授权工具调用被 `disabled` 拦截且落 `guard_blocked`；② `web_fetch` 不可用；③ 写操作只落 `_agent_output/`；④ 桌面端离线时降级路径明确。
- 回滚：工具白名单置空。

### M3 · 审批闭环
- 范围：`approval/request` ↔ `approvals` 表 + 桌面审批卡片 + Teams。
- **验收**：① 越权动作先被沙箱拒，再触发 `approval/request`；② 审批卡片内容含 `toolName`/`reason`；③ 并发审批返回 409（乐观锁）；④ 拒绝/超时/传输中断 → fail-closed；⑤ `approval_requested`/`approval_decided` 成对落库。
- 回滚：`approvalRequests: false`（恢复 DSH 内置 answerer）。

### M4 · 写操作与沙箱
- 范围：放行 `write`/`edit`；`workspace-write` 预设。
- **验收**：① 越界写入被拒并落 `guard_blocked`；② 路径穿越 + symlink 逃逸被拦；③ 审批通过后仅单次生效；④ 产物真实落盘且可打开。
- 回滚：回到 `read-only`。

### M5 · 灰度切流
- 范围：按 AI 员工逐个切换（`ai_employee_runtime.kernel`）；首发只切 `code-agent`。
- **验收**：① 灰度员工与 legacy 员工并行无串扰；② 成本对比报告（legacy vs DSH）；③ P0 三项回归（`write_output` / 规划四分支 / 桌面视觉）；④ 崩溃率、进程泄漏监控 7 天无异常。
- 回滚：逐员工切回 `legacy`，数据已在 `session_events` 无损。

### M6 · 全量
- 范围：全部 AI 员工切 DSH 内核；`runPlanned` 保留为降级路径（不删）。
- **验收**：① `pnpm -r typecheck` / `pnpm -r test` 全绿；② 内网零外链复核；③ 审计链路完整（Mandate→审批→事件→成本）；④ 交接文档更新。

---

## 5. 明确不做

- 不把 DSH 作为唯一安全边界。
- 不引入 DSH 的账号、插件市场、推荐、遥测、远程访问。
- 不删除 `runPlanned` 与 SOP 写死路径（保留降级与首发岗位）。
- 不改 `session_events` 只追加语义。
- 不升级到 master 源码版本（Node `^24.22.3 || >=26.13.1` + pnpm 11，超出当前工具链）。
- 不在 MVP 阶段引入 `worker` 写委派、`mem0`、Temporal。

---

## 6. 已定决策（2026-12-11 确认）

| # | 事项 | 决策 | 落地方式 |
| --- | --- | --- | --- |
| 1 | 部署形态 | **独立 sidecar 容器** | DSH 独立镜像，锁 `0.2.2-rc.5`；控制面通过 `DSH_BIN_PATH` 指向其入口，独立重启不影响控制面 |
| 2 | 工具白名单粒度 | **AI 员工级 + 部门兜底** | 员工级取 Manifest `tools.allow`（运行配置覆盖优先）；部门策略作为 `tools.deny` 兜底，禁止项取并集 |
| 3 | session 映射 | **一任务一 DSH session** | M1 每轮新建 `sessionId`，随任务结束销毁进程；M5 再评估跨轮复用 |
| 4 | 成本口径 | **预算 Guard 折算成本，界面同时展示 token 数** | 按 `LLM_COST_PER_1K_*` 费率折算并计入 `ctx.totalCostCny`；事件 payload 写 token 数与 `costCny` |

---

## 7. M1 实施清单（已完成）

### 7.1 新增文件

| 文件 | 职责 | 状态 |
| --- | --- | --- |
| `apps/control-plane/src/lib/dshProfile.ts` | profile patch 生成：零外链、工具面收敛、内网模型路由 | ✅ |
| `apps/control-plane/src/services/dshRuntime.ts` | 子进程 + JSON-RPC 客户端 + 事件聚合 | ✅ |
| `apps/control-plane/src/services/dshKernel.ts` | M1 执行路径：提示词、patch 落盘、结果转交付物 | ✅ |
| `apps/control-plane/test/dsh-kernel.test.ts` | 14 项单测 | ✅ |

### 7.2 修改文件

| 文件 | 改动 |
| --- | --- |
| `apps/control-plane/src/config.ts` | 新增 `dshKernelEnabled` / `dshBinPath` / `dshHome` / `dshPatchDir` / `dshWorkspaceDir`（**默认全关**） |
| `apps/control-plane/src/services/taskEngine.ts` | 分流点加内核开关；新增 `runDsh(ctx)`（与 `runPlanned` 并列互斥） |

### 7.3 M1 硬边界（代码级强制，非 Prompt 约束）

- 工具白名单 **`M1_ALLOWED_GROUPS = []`** —— 全部工具行 `disabled: true`；
- `web` / `plugin_manager` 列入 `PERMANENTLY_DENIED_GROUPS`，即使显式放行也不启用；
- 子进程环境固定 `DSH_TELEMETRY_MODE=DISABLED` + `DSH_PERMISSION_MODE=read-only`；
- patch 落盘前用 `findExternalHosts` 自检，出现非内网主机直接拒绝启动；
- `approval/request` 一律 `rejected`（fail-closed）；`user-question/ask` 一律 `cancelled`；
- 提示词显式声明只读边界，禁止模型声称已执行动作。
- **预算 Guard**：进入内核前检查剩余额度（`budgetOverrideCny` → manifest → 3 元兜底），
  余额 <= 0 直接 `BUDGET_EXCEEDED`；运行中按 `assistant/*` 的 usage 估算成本，
  越线立即杀会话并置任务 `FAILED`，已消耗 token 与成本仍落库。
- **子进程异常收敛**：spawn error、stdin EPIPE、提前退出、initialize/query 请求超时、
  会话总超时全部收敛为失败结果（不抛错、不挂起）；stderr 保留末尾 8KB 便于排查。

### 7.4 灰度开关

```
DSH_KERNEL_ENABLED=false   # 默认：行为与 v1.7 完全一致
DSH_BIN_PATH=<sidecar 入口>
DSH_HOME=<隔离 profile 目录>
DSH_PATCH_DIR=<patch 落盘目录>
DSH_WORKSPACE_DIR=<沙箱工作目录>
```

开关关闭时 `runTask` 直接走 `runPlanned`，**不产生任何行为差异**。

---

## 8. M1 验收结果

### 8.1 自动化（已通过）

| 项 | 结果 |
| --- | --- |
| `tsc -p tsconfig.json --noEmit` | ✅ 0 error |
| `vitest run`（控制面全量） | ✅ **15 文件 / 117 项全绿**（含 1.7.3 补丁新增用例） |
| 新增单测覆盖 | 零外链、工具收敛、永久禁用、usage/reasoning 拆分、预算 Guard、子进程异常 |

### 8.2 真实 DSH 实测（已通过）

用 `--dump-config` 校验生成器产出的 patch：

| 验收项 | 结果 |
| --- | --- |
| 配置树外链域名 | ✅ 仅 `http://192.168.31.143:3425`（内网网关） |
| 遥测行 | ✅ `disabled: true` + `mode: DISABLED` |
| 全部工具行 | ✅ 25 个工具/能力行全部 `disabled: true` |
| `web` / `plugin_manager` | ✅ 永久禁用 |

端到端跑一轮 M1 提示词：

| 验收项 | 结果 |
| --- | --- |
| 模型真实回复 | ✅ 「当前没有可用工具……无法读取文件、执行命令或访问网络」 |
| 工具调用 | ✅ **0 次**（工具面确实收敛） |
| 思考链 | ✅ 可见（reasoning 独立于 reply） |
| token 计数 | ✅ `inputTokens 2708 / outputTokens 262 / total 2970` |
| 轮次结束 | ✅ `turnEnd: completed` |

### 8.3 M1 验收结论

**M1 达成**：DSH 内核已能通过控制面引擎路径完成真实只读对话，零外链、零副作用、token 口径正确，开关关闭时与 v1.7 完全一致。

### 8.4 1.7.3 补丁：预算 Guard 与子进程加固

| 项 | 结果 |
| --- | --- |
| 预算 Guard（入口） | ✅ 余额为 0 时不启动内核，直接 `BUDGET_EXCEEDED` |
| 预算 Guard（运行中） | ✅ usage 估算越线即杀会话；无交付物，已消耗成本落库 |
| 正常路径 | ✅ 完成并产出交付物，token 按费率折算成本 |
| 子进程异常 | ✅ 提前退出 / 初始化超时均在 2s 内失败，无挂起 |
| 测试 | ✅ dsh-kernel 17 / dsh-runtime 4 / dsh-budget 3；控制面 117 全绿 |

### 8.5 未验证项（交给 Claude 打包前复核）

1. **sidecar 容器化**：当前验证用宿主机 `node <bin.js>`，未验证容器内路径与信号处理。
2. **Windows ACL 预检**：DSH pwsh 沙箱要求工作目录有 `WRITE_DAC`；M1 只读不触发，但 M4 前必须补预检。
3. **进程泄漏压测**：连续多任务下的子进程回收（当前 `dispose()` + 500ms kill）。
4. **桌面端视觉**：DSH 路径的 step/token 事件在前端的渲染未目测。

---

## 9. 下一步

1. 1.7.2 已发布；1.7.3 补丁（预算 Guard + 子进程加固）复核后发布。
2. 补 sidecar 镜像与部署脚本（M2 前置）。
3. M2 启动：Manifest `tools.allow` → patch 工具白名单，本地文件副作用仍走我方 `hooks.callLocalTool`。
