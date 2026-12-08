# AgentDesk Enterprise — 企业工作 Agent 平台

全内网私有化部署的「AI 员工」平台：控制面 + Web 管理端 + Windows 桌面客户端三端一体。
面向企业数字化团队，把重复性的 SOP（如课题初审、合同比对、报销稽核）沉淀为**受控、可审计、可审批**的 AI 员工。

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
git clone https://github.com/INORIergai/agentdesk-enterprise.git
cd agentdesk-enterprise
powershell -File deploy/init-env.ps1     # 生成随机强密钥 .env，并打印管理员初始密码
docker compose up -d --build             # postgres + redis + control-plane + gateway(Nginx)
```

启动后访问 `http://localhost/` 进入管理端。登录账号：

- `admin@agentdesk.local`（平台管理员）、`dept@agentdesk.local`（部门管理员）、`wangwu@agentdesk.local`（员工）
- 初始密码均为 `.env` 中的 `SEED_ADMIN_PASSWORD`（`init-env` 会打印）。**POC 后请立即修改。**

桌面端：从 GitHub Release（`desktop-v*`）下载 `AgentDesk-Setup-x.y.z-x64.exe` 安装，在登录页填写控制面地址（如 `http://<工作站IP>`）后用 `wangwu@agentdesk.local` 登录，即可体验「SF/DX 课题初审员」全链路。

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
pnpm --filter @agentdesk/control-plane test   # 32 · 集成 + 单测（隔离 PG schema）
pnpm --filter @agentdesk/admin-web test       # 42 · 页面/交互
pnpm --filter @agentdesk/manifest-ast test    # 16 · Manifest AST/校验
pnpm --filter @agentdesk/desktop-client test  # 89 · 安全沙箱/策略/脱敏/Guard
```

合计 **183** 项自动化测试。（评测结论与得分见 [`docs/SCORECARD.md`](./docs/SCORECARD.md)。）

## 安全与合规要点

- 全内网部署，前端/后端**无任何外部 CDN、云 API 或遥测**；镜像与更新源均在内部。
- 桌面端强制 `contextIsolation` / `nodeIntegration:false` / `sandbox`；Preload 仅暴露类型化白名单；SSO Token 经 `safeStorage`（DPAPI）加密。
- 本地文件/浏览器/CLI 三重沙箱；写操作默认仅限 `_agent_output/`；CLI 使用 `spawn(shell:false)` 数组传参。
- 高风险写操作走 `SUSPENDED_WAITING_APPROVAL` 业务挂起 + `approvals.version` 乐观锁；`session_events` 数据库不可变触发器（only-append）。

## 目录补充

```
db/init/01_agentdesk_mvp_schema.sql   # 核心 DDL（19 张表 + 仅追加审计触发器）
specs/ai-employees/                    # 首发 AI 员工 Role Manifest
specs/schemas/role-manifest.schema.json
infra/nginx/nginx.conf                 # 统一网关（SPA + API/WS/OTA 反代）
deploy/init-env.{ps1,sh}               # 一键生成 .env
.github/workflows/release-dual.yml     # admin-v* / desktop-v* 双套发布
```
