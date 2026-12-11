# Claude voice: sets up (or checks) everything the dev site's microphone panel
# needs, then starts the Claude Code session it talks to. Development only:
# none of this is part of the site's builds, and the token, local config and
# chat history it writes stay out of the repository (see README.md).
#
#   powershell -ExecutionPolicy Bypass -File tools\claude-voice\start-voice.ps1            set up + start (resumes the last voice conversation)
#   ... start-voice.ps1 -Fresh          set up + start a new conversation
#   ... start-voice.ps1 -SetupOnly      only set up / check
#   ... start-voice.ps1 -RemoteControl  also connect the session to Remote Control
#
# Safe to run again: it only changes what is missing or out of date.
param(
  [switch]$SetupOnly,
  [switch]$Fresh,
  [switch]$RemoteControl
)

$ErrorActionPreference = 'Continue'
$Here = $PSScriptRoot
$Repo = (Resolve-Path (Join-Path $Here '..\..')).Path
$Frontend = Join-Path $Repo 'frontend'
$ConfigPath = Join-Path $Here 'config.json'
$McpPath = Join-Path $Here 'mcp.json'
$Port = 8790
$MountPath = '/__claude-voice'

function Write-Utf8NoBom([string]$Path, [string]$Text) {
  [System.IO.File]::WriteAllText($Path, $Text, (New-Object System.Text.UTF8Encoding($false)))
}

# ---------- Tailscale: the dev site's address and who may use the panel ----------
$ts = (Get-Command tailscale -ErrorAction SilentlyContinue).Source
if (-not $ts) { $ts = Join-Path $env:ProgramFiles 'Tailscale\tailscale.exe' }
if (-not (Test-Path $ts)) { Write-Host 'Tailscale is not installed (see frontend\scripts\phone-preview.ps1 -Install).'; exit 1 }
$status = & $ts status --json | ConvertFrom-Json
if ($status.BackendState -ne 'Running') { Write-Host "Tailscale is $($status.BackendState); sign in first."; exit 1 }
$hostName = $status.Self.DNSName.TrimEnd('.')
$origin = "https://$hostName"
$owner = $status.User.PSObject.Properties | Where-Object { $_.Name -eq [string]$status.Self.UserID } | ForEach-Object { $_.Value.LoginName }
if (-not $owner) { Write-Host 'Could not read your Tailscale login.'; exit 1 }

# ---------- config.json: token, allowed logins, the voice conversation ----------
$config = $null
if (Test-Path $ConfigPath) { $config = Get-Content $ConfigPath -Raw | ConvertFrom-Json }
if (-not $config) { $config = [pscustomobject]@{} }
$token = $config.token
if (-not $token) {
  $bytes = New-Object byte[] 32
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $token = -join ($bytes | ForEach-Object { $_.ToString('x2') })
}
$sessionId = $config.sessionId
if ($Fresh -or -not $sessionId) { $sessionId = [guid]::NewGuid().ToString() }
$newConfig = [ordered]@{
  port          = $Port
  origin        = $origin
  allowedLogins = @($owner.ToLower())
  token         = $token
  sessionId     = $sessionId
}
# the effort level picked in the panel's drop-down (server.js saves it here)
$effort = [string]$config.effort
if ($effort -notin @('low', 'medium', 'high', 'xhigh', 'max')) { $effort = '' }
if ($effort) { $newConfig.effort = $effort }
Write-Utf8NoBom $ConfigPath ($newConfig | ConvertTo-Json)

# ---------- the MCP config Claude Code loads the channel from ----------
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { Write-Host 'Node.js is not on PATH.'; exit 1 }
$mcp = [ordered]@{ mcpServers = [ordered]@{ 'claude-voice' = [ordered]@{ command = $node; args = @((Join-Path $Here 'server.js')) } } }
Write-Utf8NoBom $McpPath ($mcp | ConvertTo-Json -Depth 5)

