# 企业工作 Agent 平台 · 详细开发需求报告（PRD + 系统架构 v2.0）

> 文档版本：v2.0（研发启动基线 · 含管理端/用户端分离与 GitHub 双套 Release 规范）
> 整理日期：2026-12-07
> 适用范围：产品、架构、后端、运维与安全团队立项及研发基线
> 配套文档：`企业工作Agent平台_前端与桌面端开发架构报告.md`、`标杆软件_逆向分析与借鉴矩阵.md`

---

## 1. 项目概述与核心定位

### 1.1 一句话定位
构建一套**全内网私有化部署（不上云）**的企业工作 Agent 平台，采用**「Web 管理端 + 内网控制面 + Windows 桌面本地执行面」**三端分离架构。管理员通过浏览器访问轻量级 Web 管理端（Docker / Tomcat 部署）即可完成全局策略下发、客户端 OTA 灰度发包、全员通知与故障收集；普通员工使用受控的 Windows Electron 桌面端，在保障数据不出内网、权限不越界的前提下，借助「AI 员工」自动化完成基础高频业务工作。

### 1.2 标杆分层与选型原则
* **内核与授权治理（主标杆）**：参照 **DSH / dsh-superagent**（MIT），借鉴 Mandate 授权边界、Guard 执行管线、`off → observe → auto` 渐进放行及 `only-append` 事件日志；仅抄设计，不钉死运行时依赖。
* **产品交互形态**：参照 **WorkBuddy**，主打面向业务人员的桌面工作台、结构化交付物、连接器/技能设置中心与零代码搭建。
* **扩展生态契约**：对齐 **Claude Code** 与开放标准，工具层唯一契约为 **MCP**，技能层唯一格式为 **SKILL.md（agentskills.io Spec V1.0）**，角色层基于 **agency-agents** 格式扩展。

---

## 2. 总体系统架构（三端分离 · 全私有化部署）

系统物理拆分为 **Web 管理端（Admin Console）**、**内网控制面（Server）** 与 **Windows 桌面用户端（AgentDesk Client）**，所有数据、模型推理、更新源与工具执行均在企业内网闭环。

```text
                [ 管理员 (浏览器) ]                 [ 全体员工 (Windows 桌面端) ]
                        │                                        │
                        ▼ (HTTPS)                                ▼ (HTTPS / SSE / WebSocket)
             ┌─────────────────────┐                  ┌─────────────────────┐
             │  Admin Console Web  │                  │   Nginx / 内网网关   │
             │ (Docker / Tomcat)   │                  └──────────┬──────────┘
             └──────────┬──────────┘                             │
                        └───────────────────┬────────────────────┘
                                            ▼
                                 ┌─────────────────────┐
                                 │    内网控制面后端    │ ◄── 账号/策略/OTA/通知/Bug/审批
                                 │  (Docker / Tomcat)  │
                                 └──────────┬──────────┘
              ┌─────────────────┬───────────┼───────────┬──────────────────┐
              ▼                 ▼           ▼           ▼                  ▼
      [ PostgreSQL ]      [ LiteLLM ]  [ Dify 商用版 ] [ MinIO / Nginx ]  [ Teams Bot ]
     (资产/审计/Bug)     (仅 MIT 网关) (MCP 工作流/RAG) (OTA 更新包源)    (离席审批/@派活)
```

| 架构分层 | 部署方式 | 核心组件 | 职责边界 |
| :--- | :--- | :--- | :--- |
| **Web 管理端** | Docker (Nginx) / Tomcat | Admin Console (纯 Web SPA) | 托管策略下发、客户端 OTA 灰度与回滚、全员通知、Bug 上报大盘、资产认证审核、部门配额与全局审计 |
| **Windows 用户端** | 内网 OTA 分发 `.exe`/`.msi` | Electron 客户端 + Local MCP Host | 业务工作台 UI、SSO 登录、本地文件/Playwright/CLI 沙箱执行、受控设置中心、自动脱敏故障上报 |
| **内网控制面** | Docker / Tomcat | 平台后端 API + 状态机引擎 + WS 网关 | 账号/RBAC、三层资产审核、Mandate 校验、任务挂起/恢复、在场审批路由、策略与通知广播 |
| **模型与能力层** | 企业内网服务器 | **LiteLLM**（仅 MIT 部分）+ **Dify 商用版** | LiteLLM 负责私有化模型路由与部门配额；Dify 商用版封装为标准 MCP 提供复杂确定性工作流与 RAG |
| **协同与身份底座** | 企业现有基础设施 | **企业 SSO（OIDC）** + **Microsoft Teams** | 统一身份认证、OBO 身份穿透、Teams `@` 触发任务、Adaptive Cards 离席审批 |

---

## 3. 核心业务功能需求（PRD）

