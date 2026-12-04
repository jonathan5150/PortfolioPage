# Phone preview: makes the dev server (npm start, port 3000) reachable from a
# phone through Tailscale, at https://<this PC>.<tailnet>.ts.net, with live
# updates. Only devices signed in to the same Tailscale account can open it;
# the dev server itself listens on this PC only (HOST in .env.development).
#
#   powershell -ExecutionPolicy Bypass -File frontend\scripts\phone-preview.ps1          set up / show the address
#   powershell -ExecutionPolicy Bypass -File frontend\scripts\phone-preview.ps1 -Install install Tailscale first (asks for admin)
#   powershell -ExecutionPolicy Bypass -File frontend\scripts\phone-preview.ps1 -Stop    stop sharing the dev server
#
# Safe to run again: it only changes what isn't set up yet. The share is kept
# across restarts until -Stop. It never uses Tailscale Funnel (public access).
param(
  [switch]$Install,
  [switch]$Stop,
  [int]$Port = 3000
)

$ErrorActionPreference = 'Continue'
# with the dev gateway installed (tools\dev-gateway, which starts the dev
# server on demand), the site is shared through it instead
$gatewayLink = Join-Path ([Environment]::GetFolderPath('Startup')) 'PortfolioPage dev gateway.lnk'
if (-not $PSBoundParameters.ContainsKey('Port') -and (Test-Path $gatewayLink)) { $Port = 3099 }
$target = "http://127.0.0.1:$Port"

function Find-Tailscale {
  $cmd = Get-Command tailscale -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  $default = Join-Path $env:ProgramFiles 'Tailscale\tailscale.exe'
  if (Test-Path $default) { return $default }
  return $null
}

$ts = Find-Tailscale
if (-not $ts -and $Install) {
  Write-Host 'Installing Tailscale with winget (Windows will ask for admin approval)...'
  winget install --id Tailscale.Tailscale --exact --source winget --accept-package-agreements --accept-source-agreements
  $ts = Find-Tailscale
}
if (-not $ts) {
  Write-Host 'Tailscale is not installed. Run this script with -Install, or install it from https://tailscale.com/download/windows'
  exit 1
}

if ($Stop) {
  & $ts serve --https=443 off
  Write-Host 'Stopped sharing the dev server over Tailscale.'
  exit 0
}

$status = & $ts status --json | ConvertFrom-Json
if ($status.BackendState -ne 'Running') {
  Write-Host "Tailscale is $($status.BackendState). Signing in: open the link below (on this PC or your phone)."
  & $ts up
  $status = & $ts status --json | ConvertFrom-Json
  if ($status.BackendState -ne 'Running') {
    Write-Host 'Tailscale is still not connected. Sign in from the Tailscale icon in the taskbar, then run this again.'
    exit 1
  }
}

$hostName = $status.Self.DNSName.TrimEnd('.')
$url = "https://$hostName/"

# Share the dev server inside the tailnet (serve, never funnel).
$serve = & $ts serve status --json | Out-String
$alreadyShared = $serve -match [regex]::Escape($target)
if (-not $alreadyShared) {
  & $ts serve --bg $target
  if ($LASTEXITCODE -ne 0) {
    Write-Host ''
    Write-Host 'tailscale serve failed. If it mentions HTTPS certificates, turn on "HTTPS Certificates"'
    Write-Host 'at https://login.tailscale.com/admin/dns (MagicDNS must be on too), then run this again.'
    exit 1
  }
}
if ($serve -match '"AllowFunnel"\s*:\s*\{[^}]*true') {
  Write-Host 'WARNING: Tailscale Funnel (public internet access) is on for this PC. Turn it off with: tailscale funnel reset'
}

# Is the dev server up?
$up = $false
try {
  $client = New-Object Net.Sockets.TcpClient
  $client.Connect('127.0.0.1', $Port)
  $up = $client.Connected
  $client.Close()
} catch { $up = $false }

Write-Host ''
Write-Host "Phone address: $url"
if ($up) {
  Write-Host "Dev server: running on port $Port."
} else {
  Write-Host "Dev server: not running. Start it with:  npm --prefix frontend start"
}
