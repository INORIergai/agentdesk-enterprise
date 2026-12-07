# AgentDesk Enterprise — 企业工作 Agent 平台脚手架与规范包

本目录为 **AgentDesk Enterprise** 的一键初始化引导包，专为**内网私有化部署**与**AI 辅助规范化研发**设计，包含完整的开发行为边界约束、数据库 DDL、内网容器编排、首发岗位 Manifest 及 GitHub 双套 Release 流水线。

## 目录结构

```text
.
├── AGENTS.md                           # Coding Agent 研发行为边界与工程宪法（核心约束）
├── CLAUDE.md                           # Claude Code 自动加载入口
├── .cursorrules                        # Cursor 自动加载入口
├── docker-compose.yml                  # 内网基础底座一键编排（PG16 + Redis + MinIO + LiteLLM + Nginx）
├── .env.example                        # 内网环境变量模板（SSO / Teams / Dify / 数据库）
├── package.json                        # Monorepo 根配置
├── pnpm-workspace.yaml                 # pnpm 工作区定义
├── .github/
│   └── workflows/
│       └── release-dual.yml            # 双套 Release 自动发包流水线（admin-v* / desktop-v*）
├── db/
│   └── init/
│       └── 01_agentdesk_mvp_schema.sql # PostgreSQL 15/16 核心建表 DDL（16张表 + 审计不可变触发器）
├── infra/
│   ├── litellm/
│   │   └── config.yaml                 # LiteLLM（仅 MIT 部分）内网私有化模型路由配置
│   └── nginx/
│       └── nginx.conf                  # 内网统一网关（Admin Web + API/WS + MinIO OTA）
├── specs/
│   ├── ai-employees/
│   │   └── sfdx-project-reviewer.manifest.yaml # 首发岗位：SF/DX 课题初审员规格
│   └── schemas/
│       └── role-manifest.schema.json   # Role Manifest JSON Schema（Monaco & Zod 唯一契约）
└── docs/
    └── ARCHITECTURE_SUMMARY.md         # 架构决策与三端交互摘要
```

## 快速启动内网基础设施

1. 复制环境变量模板并填写入网真实配置：
   ```bash
   cp .env.example .env
   ```
2. 一键拉起 PostgreSQL（自动执行 `01_agentdesk_mvp_schema.sql`）、Redis、MinIO、LiteLLM 与 Nginx：
   ```bash
   docker compose up -d
   ```
3. 初始化 Monorepo 依赖：
   ```bash
   pnpm install
   ```

## 如何交给 Coding Agent 开发

将本仓库直接用 Claude Code / Cursor / Windsurf 打开后，下达指令示例：
> 「请先阅读 `AGENTS.md`、`db/init/01_agentdesk_mvp_schema.sql` 和 `specs/schemas/role-manifest.schema.json`，严格按 MVP 阶段一边界，开始初始化 `packages/shared-types`、`apps/control-plane`、`apps/admin-web` 和 `apps/desktop-client` 的骨架代码。」
