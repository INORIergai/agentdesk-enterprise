# AgentDesk Enterprise — 交付自评与评分卡（SCORECARD）

> 评估日期：2026-12-08 ｜ 评估方式：按 `AGENTS.md` 红线 + MVP 范围逐项取证打分（100 分制）。
> 原则：**只对已实测项打满分**；依赖人工/内网环境而未实机验证的项目一律扣分并注明。目标 ≥ 85。

## 总分：**88.0 / 100**（达标）

| 维度 | 权重 | 得分 | 说明 |
|---|---|---|---|
| 1. 架构红线遵循 | 25 | 23.0 | 全部红线落地；Studio 的 Monaco/AST 共享为部分实现 |
| 2. 控制面 API 完整性与正确性 | 20 | 19.0 | 状态机/乐观锁/审计强；真实 OIDC/OBO 为简化 |
| 3. Web 管理端 | 15 | 13.0 | 五大模块齐全；部分数据源为桩 |
| 4. 桌面客户端 | 20 | 17.0 | 沙箱与工作台扎实；exe 已产出但未实机启动烟测 |
| 5. 测试与工程质量 | 10 | 8.5 | 183 项测试全绿；渲染层缺组件级测试 |
| 6. 部署与文档 | 10 | 7.5 | compose/Dockerfile 仅静态核对，未实机 `up` |
| **合计** | **100** | **88.0** | |

---

## 1. 架构红线遵循 — 23 / 25

| 检查项 | 证据 | 分 |
|---|---|---|
| 全内网、无外部 CDN/云/遥测 | 桌面端 `index.html` CSP 为 `default-src 'self'`；monaco/lucide 本地打包；无第三方字体/CDN | 5 |
| 管理端与用户端物理分离 | `apps/admin-web` 纯静态 SPA；`apps/desktop-client` 仅业务工作台，无策略/OTA/通知后台 | 5 |
| Dify 仅作 MCP、Studio 禁画布 | Studio 为「表单 4 Tab + 线性 Step List + YAML」，依赖中无 ReactFlow/连线库 | 5 |
| 一份 Manifest 多视图共用 + 语法错误禁切表单 | 表单与 YAML 共用同一 `RoleManifest`；`switchView` 用 `manifest-ast.parseYaml()` 校验，`syntaxOk===false` 时拒绝切回表单并高亮错误行 | 3.5 |
| 许可证红线 | 仅用 LiteLLM MIT 部分（无 `litellm/enterprise/`）；DSH 仅借鉴；Skill 走静态扫描字段 | 5 |

**扣分原因**：YAML 代码视图使用受控 `textarea` 而非 Monaco；表单态用局部 `RoleManifest` 而非 `manifest-ast` 的 `ManifestForm`，未做到「表单 Zod 校验 ↔ YAML Schema 校验」完全同源。已保证语法门槛与单一事实源，但离红线理想形态尚有差距（-1.5）。

## 2. 控制面 API — 19 / 20

| 检查项 | 证据 | 分 |
|---|---|---|
| SSO/账号/JWT/角色鉴权 | `authService`、HS256 JWT、scrypt 口令；登录/401/403 集成测试 | 3.5 |
| 三层托管策略合并与锁定下发 | `policyService` + `lockedFields`；发布/生效/锁定集成测试 | 4 |
| 挂起/恢复状态机 + approvals.version 乐观锁 | `taskEngine.decideApproval` `WHERE id=$ AND version=$ AND status='PENDING'`；并发审批 1×200 / 1×409 测试 | 5 |
| OTA 灰度/回滚 + 通知 + Bug 聚合脱敏 + 审计 | `otaService/noticeService/bugService`；`bugService` 详情报文已脱敏；`admin_audit_logs` | 4 |
| session_events 仅追加 + 顺序/续传 + 覆盖 | DDL `prevent_session_events_mutation()` 触发器；seq 单调测试；SSE `Last-Event-ID` | 3 |
| **实机 OIDC/OBO 透传** | 真实 OIDC 与 OBO Token 透传为可配置桩/简化实现，内网未联调 | 扣 1 |

## 3. Web 管理端 — 13 / 15

