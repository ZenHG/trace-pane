Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$dir = $PSScriptRoot
if (-not $dir) { $dir = Split-Path -Parent $MyInvocation.MyCommand.Path }
$runDir = Join-Path $dir 'run'
$pidFile = Join-Path $runDir 'server.pid'
$portFile = Join-Path $runDir 'server.port'
$serverPath = Join-Path $dir 'server.mjs'

# Lightweight HTTP helper (.NET WebRequest): avoids module autoload and system-proxy lookups so a stop takes ~100ms.
function Invoke-LocalHttp([string]$Method, [string]$Url, [string]$Body, [int]$TimeoutMs = 1500) {
  try {
    $req = [System.Net.WebRequest]::Create($Url)
    $req.Method = $Method
    $req.Timeout = $TimeoutMs
    $req.ReadWriteTimeout = $TimeoutMs
    $req.Proxy = $null
    $req.KeepAlive = $false
    try { $req.ServicePoint.Expect100Continue = $false } catch {}
    if ($Method -ne 'GET' -and $Method -ne 'HEAD') {
      $req.ContentType = 'application/json'
      $req.Headers.Add('X-Trace-Pane', '1')
      if (-not $Body) { $Body = '{}' }
      $bytes = [System.Text.Encoding]::UTF8.GetBytes($Body)
      $req.ContentLength = $bytes.Length
      $stream = $req.GetRequestStream()
      $stream.Write($bytes, 0, $bytes.Length)
      $stream.Close()
    }
    $resp = $req.GetResponse()
    try {
      $code = [int]$resp.StatusCode
      $reader = New-Object System.IO.StreamReader($resp.GetResponseStream(), [System.Text.Encoding]::UTF8)
      $text = $reader.ReadToEnd()
      $reader.Close()
      return @{ ok = ($code -ge 200 -and $code -lt 300); status = $code; text = $text }
    } finally { $resp.Close() }
  } catch {
    return @{ ok = $false; status = 0; text = '' }
  }
}

function Get-HealthJson([int]$listenPort) {
  if ($listenPort -le 0 -or $listenPort -gt 65535) { return $null }
  $r = Invoke-LocalHttp 'GET' "http://127.0.0.1:$listenPort/api/health" $null 800
  if (-not $r.ok -or -not $r.text) { return $null }
  try { return ($r.text | ConvertFrom-Json) } catch { return $null }
}

function Test-IsNodeProcess([int]$procId) {
  if ($procId -le 0) { return $false }
  $p = Get-Process -Id $procId -ErrorAction SilentlyContinue
  return [bool]($p -and $p.ProcessName -eq 'node')
}

function Test-OurServerPid([int]$procId) {
  if (-not (Test-IsNodeProcess $procId)) { return $false }
  # Guard against PID reuse: only trust a node process whose command line runs THIS folder's server.mjs.
  $cmd = $null
  try { $cmd = (Get-CimInstance Win32_Process -Filter "ProcessId = $procId" -ErrorAction SilentlyContinue).CommandLine } catch {}
  return [bool]($cmd -and $cmd.IndexOf($serverPath, [System.StringComparison]::OrdinalIgnoreCase) -ge 0)
}

function Test-ProcessAlive([int]$procId) {
  if ($procId -le 0) { return $false }
  $p = Get-Process -Id $procId -ErrorAction SilentlyContinue
  return [bool]($p -and -not $p.HasExited)
}

function Get-ConfigPort {
  $p = 47831
  $cfgPath = Join-Path $dir 'config.json'
  if (Test-Path -LiteralPath $cfgPath) {
    try {
      $c = Get-Content -LiteralPath $cfgPath -Raw | ConvertFrom-Json
      if ($c.port) { $p = [int]$c.port }
    } catch {}
  }
  if ($env:TRACE_PANE_PORT) { try { $p = [int]$env:TRACE_PANE_PORT } catch {} }
  return $p
}

function Get-RecordedPortInfo {
  if (-not (Test-Path -LiteralPath $portFile)) { return $null }
  try {
    $info = Get-Content -LiteralPath $portFile -Raw | ConvertFrom-Json
    if ($info -and $info.port) { return $info }
  } catch {}
  return $null
}

