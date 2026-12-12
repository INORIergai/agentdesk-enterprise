# 部署指南（公司工作站 · Docker 主路径）

## 前置条件
- Windows 10/11 或 Linux 工作站，已安装 Docker Desktop / Docker Engine 24+（含 `docker compose` v2）
- 能访问本仓库（`git clone` 或下载 Release 的源码包）
- 首次构建镜像需要访问 npm 与 Docker 镜像源；**内网无外网时**请先在可联网机器 `docker compose build` 后 `docker save` 导入

## 一、5 分钟启动

```powershell
git clone https://github.com/INORIergai/bluejay.git
cd bluejay
powershell -File deploy/init-env.ps1     # 生成 .env（随机强密钥），并打印管理员初始密码
docker compose up -d --build
docker compose ps                        # 全部 healthy 后访问 http://localhost/
```

Linux/macOS 用 `sh deploy/init-env.sh`。

登录：`admin@agentdesk.local` + 上一步打印的 `SEED_ADMIN_PASSWORD`（也在 `.env` 中）。
另有演示账号 `dept@agentdesk.local`（部门管理员）、`wangwu@agentdesk.local`（员工），密码同样为 `SEED_ADMIN_PASSWORD`。**POC 之后请务必修改。**

口令策略（内网统一口径）：管理端「新增用户」/「重置密码」不再逐个下发随机临时口令，统一使用 **`INITIAL_ACCOUNT_PASSWORD`**（未设置则回退 `SEED_ADMIN_PASSWORD`），库内只存 scrypt 哈希；用户首次登录后用右上角钥匙按钮（`POST /api/auth/password`）自行改密。员工 Web 端（DSH 入口）的自助改密页为 `/auth/local/password`。

## 二、安装桌面端并连接
1. 从 GitHub Release（`desktop-v*`）下载 `AgentDesk-Setup-x.y.z-x64.exe`，安装。
2. 首次启动在登录页填写“控制面地址”（例如 `http://<工作站IP>`），用 `wangwu@agentdesk.local` 登录。
3. 工作台选择 **SF/DX 课题初审员**，拖入一份课题申报书（txt/md/docx 文本），观察 StepCard 流式执行、审批卡片与交付物。

## 三、POC 验证清单
| # | 验证项 | 预期 |
|---|---|---|
| 1 | 管理端登录、总览有数据 | 总览显示在线终端、待审资产 |
| 2 | 策略下发并锁定 `cli.allowShell=false` | 桌面端秒级热重载，设置页该项置灰并标“由企业管理员托管” |
| 3 | 全员通知（横幅/弹窗/托盘） | 在线终端立即收到；撤回后消失；已读回执统计更新 |
| 4 | OTA：上传新版本 exe + blockmap + latest.yml，灰度 10% | 命中灰度的设备收到更新提示；一键回滚生效 |
| 5 | SF/DX 全链路 | 四步 StepCard → 高风险回写触发挂起 → 审批通过 → 完成并出意见书 |
| 6 | 审批驳回 | 任务 `REJECTED`，审计有记录 |
| 7 | Bug 上报 | 客户端触发异常，管理端按指纹聚合，内容已脱敏 |
| 8 | 资产晋升门禁 | 评测通过率 <85% 或扫描未通过时不可晋升公司级 |
| 9 | 审计日志 | 策略/OTA/通知/审批均有留痕，且无法被修改（DB 触发器） |

## 四、接入真实内网服务（可选，不改代码）
编辑 `.env` 后 `docker compose up -d`：

| 能力 | 变量 | 未配置时 |
|---|---|---|
| 模型（LiteLLM/任意 OpenAI 兼容） | `LLM_BASE_URL`、`LLM_API_KEY`、`LLM_MODEL` | 使用确定性 mock 模型，UI 标“模拟” |
| Dify 商用版 | `DIFY_COMMERCIAL_API_BASE`、`DIFY_COMMERCIAL_API_KEY` | 使用内置历史课题样本桩 |
| 企业 SSO | `OIDC_ENABLED=true`、`SSO_OIDC_ISSUER`、`SSO_CLIENT_ID`、`SSO_CLIENT_SECRET` | 本地账号登录 |
| LiteLLM 容器 | `docker compose --profile llm up -d`（需 `INTERNAL_LLM_API_BASE` 等） | 不启动 |

Teams 审批卡片需要企业 Bot 注册，POC 阶段为桩，桌面端/管理端审批通道可用。

## 五、HTTPS 与 Tomcat
- 生产请在 `gateway` 前加内部 CA 证书（挂载到 Nginx 443），Windows 客户端需信任该 CA。
- 默认已由 `gateway`（Nginx）同时托管 Admin Web 静态包并反代 `/api`、`/ws`、`/ota` 到 `control-plane:3001`，无需额外配置。
- 如需改用 Tomcat 托管管理端：构建 `apps/admin-web` 得到 `dist/` 静态目录，放入 Tomcat 的 `webapps/`，并在 Tomcat 侧把 `/api`、`/ws`、`/ota` 反代到 `control-plane:3001`（本仓库不预置 `.war` 包，可自行用 `vite build` 产物打包）。

## 六、GitHub Release → 内网 OTA 自动更新

管理端「客户端发包与 OTA」→「从 GitHub 同步」：控制面读取仓库中**带安装包的最新 Release**，下载 `.exe/.msi`、`.blockmap`、`latest.yml`，校验 SHA512 后写入内网 OTA 源。可选「同步即全量发布」。

无人值守轮询（`.env` 后重启控制面）：

```ini
OTA_GITHUB_REPO=INORIergai/bluejay
GITHUB_TOKEN=                 # 私有仓库填只读 token；公开仓库留空即可
OTA_GITHUB_AUTO_SYNC=true     # 每 OTA_GITHUB_SYNC_HOURS 小时检查一次
OTA_GITHUB_AUTO_PUBLISH=false # true = 新版本自动 100% 发布
```

链路：GitHub Release → 控制面 OTA 存储 → `api/ota` → 桌面端 `electron-updater`（启动 15 秒后及每 4 小时检查，静默下载、退出时安装）。仅放行 `api.github.com` 的内网也能工作（资产通过 API 端点下载并跟随跳转）。

> 管理端静态包本身仍由 gateway 镜像托管；若需管理端也免重装更新，可将 `apps/admin-web/dist` 挂载为卷并由控制面解包发布（当前未启用，POC 阶段重建 gateway 即可）。

## 七、运维
```powershell
docker compose logs -f control-plane     # 日志（已脱敏 token/密码）
docker compose exec postgres pg_dump -U agentdesk agentdesk > backup.sql
docker compose down                      # 停止（数据卷保留）
```

## 八、故障排查
- `gateway` 起不来：`docker compose logs gateway`，多为 80 端口占用，改 `.env` 中 `GATEWAY_PORT`。
- 桌面端连不上：确认控制面地址可从该机访问，且 WebSocket 未被代理拦截。
- 忘记管理员密码：修改 `.env` 中的 `SEED_ADMIN_PASSWORD` 后，删除 `pg_data` 数据卷并 `docker compose up -d` 重新初始化（会清空全部数据）；POC 环境可接受，生产请改为用 `control-plane` 的 scrypt 逻辑离线生成哈希后 `UPDATE accounts SET password_hash=...`。
