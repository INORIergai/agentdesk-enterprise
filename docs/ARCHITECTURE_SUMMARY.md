# AgentDesk Enterprise 架构与交付基线摘要

## 1. 三端物理分离架构
- **内网控制面 (`apps/control-plane`)**：账号与 SSO (OIDC)、三层资产审核、Mandate 签发、任务挂起/恢复状态机、双端审批路由、托管策略广播、OTA 灰度管理、全员通知、Bug 收集、`only-append` 审计日志。
- **Web 管理端 (`apps/admin-web`)**：纯静态 React SPA，部署于 Docker Nginx 或 Tomcat，供治理员/IT/部门管理员使用。
- **Windows 桌面端 (`apps/desktop-client`)**：Electron 32+ (React + TS + Tailwind)，内置 Local MCP Host（本地文件沙箱、独立 Profile Playwright、白名单 CLI）、在场检测心跳、自动脱敏 Bug 上报与 `electron-updater` 差分热更新。

## 2. 核心外部底座对接
- **Dify 商用版**：通过 MCP Connector 挂载为确定性工作流与企业 RAG 知识库工具。
- **LiteLLM（仅 MIT 部分）**：内网统一模型网关，负责部门虚拟 Key 与成本归属。
- **Microsoft Teams**：支持群聊 `@` 触发任务与离席自动降级推送 Adaptive Card 审批。

## 3. Monorepo 推荐目录规划
- `apps/admin-web`: Web 管理后台
- `apps/desktop-client`: Windows Electron 用户端
- `apps/control-plane`: 后端 API / WebSocket / SSE 服务
- `packages/shared-types`: 前后端共享 TypeScript 类型与 IPC/WS 协议契约
- `packages/manifest-ast`: `role manifest` YAML ↔ Form 双向解析与 Zod 校验器
