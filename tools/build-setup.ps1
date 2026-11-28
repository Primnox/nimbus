# Builds Nimbus Setup (setup/), the painted installer window, around the
# installer `mach package` made, and puts it in D:\nimbus-fx\release as
# Primnox-Nimbus-Setup-<version>.exe. It uses Rust from rustup and the
# compilers and Windows SDK that mach bootstrap put in D:\mozbuild\vs.
#   powershell -File tools\build-setup.ps1 [-Payload <installer.exe>] [-OutDir <folder>] [-Dev]
# -Dev builds the window with no installer inside, to try the page out.
param([string]$Payload, [switch]$Dev, [string]$OutDir = 'D:\nimbus-fx\release')
$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot -Parent
$vs = 'D:\mozbuild\vs'
$msvc = (Get-ChildItem "$vs\VC\Tools\MSVC" | Sort-Object Name | Select-Object -Last 1).FullName
$sdk = (Get-ChildItem "$vs\Windows Kits\10\Lib" | Sort-Object Name | Select-Object -Last 1).Name
$kits = "$vs\Windows Kits\10"

$env:PATH = "$msvc\bin\Hostx64\x64;$kits\bin\$sdk\x64;$env:USERPROFILE\.cargo\bin;$env:PATH"
$env:LIB = "$msvc\lib\x64;$kits\Lib\$sdk\um\x64;$kits\Lib\$sdk\ucrt\x64"
$env:INCLUDE = "$msvc\include;$kits\Include\$sdk\ucrt;$kits\Include\$sdk\um;$kits\Include\$sdk\shared"

if ($Dev) {
  Remove-Item Env:NIMBUS_PAYLOAD -ErrorAction SilentlyContinue
} else {
  if (-not $Payload) {
    $Payload = (Get-ChildItem 'D:\nimbus-fx\obj\dist' -Filter '*.installer.exe' | Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
  }
  if (-not $Payload -or -not (Test-Path $Payload)) { throw 'no installer to put inside; run mach package first, or pass -Payload' }
  $env:NIMBUS_PAYLOAD = (Resolve-Path $Payload).Path
}

Push-Location "$repo\setup"
try {
  # cargo reports progress on stderr, which Windows PowerShell would take for errors.
  $ErrorActionPreference = 'Continue'
  cmd /c "cargo build --release 2>&1"
  $code = $LASTEXITCODE
  $ErrorActionPreference = 'Stop'
  if ($code -ne 0) { throw 'cargo build failed' }
} finally {
  Pop-Location
}
$built = "$repo\setup\target\release\nimbus-setup.exe"
if ($Dev) { "built (no installer inside): $built"; return }

$version = ([regex]::Match((Get-Content "$repo\firefox\browser\nimbus\content\version.mjs" -Raw), 'VERSION = "([0-9.]+)"')).Groups[1].Value
New-Item -ItemType Directory -Force $OutDir | Out-Null
$out = Join-Path $OutDir "Primnox-Nimbus-Setup-$version.exe"
Copy-Item $built $out -Force
"$out  $([math]::Round((Get-Item $out).Length / 1MB, 1)) MB"
"sha256: $((Get-FileHash $out -Algorithm SHA256).Hash.ToLower())"
