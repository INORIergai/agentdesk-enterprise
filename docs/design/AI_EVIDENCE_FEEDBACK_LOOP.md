# AI 输出可查证 / 可反馈闭环（v1.4.0）

> 对应 issue：`#4 [建议] 让 AI 员工输出可查证、可反馈：推理依据 + 内联交付物 + 点踩改进闭环`；
> 同时收口 `#1` 中「0 个 AI 员工时界面无提示」的剩余风险，并按用户反馈压暗了工作台背景。

## 1. 本次范围

| 项 | 状态 |
|---|---|
| 背景过亮 | ✅ 径向环境色透明度从 0.26/0.24/0.18 降到 0.11/0.09/0.07，极光层同步减淡 |
| issue #1：员工列表加载失败静默 | ✅ 工作台顶部新增错误/空列表横幅，展示原因并可一键重试 |
| issue #4：步骤判断依据 | ✅ 后端产出 `evidence`，SSE 透传，StepCard 折叠显示摘要、展开看依据/引用/置信度 |
| issue #4：交付物内联时间线 | ✅ 交付物按 `stepRef` 内联到对应步骤后，默认折叠 |
| issue #4：单条交付物反馈 | ✅ 采纳 / 修正 / 点踩，带 `deliverableId` + `stepRef` 写入 `eval_samples` |
| issue #4：管理端质量聚合页 | ⏳ 后续（数据已按岗位/步骤沉淀，接口与页面下一迭代补） |

## 2. issue #1 的收口

issue #1 的根因在前几个补丁中已经分别修复：

- `070ab0a`：渲染层请求被 CSP 拦截（0 个 AI 员工）。
- `b1127ec`：普通登录与 SSO 登录都会先应用登录页填写的控制面地址，并刷新渲染层缓存。
- `766c369`：模型网关以 `app_settings` 为唯一事实源，`GET /api/client/policy` 会把数据库中的
  `llm.gatewayUrl` / `llm.defaultModel` 覆盖到有效策略，管理端改一次即全链路生效；被
  `locked_fields` 锁定的字段在客户端设置页标注「由企业管理员托管」。

本次补上最后一块「防呆」：`WorkbenchPage` 在员工列表请求失败，或请求成功但返回 0 条时，
不再静默显示空界面，而是显示横幅：

- 请求失败：展示真实错误（含控制面地址未配置/HTTP 错误）；
- 返回 0 条：提示检查员工上架状态与账号可见范围；
- 提供「重试」按钮，同时刷新员工与 Skills。

这样即使现场再遇到网络/CSP/地址问题，用户与支持人员也能第一时间看到原因。

## 3. issue #4 的实现

### 3.1 数据契约

`packages/shared-types`：

```ts
export interface Evidence {
  summary: string;                 // 一句话结论
  basis: string[];                 // 规则/来源/计算口径
  confidence?: 'high' | 'medium' | 'low';
  citations?: Citation[];
}
```

- `StreamEvent` 的 `step` 事件新增 `evidence?: Evidence`。
- `Deliverable` 新增 `stepRef?: string`，用于把交付物内联到产生它的 SOP 步骤后。

### 3.2 后端

`apps/control-plane/src/services/taskEngine.ts` 在真实步骤上生成依据，不做「思考流」：

| 步骤 | evidence 内容 |
|---|---|
| `local-doc-extract` | 读取份数、可分析份数、缺失份数；逐文件字符数与来源（本地/内联兜底） |
| `sfdx-duplicate-and-align` | 命中条数、最高相似度、Top 3 课题、DX 阶段匹配理由 |
| `sfdx-roi-sanity-check` | 投资额、年收益、ROI、回收期、校验发现与缺失项（确定性代码） |
| `sfdx-review-report-gen` | 材料数、查重条数、ROI 结论、输出字数、引用文件 |

`db/events.ts` 的 `toStreamEvent` 将 `payload.evidence` 透传到 SSE；
`Deliverable.stepRef` 在生成交付物时写入。

反馈：

- `POST /api/tasks/:id/observe` 新增可选 `deliverableId`、`stepRef`；
- `eval_samples` 新增 `deliverable_id`、`step_skill` 两列（`schema.ts` 幂等 ALTER，`db/init` 同步）；
- `agent_output` 只保存被反馈的那一份交付物，便于按输出聚合；
- `observe_feedback` 审计事件同时记录 `deliverableId` / `stepRef`。

### 3.3 前端

- `StepCard`：折叠态在步骤标题下显示一行 `evidence.summary`；展开后显示「判断依据」列表、
  引用徽标与置信度，默认仍保持克制的流程视图。
- `InlineDeliverable`：时间线内联交付物卡片，折叠显示标题/首行/字数，展开显示 Markdown 正文与引用；
  底部提供「采纳 / 修正 / 点踩」，提交后即时回显，反馈绑定该交付物与步骤。
- `ArtifactPanel` 保留为集中查看入口；末尾 `ObserveBar` 继续支持整任务级反馈。
- `runs-store` 保存 `feedbacks`（按交付物 id），刷新任务详情时不丢失。

## 4. 验收对照（issue #4）

1. ✅ 关键步骤可展开看到判断依据 + 引用来源（真实 Electron 截图核对）。
2. ✅ AI 输出正文内联在时间线，可折叠，无需切右侧 tab。
3. ✅ 交付物卡片采纳/修正/点踩成功；数据库记录含 `deliverable_id` / `step_skill`。
4. ✅ 管理端按员工 / Manifest 版本 / SOP 步骤聚合采纳率与点踩统计：v1.5.0 已实现
   `GET /api/admin/eval/quality` 与「AI 员工质量」页，见 `SESSION_MANAGEMENT_QUALITY_STATS.md`。
5. ✅ 没有逐 token 思考流；时间线默认仍是流程视图。

## 5. 验证记录（2026-12-10）

- 桌面端：`tsc -p tsconfig.web.json --noEmit` 通过；`vitest run` 11 个文件 / 111 个用例通过。
- 控制面：`tsc -p tsconfig.json --noEmit` 通过；`vitest run test/unit.test.ts` 22 个用例通过
  （含新增的 evidence 透传测试）；`test/api.test.ts` 需要本地 PostgreSQL，未在本次环境执行。
- 真机 Electron（mock）：执行任务后 4 个步骤均出现依据摘要；时间线内联出现意见书卡片；
  展开正文、批准后点「采纳」，卡片回显「已采纳」。
- 背景透明度与截图核对：画布仅保留很淡的环境色，功能块与聚焦光晕成为视觉主体。

## 6. 版本

本次新增用户可感知能力（判断依据、内联交付物、单条反馈），按版本规则记 **1.4.0**（次要版本 +1）。
包含的背景减淡属于同一迭代的视觉修正，不单独发版。