### 3.1 用户端（Windows Electron）四大工作模块 + 设置中心
1. **工作台（Workbench）**：三栏式布局（左栏：AI 员工通讯录与后台任务收件箱；中栏：流式执行态步骤卡片与内嵌审批卡片；右栏：交付物预览与原文溯源聚光灯）。
2. **人才与技能市场（Market）**：按「个人私有 / 部门共享 / 公司认证」三层展示 AI 员工与 `SKILL.md` 技能包，支持一键“雇佣到工作台”。
3. **构建中心（Studio）**：对话生成 / 模板复制（单向生成）+ 结构化表单 ↔ YAML 代码（双模视图，底层共用一份 `role manifest`），内置右侧实时调试沙箱。
4. **设置与能力中心（受管理端托管）**：涵盖连接器与 MCP 服务器、技能（SKILL.md）、插件、命令与钩子、本地电脑/浏览器沙箱控制及个人使用统计（热力图 + 趋势图）。被管理端强制锁定的策略项显示为只读托管状态。

### 3.2 管理端（Web Admin Console）七大运维治理模块
1. **总览大盘**：实时监控在线 Windows 客户端数、无崩溃健康度、待审资产与待处理 P0/P1 Bug、近 7 日活跃终端与异常率趋势。
2. **客户端托管策略下发（Managed Policy）**：
   * 采用三层优先级合并：`公司强制策略（不可覆盖）` > `部门默认策略` > `员工本地偏好`。
   * 支持管理员逐项勾选**「强制锁定」**（如 LiteLLM 网关地址、禁止裸 Shell、Playwright 内网域名白名单、自动脱敏上报），点击下发后通过 WebSocket 秒级广播至全网在线客户端热重载，无需重启。
3. **客户端发包与内网 OTA**：
   * 支持上传 `.exe` / `.msi` + `.blockmap`（差分增量块）+ `latest.yml`，自动校验 SHA512 与企业内部 CA 代码签名。
   * 支持按部门/测试组**灰度放量（0%–100%）**、切换「静默·退出安装」或「高危强制更新」，以及异常时**一键回滚**指针至稳定版。
4. **全员客户端通知中心**：
   * 支持按「全员 / 指定部门 / 指定旧版本」定向推送通知，提供「顶部全局横幅」「强提醒弹窗」「Windows 系统托盘通知」三种展示形式与实时预览。
   * 支持离线客户端上线后自动补发、送达与已读回执统计，以及随时**一键撤回**。
5. **故障与 Bug 自动上报中心**：
   * 自动聚合客户端 Main 主进程、Renderer 渲染进程与 Local MCP 沙箱的未捕获异常与崩溃，按错误指纹（Fingerprint）归类统计频次与影响人数。
   * **强制脱敏机制**：上报前在客户端本地剥离 Token、员工本地真实路径、业务正文等敏感信息，仅保留脱敏操作轨迹（Breadcrumbs）、调用堆栈与系统环境信息。
   * 支持状态流转（待排查 → 修复中 → 已解决）、导出 `.json` 诊断包及一键复制 **GitHub Issue Markdown 模板**。
6. **资产审核与部门配额**：管理 AI 员工与 Skill 的三层发布审批（强制校验黄金评测集通过率与静态扫描），以及各部门 LiteLLM 月度预算配额与超限降级。
7. **全局审计日志**：`only-append` 不可变事件流，覆盖策略下发、OTA 发包、全员通知、Bug 处理、资产审批与高风险动作全链路留痕。

### 3.3 AI 员工核心规格示例：`SF/DX 课题初审员`
```yaml
id: sfdx-project-reviewer
name: SF/DX 课题初审员
version: 1.0.0
owner: 数字化推进部 / 王五
visibility: department               # private | department | company
status: certified                    # draft | reviewing | certified | retired

persona:
  identity: 你是公司数字化推进部的 SF/DX（智能工厂与数字化转型）课题初审员
  communication: 结论先行，按评审维度逐项打分并标注缺失材料，不确定的地方明确标注“需人工复核”

mission: 在课题立项评审会前，自动核查申报材料完整性、ROI 测算逻辑、与公司 DX 路线图匹配度及历史重复度，输出初审意见书

process:                             # 引用锁版本的 SKILL.md
  - step: 读取本地课题申报书（PPT/Word）与预算表（Excel）
    skill: local-doc-extract@1.1.0
  - step: 检索历史课题库与 DX 路线图进行查重及匹配度分析
    skill: sfdx-duplicate-and-align@1.0.2
  - step: 校验 ROI 测算公式与预期收益合理性
    skill: sfdx-roi-sanity-check@1.0.0
  - step: 生成结构化初审意见书并列出需人工复核项
    skill: sfdx-review-report-gen@1.0.1

tools:
  allow:
    - mcp:local-filesystem:readonly
    - mcp:dify-workflow:sfdx-kb-search
    - mcp:local-playwright:intranet
  deny:
    - mcp:local-cli:shell
    - mcp:teams:broadcast

boundaries:
  max_loops: 8
  budget_per_task_cny: 3
  write_policy: workspace_output_only
  approval:
    high_risk: [向内网课题系统回写初审意见, 发送驳回通知给申报人]

eval:
  accept_mode: observe               # off | observe | auto
  golden_dataset_id: ds_sfdx_v1
```

