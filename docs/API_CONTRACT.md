# AgentDesk API 契约（control-plane :3001）

所有类型见 `packages/shared-types/src/index.ts`。错误统一为 `ApiError`。鉴权：`Authorization: Bearer <accessToken>`（JWT HS256，8h）。
角色：`employee` < `dept_admin` < `platform_admin`。`/api/admin/*` 需要 `dept_admin` 及以上（标注 PA 的仅 `platform_admin`）。

## 认证
- `POST /api/auth/login` `{email,password}` → `LoginResponse`（本地账号 scrypt；连续 5 次失败锁 5 分钟）
- `GET /api/auth/me` → `UserProfile`
- `GET /api/auth/oidc/config` → `{enabled:boolean}`；`POST /api/auth/oidc/callback`（`OIDC_ENABLED=true` 时启用，PKCE）

## 管理端（/api/admin）
| 方法 路径 | 说明 |
|---|---|
| GET `/overview` | `OverviewStats` |
| GET `/policies` | `ManagedPolicyRecord[]`（最新已发布 + 草稿） |
| POST `/policies/publish` (PA) | `{scopeType,departmentId?,policy,lockedFields}` → 新版本，WS 广播 `policy_update`，写审计 |
| GET `/policies/effective?departmentId=` | `EffectivePolicy` |
| GET `/releases` | `OtaRelease[]` |
| POST `/releases` (PA) | multipart：`installer`、`blockmap?`、`latestYml?`、字段 `version,channel,releaseNotes`；服务端计算 SHA512 并与 latest.yml 校验 |
| POST `/releases/sync-github` (PA) | `{repo?,tag?,channel?,autoPublish?}`：拉取 GitHub latest Release 的 exe/msi、blockmap、latest.yml，写入内网 OTA；版本已存在则跳过 |
| PATCH `/releases/:id/rollout` (PA) | `{rolloutPercentage,rolloutDeptIds,isForceUpdate}`；>0 → `rolling_out`，100 → `published` |
| POST `/releases/:id/rollback` (PA) | 状态置 `rolled_back`，指针回稳定版 |
| GET `/notices` | `BroadcastNotice[]`（含送达/已读统计） |
| POST `/notices` | `{title,content,displayType,severity,targetScope,targetDeptIds,expiresAt?}`，WS 推送在线客户端 |
| POST `/notices/:id/recall` | 撤回，WS `notice_recall` |
| GET `/bugs?status=` | `BugGroup[]` 按 fingerprint 聚合 |
| GET `/bugs/:fingerprint` | `BugDetail` |
| PATCH `/bugs/:fingerprint` | `{status}` |
| GET `/bugs/:fingerprint/export` | 诊断包 `.json` 下载 |
| GET `/assets/reviews?status=` | `AssetReview[]` |
| POST `/assets/reviews/:id/decide` | `{decision:'approved'|'rejected',comment}`；晋升 `company` 需 `eval_pass_rate>=0.85` 且 `security_scan_status='passed'`，否则 409 |
| GET `/quotas` | `DepartmentQuota[]` |
| PATCH `/quotas/:deptId` (PA) | `{monthlyBudgetCny}` |
| GET `/audit?source=&action=&from=&to=&limit=&offset=` | `Page<AuditLogEntry>`（合并 admin_audit_logs 与 session_events） |
| GET `/connectors` / PUT `/connectors/:key` (PA) | `ConnectorSummary[]`（`McpToolRecord` + `enabledForAll`）；Dify/Teams/LiteLLM 未配置时 `mock:true`。「对全员开放」开关 `{enabled:boolean}`，默认全开，写审计 `connector.toggle` |
| GET `/plugins` / PUT `/plugins/:key` (PA) | 插件目录与「对全员开放」开关；`{enabled:boolean}`，写审计 `plugin.toggle` |
| GET `/eval/quality?days=&employeeKey=` | `EvalQualityReport`：按员工 / 员工版本 / SOP 步骤聚合采纳、修正、点踩；仅返回聚合值，不含输入快照或交付物正文 |
| GET `/accounts` / POST `/accounts` (PA) | 账号管理（创建本地账号） |

