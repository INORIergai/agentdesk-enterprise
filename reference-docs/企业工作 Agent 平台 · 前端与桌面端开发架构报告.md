# 企业工作 Agent 平台 · 前端与桌面端开发架构报告

> 文档版本：v1.0
> 整理日期：2026-12-07
> 目标平台：Windows (x64) 桌面客户端（Electron + React + TypeScript）

---

## 1. 技术栈选型清单

| 维度 | 选型方案 | 选型理由 |
| :--- | :--- | :--- |
| **桌面端底座** | **Electron 32+（Windows x64）** | 内置 Node.js 运行时，零折腾直接托管社区及自研 `stdio` MCP Server；成熟的 Windows 系统集成能力 |
| **构建工具** | **electron-vite + Vite** | 主进程、预加载脚本、渲染进程统一 TypeScript 编译与热更新 |
| **UI 框架** | **React 18/19 + TypeScript** | 生态最契合流式 Markdown/Artifact 渲染与复杂状态管理 |
| **样式与组件库** | **Tailwind CSS + shadcn/ui (Radix)** | 极易定制企业级高密度工作台风格，无样式污染，无障碍交互完备 |
| **状态与数据流** | **Zustand + TanStack Query** | Zustand 管理高频流式对话、本地 MCP 状态与在场心跳；TanStack Query 管理资产/市场/审批列表缓存 |
| **代码与表单视图** | **Monaco Editor + Zod + React Hook Form** | Monaco 承载 YAML Manifest 代码视图（带 JSON Schema 自动补全与校验）；Zod 保证表单与 YAML 双向转换强类型安全 |
| **打包与分发** | **electron-builder（NSIS / MSI）** | 支持 Windows 静默安装、企业内网域控（GPO）批量推送与内网增量热更新 |

---

## 2. Electron 多进程与安全架构

严格遵循 Electron 安全最小权限原则，渲染进程**完全隔离操作系统权限**：

* **Main Process（主进程 · 安全核心）**：
  * **Local MCP Host**：管理本地子进程（文件系统 MCP、Playwright MCP、CLI MCP）的生命周期、超时强杀与崩溃重启。
  * **Local Guard（本地守卫）**：在真正执行任何本地 MCP Tool 前，二次校验来自控制面的 Mandate 签名、路径边界与命令白名单。
  * **Auth Manager**：实现 OIDC + PKCE 登录（唤起系统默认浏览器，通过注册自定义协议 `agentdesk://auth/callback` 接收回调）；Token 强制通过 Electron `safeStorage`（底层调用 **Windows DPAPI**）加密存储。
  * **Presence Monitor**：利用 `powerMonitor.getSystemIdleTime()` 实时检测员工是否离席，向后端上报在场状态，驱动 Teams 审批分流。
