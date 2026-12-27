#!/bin/bash
# Moves Nimbus to the newest Firefox: fetches it, puts Nimbus's changes on top
# and writes patches/BASE and patches/firefox.patch for it. Nothing is built
# or released; tools/release.ps1 or tools/build-on-linux.sh does that next.
#   tools/update-firefox.sh <firefox checkout> [folder for the new source]
# It follows stable Firefox as soon as that has caught up with the version
# Nimbus is on, since going back to an older one would leave people's profiles
# behind: release if it can, else beta, else main. FIREFOX_BRANCH overrides it.
# The checkout is only read; the new source is a worktree of it (about 6 GB).
# Exits with 3 when Nimbus already has the newest, and 2 when a change needs a
# person, after listing the files.
set -euo pipefail
repo=$(cd "$(dirname "$0")/.." && pwd)
src=$(cd "$1" && pwd)
new=${2:-$src/../firefox-next}
[[ $new = /* ]] || new=$PWD/$new
base=$(cat "$repo/patches/BASE")
version() { git -C "$src" show "$1:browser/config/version.txt"; }
git -C "$src" cat-file -e "$base^{commit}" 2>/dev/null || git -C "$src" fetch -q --depth 1 origin "$base"
now=$(version "$base")

branch=${FIREFOX_BRANCH:-}
if [ -z "$branch" ]; then
  branch=$(curl -fsSL --retry 3 https://product-details.mozilla.org/1.0/firefox_versions.json | python3 -I -c '
import json, sys
v = json.load(sys.stdin); now = int(sys.argv[1].split(".")[0])
major = lambda name: int(v[name].split(".")[0])
print("release" if major("LATEST_FIREFOX_VERSION") >= now else "beta" if major("LATEST_FIREFOX_DEVEL_VERSION") >= now else "main")' "$now")
fi
git -C "$src" fetch -q --depth 1 origin "$branch"
next=$(git -C "$src" rev-parse FETCH_HEAD)
to=$(version "$next")
echo "Nimbus is on Firefox $now; $branch has $to (${next:0:12})"
# main keeps one version for a month, and changes every few hours.
if [ "$next" = "$base" ] || { [ "$branch" != main ] && [ "$to" = "$now" ]; }; then
  echo "already the newest"
  exit 3
fi
[ ! -e "$new" ] || { echo "$new is in the way; remove it with: git -C $src worktree remove --force $new"; exit 1; }
git -C "$src" worktree add -q --detach "$new" "$next"
new=$(cd "$new" && pwd)

# English texts change often around the few words Nimbus replaces, so those
# files aren't patched: rebrand-strings.py makes the changes again.
texts=$(python3 -I "$repo/tools/rebrand-strings.py" --files)
skip=(); while read -r f; do skip+=("--exclude=$f"); done <<<"$texts"
git -C "$new" apply --3way --binary "${skip[@]}" "$repo/patches/firefox.patch" 2>"$new/../apply.log" || true
left=$(git -C "$new" diff --name-only --diff-filter=U)
failed=$(sed -n 's/^error: \(patch failed: \)\{0,1\}\([^:]*\):.*/\2/p' "$new/../apply.log" | sort -u)
# A text Firefox has rewritten is no reason to stop: tools/check-names.js finds
# any that says Firefox where it shouldn't.
python3 -I "$repo/tools/rebrand-strings.py" "$new" || echo "(texts to look at, above)"

# Modules of Firefox that Nimbus uses by their place in the source.
gone=$(grep -rhoE 'moz-src:///[A-Za-z0-9_./-]+\.m?js' "$repo/firefox/browser/nimbus" | sort -u | while read -r m; do [ -e "$new/${m#moz-src:///}" ] || echo "$m"; done)

if [ -n "$left" ] || [ -n "$failed" ] || [ -n "$gone" ]; then
  echo "This needs a person. The new source is in $new."
  [ -z "$left" ] || printf 'Changed on both sides (look for <<<<<<<):\n%s\n' "$left"
  [ -z "$failed" ] || printf 'Did not apply:\n%s\n' "$failed"
  [ -z "$gone" ] || printf 'Modules Nimbus uses that are gone:\n%s\n' "$gone"
  exit 2
fi

# The new drawings of the fox, in Nimbus's firefox/ folder.
python3 -I "$repo/tools/rebrand-art.py" "$new"
git -C "$new" add -A
git -C "$new" diff --cached --binary HEAD > "$repo/patches/firefox.patch"
echo "$next" > "$repo/patches/BASE"
echo "Nimbus's changes are on Firefox $to, in $new."