---

## 4. 核心数据模型与状态机设计

### 4.1 核心实体清单（PostgreSQL）
1. **Account / Department**：对接企业 SSO，同步组织架构与 RBAC 角色。
2. **Asset / AIEmployee / Skill / MCPTool**：三层资产基类、岗位 Manifest、技能目录包与统一工具注册表。
3. **Mandate / Policy / Task / Approval**：不可变授权范围、挂起上下文快照指针与审批单。
4. **SessionEvent（真相源）**：`only-append` 不可变事件流，记录推理、工具调用、审批决策与成本。
5. **ManagedPolicy**：版本化的全局与部门托管策略表（含 `version`, `locked_fields`, `payload`, `published_at`）。
6. **ClientRelease**：OTA 版本表（含 `version`, `channel`, `rollout_pct`, `force_update`, `sha512`, `blockmap_url`, `status`）。
7. **BroadcastNotice & NoticeReceipt**：全员通知主表及客户端送达/已读回执表。
8. **BugReport**：客户端脱敏故障上报表（含 `fingerprint`, `source_process`, `severity`, `stack_trace`, `breadcrumbs_json`, `client_version`, `os_info`, `status`）。

### 4.2 任务挂起/恢复状态机（Suspend / Resume）
高风险写操作采用**业务状态阻塞**，结合在场感知（在线推桌面端 / 离席超 5 分钟推 Teams Adaptive Card）：
`CREATED` → `RUNNING` →（Guard 拦截）→ `SUSPENDED_WAITING_APPROVAL`（序列化上下文落库，释放计算资源）→ 审批回调 → 校验 Mandate → `RESUMING` → `COMPLETED` / `REJECTED`。

---

## 5. GitHub Monorepo 与双套 Release 发布规范

为便于后续开源/托管至 GitHub 并交由研发团队或 Coding Agent 协同开发，项目采用 **Monorepo 架构**，每次发版同步产出**管理端**与**用户端**两套独立 Release 产物：

### 5.1 推荐仓库目录结构
```text
agentdesk-enterprise/
├── apps/
│   ├── admin-web/          # Web 管理端 SPA (Docker Nginx / Tomcat WAR)
│   ├── desktop-client/     # Windows Electron 用户端 (.exe / .msi / .blockmap)
│   └── server/             # 内网控制面后端 API & WebSocket 网关
├── packages/
│   ├── shared-types/       # 前后端共享的 TypeScript 契约 (Manifest / Policy / Telemetry)
│   └── ui-kit/             # 管理端与用户端复用的基础 Design Tokens 与组件
├── deploy/
│   ├── docker-compose.yml  # 一键内网部署编排 (Admin + Server + PG + LiteLLM + MinIO)
│   └── tomcat/             # Tomcat WAR 打包配置与反向代理模板
└── .github/workflows/
    └── release-dual.yml    # 双套产物自动构建与 GitHub Release 发布流水线
```

### 5.2 GitHub 双套 Release 产物规范
每次打语义化 Tag（如 `v1.3.0`）触发 CI 自动构建，在同一个 GitHub Release 下附带两套清晰命名的资产包：
1. **管理端与服务端产物（Server & Admin Release）**：
   * `agentdesk-admin-web-v1.3.0.tar.gz`（静态包，直接丢入 Nginx）
   * `agentdesk-admin-web-v1.3.0.war`（Tomcat 直接部署包）
   * Docker 镜像标签：`ghcr.io/<org>/agentdesk-admin:v1.3.0`、`ghcr.io/<org>/agentdesk-server:v1.3.0`
2. **用户端产物（Desktop Client Release）**：
   * `AgentDesk-Setup-1.3.0-x64.exe`（NSIS 安装包）
   * `AgentDesk-Setup-1.3.0-x64.exe.blockmap`（内网 OTA 差分增量块）
   * `AgentDesk-Enterprise-1.3.0-x64.msi`（支持企业域控 GPO 静默批量推送）
   * `latest.yml`（含 SHA512 校验和，直接上传至 Admin Console OTA 面板即可触发内网更新）

---

## 6. 分阶段交付里程碑

* **阶段一 · MVP（6～8 周）**：跑通「SF/DX 课题初审员」全链路。交付：内网控制面 + LiteLLM + Dify Connector + Windows Electron 客户端（工作台 + 本地文件沙箱 + SSO + 自动脱敏 Bug 上报）+ Web 管理端基础版（策略下发 + 审计日志）。
* **阶段二 · 平台化与运维闭环（8～10 周）**：上线 Web 管理端完整版（OTA 差分灰度发包与回滚、全员通知中心、资产审核与部门配额）、客户端构建中心与设置中心、Teams 双向联动、本地 Playwright 与 CLI 白名单、`observe → auto` 评测闭环，跑通 GitHub 双套 Release 流水线。
* **阶段三 · 治理深化（持续演进）**：上线技能检索裁剪层、按需引入 `mem0`（岗位规则记忆需 Owner 确认）及 Temporal 工业级持久化执行。