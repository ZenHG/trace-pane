Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$dir = $PSScriptRoot
if (-not $dir) { $dir = Split-Path -Parent $MyInvocation.MyCommand.Path }
# Caller's working directory (before launch.ps1 switches the server to $dir), used only as a
# zero-config hint to auto-detect a Git repository the user launched the dashboard from.
$callerCwd = (Get-Location).Path

# Doubao desktop shells do not inherit the user PATH; merge registry PATH for this process and its children.
$env:PATH = ((@([Environment]::GetEnvironmentVariable('Path','Machine'),[Environment]::GetEnvironmentVariable('Path','User')) | Where-Object { $_ }) -join ';') + ';' + $env:PATH

$cfgPath = Join-Path $dir 'config.json'
$port = 47831
$cfgAuto = $false
if (Test-Path -LiteralPath $cfgPath) {
  try {
    $cfg = Get-Content -LiteralPath $cfgPath -Raw | ConvertFrom-Json
    if ($cfg.port) { $port = [int]$cfg.port }
    if ($cfg.PSObject.Properties.Name -contains 'portAutoIncrement' -and $cfg.portAutoIncrement -eq $true) { $cfgAuto = $true }
  } catch {}
}
$envPortSet = [bool]$env:TRACE_PANE_PORT
if ($envPortSet) { $port = [int]$env:TRACE_PANE_PORT }
$auto = $cfgAuto
if ($null -ne $env:TRACE_PANE_PORT_AUTO -and "$env:TRACE_PANE_PORT_AUTO".Length -gt 0) {
  $auto = @('1', 'true', 'yes', 'on') -contains "$env:TRACE_PANE_PORT_AUTO".Trim().ToLower()
}
$portFile = Join-Path $dir 'run\server.port'

function Test-MonitorHealth([int]$p) {
  if ($p -le 0 -or $p -gt 65535) { return $false }
  # Lightweight .NET WebRequest: ~5ms per probe (no module autoload / proxy lookup), polled every 50ms below.
  try {
    $req = [System.Net.WebRequest]::Create("http://127.0.0.1:$p/api/health")
    $req.Method = 'GET'
    $req.Timeout = 500
    $req.ReadWriteTimeout = 500
    $req.Proxy = $null
    $req.KeepAlive = $false
    $resp = $req.GetResponse()
    try {
      $code = [int]$resp.StatusCode
      $rd = New-Object System.IO.StreamReader($resp.GetResponseStream(), [System.Text.Encoding]::UTF8)
      $txt = $rd.ReadToEnd()
      $rd.Close()
    } finally { $resp.Close() }
    if ($code -ne 200 -or -not $txt) { return $false }
    $j = $txt | ConvertFrom-Json
    return ($j.ok -eq $true -and $j.service -eq 'trace-pane')
  } catch { return $false }
}

function Get-RecordedPort {
  if (-not (Test-Path -LiteralPath $portFile)) { return 0 }
  try {
    $info = Get-Content -LiteralPath $portFile -Raw | ConvertFrom-Json
    if ($info.port) { return [int]$info.port }
  } catch {}
  return 0
}

$existingPort = 0
if (Test-MonitorHealth $port) {
  $existingPort = $port
} elseif ($auto -and -not $envPortSet) {
  $recorded = Get-RecordedPort
  if ($recorded -gt 0 -and (Test-MonitorHealth $recorded)) { $existingPort = $recorded }
}
if ($existingPort -gt 0) {
  Write-Output "MONITOR_ALREADY_RUNNING http://127.0.0.1:$existingPort"
  exit 0
}

$node = $env:NODE_EXE
if (-not $node -or -not (Test-Path -LiteralPath $node)) {
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd) { $node = $cmd.Source }
}
if (-not $node -or -not (Test-Path -LiteralPath $node)) {
  foreach ($cand in @((Join-Path $env:ProgramFiles 'nodejs\node.exe'), (Join-Path $env:LOCALAPPDATA 'Programs\nodejs\node.exe'))) {
    if ($cand -and (Test-Path -LiteralPath $cand)) { $node = $cand; break }
  }
}
if (-not $node -or -not (Test-Path -LiteralPath $node)) { throw 'NODE_NOT_FOUND：未找到 Node.js（需要 18 及以上）。请从 https://nodejs.org/ 安装 LTS 后重试，或设置 NODE_EXE 指向 node.exe 的完整路径。' }
$nodeVer = ''
try { $nodeVer = [string](& $node -p "process.versions.node" 2>$null) } catch { $nodeVer = '' }
$nodeMajor = 0
if ($nodeVer -match '^\s*(\d+)') { $nodeMajor = [int]$Matches[1] }
if ($nodeMajor -lt 18) { throw "NODE_VERSION_TOO_OLD：当前 Node.js 版本过低（$nodeVer），需要 18 及以上。请升级 Node.js 或设置 NODE_EXE。" }
$server = Join-Path $dir 'server.mjs'
if (-not (Test-Path -LiteralPath $server)) { throw "server.mjs not found: $server" }
New-Item -ItemType Directory -Force -Path (Join-Path $dir 'logs'), (Join-Path $dir 'run'), (Join-Path $dir 'state') | Out-Null

$outLog = Join-Path $dir 'logs\server.out.log'
$errLog = Join-Path $dir 'logs\server.err.log'
if ($callerCwd) { $env:TRACE_PANE_CWD = $callerCwd }
$argLine = '"' + $server + '"'
$p = Start-Process -FilePath $node -ArgumentList $argLine -WorkingDirectory $dir -WindowStyle Hidden -RedirectStandardOutput $outLog -RedirectStandardError $errLog -PassThru
Set-Content -LiteralPath (Join-Path $dir 'run\server.pid') -Value $p.Id -Encoding ASCII

for ($i = 0; $i -lt 160; $i++) {
  Start-Sleep -Milliseconds 50
  if ($p.HasExited) { break }
  $candidate = $port
  if (Test-Path -LiteralPath $portFile) {
    try {
      $info = Get-Content -LiteralPath $portFile -Raw | ConvertFrom-Json
      if ($info.pid -eq $p.Id -and $info.port) { $candidate = [int]$info.port }
    } catch {}
  }
  if (Test-MonitorHealth $candidate) {
    Write-Output "MONITOR_STARTED http://127.0.0.1:$candidate pid=$($p.Id)"
    exit 0
  }
}

Write-Warning "monitor failed to start; see $errLog"
if (Test-Path -LiteralPath $errLog) { Get-Content -LiteralPath $errLog -Tail 20 }
exit 1
