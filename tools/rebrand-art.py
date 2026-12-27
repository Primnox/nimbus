"""Puts Nimbus's logo in place of Firefox's fox and of the Firefox and Mozilla
logos, in every drawing the source has of them. The new files go in this
repository's firefox/ folder, which the build copies over the Firefox checkout.
tools/update-firefox.sh runs this for a new Firefox, so a new fox gets caught.

    python -I tools/rebrand-art.py <firefox checkout>

Each logo keeps the size of the drawing it replaces. Kept as they are:
Firefox's logo in the developer tools' lists of which browsers can do what,
next to Chrome's and Safari's, because it stands for Firefox there.
"""

import re
import struct
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
OURS = REPO / "firefox"
SRC = Path(sys.argv[1])
BRAND = OURS / "browser/branding/nimbus"

# In a file's name: the fox by its names, or Firefox or Mozilla.
NAME = re.compile(r"(^|[-_.])(fox|foxy|kit|mascot|firefox|mozilla)([-_.@]|$)|firefox-|^share-firefox", re.I)
KINDS = {".svg", ".png", ".webp", ".avif", ".gif", ".ico"}
WHERE = ("browser", "toolkit", "devtools/client", "devtools/shared", "dom", "layout/style/res")
SKIP = re.compile(r"(^|/)(tests?|docs|test|mochitest|browser-test|stories|branding|flatpak|android|macos|linux)(/|$)")
KEEP = {
    "devtools/client/themes/images/browsers/firefox.svg",
    # Plain icons that show no fox: a tab with a spark.
    "browser/themes/shared/icons/firefox-view.svg",
}
# Drawings with a fox or one of those logos in them that their names don't give
# away, found by looking at every picture in a build (Firefox 164). A new
# Firefox may bring others: tools/list-art.py lays them all out on a page.
HIDDEN = """
browser/base/content/logos/lockwise.svg
browser/base/content/logos/monitor.svg
browser/base/content/logos/relay.svg
browser/base/content/logos/send.svg
browser/base/content/logos/vpn-promo-logo.svg
browser/components/aboutwelcome/assets/mobile-download-qr-existing-user.svg
browser/components/aboutwelcome/assets/mr-rtamo-background-image.svg
browser/components/aboutwelcome/assets/person-typing.svg
browser/components/aboutwelcome/assets/splash-logo.svg
browser/components/aiwindow/ui/content/assets/agent-watch-empty.svg
browser/components/aiwindow/ui/content/assets/set-default-onboarding.svg
browser/components/aiwindow/ui/content/assets/smart-window-promo-default.svg
browser/components/asrouter/content/assets/desktop-to-mobile-banner.svg
browser/components/asrouter/content/assets/desktop-to-mobile-eu-QR.svg
browser/components/asrouter/content/assets/desktop-to-mobile-non-eu-QR.svg
browser/components/asrouter/content/assets/hero-relay-email-masks.svg
browser/components/asrouter/content/assets/hnt-center-animated-no-loop.svg
browser/components/asrouter/content/assets/windows-guidance-static.svg
browser/components/asrouter/content/assets/windows-guidance.gif
browser/components/genai/assets/onboarding-link-preview-image-longpress.svg
browser/components/ipprotection/assets/vpn-settings-get-started.svg
browser/components/privatebrowsing/content/assets/focus-logo.svg
browser/components/privatebrowsing/content/assets/moz-vpn.svg
browser/components/privatebrowsing/content/assets/relay-promo.svg
browser/components/privatebrowsing/content/assets/vpn-logo.svg
browser/components/shell/icons/minimal-dark.ico
browser/components/shell/icons/minimal-light.ico
browser/components/shell/icons/momo.ico
browser/components/shell/icons/pixelated.ico
browser/components/shell/icons/pride.ico
browser/components/shell/icons/retro2004.ico
browser/components/shell/icons/retro2017.ico
browser/extensions/newtab/data/content/assets/download-qr-code-var-a.png
browser/extensions/newtab/data/content/assets/download-qr-code-var-b.png
browser/extensions/newtab/data/content/assets/download-qr-code-var-c.png
browser/extensions/newtab/data/content/assets/highlights/omc-newtab-follow.svg
browser/extensions/newtab/data/content/assets/highlights/omc-newtab-wallpapers.svg
browser/extensions/newtab/data/content/assets/highlights/widget-non-worldcup.png
browser/extensions/newtab/data/content/assets/widgets-cta.svg
browser/themes/shared/addons/extensions-panel-empty-onboarding.svg
browser/themes/shared/addons/extensions-panel-empty.svg
browser/themes/shared/fxa/send.svg
browser/themes/shared/identity-block/trustpanel-graphic-disabled.svg
browser/themes/shared/identity-block/trustpanel-graphic-enabled.svg
browser/themes/shared/identity-block/trustpanel-graphic-warning.svg
browser/themes/shared/illustrations/tab-groups.svg
browser/themes/shared/preferences/thunderbird-color-16.svg
devtools/client/themes/images/aboutdebugging-fenix-nightly.svg
devtools/client/themes/images/aboutdebugging-fenix.svg
toolkit/themes/shared/extensions/line.svg
toolkit/themes/shared/illustrations/no-connection.svg
toolkit/themes/shared/illustrations/security-error.svg
""".split()
# Drawings that get another one of Nimbus's than the logo.
OTHERS = {
    "browser/themes/shared/privatebrowsing/pbm-logo.svg": "private.svg",
    "browser/themes/shared/privatebrowsing/favicon.svg": "private.svg",
}
# Written into each logo, to know these files again.
MARK = "Nimbus illustration: the logo, in place of a Firefox drawing."


