Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$dir = $PSScriptRoot
if (-not $dir) { $dir = Split-Path -Parent $MyInvocation.MyCommand.Path }

# Doubao desktop shells do not inherit the user PATH; merge registry PATH for this process and its children.
$env:PATH = ((@([Environment]::GetEnvironmentVariable('Path','Machine'),[Environment]::GetEnvironmentVariable('Path','User')) | Where-Object { $_ }) -join ';') + ';' + $env:PATH

$cfgPath = Join-Path $dir 'config.json'
$port = 47831
if (Test-Path -LiteralPath $cfgPath) {
  try {
    $cfg = Get-Content -LiteralPath $cfgPath -Raw | ConvertFrom-Json
    if ($cfg.port) { $port = [int]$cfg.port }
  } catch {}
}
if ($env:LOCAL_SESSION_MONITOR_PORT) { $port = [int]$env:LOCAL_SESSION_MONITOR_PORT }
$url = "http://127.0.0.1:$port"

function Test-MonitorHealth {
  try {
    $r = Invoke-RestMethod -Uri "$url/api/health" -TimeoutSec 1
    return ($r.ok -eq $true)
  } catch { return $false }
}

if (Test-MonitorHealth) {
  Write-Output "MONITOR_ALREADY_RUNNING $url"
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
  if (Test-MonitorHealth) {
    Write-Output "MONITOR_STARTED $url pid=$($p.Id)"
    exit 0
  }
  if ($p.HasExited) { break }
}

Write-Warning "monitor failed to start; see $errLog"
if (Test-Path -LiteralPath $errLog) { Get-Content -LiteralPath $errLog -Tail 20 }
exit 1
