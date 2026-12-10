# 业务子 Agent 落地方案（v1.7 设计稿）

> 目标：把「一个业务 SOP」变成「一个可持续迭代、可验收、可治理的子 Agent」，而不是再写一个 demo 脚本。

## 1. 现状与差距

| 能力 | 现状 | 判定 |
|---|---|---|
| 单员工线性 SOP | `role-manifest` + `taskEngine` 已跑通（4 个岗位） | ✅ 可用 |
| 子 Agent 委派（explore / worker / verifier） | 只有模板文件，运行时**未实现**委派 | ❌ 缺 |
| 逐 Agent 运行配置（审批/循环/预算/工具/提示词） | `ai_employee_runtime` + 管理端页面已落地 | ✅ 可用 |
| 人工审核 | 默认全部关闭；可切 `enterprise` / `all` | ✅ 可用 |
| 评测闭环 | 交付物采纳/修正/点踩 + 审批驳回自动入 `eval_samples` | ✅ 可用 |
| 技能（SKILL）加载 | 只有清单与版本校验，无按需展开 | ⚠️ 半成品 |
| 长任务 / 断点 | SSE 续传、澄清与审批挂起可恢复 | ✅ 可用 |
| 子 Agent 上下文隔离 | 未实现 | ❌ 缺 |

## 2. 子 Agent 的定位（与 MCode 对齐）

- **explore**：只读定位证据（文件:行号、命中的规则），把「脏上下文」留在自己这边。
- **worker**：在明确边界内完成一件改动，返回 diff + 测试结果。
- **verifier**：只读复核，按验收标准给「通过/不通过 + 缺失项」，不与 worker 共享上下文。
- 共同约束：独立上下文、只回传结构化结论、继承父任务的 Manifest 边界与预算、禁止返回原始日志。

模板见 `specs/subagents/{explore,worker,verifier}.agent.yaml`（通用，无企业特化）。

## 3. 业务子 Agent 的落地流水线（SOP → 上线）

1. **岗位建模**：写 `specs/ai-employees/<key>.manifest.yaml`：persona / mission / process（每步绑 `skill@version`）/ deliverables / 成功指标。
2. **技能落库**：每个 `skill` 必须有 `SKILL.md` + 版本号 + 许可证与静态扫描结果；`security_scan_status=passed` 才能认证。
3. **工具与边界**：`tools.allow/deny` 写死白名单；`write_policy=workspace_output_only`；`approval.high_risk` 只声明**企业写入/删除/外发**（沙箱动作不声明，避免无谓审批）。
4. **管理员调参**：管理端「AI 员工运行配置」调审批模式、循环、预算、工具白名单、提示词追加；任务创建时冻结快照，保证同任务口径一致。
5. **试跑与验收**：黄金数据集（`manifest.eval.golden_dataset_id`）+ 人工采纳/修正/驳回样本进 `eval_samples`；通过率 ≥ 85% 才允许升「公司级」。
6. **上线与回收**：`asset_reviews` 门禁（评测通过率 + 静态扫描）→ 认证 → 上架；出现回归时降级/停用（运行配置 `enabled=false`），不动代码。

## 4. 运行时怎么接子 Agent（下一阶段实现）

```
父任务（RunContext）
  ├─ 规划：把 SOP 中可并行的步骤拆成子任务（只读优先）
  ├─ 委派：subagent_run({ template, input, budget, boundaries })
  │    ├─ explore  → 证据包（路径/行号/命中规则）
  │    ├─ worker   → diff + 测试结果（写操作仍受父 Mandate 约束）
  │    └─ verifier → 通过/不通过 + 缺失项
  └─ 汇总：父会话只收结构化结论，原始日志进审计不进对话上下文
```

实现要点（按顺序）：
1. `subagent_tasks` 表：parent_task_id / template / status / budget / result_json，事件流复用 `session_events`。
2. 委派器：只允许 `explore`/`verifier` 先接（只读，无写风险），`worker` 需父任务显式授权。
3. 上下文隔离：子 Agent 只拿「父任务摘要 + 本步子目标 + 允许的工具」，不拿完整对话。
4. 预算与循环：子 Agent 消耗计入父任务 `totalCostCny`，超预算先收子 Agent 再收父。
5. 验收：`verifier` 不通过时，父任务不得宣称完成，只能产出「未通过 + 缺失项」。

## 5. 判定一个子 Agent「能上线」的验收清单

- [ ] SOP 每一步都有确定性产物（文件、表格、字段），不依赖「模型自由发挥」。
- [ ] 至少 20 条黄金样本，采纳率 ≥ 85%，点踩率 ≤ 5%。
- [ ] 所有工具在 `tools.allow` 内，deny 覆盖 shell/外发；沙箱外动作显式声明为企业写入。
- [ ] 失败可解释：Guard 拦截、缺材料、ROI 不通过都能在交付物里指出来。
- [ ] 运营闭环：管理员可停用、可调参、可看质量；员工可反馈、可复核。

## 6. 本轮已落地 / 未落地

已落地：逐 Agent 运行配置（含审批模式，默认 `off`）、审批边界分类器、审批人可配置（用户优先，允许自审并留痕 `self_approval`）、驳回采样、澄清追问、断点续传、密级安检、三个通用子 Agent 模板。

未落地：子 Agent 运行时委派与上下文隔离（下阶段第一项）、SKILL 渐进加载、`subagent_tasks` 表与事件。
