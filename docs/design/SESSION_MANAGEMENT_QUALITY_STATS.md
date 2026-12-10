# 会话管理与 AI 员工质量聚合（v1.5.0）

> 承接 `WORKBENCH_BLACKBOARD_REDESIGN.md` 的 P0「会话重命名 / 删除 / 置顶 / 搜索」，
> 并补齐 `AI_EVIDENCE_FEEDBACK_LOOP.md`（issue #4）验收第 4 条「管理端质量聚合页」。

## 1. 本次范围

| 项 | 状态 |
|---|---|
| 会话重命名（内联编辑，Enter 保存 / Esc 取消 / 失焦保存） | ✅ |
| 会话置顶 / 取消置顶（置顶优先排序，跨刷新保留） | ✅ |
| 会话搜索（按自定义名、员工名、taskId 过滤当前工作台） | ✅ |
| 从工作台移除会话（仅本地隐藏，任务与审计记录保留） | ✅ |
| 命令面板纳入会话（Ctrl/⌘ K 跨工作台跳转，排除已移除会话） | ✅ |
| 管理端「AI 员工质量」页：按员工 / Manifest 版本 / SOP 步骤聚合 | ✅ |
| `eval_samples.employee_version` 记录产出输出的员工版本 | ✅ |
| 多轮对话（追问 / 编辑消息 / 重新生成） | ⏳ 下一迭代（需后端任务内追加消息） |

## 2. 会话管理

### 2.1 数据模型

`workbench-store.ts` 新增：

```ts
interface SessionMeta {
  name?: string;      // 自定义标题；为空回退 AI 员工名
  pinnedAt?: string;  // 存在即置顶
  hiddenAt?: string;  // 从工作台移除的时间
}
interface WorkbenchState {
  // ...
  sessionMeta?: Record<string, SessionMeta>; // 按 taskId 索引
}
```

会话仍然是任务（taskId），本地只保存展示层元数据：

- **重命名**只影响侧栏标题，不改任务、员工名或审计；
- **置顶**写入 `pinnedAt`，侧栏排序时置顶优先，其余按创建时间倒序；
- **移除**从 `workbench.sessionIds` 解绑并写入 `hiddenAt`，不调用任务删除接口；
- `adoptOrphanSessions` 会跳过 `hiddenAt` 的历史任务，避免升级兼容逻辑把已移除会话自动迁回；
- `addSession` 重新挂载同一 taskId 时清除 `hiddenAt`，保留名称与置顶；
- `parseState` 对 `sessionMeta` 做容错：非法项丢弃，名称截断到 80 字符。

### 2.2 交互

- 侧栏会话行 hover / focus 时出现「置顶、重命名、移除」三个图标按钮；
- 重命名使用内联输入框，避免 `window.prompt` 打断黑板聚焦；
- 搜索框位于「新会话」下方，实时过滤；无结果时提示具体关键词；
- 移除前二次确认，文案明确「仅从工作台隐藏，任务与审计记录仍保留」；
- 侧栏“N 个会话在后台运行”改为只统计 `CREATED / RUNNING / RESUMING`；
  等待审批不再被误报为后台运行（`isActiveStatus`）。

## 3. 质量聚合

### 3.1 数据契约

`packages/shared-types` 新增 `EvalQualityReport`：

```ts
interface EvalQualityTotals {
  total: number; accepted: number; corrected: number; rejected: number;
  acceptRate: number | null;     // 0..1，无样本为 null
  rejectRate: number | null;
  correctionRate: number | null;
}
interface EvalQualityReport {
  generatedAt: string;
  rangeDays: number;
  totals: EvalQualityTotals;
  employees: EvalQualityEmployee[]; // 员工 + 当前上架版本
  versions: EvalQualityVersion[];   // 员工 × 版本
  skills: EvalQualitySkill[];       // SOP 步骤；null = 整任务反馈
}
```

### 3.2 后端

- 新接口 `GET /api/admin/eval/quality?days=30&employeeKey=`（`dept_admin` 及以上），
  `days` 限制 1–365；
- `EvalService` 单次 SQL 按 `employee_key + employee_version + step_skill` 分组，
  在内存中汇总员工、版本、步骤三层，避免多次往返；
- 比率 `0/0` 返回 `null`，页面显示「—」而不是误导性的 0%；
- `eval_samples` 新增 `employee_version`（`schema.ts` 幂等 ALTER，`db/init` 同步）；
  提交反馈时从任务行写入，历史样本为空时聚合回退到员工当前上架版本；
- 响应只包含聚合数字，不返回 `input_snapshot` / `agent_output` / 交付物正文。

### 3.3 管理端

新增「AI 员工质量」导航与页面：

- KPI：反馈样本、采纳率、修正率、点踩率；
- 员工表：员工、当前上架版本、样本数、采纳/修正/点踩、采纳率与点踩率、最近反馈；
- 「按 Manifest 版本」「按 SOP 步骤」两张表，定位到具体版本 / Skill；
- 时间范围 7 / 30 / 90 天；支持刷新；
- 空样本时说明反馈入口，不显示假的 0% 指标；
- mock 模式提供与真实接口同口径的演示数据，页面测试覆盖聚合数字与表格定位。

## 4. 验证记录（2026-12-10）

- 桌面端：`tsc -p tsconfig.web.json --noEmit` 通过；`vitest run` 11 文件 / 113 用例通过
  （`workbench-store.test.ts` 10 例，新增重命名、置顶、移除、持久化与防迁回用例）。
- 控制面：`tsc -p tsconfig.json --noEmit` 通过；`vitest run test/unit.test.ts` 24 用例通过
  （新增质量聚合与空样本比率用例）；`tsc -p tsconfig.build.json` 构建通过。
- 管理端：`tsc` 通过；`vite build` 通过；质量页测试 2 例通过（聚合数字、版本/SOP 表格）。
- 真机 Electron（mock）：
  - 执行一次会话后，侧栏出现会话行；重命名为「周会纪要」、置顶成功；
  - 搜索「不存在」显示无结果，搜索「周会」命中；
  - 移除后侧栏清空，`localStorage` 记录 `hiddenAt`；刷新页面未自动迁回；
  - 截图 `25-session-management.png` 核对三个操作按钮与置顶标识。
- 管理端浏览器（mock）：`#/quality` 显示 222 样本、85.1% 采纳率、11.3% 修正率、3.6% 点踩率，
  三张表共 13 行，侧栏新增「AI 员工质量」。

## 5. 版本

新增用户可感知能力（会话管理、质量聚合页），按版本规则记 **1.5.0**（次要版本 +1）。

## 6. 后续

1. **P0 多轮对话**：后端任务内追加消息 / 重新生成，前端会话气泡与编辑入口；需要数据模型与 SSE 事件扩展。
2. **P1 拖拽上传 + 附件缩略图**：复用 `workspace.getPathForFile`。
3. **P1 项目知识库**：工作台级资料，与 agent.md 一起注入任务上下文。
4. **P1 Artifact 迭代 / 会话级模型选择**。
5. **P2 计划模式、跨会话内容搜索、分叉/分享/导出、上下文用量指示器**。
6. **issue #3 剩余**：工作台常规模式左右分栏可拖拽调宽。
