# Rewrites the English text in Firefox's own files that names Firefox or
# Mozilla where a Nimbus user would read it: Firefox meaning this browser
# becomes Nimbus, and lines that say something untrue of Nimbus (that it is
# backed by Mozilla, that Mozilla built an extension, Mozilla's policies)
# get plain wording. Each change is an exact old -> new text, so on a new
# Firefox base a line that moved or changed stops the script instead of
# being skipped. tools/check-names.js then shows anything left.
#   python -I tools/rebrand-strings.py D:/nimbus-fx/firefox
#
# Left as they are, on purpose (tools/names-baseline.txt):
# - "Firefox" as a browser to import from, and Firefox for Android in remote
#   debugging: other products, named like Chrome or Edge are.
# - Developer console messages linking to developer.mozilla.org (MDN, the web's
#   reference docs), support.mozilla.org or github.com/mozilla, and the
#   profiler at profiler.firefox.com: real addresses for web developers.
# - MOZILLA_OFFICIAL in about:glean, a build flag's name.
# - ManufacturerID=Mozilla.org, the built-in security module's ID, which
#   other software can look for.
# - about:mozilla, "The Book of Mozilla", an Easter egg reached only by typing it.
import re
import sys
from pathlib import Path

ROOT = Path(sys.argv[1] if len(sys.argv) > 1 else "D:/nimbus-fx/firefox")

B = "browser/locales/en-US/browser"
T = "toolkit/locales/en-US/toolkit"
D = "devtools/client/locales/en-US"

