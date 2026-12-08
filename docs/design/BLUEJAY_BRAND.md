# Bluejay 品牌与界面规范

> 品牌母版：[`bluejay-brand-sheet.html`](./bluejay-brand-sheet.html)（几何折面蓝松鸦、四态动画与调色板）

## 品牌语义

Bluejay（蓝松鸦）机敏、善用工具、成群协作，对应企业 AI 员工团队：**单兵可靠、群体协同、全程可控**。

- 主色：钴蓝 `#2563EB`；高光：天蓝 `#38BDF8`；守护：琥珀 `#F59E0B`；通过：翡翠 `#10B981`
- 深色底：`#0F172A` / `#070B14`；浅色底：`#F4F7FB`
- 形状语言：折面多边形、18px 卡片圆角、10px 按钮圆角、Win11 Mica 双径向渐变背景

## 状态映射

| 标记状态 | 业务含义 | 使用位置 |
|---|---|---|
| `idle` | 空闲 / 未运行 | 默认品牌标记 |
| `running` | 任务执行中 | 任务卡片、会话头部 |
| `guard` | 等待人工审批（挂起） | 审批中心、托盘 |
| `approved` | 审批通过 / 发布完成 | OTA 发布结果、任务完成态 |

## 资产清单

| 资产 | 路径 |
|---|---|
| 管理端 React 标记 | `apps/admin-web/src/components/brand/BluejayMark.tsx` |
| 桌面端 React 标记 | `apps/desktop-client/src/renderer/src/components/BluejayMark.tsx` |
| 管理端 favicon | `apps/admin-web/public/bluejay-logo.svg` |
| 桌面端图标（PNG/ICO） | `apps/desktop-client/resources/icon.png`、`build/icon.ico`（`scripts/gen-icon.mjs` 生成） |

## 文案约定

- 对外产品名：**Bluejay Enterprise**；管理端：**Bluejay Admin**
- 安装包：`Bluejay-Setup-<version>-x64.exe`
- 包名、数据库名、`@agentdesk/*` 内部标识保持不变，避免破坏升级链路与数据兼容。
