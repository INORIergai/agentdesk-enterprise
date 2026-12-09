# Bluejay 交接记录 · Issue #3 用户端交互改造

- 交接时间：2026-12-09
- 代码基线：`main` @ `920f99b`（已推送 GitHub `INORIergai/bluejay`）
- 已发布桌面端：`desktop-v1.1.2`（tag 指向 `070ab0a`，CI 绿）
- 关联 issue：`INORIergai/bluejay#3`（OPEN，待实现）；背景 `#2`（OPEN）
- 本文件状态：新增交接文档 + `docs/design/issue3-interaction-demo.html` 离线快照，尚未提交

---

## 1. 新会话先读什么

按顺序：

1. `AGENTS.md`、`CLAUDE.md`（架构红线与安全边界，优先于一切）
2. 本文件
3. `docs/design/issue3-interaction-demo.html`（issue #3 所附 demo 的离线快照，可直接在浏览器打开操作）
   - 原始 gist：https://gist.github.com/INORIergai/fd1529b6d26bc6a0322f4d935c5922f9
4. `docs/design/BLUEJAY_BRAND.md`、`docs/design/DESKTOP_UI_REDESIGN.md`
5. `apps/desktop-client/src/renderer/src/` 下的现有实现

**建议开场**：先给用户一份文件级改动计划 + 验收清单，再动手改代码；不要重新讨论已经定稿的 Bluejay 视觉方向。

---

## 2. 刚完成的修复（不要重做）

### 2.1 已解决的实际问题

| 问题 | 根因 | 修复位置 | 提交 |
|---|---|---|---|
| 1.1.1 登录后 0 个 AI 员工 | 渲染层静态 CSP 的 `connect-src` 只放行 localhost/https，`http://<内网主机>:8080` 的 fetch 在发出前被拦截 | [index.html](../apps/desktop-client/src/renderer/index.html:8)、[main/index.ts](../apps/desktop-client/src/main/index.ts:102) | `070ab0a` |
| 同上（第二层） | 打包端从 `app://agentdesk` 加载，跨域预检 Origin 实测为 `app://agentdesk`；服务端 CORS 只放行 `null`，OPTIONS 被拒，GET 永远到不了服务端 | [app.ts](../apps/control-plane/src/app.ts:94) | `920f99b` |
| 网关双源不一致 | 管理端写 `app_settings`，客户端读 `managed_policies.llm.gatewayUrl` | [policyService.ts](../apps/control-plane/src/services/policyService.ts:77) 叠加运行期配置；管理端保存后广播 `policy_update` | `766c369` |
| 锁定字段只显示灰框 | 缺少托管说明 | [SettingsPage.tsx](../apps/desktop-client/src/renderer/src/pages/SettingsPage.tsx:185) 新增只读“模型网关”页；白名单锁定态改为警示条 | `070ab0a` |
| 下载未完成点“立即安装”报错 | `quitAndInstall` 在 `download-progress` 阶段被调用 | [updater.ts](../apps/desktop-client/src/main/runtime/updater.ts:69) + About 按钮仅在 `downloaded` 出现 | `b1127ec` |
| SSO 登录未应用控制面地址 | 只有密码登录分支调用了 `setControlPlane` | [LoginPage.tsx](../apps/desktop-client/src/renderer/src/pages/LoginPage.tsx:26) | `b1127ec` |

- 网关单一事实源有单元测试：[unit.test.ts](../apps/control-plane/test/unit.test.ts:209)，控制面 21 项全过；桌面端 89 项全过。
- 已做真实端到端验证（2026-12-09）：
  - 一次性 Postgres + 当前控制面源码：`app://agentdesk` 预检 204、员工登录返回 4 人、管理端改网关后员工策略立即生效、API Key 密文存储且不回传。
  - 真实打包 Electron 渲染层（CDP 驱动）：登录后工作台渲染出 4 个员工，服务端日志出现渲染层的 `OPTIONS` + `GET /api/market/employees`；用局域网明文 HTTP 地址重跑同样通过。