## 客户端（/api）
| 方法 路径 | 说明 |
|---|---|
| GET `/client/policy` | `EffectivePolicy`（按当前用户部门合并：公司锁定 > 部门 > 用户偏好） |
| GET `/client/update/check?version=&deviceId=` | `{available,version?,force?,downloadUrl?,sha512?}`；按 `sha256(deviceId)%100 < rolloutPercentage` 与部门白名单判定灰度 |
| GET `/client/notices/pending` | 未读通知；POST `/client/notices/:id/read` 回执 |
| POST `/client/bugs` | `BugReportInput`；服务端二次脱敏兜底、计算 fingerprint |
| GET `/ota/:file` | 公开下载 `latest.yml` / 安装包 / blockmap（electron-updater generic provider） |
| GET `/market/employees?scope=` | `AiEmployeeSummary[]`（private/department/company 三层，仅 certified 可见于 department/company） |
| GET `/market/employees/:key` | `AiEmployeeDetail` |
| GET `/market/skills` | `SkillSummary[]` |
| POST `/employees` / PUT `/employees/:id` | Studio 保存草稿，服务端按 `specs/schemas/role-manifest.schema.json`（ajv）校验 |
| POST `/employees/:id/submit` | 提交审核，生成 `asset_reviews` |
| POST `/tasks` | `{employeeKey,inputFiles:[{name,path,text?}],prompt,context?,mode?:'ask'|'auto'|'full',workspace?}` → `TaskSummary`；签发 Mandate（HMAC-SHA256），异步启动执行。`text` 为可选内联文本：桌面端不在线或 `local_tool_call` 超时时作为兜底，事件标注 `simulated`。`context` 承载工作台级 agent.md / Skills / 插件 / 自建技能 / 工作目录与自主度，只进入 LLM 提示词，不进入对话气泡。`workspace` 为沙箱目录，读写限制在其内（写操作只落 `_agent_output/`）。`mode=ask` 时先挂起任务，交人确认执行计划后再按 SOP 执行；任何模式都不能绕过高风险审批。`policyVersion` 为客户端已加载的托管策略版本：开启 `POLICY_HANDSHAKE_REQUIRED` 且公司策略含 `locked_fields` 时，缺失或落后将被拒（`POLICY_NOT_LOADED` / `POLICY_STALE`）。 |
| GET `/tasks` / GET `/tasks/:id` | `TaskSummary[]` / `TaskDetail`（`TaskDetail.messages` 为当前有效轮次消息） |
| POST `/tasks/:id/elicitation/:elicitationId/answer` | `{value?,text?}` → `{task,messages}`；回答澄清追问：**不新增轮次**，把口径写回本轮 `input_json.clarificationAnswer` 后从同一轮续跑；非等待态返回 `TASK_NOT_WAITING_INPUT` |
| POST `/tasks/:id/messages` | `{content?,inputFiles?,mode?:'followup'|'edit'|'regenerate'}` → `{task,messages}`；任务内多轮，追加新轮次并重跑同一条 Mandate/SOP/审批边界。不提供自由聊天。 |
| GET `/tasks/:id/stream` | SSE `StreamEvent`，`id:`=seqNo，支持 `Last-Event-ID`；`task_started` 映射为 `{type:'turn',turn}`，`step` 携带 `turn`；`{type:'elicitation',elicitation}` 为澄清追问（见下「澄清追问」） |
| POST `/tasks/:id/cancel` | 取消 |
| GET `/approvals?status=PENDING` | 当前用户待审批 |
| POST `/approvals/:id/decide` | `{decision,comment,version}`，`version` 乐观锁，冲突 409；通过后校验 Mandate → `RESUMING` → 完成。驳回时自动写 `eval_samples`（`human_verdict='rejected'`，dataset 取 `manifest.eval.golden_dataset_id`）并记 `observe_feedback(source='approval_reject')`，采样失败不影响驳回 |
| POST `/tasks/:id/observe` | `{verdict:'accepted'|'corrected'|'rejected',correction?,deliverableId?,stepRef?}` → 写 `eval_samples`（含 `deliverable_id`/`step_skill`/`employee_version`）与 `observe_feedback` 事件 |
| GET `/usage/stats` | 个人使用统计（热力图 + 趋势） |
| GET `/connectors` | 只读连接器列表；仅返回管理员对全员开放的连接器，关闭后桌面端 `+` 菜单不再出现 |
| GET `/plugins` | `PluginSummary[]`；只返回管理员已对全员开放的插件，桌面端 `+` 菜单据此展示 |

## 上传前密级安检（桌面主进程，v1.7）
- IPC：`workspace:inspect-upload`（`{name,text?}` → `{allowed,level,reason,hits}`），只经 `contextBridge` 白名单暴露，渲染层无法绕过。
- 阻断：文件名或正文出现「绝密 / 机密 / 密级：/ 商业秘密 / CONFIDENTIAL / TOP SECRET」，或正文含校验合法的 18 位身份证号。
- 告警（仍可上传）：「秘密」字样、`INTERNAL ONLY`、手机号、银行卡号。
- 隐私：`hits` 只记录「类型×数量」，提示语与本地日志都不出现原始敏感值。
- 已知边界：只做文本扫描；Office/PDF 等二进制正文无法在此解析，仅按文件名判定，正文需接入企业文档解析服务。

