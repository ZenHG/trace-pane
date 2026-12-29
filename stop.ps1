Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$dir = $PSScriptRoot
if (-not $dir) { $dir = Split-Path -Parent $MyInvocation.MyCommand.Path }
$pidFile = Join-Path $dir 'run\server.pid'
if (-not (Test-Path -LiteralPath $pidFile)) {
  Write-Output 'MONITOR_NOT_RUNNING'
  exit 0
}
$procId = 0
try { $procId = [int]((Get-Content -LiteralPath $pidFile -Raw).Trim()) } catch {}
if ($procId -gt 0) {
  $p = Get-Process -Id $procId -ErrorAction SilentlyContinue
  $isOurs = $false
  if ($p -and $p.ProcessName -eq 'node') {
    # Guard against PID reuse: only stop the node process running THIS folder's server.mjs.
    $cmd = $null
    try { $cmd = (Get-CimInstance Win32_Process -Filter "ProcessId = $procId" -ErrorAction SilentlyContinue).CommandLine } catch {}
    $serverPath = Join-Path $dir 'server.mjs'
    if ($cmd -and $cmd.IndexOf($serverPath, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) { $isOurs = $true }
  }
  if ($isOurs) {
    Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
    Write-Output "MONITOR_STOPPED pid=$procId"
  } elseif ($p -and $p.ProcessName -eq 'node') {
    Write-Output "MONITOR_NOT_RUNNING (stale pid $procId belongs to another node process; not stopped)"
  } else {
    Write-Output "MONITOR_NOT_RUNNING (stale pid $procId)"
  }
}
Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath (Join-Path $dir 'run\server.port') -Force -ErrorAction SilentlyContinue