- **现场状态**：用户尚未回报工作站上重建服务端 + OTA 1.1.2 后的复测结果。不要假定现场已确认；先问结果，再判断是否需要继续排查。
- issue #1/#2/#3 均保持 OPEN；**未经用户同意不要评论或关闭 issue**。

### 2.2 当前分支与发布

- main 比 `desktop-v1.1.2` tag 多 3 个提交：`e62201a`（测试）、`b1127ec`（更新按钮/SSO）、`920f99b`（CORS）。
- `apps/desktop-client/package.json` 版本仍是 `1.1.2`；做 #3 发版前记得 bump（功能级建议 `1.2.0`），再打 `desktop-v1.2.0`。
- 发布流水线：`.github/workflows/release-dual.yml`；桌面 tag 产出 `.exe + .blockmap + latest.yml`，管理端 tag `admin-v*` 产出 Web 包/DDL/compose/SHA256。
- 工作站升级服务端：`git pull origin main` → `docker compose up -d --build control-plane`（管理端 Web 未改，不必重建 gateway）。

---

## 3. Issue #3 要求（原文要点）

1. **背景不再单一**：三层径向渐变 + 26s 缓慢漂移光斑 + 极淡斜纹肌理；光晕颜色取自 `--accent-rgb` / `--accent2-rgb`，随当前 AI 员工变化。
2. **交互与业务联动**：切换员工时全局主题色、标题/副标题/业务编号/任务描述/附件、该员工专属 SOP/技能标签/审批口径/按钮文案、进度/预算、执行轨迹、交付物、审计留痕全部同步变化；执行后实时推进。
3. **板块协调**：StepCard 可展开（缩进引导线 + 技能标签）；右栏区块可分别折叠；审批确认后卡片由琥珀态转翡翠态；右栏三标签切换有过渡。
4. **布局自由**：专注模式隐藏左栏；右栏详情可收起/展开；左右分隔条可拖拽调宽；员工分组可折叠；窄屏收敛为图标栏。

Demo 的四个员工 key 与配色（`body[data-agent]`）：

| key | 强调色 RGB | 次强调 RGB | 对应真实 manifest |
|---|---|---|---|
| `sfdx` | `59,130,246` 钴蓝 | `56,189,248` 天蓝 | `sfdx-project-reviewer` |
| `code` | `56,189,248` 天蓝 | `45,212,191` 青绿 | `code-agent` |
| `office` | `245,158,11` 琥珀 | `251,191,36` 亮琥珀 | `office-agent` |
| `research` | `52,211,153` 翡翠 | `110,231,183` 浅翡翠 | `research-analyst` |

**重要**：demo 里的进度 68%、日志、交付物、审批文案都是演示数据。生产实现必须使用真实 manifest / 任务 SSE / `TaskDetail` 数据，禁止在真实模式伪造进度或留痕。

---

## 4. 当前实现地图

| 文件 | 作用 | 改造注意 |
|---|---|---|
| [App.tsx](../apps/desktop-client/src/renderer/src/App.tsx:22) | 72px 左侧一级导航；挂载 `WorkbenchPage` | 专注模式只影响工作台内部左栏，不要隐藏一级导航 |
| [WorkbenchPage.tsx](../apps/desktop-client/src/renderer/src/pages/WorkbenchPage.tsx:25) | 三栏布局：`.rail` 264px / 中栏 / 右栏 360px；员工、任务、审批、附件、SSE | 主题、SOP、展开态、拖拽、专注模式主要在这里 |
| [workbench-parts.tsx](../apps/desktop-client/src/renderer/src/components/workbench-parts.tsx:32) | `StepCard` / `ApprovalCard` / `ObserveBar` / `ArtifactPanel` | StepCard 需加展开；审批需加“已决”翡翠态；右栏需加三标签 |
| [index.css](../apps/desktop-client/src/renderer/src/index.css:9) | Porcelain/Obsidian 双主题 tokens；`.rail` 314、`.emp-item` 347、`.timeline` 413、`.step-card` 469、`.approval-card` 496 | 目前 accent 是固定色，无 `--accent-rgb` / `data-agent` |
| [store.ts](../apps/desktop-client/src/renderer/src/store.ts:46) | light/dark 主题写 `documentElement.dataset.theme` | 员工主题是另一维度，建议 `dataset.agent`，不要覆盖 theme |
| [backend.ts](../apps/desktop-client/src/renderer/src/lib/backend.ts:88) | `listEmployees` / `getEmployee` / 任务 / SSE | 选中员工后按 key 拉 `getEmployee`，带缓存 |
| [ui.tsx](../apps/desktop-client/src/renderer/src/components/ui.tsx) | Button/Pill/Progress 等 | Button 的 accent 渐变目前写死蓝，需改 token |
| [BluejayMark.tsx](../apps/desktop-client/src/renderer/src/components/BluejayMark.tsx) | 品牌图形 | 沿用，不要替换 |