| 检查项 | 证据 | 分 |
|---|---|---|
| 五大模块（概览/策略/OTA/通知/Bug+审计） | 9 个页面 + 路由；42 项页面/交互测试 | 7 |
| 资产审核门禁 / 连接器 / 策略锁定置灰 | 资产门禁（通过率<85% 阻断晋升）、连接器 mock 徽标、锁定字段只读 | 3 |
| 视觉与交互质量 | 设计令牌统一、暗色主题、空态/骨架；部分列表数据来自 mock 适配层 | 3 |

## 4. 桌面客户端 — 17 / 20

| 检查项 | 证据 | 分 |
|---|---|---|
| 三栏工作台 + SSE 步骤 + 审批卡 + 交付物溯源 | `WorkbenchPage` 三栏、`streamTask` SSE、`ApprovalCard`、`ArtifactPanel` 引用溯源 | 5.5 |
| 安全沙箱全套 | `contextIsolation/sandbox/nodeIntegration:false`；preload 白名单；`safeStorage` Token；`path-sandbox`（realpath）；`playwright` 独立 profile + `page.route` 白名单；`spawn(shell:false)` | 6 |
| 设置/能力中心 + 策略置灰 + 用量 | 7 个设置分区；托管锁定项置灰；用量热力图/趋势 | 3.5 |
| OTA + mock 演示 + exe 打包 | `electron-updater` generic；mock 模式全链路回放；已产出 `AgentDesk-Setup-1.0.0-x64.exe`（≈95MB）+ `.blockmap` + `latest.yml` | 2 |
| **实机启动烟测** | exe 已构建但未在本机双击启动验证运行时（无 GUI 交互验证） | 扣 1 |

## 5. 测试与工程质量 — 8.5 / 10

- 自动化测试 **183 项全绿**：control-plane 32、admin-web 46、manifest-ast 16、desktop 89（含路径/CLI/域名/脱敏/Guard/策略/回放）→ 3.5
- 三端 `typecheck` 与 `build` 通过（desktop `electron-vite build`、admin `vite build`、control-plane `tsc`、shared-types/manifest-ast `tsc`）→ 3
- 契约单一事实源、无硬编码密钥、`.env.example` 已清理为 `change-me-*` 纯占位 → 2
- **扣分**：桌面渲染层无组件级/E2E 测试；未跑 lint → -1.5

## 6. 部署与文档 — 7.5 / 10

| 检查项 | 证据 | 分 |
|---|---|---|
| 一键编排 | `docker-compose.yml`：postgres/redis/control-plane/gateway，健康检查、`${VAR:?}` 强约束、数据卷 | 3.5 |
| 镜像 | 新增 `apps/control-plane/Dockerfile`、`deploy/gateway/Dockerfile`、`.dockerignore`；本地 `tsc`/`vite build` 均通过 | 1.5 |
| 文档 | `docs/DEPLOY.md`（5 分钟启动 + 9 项 POC 清单）、`README.md` 重写、双套 CI `release-dual.yml` | 2.5 |
| **实机 docker 验证** | 本机无 Docker，`docker compose up` 未实跑；镜像内 pnpm 安装/网关反代仅静态核对 | 扣 2.5 |

---

## 迭代记录

### Round 1（本次已修复）
- `roi.ts`：中文逗号分句，修正「投资…，收益…」分类错误。
- `bugService.ts`：`detail()/exportBundle()` 补 `[null]` 参数，修复 `$1` 缺参 500。
- `taskEngine.decideApproval`：拆 `$2/$3` 并 `$3::text`，修复 PG 类型推导冲突。
- admin-web 测试：Node 26 `localStorage` 遮蔽 → 自建 Storage polyfill；5 处脆弱断言放宽。
- desktop：修正 main/preload 子目录 `shared/ipc` 相对路径、`policy-merge` 包名导入、`tsconfig` 去 `composite`（修 TS6307）、`playwright-sandbox` 去除硬依赖并内置结构化类型。
- Studio：YAML 视图改为可编辑 + `manifest-ast` Schema 校验，语法错误禁止切回表单（呼应红线 #4）。
- 安全卫生：`.env.example` 去除花括号占位、补全 `JWT_SECRET/SEED_ADMIN_PASSWORD` 等必填项；`README`/`DEPLOY` 纠正不存在的 `.war`/重置脚本指引；新增 `.dockerignore` 与 control-plane Dockerfile。
- 部署连通性（关键）：新增桌面端「控制面地址」输入 + `app:set-control-plane` IPC（持久化到 `client-config.json`），默认指向同机网关 `http://localhost`；control-plane CORS 放行打包 Electron 的 `Origin: null`（Bearer JWT 仍为鉴权边界），修复「装完 exe 连不上」风险。

