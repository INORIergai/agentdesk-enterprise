# 工作台交互重做 · Issue #3 实现说明

> 关联 issue：`INORIergai/bluejay#3`（用户端交互改造）
> 参考设计：`docs/design/issue3-interaction-demo.html`、`原型/Bluejay桌面客户端-可交互原型.html`（zcode 版）
> 代码：`apps/desktop-client`（React + TS + Tailwind + Electron）

## 1. 两版 demo 的取舍

两版 demo 方向不同，本次做了融合：

| 能力 | 来源 | 说明 |
|---|---|---|
| Porcelain 浅色指挥台、员工身份色、分组编队、Facts 概览条、时间线节点、StepCard 展开引导线、右栏三标签+可折叠区块、Markdown 交付物、留痕事件流 | zcode 原型 | 结构与组件形态更完整、与既有 Bluejay 令牌同源 |
| `data-agent` 驱动 `--accent-rgb/--accent2-rgb` 员工主题、26s 漂移光斑、专注模式/右栏折叠/拖拽调宽、审批“已决”翡翠态 | issue3 demo | 交互细节与全局主题联动 |
| 真实数据约束 | `docs/HANDOFF_ISSUE3.md` | 进度/预算/SOP/留痕一律取自 manifest、SSE、`TaskDetail`，**不使用演示假数据** |

## 2. 已落地能力

- **员工维度主题**：`WorkbenchPage` 选中员工时 `document.documentElement.dataset.agent = family`，离开时清理；四套族群 `sfdx/code/office/research`，未知 key 用稳定哈希落位。
- **分组编队**：按 `visibility` 分「公司 / 部门 / 个人」，组头可折叠并显示数量。
- **Facts 概览条**：SOP 进度（已完成/总步）、预算（已用/`budget_per_task_cny`）、循环上限（`max_loops`）、写权限（`write_policy` + `data_scope`）。
- **SOP 驱动时间线**：`manifest.process` 生成待执行步骤；SSE `step` 事件按 `skillRef` 合并推进，保持 manifest 顺序（`lib/sop.ts`）。
- **StepCard 展开**：`aria-expanded`，展开显示缩进引导线、技能、SOP 原文、耗时、成本。
- **右栏检视台**：本次执行 / 交付物 / 留痕 三标签；区块可独立折叠；留痕读取 `TaskDetail.events`（仅追加审计流）。
- **审批状态机**：琥珀待审 → 批准翡翠 / 驳回红（`ApprovalCard resolved`），失败不伪装成功。
- **布局自由**：专注模式隐藏左栏、右栏收起、左右分隔条拖拽调宽（`localStorage` 持久化、键盘 ±16px）、≤980px 收敛为 64px 图标栏。
- **交付物**：轻量 Markdown 渲染（`components/Markdown.tsx`，React 节点，无 innerHTML）+ 引用溯源 + 导出。

## 3. 关键文件

- `pages/WorkbenchPage.tsx`：三栏布局、员工主题、SOP/SSE 合并、右栏标签、专注/折叠/拖拽。
- `components/workbench-parts.tsx`：`StepCard`（展开）、`ApprovalCard`（已决态）、`ArtifactPanel`（Markdown）。
- `components/Splitter.tsx`、`components/Markdown.tsx`。
- `lib/agent-theme.ts`、`lib/panel-layout.ts`、`lib/sop.ts`（均为纯函数，含单测）。
- `index.css`：`--accent-rgb/--accent2-rgb` 主题令牌、`body[data-agent]` 覆盖、极光背景层、三栏网格与响应式。

## 4. 验证

- `tsc -p tsconfig.web.json --noEmit` / `tsconfig.node.json --noEmit` 通过。
- `vitest run`：10 文件 102 用例全过（新增 `agent-theme`、`panel-layout`、`sop`）。
- `electron-vite build` 通过。
- 真实打包渲染层（mock 数据驱动）实测：4 员工分组、主题切换、SOP 预览、SSE 四步推进、审批琥珀→翡翠、留痕空态、专注模式、≤980 图标栏均正常，控制台无报错。

## 5. 安全边界

未新增任何外部 CDN/字体/遥测；图标沿用 `lucide-react`；渲染层逻辑全部走打包产物（CSP `script-src 'self'`）；未改动 Electron 安全配置与令牌存储方式。
