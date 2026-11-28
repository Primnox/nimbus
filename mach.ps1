# Runs a command inside MozillaBuild's shell, from the Firefox source root.
# Usage: powershell -File mach.ps1 "./mach build" [-Source D:\nimbus-fx\firefox]
#   [-MozillaBuild C:\mozilla-build] [-State D:\mozbuild]
# The defaults are the developer machine's; the GitHub Actions build passes its own.
param(
  [Parameter(Mandatory = $true, Position = 0)][string]$Command,
  [string]$Source = 'D:\nimbus-fx\firefox',
  [string]$MozillaBuild = 'C:\mozilla-build',
  [string]$State = 'D:\mozbuild'
)

$env:MOZILLABUILD = $MozillaBuild.TrimEnd('\') + '\'
$env:MOZBUILD_STATE_PATH = $State
$env:MSYSTEM = 'MSYS'
$env:MSYS2_PATH_TYPE = 'inherit'
$env:CHERE_INVOKING = '1'
$env:PYTHONUNBUFFERED = '1'
$env:MACH_HIDE_DEV_DRIVE_SUGGESTION = '1'
$env:MACH_USE_SYSTEM_PYTHON = ''
# Same as start-shell.bat: use Windows' OpenSSH, which also stops the profile from starting
# ssh-agent and prompting for a key passphrase.
$env:EXTERNAL_TO_MOZILLABUILD_SSH_DIR = 'C:\WINDOWS\System32\OpenSSH\'
$full = (Resolve-Path $Source).Path
# C:\a\b is /c/a/b in MozillaBuild's shell.
$unix = '/' + $full.Substring(0, 1).ToLower() + ($full.Substring(2) -replace '\\', '/')
# Back where it started afterwards, so a caller can run it again.
Push-Location $full
& (Join-Path $MozillaBuild 'msys2\usr\bin\bash.exe') --login -c "cd '$unix' && $Command"
$code = $LASTEXITCODE
Pop-Location
exit $code