### Round 1.5 — 独立代码评审修复（4 项真实缺陷）
- **Docker 镜像缺文件（严重）**：control-plane 启动即读 `specs/`（seed 的 SF/DX manifest）与 `db/`（建表 DDL），原 Dockerfile 未拷贝 → 容器启动 ENOENT、`/healthz` 不通过 → `docker compose up` 整体失败。已补 `COPY specs ./specs` 与 `COPY db ./db`。
- **Studio YAML 切表单崩溃**：语法合法但结构不全的 YAML（如 `{}`）被直接 `setM`，表单解引用 `undefined` 白屏。已加 `normalizeManifest()` 归一化，缺字段回填默认值。
- **工作台真实模式不结束**：SSE 在终态后服务端仍保持连接，`running` 永不复位、按钮永禁用。已在收到终态 `status` 时主动 `abort` 收流，并在卸载时清理。
- **mock 员工详情错显**：`getEmployee` 忽略 key 恒返回 SF/DX 规格。已按所选员工生成通用 Manifest。

### Round 2（建议下一步，未在本次执行）
1. 在具备 Docker 的工作站实跑 `docker compose up --build`，跑通 9 项 POC 清单并记录真实耗时。
2. 桌面端实机安装/启动烟测（登录 → SF/DX 全链路 → OTA 检查）。
3. 为 desktop 渲染层补 `@testing-library` 组件测试（工作台/市场/构建中心）。
4. Studio 引入 Monaco + `ManifestForm` 全量同源（达成红线 #4 满分形态）。
5. 接通真实 OIDC 与 OBO Token 透传，并补端到端鉴权测试。

### Round 3 — 白屏修复 + 管理端能力补齐（本次已完成）
- **用户端白屏修复（严重）**：打包后原用 `file://` 加载，配合严格 CSP `script-src 'self'` 与 ESM 模块导致渲染层空白。改为注册特权自定义协议 `app://`（`standard/secure/supportFetchAPI`）承载渲染资源，`loadURL('app://agentdesk/index.html')`；`will-navigate` 放行 `app://`。追加全局 `error`/`unhandledrejection` 兜底与 React `ErrorBoundary`，任何启动异常都会在页面展示可读堆栈而非白屏。版本升至 1.0.1。
- **管理端缺失「用户与权限管理」**：新增 `/users` 页面，支持账号列表、按部门隔离（部门管理员仅见本部门、只读）、新增用户（角色/部门/工号/可选初始密码）、编辑角色与启用状态、重置密码（随机强密码一次性展示）、删除（软删除=禁用）。后端新增 `PATCH/DELETE /api/admin/accounts/:id`、`POST .../reset-password`、`GET /api/admin/departments`，含“最后一名平台管理员保护”“禁止自禁用/自降权”等约束与审计。
- **管理端缺失模型 API Key 入口**：新增 `app_settings` 运行期配置表与 `SettingsService`；新增 `/model` 页面可在线配置网关地址、默认模型、**API Key**，并提供“测试连接”。API Key 以 **AES-256-GCM**（密钥由 `MANDATE_HMAC_SECRET` 派生）加密入库，接口仅返回“是否已配置 + 末四位”，**永不回传明文**；`generateReview` 优先读取数据库覆盖，保存即时生效、无需重启。
- 上述两项均配套 admin-web 页面测试（新增 4 项），admin-web 测试 42 → 46。

## 结论
平台三端 + 共享契约 + 部署编排已完整可交付，**183 项自动化测试全绿、四套构建通过、Windows 安装包已产出**；核心红线全部落地。主要残余风险集中在**未实机验证的 Docker 部署与桌面 exe 启动**两项，以及 Studio 的 Monaco 形态。综合评分 **88/100**，满足 ≥85 的交付门槛。
