# 生成 .env（随机强密钥）。已存在则拒绝覆盖。用法：powershell -File deploy/init-env.ps1
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
if (Test-Path .env) { Write-Host '.env 已存在，未覆盖。如需重置请先手动备份并删除。'; exit 1 }
function New-Secret([int]$len) {
  $bytes = New-Object byte[] 48
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  (($bytes | ForEach-Object { $_.ToString('x2') }) -join '').Substring(0, $len)
}
$admin = New-Secret 16
$lines = @(
  'POSTGRES_DB=agentdesk',
  'POSTGRES_USER=agentdesk',
  "POSTGRES_PASSWORD=$(New-Secret 40)",
  "REDIS_PASSWORD=$(New-Secret 40)",
  "JWT_SECRET=$(New-Secret 64)",
  "MANDATE_HMAC_SECRET=$(New-Secret 64)",
  "SEED_ADMIN_PASSWORD=$admin",
  'GATEWAY_PORT=80',
  'LLM_BASE_URL=', 'LLM_API_KEY=', 'DIFY_COMMERCIAL_API_BASE=', 'DIFY_COMMERCIAL_API_KEY=',
  'OIDC_ENABLED=false'
)
[System.IO.File]::WriteAllLines((Join-Path (Get-Location) '.env'), $lines, (New-Object System.Text.UTF8Encoding $false))
Write-Host '已生成 .env。平台管理员 admin@agentdesk.local 初始密码：'
Write-Host $admin
