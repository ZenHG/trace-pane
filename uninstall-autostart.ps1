Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$dir = $PSScriptRoot
if (-not $dir) { $dir = Split-Path -Parent $MyInvocation.MyCommand.Path }
$startup = [Environment]::GetFolderPath('Startup')
$lnkPath = Join-Path $startup 'Trace Pane.lnk'
if (Test-Path -LiteralPath $lnkPath) {
  $ws = New-Object -ComObject WScript.Shell
  $sc = $ws.CreateShortcut($lnkPath)
  $expected = Join-Path $dir 'launch.ps1'
  $scArgs = [string]$sc.Arguments
  if ($scArgs.IndexOf($expected, [System.StringComparison]::OrdinalIgnoreCase) -lt 0) {
    Write-Output "AUTOSTART_POINTS_ELSEWHERE (kept $lnkPath; it does not target this folder)"
    exit 0
  }
  Remove-Item -LiteralPath $lnkPath -Force
  Write-Output "AUTOSTART_REMOVED $lnkPath"
} else {
  Write-Output 'AUTOSTART_NOT_INSTALLED'
}