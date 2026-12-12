# 策略 / 资产下发（管理面）

对齐 AGENTS.md §3（公司强制 locked_fields > 部门默认 > 员工偏好）与 §4.2 A（保留 admin-web + 插件暴露管理 API）。

## 组成
| 文件 | 作用 |
| --- | --- |
| `store.mjs` | 托管策略存储 + 有效策略解析（深合并 + locked_fields 点路径强制） |
| `assets.mjs` | AI 员工资产：创建 / 认证发布（唯一活跃版本）/ 可见性（company·department·private） |
| `mgmtApi.mjs` | 管理 JSON API（`/mgmt/*` 需 admin token；`/api/me/*` 用会话身份下发） |

## 策略优先级语义
- 合并顺序：员工偏好 → 公司默认 → **部门默认（覆盖公司未锁定项）** → 最后**公司 locked_fields 强制回填**（任何人不可覆盖）。
- 部门 `locked_fields` 同样对员工强制。`ui.theme`、`tools.allow` 等点路径均支持。

## 管理 API
| 方法/路径 | 说明 |
| --- | --- |
| `GET/POST /mgmt/policies` | 列表 / 新建（含 publish） |
| `GET /mgmt/policies/effective?accountId=` | 解析某账号有效策略 |
| `GET/POST /mgmt/assets` | 列表 / 创建资产 |
| `POST /mgmt/assets/:id/publish` | 认证并发布为活跃版本 |
| `GET /api/me/policy` · `/api/me/assets` | 会话身份下发（实例/UI 消费） |

鉴权：`/mgmt/*` 需 `Authorization: Bearer $BLUEJAY_MGMT_TOKEN`；`/api/me/*` 走 SSO 会话（`resolveAccount`）。

## 网关挂载
```bash
BLUEJAY_MGMT_PG_URL=postgres://user:pass@127.0.0.1:55432/bluejay BLUEJAY_MGMT_TOKEN=<token> \
  node bin/gateway.mjs --users alice,bob --auth local --mgmt
```

## 自检
```bash
node scripts/verify-policy.mjs   # 18 项：三层合并/locked/资产可见性/唯一活跃版本/管理 API
```
## admin-web 对接（无需改前端）
`adminCompat.mjs` 把 admin-web 既有的 `/api/admin/policies*` 契约映射到 `store`：

| admin-web 调用 | 适配行为 |
| --- | --- |
| `GET /api/admin/policies` | 仅返回已发布，snake→camel，嵌套→**扁平点路径** |
| `POST /api/admin/policies/publish` | 扁平点路径→嵌套存储，发布；回传同形状记录 |
| `GET /api/admin/policies/effective?departmentId=` | 解析部门首个账号的有效策略 + **逐字段 sources** |

前端只需把 API base 指向网关照常带 `Authorization: Bearer $BLUEJAY_MGMT_TOKEN`（以及替换登录态获取方式）。

## 策略注入实例（运行时下发）
`bin/bluejay.mjs` 读 `BLUEJAY_POLICY_JSON`（有效策略）→ `policyToolGroups()` 推导工具面：

| 策略 | 效果 |
| --- | --- |
| 默认 / `cli.allowShell=false` | 全部工具禁用（只读） |
| `cli.allowShell=true` | 放行 `tool-pwsh` |
| `workspace.allowFileTools=true` | 放行 `tool-fs` / `tool-fs-search` |
| `tools.allowedGroups=[...]` | 按白名单直接采用 |
| 任何情况 | `web`、`plugin_manager` **永久禁用** |

## 自检
```bash
node scripts/verify-admin-bridge.mjs   # 21 项：契约转换 / sources / 策略→工具面真实生效
```