* **Preload Script（预加载桥接层）**：
  * 强制开启 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`。
  * 仅通过 `contextBridge.exposeInMainWorld('agentAPI', ...)` 暴露白名单 IPC 方法，禁止暴露通用 `ipcRenderer`。
* **Renderer Process（渲染进程 · 纯 React UI）**：
  * 仅负责界面渲染、流式数据展示、表单/YAML 编辑，绝不直接触碰本地文件系统或子进程。

---

## 3. 本地执行面（Local MCP Host）三道安全防线

由于所有本地能力均在员工 Windows 电脑上执行，主进程必须实现以下硬隔离：

1. **本地文件隔离（Workspace Sandbox）**：
   * 员工必须在 UI 中通过原生 `dialog.showOpenDialog` 显式选择一个或多个“授权工作目录”。
   * 主进程对所有文件 MCP 请求执行 `path.resolve()` 归一化校验，确保目标路径严格位于授权目录前缀内，拦截 `../` 路径穿越及符号链接（Symlink）逃逸。
   * 写操作默认仅允许输出到授权目录下的 `_agent_output/` 子目录，禁止覆盖原始文件。
2. **本地浏览器隔离（Playwright Sandbox）**：
   * 启动 Playwright 时，强制指定独立的用户数据目录（`%APPDATA%/AgentDesk/browser_profiles/{task_id}`），**严禁读取或复用员工本机 Chrome/Edge 的 Profile 与 Cookie**。
   * 在浏览器拦截层（`page.route`）注入域名白名单，仅允许访问公司内网域名及管理员核准的站点，拦截外部未知请求与自动下载。
3. **本地 CLI 隔离（Command Allowlist）**：
   * 默认完全关闭 `cmd.exe` / `powershell.exe` 任意执行权限。
   * 仅允许执行主进程配置的固定命令模板（如调用内置便携版 Python 解析 Excel），参数严格走数组传参（`spawn` 且 `shell: false`），杜绝命令注入。

---

## 4. 核心页面组件树与交互规范

### 4.1 工作台三栏式布局（Workbench）
* **左栏（`SidebarNav` + `SessionTaskList`）**：
  * 顶部切换「对话」与「后台任务收件箱（定时/事件触发）」，未处理的审批单显示红色角标。
  * 支持置顶常用 AI 员工（如“SF/DX 课题初审员”）。
* **中栏（`ExecutionStream`）**：
  * **流式步骤折叠卡（`StepCard`）**：展示当前执行的 Skill 名称与版本（如 `sfdx-roi-sanity-check@1.0.0`）、工具调用状态（Running / Success / Blocked）、耗时与消耗费用。
  * **内嵌审批卡片（`ApprovalCard`）**：任务挂起时自动置底高亮，清晰列出“拟执行动作、目标系统、风险等级”，提供「批准」「驳回并附理由」按钮。
  * **`observe` 评测条（`ObserveFeedbackBar`）**：在观察模式下，每条结果底部挂载「采纳」与「修正并入库」按钮，点击修正直接打开对比编辑器。
  * **输入框（`PromptComposer`）**：支持直接从 Windows 资源管理器拖入本地文件（自动校验是否在授权目录内，若不在则弹窗请求单次授权）。
* **右栏（`ArtifactPanel`，可折叠）**：
  * 渲染结构化交付物（Markdown 报告、数据表格、Word/PDF 预览）。
  * 支持点击评审结论中的引用标记，在分屏中定位原始申报材料的对应段落，并提供一键导出到本地目录。

### 4.2 构建中心（Studio）
* **顶部工具栏**：模式切换开关（`结构化表单` ↔ `YAML 代码`）、版本历史下拉框、「保存草稿」「提交审核」按钮。
* **主编辑区**：
  * **表单模式**：4 个 Tab（岗位与人设 / SOP 步骤流拖拽列表 / 工具与安全边界勾选 / 触发与评测配置）。
  * **代码模式**：Monaco Editor，加载 `role-manifest.schema.json`，实时标红语法与字段错误。
  * **双向同步机制**：以内存中的 `ManifestAST` 为单一真相源，表单变更实时序列化为 YAML，YAML 编辑经 Zod 校验通过后反向更新表单状态；若 YAML 存在语法错误，禁止切回表单模式并定位报错行。
* **右侧调试沙箱（`LiveDebugDrawer`）**：无需发布即可用本地测试文件跑一遍当前草稿，实时输出 Guard 拦截日志与模拟审批弹窗。

---

## 5. 前后端与跨进程通信契约

### 5.1 桌面端 IPC 通道（Renderer ↔ Main）

```typescript
// preload 暴露给渲染进程的严格类型接口
interface AgentDesktopAPI {
  auth: {
    loginSSO: () => Promise<{ user: UserProfile }>;
    logout: () => Promise<void>;
    getAccessToken: () => Promise<string>; // 仅在必要时供 WS 鉴权，不落 localStorage
  };
  workspace: {
    selectFolder: () => Promise<string | null>;
    getAuthorizedFolders: () => Promise<string[]>;
    revokeFolder: (path: string) => Promise<void>;
  };
  localMcp: {
    getHealthStatus: () => Promise<Record<string, 'ready' | 'running' | 'error'>>;
    onToolExecutionLog: (cb: (log: LocalToolLog) => void) => () => void;
    abortTask: (taskId: string) => Promise<void>;
  };
  system: {
    showDesktopNotification: (payload: { title: string; body: string; taskId: string }) => void;
    openLocalFile: (filePath: string) => Promise<void>;
  };
}
```

### 5.2 客户端与内网控制面通信协议
* **REST API（HTTPS）**：负责资产 CRUD、市场浏览、发布审核流、审批操作提交、历史会话与审计日志拉取。
* **SSE（Server-Sent Events）**：负责对话流的单向高频 Token 与 `StepCard` 状态推送，断线自动携带 `lastEventId` 续传。
* **WebSocket（全双工长连接）**：
  * **下行（Server → Electron Main）**：下发需要在本机执行的 `local_tool_call` 指令（例如在 Teams 里 `@SF/DX 课题初审员` 触发了读取本地文件的任务）、实时同步 Teams 端已完成的审批状态变更。
  * **上行（Electron Main → Server）**：回传 `local_tool_result`、每 30 秒上报一次在场心跳（`active` / `idle`）、实时推送本地 `SessionEvent` 审计日志。

---

## 6. Windows 端工程化与内网分发建议

* **内网自动更新**：基于 `electron-updater` 对接公司内网静态文件服务器（如 Nginx / MinIO），发布新版本时推送 `latest.yml`，客户端启动时静默检查并提示重启更新。
* **企业代码签名**：向公司 IT 申请内部 CA 颁发的 Windows 代码签名证书，避免员工安装时触发 Windows SmartScreen 拦截或被内网杀毒软件误杀。
* **便携运行时内置**：若首期 `SF/DX 课题初审员` 的本地解析脚本依赖 Python，建议在安装包中内置精简版嵌入式 Python（Embeddable Package）及所需依赖轮子，彻底避免员工电脑环境差异导致的“在我电脑上能跑”问题。
* **本地日志脱敏与上报**：使用 `electron-log` 按天轮转记录客户端运行日志（严格过滤 Token 与业务文件内容），提供“一键打包诊断日志”功能方便内网排障。