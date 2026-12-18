# Runs a research or verification pass with Claude Code (claude -p), which must be installed and
# signed in. It writes into the data folder of the Launch Monitor at $env:LAUNCH_MONITOR_URL
# (default http://127.0.0.1:8790).
#
#   powershell -ExecutionPolicy Bypass -File research\run.ps1 research
#   powershell -ExecutionPolicy Bypass -File research\run.ps1 verify       (what was written in the last 2 days)
#   powershell -ExecutionPolicy Bypass -File research\run.ps1 verify-all   (everything; slow)
#
# Schedule it with Task Scheduler: see docs/ai-research.md.
param([Parameter(Mandatory)][ValidateSet('research', 'verify', 'verify-all')][string]$Pass)

$ErrorActionPreference = 'Stop'
$url = if ($env:LAUNCH_MONITOR_URL) { $env:LAUNCH_MONITOR_URL } else { 'http://127.0.0.1:8790' }
$log = if ($env:LAUNCH_MONITOR_RESEARCH_LOG) { $env:LAUNCH_MONITOR_RESEARCH_LOG } else { Join-Path $PSScriptRoot 'research.log' }
$tools = 'WebFetch,WebSearch,Read,Write,Edit,Glob,Grep'

switch ($Pass) {
  'research' { $prompt = 'research-prompt.md'; $scope = '' }
  'verify' { $prompt = 'verify-prompt.md'; $scope = ' whose frontmatter "retrieved" date is in the last 2 days' }
  'verify-all' { $prompt = 'verify-prompt.md'; $scope = '' }
}

try { Invoke-RestMethod "$url/api/health" | Out-Null } catch { Write-Error "Launch Monitor is not answering at $url" }
$claude = (Get-Command claude -ErrorAction SilentlyContinue).Source
if (-not $claude) { Write-Error 'Claude Code (claude) is not installed or not on PATH.' }

$text = (Get-Content -Raw (Join-Path $PSScriptRoot $prompt)).Replace('{{URL}}', $url).Replace('{{SCOPE}}', $scope)
Push-Location (Join-Path $PSScriptRoot '..')
try {
  Add-Content -Path $log -Value "==== $Pass started $(Get-Date -Format o) ===="
  $null | & $claude -p $text --allowedTools $tools *>> $log
  Add-Content -Path $log -Value "==== $Pass finished $(Get-Date -Format o) (exit $LASTEXITCODE) ===="
} finally { Pop-Location }