后端已提供的真实数据：

- `AiEmployeeDetail.manifest`（`RoleManifest`）：
  - `process: Array<{ step, skill }>` → 该员工的 SOP 步骤（正好用于四步/多步预览）
  - `deliverables: string[]` → 预期交付物
  - `boundaries.budget_per_task_cny`、`max_loops`、`data_scope` → 预算/轮次/数据范围
  - `tools.allow/deny`、`persona`、`visibility`、`mission`
- `StreamEvent.step`：`skillRef/title/status/durationMs/costCny/detail` → 实时执行轨迹
- `TaskDetail`：`deliverables`、`events`（`SessionEventDto[]`，含 `seqNo/eventType/actorType/skillRef/payload/costCny/createdAt`）、`pendingApproval` → 留痕标签页
- `ApprovalDto`：`actionName/targetSystem/riskLevel/version/status`
- 员工摘要：`visibility`（company/department/personal）可用于分组；`ownerName/departmentName/mission/version` 可用于副标题

---

## 5. 实现建议（关键决策）

### 5.1 员工主题

1. 在 `index.css` 增加 `--accent-rgb`、`--accent2-rgb`（以及需要时的 `--accent-ink`，保证浅色主题下琥珀/翡翠文字对比度）。现有 `--accent` 等改成 `rgb(var(--accent-rgb))` 派生，避免两套色值。
2. 在 `WorkbenchPage` 选中员工时设置 `document.documentElement.dataset.agent = family`；离开工作台时清理，避免设置/市场页被染成员工色。
3. key → family 用显式映射（`sfdx-project-reviewer→sfdx`、`code-agent→code`、`office-agent→office`、`research-analyst→research`），未知 key 用稳定哈希落到 4 套主题之一，新增 manifest 不会失效。
4. 不要用内联 style 逐个组件传色；统一走 CSS 变量，切换时只改 dataset，避免整棵树重渲染。
5. 光斑/渐变/斜纹放在 `body::before/::after` 或固定定位层，`pointer-events:none`；`prefers-reduced-motion` 下停掉 26s 漂移。

### 5.2 SOP 与真实业务内容

- 选中员工后 `useQuery(['employee', key], () => getEmployee(key))`，用 `manifest.process` 生成“待执行 SOP”列表（状态 `pending`），`manifest.deliverables` 生成预期交付物，`boundaries.budget_per_task_cny` 显示预算上限。
- 执行开始后，用 SSE `step` 事件按 `skillRef` 合并到 SOP 行：命中则更新状态/耗时/成本/详情，未命中则追加；保持 manifest 顺序。
- 进度 = 已完成步骤 / 总步骤（真实），或使用任务状态；**不要**照搬 demo 的百分比。
- 业务编号/标题：任务运行时用 `task.id` 短码；未运行时显示“未开始”。附件用真实 `files` 状态。审批文案用 `ApprovalDto.actionName/targetSystem`，不要写死。
- 右栏标签：
  - 本次执行：状态、真实进度、预算上限/已用、当前阶段、SOP/技能标签
  - 交付物：复用 `ArtifactPanel`
  - 留痕：`getTask(id).events` 按时间渲染；空态明确说明“任务开始后写入仅追加审计流”
