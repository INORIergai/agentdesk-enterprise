# @bluejay/audit-pg — 持久化审计插件

订阅 DSH `session/event`，把每个会话事件 **append-only** 写入 PostgreSQL 表 `bluejay_session_events`。
表上挂「篡改拒绝」触发器（UPDATE/DELETE 直接抛错），呼应 AGENTS.md「审计不可篡改」红线。

## 配置
- Loader 行 `config.connectionString` 或环境变量 `BLUEJAY_AUDIT_PG_URL`：PG 连接串（必填）。
- `pg` 依赖：安装到本包；或设置 `BLUEJAY_PG_MODULE` 指向可用的 pg 入口。

## 安装进 profile
```bash
# 方式一：dsh 插件安装
dsh plugin --profile bluejay add @bluejay/audit-pg
# 方式二：手动放入 profile 的 node_modules
#   <DSH_HOME>/profiles/<name>/node_modules/@bluejay/audit-pg/
```
并在 profile 补丁中插入 Loader 行：
```yaml
- insert:
    - id: bluejay-audit-pg
      name: '@bluejay/audit-pg'
```

## 表结构
`bluejay_session_events(id, session_id, seq, type, data jsonb, ingested_at)` + session_idx 索引 + append-only 触发器。

## 自检
`INTRANET_LLM_API_KEY=xxx NODE_PATH=<control-plane node_modules> node scripts/verify-audit.mjs`
（真实引擎跑一轮对话 → 断言事件已落 PG。）
