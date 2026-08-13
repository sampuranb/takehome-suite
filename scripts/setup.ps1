param(
  [switch]$Proxy,
  [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"
$RootDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$EnvFile = Join-Path $RootDir ".env"

function Assert-LastExitCode([string]$Message) {
  if ($LASTEXITCODE -ne 0) { throw $Message }
}

function New-RandomHex([int]$Bytes) {
  $buffer = New-Object byte[] $Bytes
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($buffer)
  return ([System.BitConverter]::ToString($buffer)).Replace("-", "").ToLowerInvariant()
}

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  throw "Docker Desktop is required."
}
& docker compose version | Out-Null
Assert-LastExitCode "Docker Compose v2 is required."
& docker info | Out-Null
Assert-LastExitCode "Docker is installed but the daemon is not running."

Set-Location $RootDir
if (-not (Test-Path $EnvFile)) {
  $authPort = if ($env:AUTH_PORT) { $env:AUTH_PORT } else { "3005" }
  $ordersPort = if ($env:ORDERS_PORT) { $env:ORDERS_PORT } else { "5174" }
  $trackerPort = if ($env:TRACKER_PORT) { $env:TRACKER_PORT } else { "5175" }
  $pricingPort = if ($env:PRICING_PORT) { $env:PRICING_PORT } else { "8000" }
  $projectName = if ($env:COMPOSE_PROJECT_NAME) { $env:COMPOSE_PROJECT_NAME } else { "takehome-suite" }
  $content = @"
COMPOSE_PROJECT_NAME=$projectName
AUTH_PORT=$authPort
ORDERS_PORT=$ordersPort
TRACKER_PORT=$trackerPort
PRICING_PORT=$pricingPort
BETTER_AUTH_SECRET=$(New-RandomHex 32)
DJANGO_SECRET_KEY=$(New-RandomHex 32)
AUTH_DB_PASSWORD=$(New-RandomHex 24)
ORDERS_DB_PASSWORD=$(New-RandomHex 24)
TRACKER_DB_PASSWORD=$(New-RandomHex 24)
PRICING_DB_PASSWORD=$(New-RandomHex 24)
ACME_EMAIL=admin@example.com
AUTH_HOST=auth.example.com
ORDERS_HOST=orders.example.com
TRACKER_HOST=tracker.example.com
PRICING_HOST=pricing.example.com
"@
  [System.IO.File]::WriteAllText($EnvFile, $content, (New-Object System.Text.UTF8Encoding($false)))
  Write-Host "Generated .env with private random secrets."
} else {
  Write-Host "Reusing existing .env; no secrets were changed."
}

$composeArgs = @("compose", "--env-file", $EnvFile, "-f", (Join-Path $RootDir "compose.yaml"))
if ($Proxy) {
  $envText = [System.IO.File]::ReadAllText($EnvFile)
  if ($envText -match "(?m)=([^.]+\.)?example\.com$") {
    throw "Replace the example hostnames and ACME email in .env before using -Proxy."
  }
  $composeArgs += @("-f", (Join-Path $RootDir "compose.proxy.yaml"), "--profile", "proxy")
}

& docker @composeArgs config --quiet
Assert-LastExitCode "Compose configuration is invalid."

if (-not $SkipBuild) {
  Write-Host "Building application images sequentially to keep memory usage predictable..."
  $parallel = if ($env:COMPOSE_PARALLEL_LIMIT) { $env:COMPOSE_PARALLEL_LIMIT } else { "1" }
  & docker @composeArgs --parallel $parallel build --pull
  Assert-LastExitCode "Image build failed."
}

Write-Host "Starting databases, migrations, shared authentication, and applications..."
& docker @composeArgs up -d --wait --wait-timeout 1200
Assert-LastExitCode "The stack did not become ready."

$verifyArgs = @("-EnvFile", $EnvFile, "-Registration")
if ($Proxy) { $verifyArgs += "-Proxy" }
& (Join-Path $RootDir "scripts/verify.ps1") @verifyArgs

$values = @{}
Get-Content $EnvFile | Where-Object { $_ -match "^[A-Z0-9_]+=" } | ForEach-Object {
  $parts = $_ -split "=", 2
  $values[$parts[0]] = $parts[1]
}
if ($Proxy) {
  Write-Host "`nHTTPS deployment is ready:"
  Write-Host "  Auth:    https://$($values.AUTH_HOST)"
  Write-Host "  Orders:  https://$($values.ORDERS_HOST)"
  Write-Host "  Tracker: https://$($values.TRACKER_HOST)"
  Write-Host "  Pricing: https://$($values.PRICING_HOST)"
} else {
  Write-Host "`nLocal stack is ready:"
  Write-Host "  Auth:    http://localhost:$($values.AUTH_PORT)"
  Write-Host "  Orders:  http://localhost:$($values.ORDERS_PORT)"
  Write-Host "  Tracker: http://localhost:$($values.TRACKER_PORT)"
  Write-Host "  Pricing: http://localhost:$($values.PRICING_PORT)"
}
Write-Host "Data is stored in Docker volumes. Re-running this script preserves it."