- 员工分组：按 `visibility` 分“公司 / 部门 / 个人”，组头可折叠并显示数量；不需要改后端。

### 5.3 布局与交互

- **专注模式**：工作台头部按钮切换 `focus` 状态，隐藏 `.rail` 与左分隔条，中栏自适应；`Esc` 退出。
- **右栏折叠**：已有 `rightOpen`，保留并加过渡；标签页切换用淡入/位移过渡。
- **拖拽调宽**：新增 `Splitter` 组件，Pointer Events + `setPointerCapture`；左栏 clamp 232–320px，右栏 300–480px；`role="separator"`、`aria-orientation="vertical"`，支持方向键 ±16px；宽度写 `localStorage`。注意 Windows 缩放与 `minWidth: 1100` 的窗口限制。
- **窄屏**：`@media (max-width: 1180px)` 把左栏收敛为 64px 图标栏（tooltip 显示名称）；右栏在 <1280px 默认收起，但不强制改变用户手动选择。
- **StepCard 展开**：`aria-expanded`，展开后显示缩进引导线、`skillRef`、`detail`、耗时/成本；默认展开当前 running 步骤。
- **审批态**：`onDecide` 成功后先在卡片上进入 `resolved`（approved→翡翠、rejected→红），短暂展示后再移除；失败保留琥珀并提示，避免“假成功”。
- **动效**：只用 transform/opacity；尊重 `prefers-reduced-motion`。

### 5.4 安全与红线

- 不新增任何外部 CDN、字体、图标库、遥测；图标继续用 `lucide-react`。
- 渲染层 CSP 是 `script-src 'self'`，**不能引入内联 script**；所有逻辑必须走打包产物。
- 不修改 Electron 安全配置（`contextIsolation`、`sandbox`、`nodeIntegration:false`、`webSecurity:true`）。
- 不把 API Key、token、内网地址写进前端常量或日志。
- 不改 `AGENTS.md` 定义的策略/审计/审批语义；UI 只做呈现。

---

## 6. 测试与验证

### 6.1 本机命令（corepack/pnpm 当前不可用，直接用包内二进制）

```bash
# 控制面
cd apps/control-plane
./node_modules/.bin/tsc -p tsconfig.build.json --noEmit
./node_modules/.bin/vitest run test/unit.test.ts

# 桌面端
cd apps/desktop-client
./node_modules/.bin/tsc -p tsconfig.node.json --noEmit
./node_modules/.bin/tsc -p tsconfig.web.json --noEmit
./node_modules/.bin/vitest run
./node_modules/.bin/electron-vite build
```

### 6.2 建议新增的纯函数测试（不引入 React Testing Library）

把以下逻辑抽到 `src/renderer/src/lib/` 并用 vitest 覆盖：

- `agent-theme.ts`：key→family 映射、未知 key 哈希稳定性
- `panel-layout.ts`：宽度 clamp、持久化解析
- `sop.ts`：`manifest.process` → 预览步骤；SSE step 合并/追加/顺序

现有 7 个桌面测试文件都在 `apps/desktop-client/test/`，均为纯逻辑，沿用该风格最省事。

### 6.3 端到端验证配方（本次已实际跑通，强烈建议改完再跑）

1. 构建控制面：`apps/control-plane` 下 `tsc -p tsconfig.build.json`。
2. 一次性 Postgres（不要碰现有本地栈）：
   ```bash
   docker run -d --rm --name bj-verify-pg \
     -e POSTGRES_USER=agentdesk -e POSTGRES_DB=agentdesk -e POSTGRES_PASSWORD=<随机> \
     -p 127.0.0.1:55432:5432 postgres:16-alpine
   ```
