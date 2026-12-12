> 接手这个仓库：先读 `docs/HANDOFF_2026-12-12_DSH_CONTINUE.md`（为什么用 DSH、现状功能清单、待办与自检命令）。

# Bluejay Enterprise — 企业智能体工作台

> **Bluejay（蓝松鸦）**：机敏、善用工具、成群协作——这正是企业 AI 员工团队应有的样子。

全内网私有化部署的「AI 员工」平台：控制面 + Web 管理端 + Windows 桌面客户端三端一体。
面向企业数字化团队，把重复性的 SOP（如课题初审、合同比对、报销稽核）沉淀为**受控、可审计、可审批**的 AI 员工。

## 内置 AI 员工（Manifest 驱动，放入 YAML 即上线）

| Agent | 能力闭环 | 参考设计 |
|---|---|---|
| `sfdx-project-reviewer` | 课题初审：材料解析 → 规则核对 → 结论与交付物 | 审批型 SOP |
| `code-agent` | 代码工程：计划 → 小步修改 → 跑测试 → 失败自愈循环 | Claude Code Loop |
| `office-agent` | 通用办公：需求拆解 → 检索 → 起草 → 自检 → 修订 | WorkBuddy Loop |
| `research-analyst` | 资料研究：多源检索 → 交叉验证 → 带引用的研究简报 | 证据链 Loop |

新增员工只需在 `specs/ai-employees/` 放入 `*.manifest.yaml`，控制面启动时自动 seed 入库；
循环上限、预算与高风险审批边界都在 Manifest 的 `boundaries` 中声明。

> 架构红线与安全边界见 [`AGENTS.md`](./AGENTS.md)；接口契约见 [`docs/API_CONTRACT.md`](./docs/API_CONTRACT.md)；部署与 POC 清单见 [`docs/DEPLOY.md`](./docs/DEPLOY.md)。

## 三端构成（Monorepo · pnpm workspace）

| 目录 | 说明 | 技术栈 |
|---|---|---|
| `apps/control-plane` | 内网控制面 API：SSO、三层策略、挂起/恢复审批机、OTA、通知、Bug 聚合、`session_events` 审计 | Fastify 5 · PostgreSQL · WebSocket · JWT |
| `apps/admin-web` | Web 管理端（Nginx/Tomcat 托管）：概览、策略下发、OTA 灰度、全员通知、Bug 与审计、资产审核、**用户与权限管理（增删/角色/部门/重置密码）**、**模型网关配置（地址/模型/API Key）** | React 18 · Vite · Tailwind · TanStack Query |
| `apps/desktop-client` | Windows x64 桌面客户端：三栏工作台、设置中心、Local MCP 沙箱、`electron-updater` 热更新 | Electron 33 · electron-vite · React · Tailwind |
| `packages/shared-types` | 三端共享 TypeScript 契约（唯一事实源） | TypeScript |
| `packages/manifest-ast` | Role Manifest 的 YAML ↔ 结构化表单 AST 与强类型校验 | Zod · ajv · yaml |

## 快速部署（Docker，公司工作站）

```powershell
git clone https://github.com/INORIergai/bluejay.git
cd bluejay
powershell -File deploy/init-env.ps1     # 生成随机强密钥 .env，并打印管理员初始密码
docker compose up -d --build             # postgres + redis + control-plane + gateway(Nginx)
```

启动后访问 `http://localhost/` 进入管理端（若 80 端口被占用，例如 Kiri 自身占用 80，请在 `.env` 设置 `GATEWAY_PORT=8080` 后访问 `http://localhost:8080/`）。登录账号：

- `admin@agentdesk.local`（平台管理员）、`dept@agentdesk.local`（部门管理员）、`wangwu@agentdesk.local`（员工）
- 初始密码均为 `.env` 中的 `SEED_ADMIN_PASSWORD`（`init-env` 会打印）。**POC 后请立即修改。**
- 管理端「新增用户」与「重置密码」不再逐个下发随机临时口令，统一使用**统一初始密码**：`INITIAL_ACCOUNT_PASSWORD`（未设置则回退 `SEED_ADMIN_PASSWORD`），库内只存 scrypt 哈希；员工首次登录后用右上角钥匙按钮自行改密。

桌面端：从 GitHub Release（`desktop-v*`）下载 `Bluejay-Setup-x.y.z-x64.exe` 安装，在登录页填写控制面地址（如 `http://<工作站IP>`）后用 `wangwu@agentdesk.local` 登录，即可体验「SF/DX 课题初审员」全链路。

### GitHub → 内网 OTA → 桌面端自更新

管理端「客户端发包与 OTA」页新增 **从 GitHub 同步**：
控制面直接读取仓库 latest Release，下载 `.exe` / `.msi`、`.blockmap` 与 `latest.yml`，校验 SHA512 后写入内网 OTA 源；
可选择「同步即全量发布」，员工桌面端会在下一次检查（启动 15 秒后、此后每 4 小时）自动下载并静默安装。

