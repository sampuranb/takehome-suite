param(
  [string]$EnvFile = (Join-Path (Resolve-Path (Join-Path $PSScriptRoot "..")).Path ".env"),
  [switch]$Proxy,
  [switch]$Registration
)

$ErrorActionPreference = "Stop"
$RootDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$values = @{}
Get-Content $EnvFile | Where-Object { $_ -match "^[A-Z0-9_]+=" } | ForEach-Object {
  $parts = $_ -split "=", 2
  $values[$parts[0]] = $parts[1]
}

if ($Proxy) {
  $authUrl = "https://$($values.AUTH_HOST)"
  $ordersUrl = "https://$($values.ORDERS_HOST)"
  $trackerUrl = "https://$($values.TRACKER_HOST)"
  $pricingUrl = "https://$($values.PRICING_HOST)"
} else {
  $authUrl = "http://localhost:$($values.AUTH_PORT)"
  $ordersUrl = "http://localhost:$($values.ORDERS_PORT)"
  $trackerUrl = "http://localhost:$($values.TRACKER_PORT)"
  $pricingUrl = "http://localhost:$($values.PRICING_PORT)"
}

function Wait-ForUrl([string]$Label, [string]$Url) {
  for ($attempt = 0; $attempt -lt 90; $attempt++) {
    try {
      $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 5
      if ($response.StatusCode -ge 200 -and $response.StatusCode -lt 300) {
        Write-Host ("  {0,-8} OK" -f $Label)
        return
      }
    } catch {}
    Start-Sleep -Seconds 2
  }
  throw "$Label did not become ready at $Url"
}

Write-Host "Checking service readiness..."
Wait-ForUrl "Auth" "$authUrl/health"
Wait-ForUrl "Orders" "$ordersUrl/health"
Wait-ForUrl "Tracker" "$trackerUrl/health"
Wait-ForUrl "Pricing" "$pricingUrl/health"

if ($Registration) {
  $email = "verify.$([DateTimeOffset]::UtcNow.ToUnixTimeSeconds()).$((Get-Random))@example.test"
  $password = "Verify-$(Get-Random)-$(Get-Random)!!"
  $session = New-Object Microsoft.PowerShell.Commands.WebRequestSession
  $body = @{ name = "Compose Verification"; email = $email; password = $password } | ConvertTo-Json
  $created = Invoke-RestMethod -Method Post -Uri "$authUrl/api/auth/sign-up/email" `
    -Headers @{ Origin = $ordersUrl } -ContentType "application/json" -Body $body -WebSession $session
  if ($created.user.email -ne $email) { throw "Better Auth registration check failed." }
  $current = Invoke-RestMethod -Method Get -Uri "$authUrl/api/auth/get-session" -WebSession $session
  if ($current.user.email -ne $email) { throw "Better Auth session check failed." }

  $composeArgs = @("compose", "--env-file", $EnvFile, "-f", (Join-Path $RootDir "compose.yaml"))
  if ($Proxy) { $composeArgs += @("-f", (Join-Path $RootDir "compose.proxy.yaml"), "--profile", "proxy") }
  $sql = "DELETE FROM `"user`" WHERE email = '$email';"
  & docker @composeArgs exec -T auth-db psql -v ON_ERROR_STOP=1 -U auth -d auth -c $sql | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Could not remove the temporary verification account." }
  Write-Host "  Signup   OK (temporary account removed)"
}

Write-Host "All checks passed."