# ---------- the voice session's settings, passed with --settings ----------
# status line (statusline.js): saves the plan's 5-hour and weekly usage for the
# phone's chat; hooks (hook.js): what's typed into the session from the Claude
# app or this terminal shows in the phone's chat too, and the chat knows when
# a turn ends
$SettingsPath = Join-Path $Here 'voice-settings.json'
$hookJs = Join-Path $Here 'hook.js'
$hookFor = { param($kind) [ordered]@{ hooks = @([ordered]@{ type = 'command'; command = "`"$node`" `"$hookJs`" $kind"; timeout = 5 }) } }
$voiceSettings = [ordered]@{
  statusLine = [ordered]@{ type = 'command'; command = "`"$node`" `"$(Join-Path $Here 'statusline.js')`"" }
  hooks      = [ordered]@{
    UserPromptSubmit = @(& $hookFor 'prompt')
    Stop             = @(& $hookFor 'stop')
  }
}
Write-Utf8NoBom $SettingsPath ($voiceSettings | ConvertTo-Json -Depth 8)

# ---------- the dev site: turn the panel on, with the token ----------
# (.env.development.local is git-ignored and never read by production builds)
$envLocal = Join-Path $Frontend '.env.development.local'
$lines = @()
if (Test-Path $envLocal) { $lines = @(Get-Content $envLocal | Where-Object { $_ -notmatch '^REACT_APP_CLAUDE_VOICE(_TOKEN)?=' }) }
$lines += 'REACT_APP_CLAUDE_VOICE=on'
$lines += "REACT_APP_CLAUDE_VOICE_TOKEN=$token"
$before = if (Test-Path $envLocal) { Get-Content $envLocal -Raw } else { '' }
$after = ($lines -join "`n") + "`n"
$envChanged = $before -ne $after
if ($envChanged) { Write-Utf8NoBom $envLocal $after }

# ---------- Tailscale Serve: /__claude-voice -> this PC's channel server ----------
$serveJson = & $ts serve status --json | Out-String
if ($serveJson -notmatch [regex]::Escape("127.0.0.1:$Port")) {
  & $ts serve --bg --set-path $MountPath "http://127.0.0.1:$Port" | Out-Null
}
if ($serveJson -match '"AllowFunnel"\s*:\s*\{[^}]*true') {
  Write-Host 'WARNING: Tailscale Funnel (public access) is on for this PC. Turn it off: tailscale funnel reset'
}

# ---------- Claude Code ----------
$claude = (Get-Command claude -ErrorAction SilentlyContinue).Source
if (-not $claude) {
  # the copy the Claude desktop app keeps up to date
  $claude = Get-ChildItem (Join-Path $env:LOCALAPPDATA 'Claude-Data') -Filter claude.exe -Recurse -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -match '\\claude-code\\(\d+)\.(\d+)\.(\d+)\\' } |
    Sort-Object { [version]($_.FullName -replace '.*\\claude-code\\(\d+\.\d+\.\d+)\\.*', '$1') } -Descending |
    Select-Object -First 1 -ExpandProperty FullName
}
if (-not $claude) { Write-Host 'Claude Code was not found (install it, or open the Claude desktop app once).'; exit 1 }

Write-Host "Dev site:        $origin/"
Write-Host "Voice API:       $origin$MountPath/api (tailnet only, $owner)"
Write-Host "Claude Code:     $claude"
Write-Host "Effort:          $(if ($effort) { $effort } else { 'default (your Claude Code setting)' })"
if ($envChanged) { Write-Host 'The panel settings changed: restart the dev server (npm start) so it picks them up.' }
if ($SetupOnly) { exit 0 }

# resume the voice conversation if it exists, else start it under its id
$projectKey = ($Repo -replace '[:\\/]', '-')
$transcript = Join-Path $env:USERPROFILE ".claude\projects\$projectKey\$sessionId.jsonl"
$sessionArg = if (-not $Fresh -and (Test-Path $transcript)) { "--resume $sessionId" } else { "--session-id $sessionId" }

Write-Host ''
Write-Host 'Starting the Claude voice session. Claude Code asks you to confirm loading a development'
Write-Host 'channel each time: choose "I am using this for local development" (that is this project''s'
Write-Host 'own tools\claude-voice\server.js). Then leave this window open; the panel on the dev site'
Write-Host 'talks to this session, and tool approvals show both here and on the phone.'
Write-Host ''
Set-Location $Repo
# server.js reads this to show the session's effort in the panel
$env:CLAUDE_VOICE_EFFORT = if ($effort) { $effort } else { 'default' }
& $claude --mcp-config "$McpPath" --settings "$SettingsPath" --dangerously-load-development-channels server:claude-voice --allowedTools mcp__claude-voice__reply @($sessionArg -split ' ') @(if ($effort) { '--effort', $effort }) @(if ($RemoteControl) { '--remote-control', 'Voice' })
