# 启动内网统一入口网关（默认自动模式：从 accounts 表读取启用账号并逐用户分配实例）。
#
# 用法：
#   .\scripts\start-gateway.ps1                      # 自动模式，入口 18999，实例从 19000 起
#   .\scripts\start-gateway.ps1 -Users 'a@x,b@x'     # 显式白名单（调试用）
#   .\scripts\start-gateway.ps1 -Mgmt               # 同时挂载 /api/admin/policies 兼容层（需 BLUEJAY_MGMT_TOKEN）
#
# 密钥一律从仓库根 .env 读取，脚本内不保存任何口令。
param(
  [int]$EntryPort = 18999,
  [int]$BasePort = 19000,
  [string]$Users = '',
  [switch]$Mgmt
)
$ErrorActionPreference = 'Stop'

$appRoot = Split-Path -Parent $PSScriptRoot
$repoRoot = Split-Path -Parent (Split-Path -Parent $appRoot)
Set-Location $appRoot

$dot = @{}
$envFile = Join-Path $repoRoot '.env'
if (Test-Path $envFile) {
  foreach ($line in Get-Content $envFile) {
    $t = $line.Trim()
    if (-not $t -or $t.StartsWith('#')) { continue }
    $i = $t.IndexOf('=')
    if ($i -le 0) { continue }
    $dot[$t.Substring(0, $i).Trim()] = $t.Substring($i + 1).Trim().Trim('"').Trim("'")
  }
}

if (-not $env:POSTGRES_PASSWORD) { $env:POSTGRES_PASSWORD = $dot['POSTGRES_PASSWORD'] }
if (-not $env:POSTGRES_PASSWORD) { throw '缺少 POSTGRES_PASSWORD（仓库根 .env）' }

$env:BLUEJAY_AUTH_PG_URL = 'postgres://agentdesk:' + [uri]::EscapeDataString($env:POSTGRES_PASSWORD) + '@127.0.0.1:5433/agentdesk'

if (-not $env:BLUEJAY_SSO_SECRET) {
  if ($dot['BLUEJAY_SSO_SECRET']) {
    $env:BLUEJAY_SSO_SECRET = $dot['BLUEJAY_SSO_SECRET']
  } else {
    $alphabet = (48..57) + (65..90) + (97..122)
    $env:BLUEJAY_SSO_SECRET = -join (1..43 | ForEach-Object { [char]($alphabet | Get-Random) })
  }
}

if (-not $env:BLUEJAY_LLM_MODEL) { $env:BLUEJAY_LLM_MODEL = 'hub-qiniu/deepseek-v4.1-flash-1017' }

# 模型网关密钥：变量名由 src/config.mjs 的 apiKeyEnv 决定，按名字从 .env 取值（不打印）。
$keyMatch = Select-String -Path (Join-Path $appRoot 'src/config.mjs') -Pattern "apiKeyEnv:\s*'([^']+)'" | Select-Object -First 1
if ($keyMatch) {
  $keyName = $keyMatch.Matches[0].Groups[1].Value
  if (-not [Environment]::GetEnvironmentVariable($keyName) -and $dot[$keyName]) {
    [Environment]::SetEnvironmentVariable($keyName, $dot[$keyName], 'Process')
  }
  # .env 未按该变量名提供时，回退到控制面同一个内网网关密钥（LLM_API_KEY）。
  if (-not [Environment]::GetEnvironmentVariable($keyName) -and $dot['LLM_API_KEY']) {
    [Environment]::SetEnvironmentVariable($keyName, $dot['LLM_API_KEY'], 'Process')
  }
  if (-not [Environment]::GetEnvironmentVariable($keyName)) {
    Write-Warning "未找到模型网关密钥环境变量 $keyName（.env 中也没有）；页面可登录，但对话会失败。"
  }
}

$gwArgs = @('bin/gateway.mjs', '--entry-port', $EntryPort, '--base-port', $BasePort, '--auth', 'local')
if ($Users) { $gwArgs += @('--users', $Users) }
if ($Mgmt) { $gwArgs += '--mgmt' }

Write-Host ("启动网关：端口 {0}，实例基准 {1}，模式 {2}" -f $EntryPort, $BasePort, $(if ($Users) { "白名单($Users)" } else { '自动(账号表)' }))
node @gwArgs
