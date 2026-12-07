# 标杆软件（DSH / WorkBuddy / Claude Code）逆向分析（REA）与借鉴矩阵

> 文档版本：v1.0
> 整理日期：2026-12-07
> 适用范围：企业工作 Agent 平台（AgentDesk Enterprise）架构评审、产品设计与法务合规基线
> 调研依据：基于已核验的 GitHub 开源仓库 LICENSE 原文、公开架构文档（DSH `docs/000`–`008`、agentskills.io Spec V1.0、MCP 开放规范）及商业产品公开交互形态分析。

---

## 1. 逆向分析（REA）方法论与合规边界

在企业级自研平台的标杆研究中，必须严格区分**开源架构拆解**与**闭源产品形态逆向**，明确法律与工程红线：

| 分析类型 | 适用对象 | 允许范围（白名单） | 禁止红线（黑名单） |
| :--- | :--- | :--- | :--- |
| **开源架构与源码级分析** | DSH / `dsh-superagent-prototype`、LiteLLM（MIT 部分）、`agency-agents`、Playwright MCP、OpenClaw | 阅读 MIT / Apache-2.0 源码、复用设计模式与状态机、引入合规依赖包 | 严禁混入商业许可子目录（如 `litellm/enterprise/`）；严禁在未核验许可证前商用社区技能包；不将研究原型钉死为运行时强依赖 |
| **闭源产品形态逆向（Product / UX REA）** | WorkBuddy、Claude Code / Cowork、百融 AgentOS、神州泰岳 ava me+、360 纳米 Work | 分析公开产品文档、信息架构、交互流、功能边界、内控话术与开放标准协议 | **严禁反编译、抓取私有接口、逆向闭源二进制代码或抄袭受版权保护的 UI 资产** |

---

## 2. 标杆分层全景图

企业工作 Agent 平台不存在单一完美标杆，必须按架构层次拆解借鉴：

