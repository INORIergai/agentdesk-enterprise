# 1.7.2 发布交接：DSH 内核 M1（默认关闭）

> 交接对象：Claude（验证 + 打包 + 发布）
> 日期：2026-12-11 · 目标版本：desktop-v1.7.2 / admin-v1.7.2
> 结论：**M1 默认关闭，本次发布不改变现网行为**，可安全发布。

---

## 0. 环境已修复

pnpm 此前因 Node v26 移除 corepack 而失效（pnpm.cmd 垫片仍指向不存在的 corepack/dist/pnpm.js）。已装全局 pnpm 9.15.9（仓库 packageManager 要求版本）。

**注意**：C:\Program Files\nodejs\ 下的破损垫片仍在 PATH 中排前面，且当前非管理员、系统目录不可写，**未能删除**。调用 pnpm 时需把 npm-global 提到 PATH 前面：

```powershell
$env:PATH='D:\apps\npm-global;' + $env:PATH
pnpm --version   # 9.15.9
```

彻底修复需管理员删除 C:\Program Files\nodejs\pnpm{,.cmd,.ps1} 三个垫片文件。

---

## 1. 本次改动清单

| 文件 | 类型 | 说明 |
| --- | --- | --- |
| apps/control-plane/src/lib/dshProfile.ts | 新增 | profile patch 生成：零外链 + 工具收敛 + 内网模型路由 |
| apps/control-plane/src/services/dshRuntime.ts | 新增 | 子进程 + JSON-RPC 客户端 + 事件聚合 |
| apps/control-plane/src/services/dshKernel.ts | 新增 | M1 执行路径 |
| apps/control-plane/test/dsh-kernel.test.ts | 新增 | 14 项单测 |
| apps/control-plane/src/config.ts | 修改 | +18 行，5 个 DSH 配置项（默认全关） |
| apps/control-plane/src/services/taskEngine.ts | 修改 | +104 行，分流开关 + runDsh(ctx) |
| docs/DSH_KERNEL_MIGRATION_PLAN.md | 新增 | 方案 + 四项决策 + M1 验收 |

**未改动**：packages/shared-types、桌面端、管理端、数据库 DDL。

---

## 2. 四项复核重点（请逐项确认）

### ① runDsh 与 runPlanned 的互斥性

taskEngine.ts 分流点：

```ts
if (genericManifest) {
  if (this.config.dshKernelEnabled && this.config.dshBinPath) {
    await this.runDsh(ctx);      // 命中即 return
    return;
  }
  await this.runPlanned(ctx);     // 否则与 v1.7 完全一致
  return;
}
```

**确认点**：两条路径都 return，不会同时执行；dshKernelEnabled 默认 false，所以**未显式开启时行为与 v1.7 逐字节一致**。

### ② patch 整行替换语义

DSH patch 是**整行替换 config**，只写 disabled: true 会把原 config 丢掉。ZERO_EGRESS_ROWS 中带 config 的行（session-telemetry-otel）必须写全 name + config.mode: DISABLED。这是 PoC 实测踩过的坑。

**确认点**：buildDshPatch() 里所有带 config 的行都写全了 name 与 config。

### ③ 工具白名单覆盖全部 25 行

DSH_TOOL_GROUPS 覆盖 --dump-config 导出的全部工具/能力行（17 个分组 → 25 行）。web / plugin_manager 在 PERMANENTLY_DENIED_GROUPS 中永久禁用，即使显式放行也不启用。

**确认点**：实测生成的 patch 全部 25 行 disabled: true，端到端 0 次工具调用。

### ④ session_events 只追加

runDsh 只调用 emitEvent()（内部走 appendSessionEvent），**无任何 UPDATE / DELETE session_events 的代码**（git diff 已确认）。

**确认点**：DSH 原始事件全量落审计，映射只是投影视图。

---

## 3. 已完成的验证

| 项 | 结果 |
| --- | --- |
| pnpm -r typecheck（5 个包） | ✅ 全绿 |
| 控制面测试 | ✅ 13 文件 / **107 项**（原 91 + 新增 14 + 环境恢复 2） |
| 桌面端测试 | ✅ 15 文件 / **149 项** |
| manifest-ast 测试 | ✅ **16 项** |
| 真实 DSH --dump-config | ✅ 外链仅内网网关；25 个工具行全禁用 |
| 端到端只读对话 | ✅ 0 工具调用，token 计数正确，turnEnd: completed |

### 测试注意事项

- **必须串行跑**：pnpm -r test 会让多个包并发抢同一数据库 schema，导致 planned-loop 假失败（4 项）。请用 pnpm --filter <pkg> test 逐包跑。
- **测试库**：bluejay-test-pg（55432）口令已失效，用 5433 主库：DATABASE_URL=postgresql://agentdesk:<.env POSTGRES_PASSWORD>@127.0.0.1:5433/agentdesk

---

## 4. 打包步骤

```powershell
$env:PATH='D:\apps\npm-global;' + $env:PATH
Set-Location 'D:\ai program\easywork'

pnpm --filter @agentdesk/shared-types build    # 控制面按 dist/*.d.ts 解析，必须先构建
pnpm -r typecheck

# 桌面端
Set-Location apps/desktop-client
.\node_modules\.bin\electron-vite.cmd build
.\node_modules\.bin\electron-builder.cmd --win nsis --x64
```

产出 Bluejay-Setup-<version>-x64.exe + .blockmap + latest.yml。

---

## 5. 发布

1. 版本号：apps/desktop-client/package.json 改 1.7.2；管理端与控制面同步。
2. 双 tag 流水线：.github/workflows/release-dual.yml，desktop-v1.7.2 + admin-v1.7.2。
3. 内网 OTA：管理端「客户端发包与 OTA」→「从 GitHub 同步」。
4. **发布前必须确认 DSH_KERNEL_ENABLED 未在生产环境变量中开启**（默认就是关的）。

---

## 6. 未验证项（本次发布不阻塞，M2 前需补）

1. **sidecar 容器化**：当前用宿主机 node <bin.js> 验证，容器内路径与信号处理未验证。
2. **Windows ACL 预检**：DSH pwsh 沙箱要求工作目录有 WRITE_DAC；M1 只读不触发，M4 前必须补。
3. **进程泄漏压测**：连续多任务下的子进程回收（当前 dispose() + 500ms kill）。
4. **桌面端视觉**：DSH 路径的 step/token 事件渲染未目测。

---

## 7. 遗留清理

- tmp/dsh-probe/（668 包 PoC 环境）、tmp/dsh-poc-workspace/
- C:\Users\Administrator\dsh-poc-ws\、C:\Users\Administrator\escape-test.txt