## WebSocket
- `/ws/client?token=` 桌面端：`ServerToClientWs` / `ClientToServerWs`，30s 心跳，90s 无心跳置 offline。
- `/ws/admin?token=` 管理端：`AdminWsEvent`。

## 任务执行引擎（SF/DX 课题初审员）
状态机 `CREATED → RUNNING →（澄清挂起 SUSPENDED_WAITING_INPUT ⇄ RUNNING）→ SUSPENDED_WAITING_APPROVAL → RESUMING → COMPLETED/REJECTED/FAILED`。
按 manifest.process 依次执行 4 个 Skill：
1. `local-doc-extract@1.1.0`：经 WS `local_tool_call` 让桌面端 Local MCP Host 读取授权目录文件（桌面端未在线时，服务端用任务附带的文本内容兜底，事件标注 `simulated`）。
2. `sfdx-duplicate-and-align@1.0.2`：调用 Dify 连接器（未配置→内置桩，`mock:true`）。
3. `sfdx-roi-sanity-check@1.0.0`：确定性 ROI 校验（代码实现，不依赖 LLM）。
4. `sfdx-review-report-gen@1.0.1`：LLM 生成意见书（`LLM_BASE_URL` 未配置→确定性 mock 模型）。
`boundaries.approval.high_risk` 中的动作（如“向内网课题系统回写初审意见”）触发 Guard 拦截 → 写 `approvals`、`suspend_checkpoint`，释放执行；审批通过后从 checkpoint 恢复。
每步写 `session_events`（only-append，seq_no 单调）。预算超出 `budget_per_task_cny` 或循环超 `max_loops` 触发 `guard_blocked`。

## 任务内多轮（v1.6.0）
- `task_messages` 按 `turn_no` 保存每轮 user/assistant 消息，历史消息不删除，被替代时写 `superseded_by`（append-only 审计保持完整）。
- `mode=followup`：新增一轮，保留原产出，多轮上下文仅注入 LLM 意见书生成；ROI / 查重等确定性校验只看当前轮输入。
- `mode=edit` / `mode=regenerate`：追加一轮并替代上一轮的全部消息与交付物，避免同一轮事件在重放时混在一起。
- 每轮重新执行同一 Mandate、SOP、预算与审批边界；高风险动作仍需人工审批，不做自由聊天。
- 每次追加都会产生新的 `task_started` 事件（`payload.turn`），客户端据此把步骤/交付物归属到轮次，并用 `Last-Event-ID` 续传，避免旧终态事件中断新一轮。

## 澄清追问（MCP Elicitation，v1.7）
- 共享契约：`ElicitationDto`（`kind: 'single'|'multi'|'form'`，含 `options`/`fields`/`allowOther`/`source`），SSE 新增 `{type:'elicitation', elicitation}`，事件类型 `elicitation_requested` / `elicitation_answered`。
- 触发口径（确定性，`lib/elicitation.ts`）：历史查重最高相似度落在灰区（60%–90%），或前两名差距 < 5 个百分点且最高 ≥ 60%；此时引擎写 `SUSPENDED_WAITING_INPUT` 并挂起决策卡。若查重连接器未配置（内置桩）且最高重合度 ≥ 15%，同样请用户确认口径（`CLARIFY_ON_STUB_MATCH`，默认开）——桩结果不应被当作定性证据。
- 应答：`POST /tasks/:id/elicitation/:id/answer` 把 `{value,text}` 写进本轮 `input_json.clarificationAnswer`，清掉 `suspend_checkpoint.awaitingInput`，状态回到 `CREATED` 后从同一轮续跑——不新增轮次、不换 prompt。
- 可追溯：问题、理由与前 3 条候选持久化在 `input_json.clarificationAsked`；SSE 重放与 `GET /tasks/:id` 的审计流都能重建“尚未回答的问题”，客户端重启后决策卡不丢。
- 与高风险审批的区别：不写 `approvals`、不产生不可逆动作、不占用 `approvals.version` 乐观锁；真正写回仍走 `SUSPENDED_WAITING_APPROVAL`。
- 策略握手：`POLICY_HANDSHAKE_REQUIRED=true` 且公司策略含 `locked_fields` 时，`POST /tasks` 必须带上不低于当前版本的 `policyVersion`，否则 `POLICY_NOT_LOADED` / `POLICY_STALE`；默认关闭以兼容 POC 期旧客户端。
