#!/bin/bash
# Builds the Windows installer on Linux: the same build as tools/release.ps1,
# for a machine without Windows. Firefox's own build fetches the compilers and
# the Windows SDK (Microsoft's license applies to those).
#   tools/build-on-linux.sh <firefox checkout> [output folder]
# The checkout is Firefox at patches/BASE; this applies the patch and copies
# firefox/ over it. Needs about 60 GB of free disk, Rust (rustup), Node, and on
# Debian or Ubuntu:
#   dpkg --add-architecture i386 && apt-get update
#   apt-get install msitools 7zip libc6:i386 libstdc++6:i386 libunwind8:i386
set -euo pipefail
repo=$(cd "$(dirname "$0")/.." && pwd)
src=$(cd "$1" && pwd)
out=${2:-$repo/../release}
version=$(sed -n 's/.*VERSION = "\([0-9.]*\)".*/\1/p' "$repo/firefox/browser/nimbus/content/version.mjs")
grep -q "NimbusVersion  *\"$version\"" "$repo/firefox/browser/branding/nimbus/branding.nsi" || { echo "branding.nsi does not say $version"; exit 1; }

# The patch goes in once; Nimbus's own files every time.
if ! grep -q nimbus.js "$src/browser/base/content/browser-main.js"; then
  [ "$(git -C "$src" rev-parse HEAD)" = "$(cat "$repo/patches/BASE")" ] || { echo "the checkout is not at patches/BASE"; exit 1; }
  git -C "$src" apply --binary "$repo/patches/firefox.patch"
fi
cp -r "$repo/firefox/." "$src/"

# Nimbus's own configuration, for Windows. Kept beside the build, not in it.
export MOZCONFIG="$src/../mozconfig-windows"
printf '. "$topsrcdir/mozconfig"\nac_add_options --target=x86_64-pc-windows-msvc\n' > "$MOZCONFIG"
rustup target add x86_64-pc-windows-msvc
cd "$src"
# Configuring fetches the compilers and the Windows SDK. A download can stall
# without failing, which once held a build up for hours: three tries, each with
# time enough for a slow line.
for try in 1 2 3; do
  timeout -k 30 25m ./mach --no-interactive configure && break
  [ "$try" -lt 3 ] || { echo "the tools could not be fetched"; exit 1; }
  echo "trying again"
done
./mach --no-interactive build
./mach --no-interactive package

obj="$src/../obj"
packed=$(python3 -I "$repo/tools/omni-version.py" "$obj/dist/nimbus/browser/omni.ja")
[ "$packed" = "$version" ] || { echo "the package says $packed inside, not $version"; exit 1; }

# Nimbus Setup around the installer mach made, with the compilers mach fetched.
moz="$HOME/.mozbuild"
msvc=$(ls -d "$moz"/vs/VC/Tools/MSVC/* | sort -V | tail -n 1)
kits="$moz/vs/Windows Kits/10"
sdk=$(ls "$kits/Lib" | sort -V | tail -n 1)
export NIMBUS_PAYLOAD=$(ls -t "$obj"/dist/*.installer.exe 2>/dev/null | head -n 1)
[ -n "$NIMBUS_PAYLOAD" ] || { echo "no installer was made"; exit 1; }
export PATH="$moz/clang/bin:$PATH"
export LIB="$msvc/lib/x64;$kits/Lib/$sdk/um/x64;$kits/Lib/$sdk/ucrt/x64"
export INCLUDE="$msvc/include;$kits/Include/$sdk/ucrt;$kits/Include/$sdk/um;$kits/Include/$sdk/shared;$kits/Include/$sdk/winrt"
# Windows doesn't mind a.h for A.h; this map from Firefox's build makes up for Linux, which does.
overlay="$moz/vs/overlay.yaml"
export CC_x86_64_pc_windows_msvc=clang-cl CXX_x86_64_pc_windows_msvc=clang-cl AR_x86_64_pc_windows_msvc=llvm-lib RC_x86_64_pc_windows_msvc=llvm-rc
export CFLAGS_x86_64_pc_windows_msvc="-Xclang -ivfsoverlay -Xclang $overlay" CXXFLAGS_x86_64_pc_windows_msvc="-Xclang -ivfsoverlay -Xclang $overlay"
export CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER=lld-link CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUSTFLAGS="-Clink-arg=/vfsoverlay:$overlay"
export CARGO_TARGET_DIR="$obj/../setup-target"
(cd "$repo/setup" && cargo build --release --locked --target x86_64-pc-windows-msvc)

mkdir -p "$out"
cp "$CARGO_TARGET_DIR/x86_64-pc-windows-msvc/release/nimbus-setup.exe" "$out/Primnox-Nimbus-Setup-$version.exe"
cd "$out" && ls -l "Primnox-Nimbus-Setup-$version.exe" && sha256sum "Primnox-Nimbus-Setup-$version.exe"
