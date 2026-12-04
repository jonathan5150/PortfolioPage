# Dev gateway: opening the phone address starts the dev server when it isn't
# running (see gateway.js).
#
#   powershell -ExecutionPolicy Bypass -File tools\dev-gateway\install.ps1             install / repair
#   powershell -ExecutionPolicy Bypass -File tools\dev-gateway\install.ps1 -Uninstall  undo everything
#
# Installing: starts the gateway at Windows logon (a hidden launcher in your
# Startup folder, no admin needed), starts it now, and points Tailscale Serve's
# site at it (tailnet only, as before). Uninstalling removes the launcher,
# stops the gateway and points Serve back at the dev server directly.
param([switch]$Uninstall)

$ErrorActionPreference = 'Continue'
$Here = $PSScriptRoot
$Gateway = Join-Path $Here 'gateway.js'
$Vbs = Join-Path $Here 'start-hidden.vbs'
$Startup = [Environment]::GetFolderPath('Startup')
$Shortcut = Join-Path $Startup 'PortfolioPage dev gateway.lnk'
$ts = (Get-Command tailscale -ErrorAction SilentlyContinue).Source
if (-not $ts) { $ts = Join-Path $env:ProgramFiles 'Tailscale\tailscale.exe' }

function Stop-Gateway {
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
    Where-Object { $_.CommandLine -like "*dev-gateway*gateway.js*" } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

if ($Uninstall) {
  Remove-Item $Shortcut -ErrorAction SilentlyContinue
  Stop-Gateway
  & $ts serve --bg http://127.0.0.1:3000 | Out-Null
  Write-Host 'Dev gateway removed; Tailscale Serve points at the dev server (port 3000) again.'
  exit 0
}

$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { Write-Host 'Node.js is not on PATH.'; exit 1 }

# a hidden launcher (no console window at logon)
$vbsText = "CreateObject(""WScript.Shell"").Run """"""$node"""" """"$Gateway"""""", 0, False"
[System.IO.File]::WriteAllText($Vbs, $vbsText, [System.Text.Encoding]::ASCII)

$shell = New-Object -ComObject WScript.Shell
$lnk = $shell.CreateShortcut($Shortcut)
$lnk.TargetPath = Join-Path $env:WINDIR 'System32\wscript.exe'
$lnk.Arguments = "`"$Vbs`""
$lnk.WorkingDirectory = $Here
$lnk.Description = 'Starts the PortfolioPage dev gateway (dev server on demand)'
$lnk.Save()

# start it now (a second copy just exits), through WMI so it doesn't belong to
# whatever ran this script: started as a child of an app (the Claude app, a
# terminal), it was closed along with that app
$wscript = Join-Path $env:WINDIR 'System32\wscript.exe'
Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = "`"$wscript`" `"$Vbs`""; CurrentDirectory = $Here } | Out-Null
Start-Sleep -Seconds 2

# Tailscale Serve: the site goes through the gateway (the Claude voice path stays as it is)
& $ts serve --bg http://127.0.0.1:3099 | Out-Null
& $ts serve status
$up = @(Get-NetTCPConnection -State Listen -LocalPort 3099 -ErrorAction SilentlyContinue).Count -gt 0
Write-Host ("Gateway: " + $(if ($up) { 'running on 127.0.0.1:3099' } else { 'NOT running - see tools\dev-gateway\gateway.log' }))
Write-Host "Starts at logon from: $Shortcut"