也可在 `.env` 开启无人值守轮询：

```ini
OTA_GITHUB_REPO=INORIergai/bluejay            # 你的仓库
GITHUB_TOKEN=                             # 公开仓库可留空；私有仓库填只读 token
OTA_GITHUB_AUTO_SYNC=true                 # 每 N 小时检查一次新 Release
OTA_GITHUB_AUTO_PUBLISH=false             # true = 同步后自动 100% 发布（谨慎）
OTA_GITHUB_SYNC_HOURS=6
```

> 管理端内置两项运维能力：①「用户与权限管理」页可增删用户、分配角色/部门、重置密码（基于 RBAC 的权限分离）；②「模型网关配置」页可在线填写模型网关地址、默认模型与 **API Key**（服务端 AES-256-GCM 加密存储、永不回传明文），保存即时生效，无需改动 `.env` 或重启控制面。

> 内网无外网时，先在可联网机器 `docker compose build` 后 `docker save` / `docker load` 导入镜像。详见 [`docs/DEPLOY.md`](./docs/DEPLOY.md)。

## 本地开发

```bash
pnpm install
pnpm --filter @agentdesk/shared-types build
pnpm --filter @agentdesk/manifest-ast build
pnpm --filter @agentdesk/control-plane dev     # 控制面 :3001
pnpm --filter @agentdesk/admin-web dev          # 管理端 :5173
pnpm --filter @agentdesk/desktop-client dev     # 桌面端（Electron）
```

## 测试

```bash
pnpm --filter @agentdesk/control-plane test   # 62 · 单测 + 集成（集成用例需 DATABASE_URL 与本地 PostgreSQL）
pnpm --filter @agentdesk/admin-web test       # 42 · 页面/交互
pnpm --filter @agentdesk/manifest-ast test    # 16 · Manifest AST/校验
pnpm --filter @agentdesk/desktop-client test  # 145 · 安全沙箱/策略/脱敏/Guard/运行态洞察/密级安检
```

合计 **256** 项自动化测试。

> 集成用例（`test/api.test.ts`、`test/elicitation.test.ts`）需要本地 PostgreSQL：
> `DATABASE_URL=postgresql://user:pass@127.0.0.1:5432/db pnpm --filter @agentdesk/control-plane test`。
> 每个用例文件会自建并以随机名销毁独立 schema（`test_xxxxxxxxxxxx`），不会污染 `public`。（评测结论与得分见 [`docs/SCORECARD.md`](./docs/SCORECARD.md)。）

## 安全与合规要点

- 全内网部署，前端/后端**无任何外部 CDN、云 API 或遥测**；镜像与更新源均在内部。
- 桌面端强制 `contextIsolation` / `nodeIntegration:false` / `sandbox`；Preload 仅暴露类型化白名单；SSO Token 经 `safeStorage`（DPAPI）加密。
- 本地文件/浏览器/CLI 三重沙箱；写操作默认仅限 `_agent_output/`；CLI 使用 `spawn(shell:false)` 数组传参。
- 高风险写操作走 `SUSPENDED_WAITING_APPROVAL` 业务挂起 + `approvals.version` 乐观锁；`session_events` 数据库不可变触发器（only-append）。
- 澄清追问（v1.7）：查重落在灰区（60%–90%）、前两名差距 < 5 个百分点、或仅有内置桩结果（重合度 ≥ 15%）时，任务进入 `SUSPENDED_WAITING_INPUT` 并挂起决策卡；回答写回本轮 `input_json.clarificationAnswer` 后从同一轮续跑，不新增轮次、不写 `approvals`。
- 托管策略握手（v1.7，可选）：`POLICY_HANDSHAKE_REQUIRED=true` 时，含锁定字段的公司策略要求客户端已加载同版本才允许派发任务（`POLICY_NOT_LOADED` / `POLICY_STALE`）。
- 上传前密级安检（v1.7）：附件进入模型上下文前由主进程扫描，密级标记与身份证号阻断、手机号/银行卡号告警；只记录类型与数量，不落原始值（Office/PDF 正文暂不解析，仅按文件名判定）。
- 评测飞轮（v1.7）：审批驳回自动写入 `eval_samples`（`human_verdict='rejected'`）并记 `observe_feedback`，与交付物采纳/修正/点踩共用同一份黄金评测集。

## 目录补充

```
db/init/01_agentdesk_mvp_schema.sql   # 核心 DDL（19 张表 + 仅追加审计触发器）
specs/ai-employees/                    # 首发 AI 员工 Role Manifest
specs/schemas/role-manifest.schema.json
infra/nginx/nginx.conf                 # 统一网关（SPA + API/WS/OTA 反代）
deploy/init-env.{ps1,sh}               # 一键生成 .env
.github/workflows/release-dual.yml     # admin-v* / desktop-v* 双套发布
```