3. 启动控制面（`NODE_ENV=production`、`PORT=3101`、`DATABASE_URL` 指向 55432、`JWT_SECRET`/`MANDATE_HMAC_SECRET` ≥16 字符、`SEED_ADMIN_PASSWORD=<随机>`、`CORS_ORIGINS` 留空、`OTA_STORAGE_DIR`/`DATA_DIR` 指向临时目录），等待 `/healthz` 200。
4. 预检：`OPTIONS /api/market/employees`，带 `Origin: app://agentdesk`、`Access-Control-Request-Method: GET`、`Access-Control-Request-Headers: authorization`，期望 204 + `access-control-allow-origin: app://agentdesk`。
5. 桌面端 `electron-vite build`；准备临时 userData 的 `client-config.json`：`{"controlPlaneUrl":"http://127.0.0.1:3101","deviceId":"verify-device"}`。
6. 启动 `electron.exe .`，带 `AGENTDESK_USER_DATA=<临时目录>`、`AGENTDESK_DEBUG_PORT=9333`。
7. 用 CDP（`http://127.0.0.1:9333/json/list` → WebSocket → `Runtime.evaluate`）填 `#control-url` / `#email` / `#password`（native setter + `input` 事件），点 `button[type=submit]`；轮询 `.emp-item` 数量，期望 4。
8. 服务端日志应出现渲染层发出的 `OPTIONS` + `GET /api/market/employees`；若没有，优先查 CSP/CORS，不要先怀疑 React Query。
9. 种子账号：`admin@agentdesk.local` 与 `wangwu@agentdesk.local` 的密码都等于 `SEED_ADMIN_PASSWORD`。

### 6.4 验收清单

- [ ] 切换 4 个员工：背景光晕、强调色、按钮、图标、进度条、头像渐变同步变化
- [ ] 标题/副标题/业务编号/任务描述/附件随员工切换
- [ ] SOP、技能标签、审批口径、按钮文案来自该员工 manifest，不是写死
- [ ] 执行时 SOP 按真实 SSE 推进；进度/预算/耗时/成本真实
- [ ] StepCard 可展开/收起，缩进引导线与技能标签可见
- [ ] 右栏区块可分别折叠；三标签切换有过渡
- [ ] 审批确认后卡片呈翡翠态（驳回呈红），失败不伪装成功
- [ ] 专注模式、右栏收起、拖拽调宽、宽度持久化、键盘可调
- [ ] 员工分组折叠；窄屏图标栏；1100/1440 两个宽度无溢出
- [ ] light/dark 双主题均正常；文字对比度达到 AA
- [ ] `prefers-reduced-motion` 下光斑停止
- [ ] 不破坏 CSP/CORS 修复：E2E 仍能拉到 4 个员工
- [ ] typecheck、unit tests、electron-vite build 全绿

---

## 7. 环境与流程注意事项

- **pnpm 不可用**：Node 26 的 corepack 路径损坏（`corepack/dist/pnpm.js` 缺失）；直接用 `node_modules/.bin/*`。
- **GitHub 网络偶发不通**：push/fetch 失败时重试；`api.github.com` 通常比 `github.com` 更稳。
- **本地已有 Docker 栈**（gateway :80，postgres 映射 127.0.0.1:5433，已运行 10 小时）：不要为了验证直接 `up --build` 重建，当前 `.env` 与数据卷密码可能不一致，会导致控制面起不来。用 6.3 的一次性栈。
- **发布**：先 bump `apps/desktop-client/package.json`，提交后 `git tag desktop-vX.Y.Z && git push origin desktop-vX.Y.Z`；CI 产出 `Bluejay-Setup-X.Y.Z-x64.exe`、`.blockmap`、`latest.yml`。管理端 Web 若无改动不必打 `admin-v*`。
- **不要**在 issue 里评论/关闭，除非用户明确同意。

---

## 8. 一句话交接

UI 方向已定稿、主题 tokens 与三栏骨架已就绪，缺的是“员工维度主题 + manifest 驱动 SOP + 可折叠/可拖拽布局”。按第 5、6 节实现并跑完 6.3 的端到端，即可交付 issue #3。
