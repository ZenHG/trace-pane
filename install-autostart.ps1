Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$dir = $PSScriptRoot
if (-not $dir) { $dir = Split-Path -Parent $MyInvocation.MyCommand.Path }
$launch = Join-Path $dir 'launch.ps1'
if (-not (Test-Path -LiteralPath $launch)) { throw "launch.ps1 not found: $launch" }

$startup = [Environment]::GetFolderPath('Startup')
if (-not $startup -or -not (Test-Path -LiteralPath $startup)) { throw 'Windows Startup folder not found' }
$lnkPath = Join-Path $startup 'Local Session Monitor.lnk'

$ws = New-Object -ComObject WScript.Shell
$sc = $ws.CreateShortcut($lnkPath)
$sc.TargetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$sc.Arguments = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$launch`""
$sc.WorkingDirectory = $dir
$sc.WindowStyle = 7
$sc.Description = 'Start Local Session Monitor local dashboard at logon'
$sc.Save()

& $launch
Write-Output "AUTOSTART_INSTALLED $lnkPath"