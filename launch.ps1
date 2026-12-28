Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$dir = $PSScriptRoot
if (-not $dir) { $dir = Split-Path -Parent $MyInvocation.MyCommand.Path }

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
$envPortSet = [bool]$env:LOCAL_SESSION_MONITOR_PORT
if ($envPortSet) { $port = [int]$env:LOCAL_SESSION_MONITOR_PORT }
$auto = $cfgAuto
if ($null -ne $env:LOCAL_SESSION_MONITOR_PORT_AUTO -and "$env:LOCAL_SESSION_MONITOR_PORT_AUTO".Length -gt 0) {
  $auto = @('1', 'true', 'yes', 'on') -contains "$env:LOCAL_SESSION_MONITOR_PORT_AUTO".Trim().ToLower()
}
$portFile = Join-Path $dir 'run\server.port'

function Test-MonitorHealth([int]$p) {
  if ($p -le 0 -or $p -gt 65535) { return $false }
  try {
    $r = Invoke-RestMethod -Uri "http://127.0.0.1:$p/api/health" -TimeoutSec 1
    return ($r.ok -eq $true -and $r.service -eq 'local-session-monitor')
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
if (-not $node -or -not (Test-Path -LiteralPath $node)) { throw 'node.exe not found: install Node.js or set NODE_EXE' }
$server = Join-Path $dir 'server.mjs'
if (-not (Test-Path -LiteralPath $server)) { throw "server.mjs not found: $server" }
New-Item -ItemType Directory -Force -Path (Join-Path $dir 'logs'), (Join-Path $dir 'run'), (Join-Path $dir 'state') | Out-Null

$outLog = Join-Path $dir 'logs\server.out.log'
$errLog = Join-Path $dir 'logs\server.err.log'
$argLine = '"' + $server + '"'
$p = Start-Process -FilePath $node -ArgumentList $argLine -WorkingDirectory $dir -WindowStyle Hidden -RedirectStandardOutput $outLog -RedirectStandardError $errLog -PassThru
Set-Content -LiteralPath (Join-Path $dir 'run\server.pid') -Value $p.Id -Encoding ASCII

for ($i = 0; $i -lt 40; $i++) {
  Start-Sleep -Milliseconds 200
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
