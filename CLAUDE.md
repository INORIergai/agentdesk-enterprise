# CLAUDE.md

请完整阅读并严格遵循根目录下的 [`AGENTS.md`](./AGENTS.md) 中的所有架构红线、安全边界与 MVP 范围约束。

## 关键文件索引
- 研发行为边界宪法：`AGENTS.md`
- 数据库核心建表 DDL：`db/init/01_agentdesk_mvp_schema.sql`
- 首发 AI 员工规格：`specs/ai-employees/sfdx-project-reviewer.manifest.yaml`
- Role Manifest 强类型校验 Schema：`specs/schemas/role-manifest.schema.json`
- 内网基础组件编排：`docker-compose.yml`
- 双套 Release CI/CD：`.github/workflows/release-dual.yml`
