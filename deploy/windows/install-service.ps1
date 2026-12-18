# Runs Launch Monitor from this source checkout as a Windows service (with WinSW), so it starts
# at boot and keeps sending alerts with nobody signed in. Most people should use the Windows
# installer instead (docs/install.md); this is for running a checkout.
#
# From an ELEVATED PowerShell, in the checkout:
#   powershell -ExecutionPolicy Bypass -File deploy\windows\install-service.ps1
#   powershell -ExecutionPolicy Bypass -File deploy\windows\install-service.ps1 -Uninstall
#
# The service runs as YOUR Windows account (it asks for the password, which Windows keeps), so it
# reads your settings and data, and so the files it runs from your checkout give nobody more
# rights than you have. WinSW is downloaded, checked against its pinned SHA-256, and kept in an
# administrators-only folder. Settings: %LOCALAPPDATA%\Launch Monitor (config.json and .env).
param([switch]$Uninstall)

$ErrorActionPreference = 'Stop'
$id = 'LaunchMonitor'
$appDir = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$serviceDir = Join-Path $env:ProgramFiles 'Launch Monitor Service'
$wrapper = Join-Path $serviceDir 'LaunchMonitorService.exe'
$definition = Join-Path $serviceDir 'LaunchMonitorService.xml'
$settings = Join-Path $env:LOCALAPPDATA 'Launch Monitor'
$winsw = @{
  Url = 'https://github.com/winsw/winsw/releases/download/v2.12.0/WinSW-x64.exe'
  Sha256 = '05b82d46ad331cc16bdc00de5c6332c1ef818df8ceefcd49c726553209b3a0da'
}

$principal = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Error 'Run this from an elevated PowerShell (Run as administrator).'
}

if ($Uninstall) {
  if (Test-Path $wrapper) {
    & $wrapper stop | Out-Null
    & $wrapper uninstall | Out-Null
    Remove-Item -Recurse -Force $serviceDir
  }
  Write-Host "Removed the $id service. Your settings and data in $settings were kept."
  exit 0
}

$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { Write-Error 'Node.js 24 or newer is needed: https://nodejs.org' }
$major = [int](((& $node -v) -replace '^v', '' -split '\.')[0])
if ($major -lt 24) { Write-Error "Node.js 24 or newer is needed, found $(& $node -v)." }

New-Item -ItemType Directory -Force $settings | Out-Null
if (-not (Test-Path (Join-Path $settings 'config.json'))) {
  Copy-Item (Join-Path $appDir 'config.example.json') (Join-Path $settings 'config.json')
  Write-Host "Wrote $settings\config.json (data in $settings\data)."
}
if (-not (Test-Path (Join-Path $settings '.env'))) {
  Copy-Item (Join-Path $appDir '.env.example') (Join-Path $settings '.env')
  Write-Host "Wrote $settings\.env: fill it in to turn on email alerts, then restart the service."
}

Write-Host '== Building =='
Push-Location $appDir
try {
  npm ci; if ($LASTEXITCODE -ne 0) { throw 'npm ci failed' }
  npm run build; if ($LASTEXITCODE -ne 0) { throw 'npm run build failed' }
} finally { Pop-Location }

New-Item -ItemType Directory -Force $serviceDir | Out-Null
if (Test-Path $wrapper) { & $wrapper stop | Out-Null; & $wrapper uninstall | Out-Null }
Invoke-WebRequest -Uri $winsw.Url -OutFile $wrapper -UseBasicParsing
if ((Get-FileHash -Algorithm SHA256 $wrapper).Hash.ToLower() -ne $winsw.Sha256) {
  Remove-Item -Force $wrapper
  Write-Error 'The WinSW download does not match its pinned SHA-256: not installed.'
}

$e = [Security.SecurityElement]
$depend = if (Get-Service -Name Tailscale -ErrorAction SilentlyContinue) { '  <depend>Tailscale</depend>' } else { '' }
@"
<service>
  <id>$id</id>
  <name>Launch Monitor</name>
  <description>Rocket launch tracker and email alerts (port 8790).</description>
  <executable>$($e::Escape($node))</executable>
  <arguments>"$($e::Escape((Join-Path $appDir 'server\dist\server.js')))"</arguments>
  <workingdirectory>$($e::Escape($appDir))</workingdirectory>
  <env name="LAUNCH_MONITOR_HOME" value="$($e::Escape($settings))"/>
  <startmode>Automatic</startmode>
  <delayedAutoStart>true</delayedAutoStart>
$depend
  <onfailure action="restart" delay="10 sec"/>
  <onfailure action="restart" delay="60 sec"/>
  <resetfailure>1 hour</resetfailure>
  <log mode="roll-by-size">
    <logpath>$($e::Escape((Join-Path $settings 'service-logs')))</logpath>
    <sizeThreshold>1024</sizeThreshold>
    <keepFiles>4</keepFiles>
  </log>
</service>
"@ | Set-Content -Path $definition -Encoding utf8

$account = "$env:USERDOMAIN\$env:USERNAME"
Write-Host ''
Write-Host "When asked, type this account: $account, its password, and Y to let it run as a service."
& $wrapper install /p
if ($LASTEXITCODE -ne 0) { Write-Error 'The service was not installed.' }
& $wrapper start
if ($LASTEXITCODE -ne 0) { Write-Error "The service did not start: see $settings\service-logs." }

Start-Sleep -Seconds 3
try {
  Invoke-RestMethod 'http://127.0.0.1:8790/api/health' | Out-Null
  Write-Host 'Done: http://127.0.0.1:8790 starts with Windows from now on.'
} catch {
  Write-Warning "Installed, but not answering yet: see $settings\service-logs."
}
