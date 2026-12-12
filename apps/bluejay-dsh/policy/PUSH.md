# 策略自动下发（gateway → 实例）

网关按账号解析有效策略，写入该用户实例 profile 的 `cordis.patch.yml`（受管区块），使实例工具面按策略收敛。

## 流程
```
账号(SSO 会话/sub) ─► /mgmt/push ─► store.resolveEffective ─► policyToolGroups
                                              │
                     profiles/<name>/cordis.patch.yml  ◄┘
                                              │
                实例读取（启动时加载 / 或 HMR 重组合）
```

## 写入格式
`cordis.patch.yml` 中写入受管区块（`# >>> bluejay policy (managed) >>>` … `# <<< bluejay policy <<<`）：
- 只含工具面行（`- id: tool-* / disabled: true|false`）；
- 幂等：内容未变化不写；重复下发不会产生重复块；
- 模板里的空文档 `[]` 会被移除，避免形成两个 YAML 文档。

## 生效方式（重要）
| 路径 | 说明 | 确定性 |
| --- | --- | --- |
| 启动加载 | 实例启动时 `dsh --profile` 组合包含该补丁 → 立即生效 | ✅ 已实测（dump exit 0，tool-pwsh disabled:false） |
| HMR 热重载 | DSH 提供 `dsh-hmr`（web profile 中启用，监听 profile 的 `cordis.patch.yml`） | ⚠️ 本环境实测**未观察到**重载事件（boot rev 未变） |
| 显式重启 | `/mgmt/push` 传 `restart: true` → 停旧起新，保证生效 | ✅ 兜底 |

因此下发的**权威生效路径是「启动加载 + 需要时重启」**；HMR 命中则更快，但不作为正确性依赖。

## API
```bash
# 下发全部账号（不重启）
curl -XPOST -H 'Authorization: Bearer $BLUEJAY_MGMT_TOKEN' -d '{}' http://127.0.0.1:8899/mgmt/push
# 下发并重启受影响实例
curl -XPOST -H 'Authorization: Bearer $BLUEJAY_MGMT_TOKEN' -d '{"restart":true}' http://127.0.0.1:8899/mgmt/push
# 指定账号
curl -XPOST -H 'Authorization: Bearer $BLUEJAY_MGMT_TOKEN' -d '{"accountIds":["<uuid>"],"restart":true}' http://127.0.0.1:8899/mgmt/push
```
网关启动时也会自动下发一次（`--mgmt` 模式）。

## 自检
```bash
node scripts/verify-policy-push.mjs   # 18 项
```
覆盖：写入/幂等/受管块合并、真实 dump 下工具面生效（pwsh/fs 放行、web/subagent 仍禁）、`/mgmt/push` 鉴权与结果、启动加载生效。