# (file, old, new, count): count is how many times old must appear.
CHANGES = [
    # Network error pages: "Firefox can't establish a connection..."
    ("browser/locales/en-US/chrome/overrides/appstrings.properties", "Firefox", "Nimbus", 12),
    ("dom/locales/en-US/chrome/appstrings.properties", "Firefox", "Nimbus", None),
    # Developer tools.
    (f"{D}/jsonview.properties", "in the Firefox Profiler", "in the Profiler", 2),
    (f"{D}/memory.properties", "=Firefox Snapshots", "=Memory Snapshots", 1),
    (f"{D}/netmonitor.properties", "not recognized by Mozilla.", "not recognized by Nimbus.", 1),
    (f"{D}/responsive.properties", "multi-process Firefox", "multi-process Nimbus", 1),
    (f"{D}/application.ftl", "= Firefox DevTools error", "= DevTools error", 1),
    # Add-ons.
    (f"{B}/addonNotifications.ftl", "violates Mozilla’s policies", "violates add-on policies", 1),
    (f"{B}/unifiedExtensions.ftl", "violating Mozilla’s policies", "violating add-on policies", 1),
    (f"{B}/unifiedExtensions.ftl", "violates Mozilla’s policies", "violates add-on policies", 1),
    (f"{B}/unifiedExtensions.ftl", "a reading view. { -brand-short-name } runs extensions made for Firefox.", "a reading view.", 1),
    (f"{B}/appExtensionFields.ftl", "=Firefox Alpenglow", "=Alpenglow", 1),
    (f"{T}/about/aboutAddons.ftl", "Official extension built by Mozilla. Meets", "Official extension. Meets", 1),
    (f"{T}/about/aboutAddons.ftl", "Firefox only recommends extensions that meet standards for security and performance", "Recommended extensions meet standards for security and performance", 1),
    (f"{T}/about/aboutAddons.ftl", "Search addons.mozilla.org", "Search add-ons", 4),
    (f"{T}/about/aboutAddons.ftl", "violating Mozilla’s policies", "violating add-on policies", 2),
    (f"{T}/about/aboutAddons.ftl", 'a selection Firefox <a data-l10n-name="learn-more-trigger">recommends</a> for', 'a <a data-l10n-name="learn-more-trigger">recommended</a> selection for', 1),
    (f"{T}/about/aboutAddons.ftl", "automatically installed by Mozilla to comply", "installed automatically to comply", 1),
    (f"{T}/about/aboutAddons.ftl", "Build your own theme with Firefox Color.", "Build your own theme.", 1),
    # Site identity and certificate errors: Nimbus isn't backed by Mozilla.
    (f"{B}/browser.ftl", "not recognized by Mozilla.", "not recognized by { -brand-short-name }.", 1),
    (f"{B}/browser.ftl", "= Mozilla does not recognize this certificate issuer.", "= { -brand-short-name } does not recognize this certificate issuer.", 1),
    (f"{T}/neterror/certError.ftl", "is backed by the non-profit Mozilla, which administers a completely open certificate authority (CA) store.", "uses a completely open certificate authority (CA) store, run by a non-profit.", 1),
    (f"{T}/neterror/certError.ftl", "uses the Mozilla CA store to verify", "uses its own CA store to verify", 1),
    (f"{T}/neterror/certError.ftl", "not in the Mozilla CA store", "not in that store", 1),
    ("security/manager/locales/en-US/chrome/pipnss/pipnss.properties", "is backed by the non-profit Mozilla, which administers a completely open certificate authority (CA) store.", "uses a completely open certificate authority (CA) store, run by a non-profit.", 1),
    ("security/manager/locales/en-US/chrome/pipnss/pipnss.properties", "uses the Mozilla CA store to verify", "uses its own CA store to verify", 1),
    ("security/manager/locales/en-US/chrome/pipnss/pipnss.properties", "not in the Mozilla CA store", "not in that store", 1),
    # Blocked-site pages: the link opens Nimbus's help, not support.mozilla.org.
    (f"{B}/safebrowsing/blockedSite.ftl", "Learn more about { -brand-short-name }’s Phishing and Malware Protection at <a data-l10n-name='firefox_support'>support.mozilla.org</a>.", "<a data-l10n-name='firefox_support'>Learn more about { -brand-short-name }’s Phishing and Malware Protection</a>.", 4),
    # Onboarding: Nimbus isn't backed by the Mozilla Foundation.
    (f"{B}/newtab/onboarding.ftl", ", backed by the Mozilla Foundation. With your support, we’re working", ". We’re working", 2),
    # Settings and policies.
    (f"{B}/preferences/preferences.ftl", "Retrieve suggestions from Mozilla as you type", "Retrieve online suggestions as you type", 1),
    (f"{B}/preferences/connection.ftl", "Example: .mozilla.org,", "Example: .example.org,", 1),
    (f"{B}/policies/policies-descriptions.ftl", "Disable the Firefox Screenshots feature.", "Disable the Screenshots feature.", 1),
    (f"{B}/policies/policies-descriptions.ftl", "(about:support) and on support.mozilla.org, as well", "(about:support), as well", 1),
    (f"{B}/search.ftl", "e.g., Mozilla Developer Network", "e.g., MDN Web Docs", 1),
    (f"{B}/search.ftl", "e.g., https://developer.mozilla.com/search?q=%s", "e.g., https://example.com/search?q=%s", 1),
    # Firefox's default bookmarks (Nimbus ships none, but the names stay neutral).
    (f"{B}/profile/default-bookmarks.ftl", "= Mozilla Bug Tracker", "= Bug Tracker", 1),
    (f"{B}/profile/default-bookmarks.ftl", "= Customize Firefox", "= Customize { -brand-short-name }", 1),
    (f"{B}/profile/default-bookmarks.ftl", "= Mozilla Firefox", "= { -brand-product-name }", 1),
    (f"{B}/profile/default-bookmarks.ftl", "= Mozilla Developer Network", "= MDN Web Docs", 1),
    (f"{B}/profile/default-bookmarks.ftl", "= Firefox Nightly blog", "= Nightly blog", 1),
    (f"{B}/profile/default-bookmarks.ftl", "= Firefox Nightly Resources", "= Nightly Resources", 1),
    (f"{B}/profile/default-bookmarks.ftl", "= Planet Mozilla", "= Planet", 1),
    # about: pages.
    (f"{T}/about/aboutSupport.ftl", "= Mozilla Location Service Key", "= Location Service Key", 1),
    (f"{T}/about/aboutTelemetry.ftl", ">Firefox Data Documentation<", ">Data Documentation<", 1),
    (f"{T}/about/aboutTelemetry.ftl", ">Firefox Telemetry client documentation<", ">Telemetry client documentation<", 1),
    (f"{T}/about/aboutTelemetry.ftl", "the data Mozilla receives via Telemetry", "the data received via Telemetry", 1),
    (f"{T}/global/processTypes.ftl", "= Privileged Mozilla Content", "= Privileged Content", 1),
    # The uninstaller's last page; its checkbox opens Nimbus's issues page.
    ("browser/locales/en-US/installer/custom.ftl", "= Tell Mozilla why you uninstalled", "= Tell us why you uninstalled", 1),
    # Product names other features use.
    (f"{T}/branding/brandings.ftl", "= Fakespot by Mozilla", "= Fakespot", 1),
    (f"{T}/branding/brandings.ftl", "= Firefox Enterprise", "= { -brand-short-name } for business", 1),
    (f"{T}/branding/brandings.ftl", "= Mozilla Monitor", "= Monitor", 1),
    (f"{T}/branding/brandings.ftl", "= Firefox Screenshots", "= Screenshots", 1),
    (f"{T}/branding/brandings.ftl", "= Firefox Send", "= Send", 1),
    (f"{T}/branding/brandings.ftl", "= Mozilla Thunderbird", "= Thunderbird", 1),
]


def main():
    problems = []
    done = 0
    for rel, old, new, count in CHANGES:
        path = ROOT / rel
        if not path.exists():
            problems.append(f"{rel}: file not found")
            continue
        text = path.read_text(encoding="utf-8")
        found = text.count(old)
        if found == 0 and text.count(new) and count is not None:
            continue  # already done
        if count is not None and found != count:
            problems.append(f"{rel}: expected {count} of {old!r}, found {found}")
            continue
        path.write_text(text.replace(old, new), encoding="utf-8", newline="")
        done += found
    for p in problems:
        print("PROBLEM", p)
    print(f"{done} replacements, {len(problems)} problems")
    sys.exit(1 if problems else 0)


main()
