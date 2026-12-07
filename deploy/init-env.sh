#!/usr/bin/env sh
# 生成 .env（随机强密钥）。已存在则拒绝覆盖。用法：sh deploy/init-env.sh
set -eu
cd "$(dirname "$0")/.."
[ -e .env ] && { echo ".env 已存在，未覆盖。如需重置请先手动备份并删除。"; exit 1; }
rand() { head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' | cut -c1-"${1:-40}"; }
cat > .env <<EOF
POSTGRES_DB=agentdesk
POSTGRES_USER=agentdesk
POSTGRES_PASSWORD=$(rand 40)
REDIS_PASSWORD=$(rand 40)
JWT_SECRET=$(rand 64)
MANDATE_HMAC_SECRET=$(rand 64)
SEED_ADMIN_PASSWORD=$(rand 16)
GATEWAY_PORT=80
# 以下留空即使用内置模拟桩，POC 可直接跑通；接入内网真实服务时填写：
LLM_BASE_URL=
LLM_API_KEY=
DIFY_COMMERCIAL_API_BASE=
DIFY_COMMERCIAL_API_KEY=
OIDC_ENABLED=false
EOF
chmod 600 .env 2>/dev/null || true
echo "已生成 .env。平台管理员 admin@agentdesk.local 初始密码："
grep '^SEED_ADMIN_PASSWORD=' .env | cut -d= -f2
