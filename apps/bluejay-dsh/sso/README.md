# 企业 SSO 认证（网关层）

统一入口网关前置认证：未登录一律 303 到登录页；登录成功后签发 HMAC 签名 HttpOnly 会话 cookie，网关按会话把请求路由到该用户专属 DSH 实例（HTTP + WebSocket）。

## 两种模式
| 模式 | 适用 | 校验内容 |
| --- | --- | --- |
| `local` | 内网 / PoC | accounts 表 scrypt 口令、账号状态、5 次失败锁定 5 分钟 |
| `oidc` | 生产（企业 IdP） | 授权码 + PKCE(S256) → token 端点 → **RS256 验签 + iss/aud/azp/exp/iat/nbf/nonce** |

## 路由
| 路径 | 作用 |
| --- | --- |
| `GET /login` | 登录页（本地表单 / OIDC 按钮） |
| `POST /auth/local/login` | 本地口令登录 |
| `GET /auth/oidc/start` | 生成 state/nonce/PKCE，302 到 IdP |
| `GET /auth/oidc/callback` | 换票 + 验签 + 建会话 |
| `GET /auth/logout` | 清除会话与票据 |
| 其余 | 需会话 → 路由到用户实例 |

## 安全要点
- 会话 cookie：`HttpOnly` + `SameSite=Lax` + HMAC-SHA256 签名（`BLUEJAY_SSO_SECRET`），篡改即失效。
- OIDC 全程真校验，不引第三方库（Node 内置 crypto）；`alg=none` 与签名伪造被拒。
- state/nonce 防 CSRF 与令牌重放；PKCE 防授权码拦截。
- 登录成功/失败写审计事件（`onAudit`），可接 `@bluejay/audit-pg` 落库。

## 用法
```bash
# 本地口令（需要 accounts 表所在 PG）
BLUEJAY_AUTH_PG_URL=postgres://user:pass@127.0.0.1:55432/bluejay \
BLUEJAY_SSO_SECRET=<随机密钥> INTRANET_LLM_API_KEY=<网关密钥> \
node bin/gateway.mjs --users alice,bob --entry-port 8899 --base-port 18801 --auth local

# OIDC
BLUEJAY_SSO_SECRET=<随机密钥> BLUEJAY_OIDC_CLIENT_SECRET=<客户端密钥> \
node bin/gateway.mjs --users alice,bob --auth oidc --oidc-issuer https://idp.corp --oidc-client-id bluejay
```

## 自检
```bash
node scripts/verify-sso.mjs      # 18 项断言（本地全链路 + OIDC 真验签 + 6 项负向）
```
覆盖：未登录跳转、登录页、错误口令 401、正确登录 303+HttpOnly cookie、带会话路由 200、禁用账号 403、锁定 423、登出、伪造 cookie 拒绝、OIDC start（PKCE S256）、callback 建会话、state/nonce/签名/过期/aud/alg 六项负向全部拒绝。