function Wait-ProcessExit([int]$procId, [int]$timeoutMs) {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  while ($sw.ElapsedMilliseconds -lt $timeoutMs) {
    if (-not (Test-ProcessAlive $procId)) { return $true }
    Start-Sleep -Milliseconds 25
  }
  return (-not (Test-ProcessAlive $procId))
}

function Remove-RunFiles {
  Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $portFile -Force -ErrorAction SilentlyContinue
}

# --- Resolve the instance for THIS folder without trusting run\server.pid alone -------------------------
# 1) Fast path (~100ms): run\server.pid + /api/health on run\server.port or config port report the same PID.
# 2) pid file PID is a node process whose command line runs this folder's server.mjs (health unreachable).
# 3) pid file missing/stale (`npm start` / `node server.mjs` / external launches): find trace-pane via
#    /api/health on the candidate ports and verify its command line runs this folder's server.mjs.
$pidFilePid = 0
if (Test-Path -LiteralPath $pidFile) {
  try { $pidFilePid = [int]((Get-Content -LiteralPath $pidFile -Raw).Trim()) } catch { $pidFilePid = 0 }
}
$portInfo = Get-RecordedPortInfo
$candidates = New-Object System.Collections.ArrayList
if ($portInfo -and $portInfo.port) { [void]$candidates.Add([int]$portInfo.port) }
$cfgPort = Get-ConfigPort
if ($cfgPort -gt 0 -and -not $candidates.Contains($cfgPort)) { [void]$candidates.Add($cfgPort) }

$targetPid = 0
$listenPort = 0
$source = ''
if ($pidFilePid -gt 0 -and (Test-IsNodeProcess $pidFilePid)) {
  foreach ($cp in $candidates) {
    $h = Get-HealthJson $cp
    if ($h -and $h.ok -eq $true -and $h.service -eq 'trace-pane' -and $h.pid -and [int]$h.pid -eq $pidFilePid) {
      $targetPid = $pidFilePid; $listenPort = $cp; $source = 'pidfile+health'; break
    }
  }
  if ($targetPid -eq 0 -and (Test-OurServerPid $pidFilePid)) {
    $targetPid = $pidFilePid; $source = 'pidfile'
  }
}
if ($targetPid -eq 0) {
  foreach ($cp in $candidates) {
    $h = Get-HealthJson $cp
    if (-not $h -or $h.ok -ne $true -or $h.service -ne 'trace-pane' -or -not $h.pid) { continue }
    $hp = [int]$h.pid
    if (Test-OurServerPid $hp) { $targetPid = $hp; $listenPort = $cp; $source = 'health'; break }
  }
}

if ($targetPid -gt 0) {
  $mode = 'force'
  $stopped = $false
  if ($listenPort -gt 0) {
    # 1) Ask the server to exit gracefully (flush state, close listener, remove run files).
    $null = Invoke-LocalHttp 'POST' "http://127.0.0.1:$listenPort/api/shutdown" '{}' 1500
    $stopped = Wait-ProcessExit $targetPid 1200
    if ($stopped) { $mode = 'graceful' }
  }
  if (-not $stopped) {
    # 2) Fallback: hard kill, then wait until the process is really gone before touching run files.
    Stop-Process -Id $targetPid -Force -ErrorAction SilentlyContinue
    $stopped = Wait-ProcessExit $targetPid 1500
  }
  if ($stopped) {
    Remove-RunFiles
    Write-Output "MONITOR_STOPPED pid=$targetPid mode=$mode source=$source"
    exit 0
  }
  Write-Output "MONITOR_STOP_FAILED pid=$targetPid (process still alive; run files kept)"
  exit 1
}

if ($pidFilePid -gt 0) {
  if (Test-IsNodeProcess $pidFilePid) {
    Write-Output "MONITOR_NOT_RUNNING (stale pid $pidFilePid belongs to another node process; not stopped)"
  } else {
    Write-Output "MONITOR_NOT_RUNNING (stale pid $pidFilePid)"
  }
} else {
  Write-Output 'MONITOR_NOT_RUNNING'
}
# No instance for this folder is alive: safe to clear leftover run files.
Remove-RunFiles
exit 0