```text
┌─────────────────────────────────────────────────────────────────────────┐
│  产品形态与交互层  │  主标杆：WorkBuddy（辅助：Claude Cowork / ava me+）  │
│  (业务人员怎么用)  │  → 桌面工作台、三栏执行态、交付物分离、零代码建技能   │
├─────────────────────────────────────────────────────────────────────────┤
│  扩展机制与契约层  │  主标杆：Claude Code（辅助：agency-agents / OpenClaw）│
│  (能力怎么挂载)    │  → MCP 唯一工具协议、SKILL.md 目录包、Hooks / 命令   │
├─────────────────────────────────────────────────────────────────────────┤
│  内核与授权治理层  │  主标杆：DSH / dsh-superagent（辅助：Temporal）      │
│  (安全与边界怎么控)│  → Mandate/Policy、Guard 管线、observe→auto、审计流  │
├─────────────────────────────────────────────────────────────────────────┤
│  模型与重编排底座  │  直接复用：LiteLLM (MIT) + Dify 商用版 (MCP 封装)     │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## 3. 标杆一深度拆解：DSH / dsh-superagent（内核与授权治理主标杆）

### 3.1 定位与开源事实
* **仓库来源**：`deepseek-ai/deepseek-harness`（MIT）与 `deepseek-ai/dsh-superagent-prototype`（MIT）。
* **官方定性**：开发者预览 / 研究原型，非生产级系统，API 存在破坏性变更风险。
* **核心价值**：目前公开可见的开源项目中，唯一将**“Agent 授权边界、渐进放行审批、不可变事件日志”**设计成完整领域模型的工程参照。

### 3.2 核心设计哲学（源自 `000-philosophy`）
1. **少概念（Minimal Concepts）**：业务需求尽量收敛为已有实体的属性，而非不断新增独立实体。
2. **最小人类注意力（Minimal Human Attention）**：Agent 只在人类必须做决策或能直接消费结果时打扰，一次只问一个具体问题。
3. **按影响停止，不按努力停止**：本地只读或安全改动直接做到可审阅结果；涉及外部影响或设计决策时立刻挂起等待确认。
4. **诚实报告**：草稿明确标未完成，失败直接报失败，严禁 Agent 绕过限制来避免提问。

### 3.3 关键架构原语拆解与转化

| DSH 原生机制 | 原生设计原理 | 转化为 AgentDesk Enterprise 企业落地方案 |
| :--- | :--- | :--- |
| **Seam 机制 & 作用域化工具注册表** | 将能力抽象为 Service / Provider / Consumer，按作用域隔离工具可见性 | 转化为统一 **MCP Registry**，按 `cloud_http`（内网服务/Dify）与 `local_stdio`（Windows 沙箱）分层注册，并绑定工具级风险等级与预算权重 |
| **Mandate / Policy 版本化** | 每个任务创建时签发不可变授权范围（Policy 版本、scope、strength）；范围扩大必须新建任务；恢复前重新校验 | 转化为任务级不可变 **Mandate**，绑定企业 SSO 身份（OBO 模式）或机器人服务账号，严格锁定 `data_scope`、允许的 MCP 白名单与单任务预算上限 |
| **Gate + Assessment 两级 Eval** | Gate 负责确定性准入校验（谁能发起、权限强度），Assessment 负责模型研判，输出 accept / stop / ignore / unavailable | 转化为 **Local Guard + Server Guard 双重守卫**：确定性硬边界（路径穿越、命令白名单、写操作拦截）全部由代码强制执行，绝不交由 Prompt 约束 |
| **`off → observe → auto` 渐进放行** | 新能力先在 `observe` 模式只记录拟执行动作，经人工审核后再切换 `auto` | 直接落地为企业 AI 员工上线必经之路，并将 `observe` 阶段的人工修正自动沉淀为**黄金评测集（Golden Dataset）**，作为“公司认证”发布门禁 |
| **only-append SessionEvent 日志** | 仅追加、不可变的事件流作为系统唯一真相源，支持状态恢复、分叉与审计回放 | 落地为 PostgreSQL `SessionEvent` 不可变审计表，每条事件强制附带角色版本、Skill 版本、工具入参/出参、审批决策与 LiteLLM Token 成本 |
| **Effects 轻队列 & SourceRegistry** | Effects 处理持久化副作用；SourceRegistry 以插件化接入 GitHub/飞书等事件源 | MVP 阶段用 Postgres + 挂起/恢复状态机替代 Effects（解决长耗时审批）；SourceRegistry 专门对接 **Microsoft Teams** 与内网定时/业务事件 |

### 3.4 明确不借鉴的部分
* **不把 DSH 当作运行时依赖钉死版本**，不引入其面向 Coding 场景的代码编辑/终端裸执行逻辑。

---

## 4. 标杆二深度拆解：WorkBuddy（产品形态与业务交互标杆）

### 4.1 逆向方向（严格限定于产品与交互形态）
WorkBuddy 是目前离“企业业务人员日常使用的工作 Agent 工作台”最近的商业产品形态。逆向分析聚焦于**它如何把复杂的 Agent 能力翻译成业务人员无门槛理解的桌面工具**。

### 4.2 核心 UX 模式拆解与转化

| 产品维度 | WorkBuddy / 商业工作台典型形态 | AgentDesk Enterprise 落地优化 |
| :--- | :--- | :--- |
| **入口收敛** | 桌面端常驻工作台 + 企业 IM 入口，把对话、干活、本地文件处理收敛在同一套心智下 | 采用 **Windows Electron 桌面端 + Microsoft Teams 双向联动**；桌面端内置 Local MCP Host 处理本地文件/浏览器，Teams 负责群聊 `@` 派活与离席审批 |
| **去“空对话框”化** | 强调具体岗位角色与技能包，而非让业务人员面对空白输入框手写 Prompt | 工作台采用**三栏式结构**：左栏置顶岗位化 AI 员工（如 `SF/DX 课题初审员`）与后台任务收件箱；中栏为结构化步骤卡片流；右栏为独立**交付物（Artifact）与原文溯源区** |
| **零代码建技能与连接器** | 提供清晰的设置与能力中心，支持一键开关连接器、查看技能、管理本地电脑/浏览器控制权限，以及可视化用量统计 | 在桌面端落地独立的**「设置与能力中心」**，涵盖：连接器与 MCP 管理、SKILL.md 源码查看与开关、本地授权目录与浏览器白名单隔离、以及带热力图与趋势图的部门/个人用量统计 |
| **内控与信任感知** | 让用户随时看到 Agent 在读什么文件、调什么工具、为什么停下来等确认 | 在中栏流式步骤卡中实时展示 Skill 版本锁、耗时与预算进度条；高风险写操作弹出高亮挂起审批卡片，明确展示拟执行动作与目标系统 |

---

## 5. 标杆三深度拆解：Claude Code（扩展机制与开放契约标杆）

### 5.1 逆向方向（基于公开文档与开放标准）
Claude Code 是 `SKILL.md` 的发明者，也是 MCP / Hooks / Subagents 生态的事实源头。对齐其开放标准，意味着企业内部沉淀的资产具备**跨 Agent 迁移能力，不被任何单一厂商锁定**。

### 5.2 三大扩展原语拆解与转化

1. **工具层唯一契约：MCP（Model Context Protocol）**
   * **标准形态**：支持 `stdio`（本地子进程）与 `HTTP/SSE`（远程服务）两种传输协议。
   * **落地转化**：平台只实现 **MCP Client + Registry**，绝不自研私有插件 SDK。将本地文件、本地 Playwright、本地受限 CLI、Dify 商用版工作流、内网业务系统全部收敛为标准 MCP Server。
2. **技能层唯一格式：`SKILL.md`（agentskills.io Spec V1.0）**
   * **标准形态**：目录包结构，包含带 YAML frontmatter 的 `SKILL.md` 指令正文，以及可选的 `scripts/`、`references/`、`assets/`。
   * **已知不兼容点处理**：Claude Code 的 `context: fork` 或其他厂商的私有扩展字段会被不同 Agent 忽略。AgentDesk 必须在规范中**显式声明支持的扩展字段白名单**，内部治理字段（版本号、依赖 MCP 白名单、风险等级、审核状态）统一放在自定义命名空间下，不破坏标准兼容性。
   * **安全加固**：因为 `SKILL.md` 允许携带可执行 `scripts/`，企业落地必须默认将其视为潜在供应链风险——引入前强制执行**静态代码扫描 + 沙箱隔离执行 + 网络出站白名单**。
3. **生命周期钩子与斜杠命令（Hooks & Slash Commands）**
   * **标准形态**：通过 `PreToolUse`、`PostToolUse` 等确定性钩子在 Agent 循环的关键节点插入校验逻辑；通过 `/command` 快速触发高频 SOP。
   * **落地转化**：将 `PreToolUse` 绑定到企业 Guard 审批拦截，将 `PostToolUse` 绑定到 `only-append` 审计日志与成本上报；为高频岗位提供内置斜杠命令（如 `/sfdx-review`、`/roi-check`）。

---

## 6. 辅助生态参照物专项拆解

| 参照对象 | 协议 / 性质 | 核心借鉴点 | 严格使用边界 |
| :--- | :--- | :--- | :--- |
| **`agency-agents`** | MIT | 岗位角色定义章节结构（identity / mission / rules / process / deliverables / metrics）及 `convert.sh`「一份 canonical 定义 → 多端导出」范式 | 作为平台 `role manifest` 的基线，支撑「结构化表单 ↔ YAML 代码」双模视图；中文角色库商用前需逐个核验许可证 |
| **LiteLLM** | MIT（`enterprise/` 除外） | 统一模型网关：虚拟 Key、多租户、部门级成本追踪、路由与 guardrails | 直接部署作为内网模型网关，**严格剥离 `litellm/enterprise/` 商业目录**；叠加密级路由确保敏感数据走内网私有模型 |
| **Dify 商用版** | 商业授权 | 成熟的可视化复杂工作流编排与企业级 RAG 知识库引擎 | **降级为重编排与知识库 MCP Provider**，不在自研平台壳内复刻自由连线 DAG 画布 |
| **Playwright MCP** | Apache-2.0 | 标准浏览器自动化 MCP Server | 仅在 Electron 本地执行面运行，强制独立 `userDataDir` 隔离 Cookie 与本机浏览器 Profile，配置内网域名白名单 |
| **OpenClaw / ClawHub** | MIT / 社区注册表 | 多通道架构与 5,400+ 技能分发市场形态 | **绝不将 OpenClaw 整包塞进平台**；社区技能仅作内部候选池，商用前必须逐条核验许可证并过安全扫描 |
| **`mem0`** | Apache-2.0 | user / agent / room 三级长期记忆隔离 | MVP 阶段暂缓接入（避免规则类岗位记忆污染）；阶段二按部门 namespace 隔离接入，岗位规则记忆写入需 Owner 确认 |

---

## 7. 综合借鉴矩阵：抄什么 / 改什么 / 绝不碰什么

| 平台模块 | 抄什么（直接复用/对齐） | 改什么（企业私有化定制） | 绝不碰什么（架构与合规红线） |
| :--- | :--- | :--- | :--- |
| **内网控制面壳** | BISHENG / Astron 的企业级 RBAC、SSO、审计功能清单 | 全自研账号、三层资产审核、人才市场、挂起/恢复状态机、成本看板 | 不拿 Dify/Coze 开源版当平台壳；不复刻 DAG 连线画布 |
| **桌面端本地执行面** | WorkBuddy 桌面工作台交互 + Electron 本地 `stdio` MCP Host | 增加 Windows 授权目录沙箱、`_agent_output/` 隔离写入、DPAPI Token 加密、在场心跳检测 | 绝不开放全盘读写；绝不复用本机 Chrome Cookie；绝不开放裸 cmd/powershell |
| **AI 员工与技能** | `agency-agents` 角色结构 + `agentskills.io` `SKILL.md` 标准 | 增加 Owner、三层可见性、版本锁、审批矩阵、黄金评测集门禁 | 不把角色当普通 Prompt 存库；不在 Skill 中硬编码任何凭证 |
| **授权、审批与审计** | DSH 的 Mandate / Policy / Gate / `observe→auto` / `only-append` 日志 | 对接企业 SSO (OBO 身份穿透) 与 Microsoft Teams 离席审批卡片 | 绝不靠 Prompt 承担安全硬边界；绝不用内存线程阻塞等待长耗时审批 |
| **模型与编排底座** | LiteLLM (MIT) 网关 + Dify 商用版 Service API | 按数据密级路由至内网私有模型 + 挂载 PII 脱敏；Dify 封装为标准 MCP | 绝不引入 `litellm/enterprise/`；绝不允许员工自带公有云 API Key |

---

## 8. 开源许可证与知识产权合规核验清单

在进入研发阶段前，建议架构组与法务团队按以下清单完成最终签字确认：

1. **LiteLLM 源码清理**：构建内网镜像前，通过 CI 脚本强制校验并删除 `litellm/enterprise/` 目录。
2. **社区技能与角色库准入**：任何从 `awesome-openclaw-skills`、`agency-agents-zh` 等社区仓库导入的模板，必须记录来源 URL 与原始许可证，未明确标注 MIT / Apache-2.0 的文件禁止进入“公司认证”资产库。
3. **闭源标杆防火墙**：研发团队对 WorkBuddy、Claude Code 等闭源产品的研究仅限于公开文档与合法使用体验记录，严禁在代码库中出现任何反编译产物或受版权保护的图标/文案。
4. **Dify 商用版集成边界**：所有调用均通过商用版授权的 Service API 进行，并在 MCP 适配层透传企业员工 ID，确保两端审计链路完整闭环。