def logo(old):
    """The logo as an SVG the size of the old one."""
    text = (OURS / "browser/nimbus/art/nimbus.svg").read_text(encoding="utf-8")
    root = re.search(r"<svg\b[^>]*>", old)
    size = ""
    if root:
        found = {k: v for k, v in re.findall(r"\b(width|height)=[\"']([\d.]+)(?:px)?[\"']", root[0])}
        box = re.search(r"viewBox=[\"']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)", root[0])
        if len(found) < 2 and box:
            found = {"width": box[1], "height": box[2]}
        if len(found) == 2:
            size = f' width="{found["width"]}" height="{found["height"]}"'
    return f"<!-- {MARK} -->\n" + text.replace("<svg ", f"<svg{size} ", 1)


def drawings():
    for top in WHERE:
        for path in (SRC / top).rglob("*"):
            rel = path.relative_to(SRC).as_posix()
            if path.suffix.lower() in KINDS and NAME.search(path.name) and not SKIP.search(rel) and rel not in KEEP and path.is_file():
                yield rel, path
    for rel in [*HIDDEN, *OTHERS]:
        if (SRC / rel).is_file():
            yield rel, SRC / rel


def main():
    # The browser tells pictures apart by what's in them, so a PNG does for
    # WebP and AVIF, whatever the name says.
    png = (BRAND / "default256.png").read_bytes()
    gif = (OURS / "browser/nimbus/art/nimbus.gif").read_bytes()
    ico = (BRAND / "firefox.ico").read_bytes()
    assert png[:8] == b"\x89PNG\r\n\x1a\n" and struct.unpack("<HH", ico[:4]) == (0, 1)
    wanted = set()
    for rel, path in drawings():
        # What an earlier copy of firefox/ put there counts the same.
        wanted.add(rel)
        out = OURS / rel
        kind = path.suffix.lower()
        if rel in OTHERS:
            data = (OURS / "browser/nimbus/art" / OTHERS[rel]).read_bytes()
        elif kind == ".svg":
            old = path.read_text(encoding="utf-8", errors="replace")
            data = old if MARK in old else logo(old)
            data = data.encode("utf-8")
        else:
            data = {".ico": ico, ".gif": gif}.get(kind, png)
        out.parent.mkdir(parents=True, exist_ok=True)
        if not out.exists() or out.read_bytes() != data:
            out.write_bytes(data)
    # Drawings Firefox no longer has.
    gone = 0
    for path in OURS.rglob("*"):
        rel = path.relative_to(OURS).as_posix()
        if path.is_file() and path.suffix.lower() in KINDS and not rel.startswith(("browser/nimbus/", "browser/branding/")) and rel not in wanted:
            path.unlink()
            gone += 1
    print(f"{len(wanted)} drawings are Nimbus's logo now; {gone} that Firefox no longer has are gone")


main()
