# 工作台重设计 · 黑板式聚焦 + 多工作台/会话

> 后续视觉迭代见 [`WORKBENCH_VISUAL_ITERATION.md`](./WORKBENCH_VISUAL_ITERATION.md)（v1.3.1：多色 / 复合渐变 / 光影 + 版本规则）。

> 目标：解决「设计要素过多、无法聚焦」，并把桌面端工作方式对齐 Claude 这类 Agent 的使用习惯——
> 多个工作台、每个工作台绑定自己的 AI 员工 / Skills / loop / agent.md，同时推进多项工作。

## 1. 交互模型：整窗即黑板

- 所有功能块**铺满窗口**（5 块 bento 网格）：会话时间线、交付物、检视台、任务输入、工作台设定。
- **点击任一块的标题 / ⤢ 即聚焦**：该块扩张为主视觉对象独占版面，其余块收成 44px 窄条（只留图标+标题），随时点回。
- 动效优先使用浏览器原生 **View Transitions API**（Electron 33 / Chromium 130）：布局切换时浏览器对每块做位置与尺寸补间，等同 FLIP 但无需手写，顺滑且不抖动；`prefers-reduced-motion` 或环境不支持时直接切换。
- `Esc` 还原黑板；`Ctrl/⌘ K` 打开命令面板（切工作台 / 新会话 / 聚焦功能块）。

## 2. 多工作台与会话

- 左侧导航列（Claude 式）：`WORKBENCHES` 下是全部工作台；当前工作台展开其**会话历史**。
- 顶部「＋ 新建工作台」、当前工作台「＋ 新会话」；删除工作台保留至少一个。
- 每个工作台配置独立持久化到浏览器 localStorage：
  - 绑定员工（多选，第一个为主执行者）
  - 启用的 Skills
  - 循环上限 / 单任务预算
  - **agent.md**（工作台级指令）
- 会话 = 一次任务运行（taskId）。运行状态放在全局 `runs-store`，**切换工作台/会话不会中断后台流式执行**，可同时在多个工作台推进。

## 3. 运行时数据契约（不造假）

- SOP 预览来自真实 `manifest.process`；执行中由 SSE `step` 事件按 `skillRef` 合并推进。
- 交付物、留痕、审批均来自 `TaskDetail` / SSE，不使用演示假数据。
- 运行前把 agent.md、启用 Skills、循环/预算约束注入任务上下文（与 manifest 边界共同生效）；高风险动作仍由 `SUSPENDED_WAITING_APPROVAL` + 乐观锁拦截。

## 4. 相对 Claude 的功能差距（本次已补 / 仍缺）

### 本次补齐

| 能力 | 状态 |
|---|---|
| 多个工作台（≈ Projects/Spaces）与会话历史 | ✅ |
| 新会话 / 新建工作台 / 切换工作台 | ✅ |
| 命令面板（Ctrl/⌘ K） | ✅ |
| 会话级配置：员工、Skills、loop、预算、agent.md | ✅ |
| 聚焦式单块放大（减少视觉噪音） | ✅ |
| 交付物 Markdown 预览 / 导出 / 溯源 | ✅（沿用） |
| 审批、审计留痕、预算事实 | ✅（沿用） |
| 后台/并发会话（切换不中断） | ✅ |
| 会话重命名 / 移除 / 置顶 / 搜索 | ✅ v1.5.0，见 `SESSION_MANAGEMENT_QUALITY_STATS.md` |
| 命令面板跨工作台跳转会话 | ✅ v1.5.0 |

### 仍缺（建议优先级）

| 优先级 | 缺失能力 | 说明 / 落点 |
|---|---|---|
| P0 | 多轮对话（追问 / 编辑消息 / 重新生成） | 当前一次会话=一次任务；需后端支持任务内追加消息 |
| P1 | 拖拽上传 + 附件缩略图预览 | 现在仅按钮选择文件；可复用 workspace API |
| P1 | 项目知识库（工作台级资料，供整个工作台复用） | 与 agent.md 一起作为工作台资产 |
| P1 | 会话级模型选择 / 参数 | 需控制面暴露可用模型 |
| P1 | Artifact 迭代（在交付物上继续改） | 交付物二次编辑并回传任务 |
| P2 | 计划模式（Plan）与待办清单 | 执行前先出计划再确认 |
| P2 | 跨会话全局搜索 | 命令面板扩展为内容搜索 |
| P2 | 分叉 / 分享 / 导出会话 | 审计与合规需评估 |
| P2 | 上下文/用量指示器 | 预算与 token 已在事实条，可加窗口占用 |
| P3 | 工作台/会话拖拽排序、快捷键自定义、语音/图片输入 | 体验增强 |

## 5. 关键文件

- `pages/WorkbenchPage.tsx`：顶栏 + 黑板五块 + 侧栏/命令面板编排。
- `components/Blackboard.tsx`：`Board` / `Block`（聚焦扩张语义）。
- `components/WorkbenchSidebar.tsx`：工作台与会话导航。
- `components/WorkbenchConfig.tsx`：员工 / Skills / loop / 预算 / agent.md。
- `components/CommandPalette.tsx`：Ctrl/⌘ K。
- `lib/workbench-store.ts`：工作台模型 + 会话元数据（重命名/置顶/隐藏）+ 持久化（纯函数，单测 10 例）。
- `lib/runs-store.ts`：跨会话运行状态与 SSE 合并（切换不中断）。
- `lib/view-transition.ts`：View Transitions 封装（含减弱动效/降级）。
- `index.css`：`.wk / .board / .blk / .cfg / .cmdk` 与响应式（≤980 单列、≤820 隐藏侧栏）。

## 6. 验证

- `tsc`（node + web）通过；`vitest run` 11 文件 110 用例全过（新增 workbench-store 8 例）。
- `electron-vite build` 通过。
- 打包渲染层实测：三工作台切换、新会话/运行、4 步 SSE、审批琥珀→翡翠、交付物 Markdown、留痕、专注聚焦（其余块收 44px）、命令面板、900px 单列布局均正常，控制台无报错。

## 7. 安全边界

未引入外部 CDN/字体/遥测；配置仅存本机 localStorage（不含令牌）；渲染逻辑走打包产物（CSP `script-src 'self'`）；Electron 安全配置与令牌存储方式未改动。