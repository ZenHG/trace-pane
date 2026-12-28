Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$startup = [Environment]::GetFolderPath('Startup')
$lnkPath = Join-Path $startup 'Local Session Monitor.lnk'
if (Test-Path -LiteralPath $lnkPath) {
  Remove-Item -LiteralPath $lnkPath -Force
  Write-Output "AUTOSTART_REMOVED $lnkPath"
} else {
  Write-Output 'AUTOSTART_NOT_INSTALLED'
}