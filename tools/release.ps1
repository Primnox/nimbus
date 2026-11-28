# Makes a Nimbus release from the full build in D:\nimbus-fx: builds, checks
# that no Firefox or Mozilla name came back, packages Nimbus's installer, wraps
# it in Nimbus Setup (setup/), and leaves Primnox-Nimbus-Setup-<version>.exe
# and a portable zip in D:\nimbus-fx\release with their SHA-256.
# With -Publish it also creates a GitHub release that the Nimbus updater reads
# (repository Primnox/nimbus by default). Publishing makes it public.
#   powershell -File tools\release.ps1 [-Publish] [-Repo Primnox/nimbus] [-Root D:\nimbus-fx]
# -Root is the folder holding the Firefox checkout (firefox) and its build (obj).
param([switch]$Publish, [string]$Repo = 'Primnox/nimbus', [string]$Root = 'D:\nimbus-fx')
$ErrorActionPreference = 'Stop'
$root = $Root
$repo = Split-Path $PSScriptRoot -Parent
$machScript = "$repo\mach.ps1"
$mach = { param($cmd) & $machScript $cmd -Source "$root\firefox" }
$version = ([regex]::Match((Get-Content "$root\firefox\browser\nimbus\content\version.mjs" -Raw), 'VERSION = "([0-9.]+)"')).Groups[1].Value
if (-not $version) { throw 'version not found in version.mjs' }
$nsi = Get-Content "$root\firefox\browser\branding\nimbus\branding.nsi" -Raw
if ($nsi -notmatch "NimbusVersion\s+`"$([regex]::Escape($version))`"") { throw "branding.nsi does not say $version; update NimbusVersion there too" }

# mach package packs whatever the last build left in obj, so build first: 1.0.11
# first went out with the previous version.mjs inside.
& $mach './mach build'
if ($LASTEXITCODE -ne 0) { throw 'mach build failed' }
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { $node = "$env:USERPROFILE\.tools\node20\node.exe" }
& $node "$repo\tools\check-names.js" "$root\obj\dist\bin"
if ($LASTEXITCODE -ne 0) { throw 'a Firefox or Mozilla name came back; see above' }
& $mach './mach package'
if ($LASTEXITCODE -ne 0) { throw 'mach package failed' }

# The packaged code must say the version being released.
Add-Type -AssemblyName System.IO.Compression.FileSystem
$omni = [System.IO.Compression.ZipFile]::OpenRead("$root\obj\dist\nimbus\browser\omni.ja")
try {
  $entry = $omni.GetEntry('chrome/browser/content/browser/nimbus/version.mjs')
  if (-not $entry) { throw 'version.mjs is missing from the packaged omni.ja' }
  $reader = New-Object System.IO.StreamReader($entry.Open())
  $packed = ([regex]::Match($reader.ReadToEnd(), 'VERSION = "([0-9.]+)"')).Groups[1].Value
  $reader.Close()
} finally {
  $omni.Dispose()
}
if ($packed -ne $version) { throw "the package says $packed inside, not $version" }
"packaged code says $packed"

$installer = Get-ChildItem "$root\obj\dist" -Filter '*.installer.exe' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $installer) { throw 'no installer was made' }
& "$repo\tools\build-setup.ps1" -Payload $installer.FullName -OutDir "$root\release"
if ($LASTEXITCODE) { throw 'Nimbus Setup did not build' }
$name = "Primnox-Nimbus-Setup-$version.exe"
$out = Join-Path "$root\release" $name
Copy-Item $out (Join-Path "$root\release" 'Primnox-Nimbus-Setup.exe') -Force
$zip = Get-ChildItem "$root\obj\dist" -Filter '*.win64.zip' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if ($zip) {
  Copy-Item $zip.FullName (Join-Path "$root\release" "Primnox-Nimbus-$version-portable.zip") -Force
}
$hash = (Get-FileHash $out -Algorithm SHA256).Hash.ToLower()
"$name  $([math]::Round((Get-Item $out).Length / 1MB, 1)) MB"
"sha256: $hash"

if ($Publish) {
  if (-not (Get-Command gh -ErrorAction SilentlyContinue)) { throw 'the GitHub CLI (gh) is needed to publish' }
  $notes = "Primnox's Nimbus $version.`n`nsha256: $hash"
  gh release create "v$version" $out --repo $Repo --title "Nimbus $version" --notes $notes
  if ($LASTEXITCODE -ne 0) { throw 'gh release create failed' }
  "published v$version to $Repo"
}
