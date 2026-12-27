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
#   reference docs) or github.com/mozilla: real addresses for web developers.
# - MOZILLA_OFFICIAL in about:glean, a build flag's name.
# - ManufacturerID=Mozilla.org, the built-in security module's ID, which
#   other software can look for.
# - The text of about:mozilla, "The Book of Mozilla"; the address opens the new tab.
import re
import sys
from pathlib import Path

ROOT = Path(sys.argv[1] if len(sys.argv) > 1 else "D:/nimbus-fx/firefox")

B = "browser/locales/en-US/browser"
T = "toolkit/locales/en-US/toolkit"
D = "devtools/client/locales/en-US"
N = "toolkit/content/neterror/supportpages"
X = "toolkit/components/extensions"

# (file, old, new, count): count is how many times old must appear.
CHANGES = [
    # Developer tools.
    (f"{D}/jsonview.properties", "in the Firefox Profiler", "in the Profiler", 2),
    (f"{D}/netmonitor.properties", "not recognized by Mozilla.", "not recognized by Nimbus.", 1),
    (f"{D}/responsive.properties", "multi-process Firefox", "multi-process Nimbus", 1),
    (f"{D}/application.ftl", "= Firefox DevTools error", "= DevTools error", 1),
    # Add-ons.
    (f"{B}/addonNotifications.ftl", "violates Mozilla’s policies", "violates add-on policies", 1),
    (f"{B}/unifiedExtensions.ftl", "violating Mozilla’s policies", "violating add-on policies", 1),
    (f"{B}/unifiedExtensions.ftl", "violates Mozilla’s policies", "violates add-on policies", 1),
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
    # Blocked-site pages: the link opens Nimbus's help, not support.mozilla.org.
    (f"{B}/safebrowsing/blockedSite.ftl", "Learn more about { -brand-short-name }’s Phishing and Malware Protection at <a data-l10n-name='firefox_support'>support.mozilla.org</a>.", "<a data-l10n-name='firefox_support'>Learn more about { -brand-short-name }’s Phishing and Malware Protection</a>.", 4),
    # Onboarding: Nimbus isn't backed by the Mozilla Foundation.
    (f"{B}/newtab/onboarding.ftl", ", backed by the Mozilla Foundation. With your support, we’re working", ". We’re working", 2),
    # Settings and policies.
    (f"{B}/aiFeatures.ftl", " For your privacy, Mozilla can’t access your widgets.", "", 1),
    (f"{T}/firefoxlabs/features.ftl", " For your privacy, Mozilla can’t access your widgets.", "", 1),
    (f"{B}/preferences/containers.ftl", "Example: blog.mozilla.org", "Example: blog.example.org", 1),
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
    # The page a backup file shows when it's opened: where Nimbus's Settings has it.
    (f"{B}/backupSettings.ftl", "go to Settings > Sync\n", "go to Settings > Search and startup\n", 2),
    (f"{B}/backupSettings.ftl", "Click “Restore your data” and select this file\n", "Beside “Restore a backup”, click “Choose a file” and pick this one\n", 2),
    (f"{B}/backupSettings.ftl", "= Restart { -brand-short-name } when asked\n", "= Click “Restore and restart”\n", 2),
    # Firefox's names for its own features. The ones Nimbus has carry its name;
    # Mozilla's services keep a plain one, so nothing says Nimbus provides them.
    (f"{T}/branding/brandings.ftl", "-monitor-brand-name = Firefox Monitor", "-monitor-brand-name = Monitor", 1),
    (f"{T}/branding/brandings.ftl", "-mozilla-vpn-brand-name = Mozilla VPN", "-mozilla-vpn-brand-name = VPN", 1),
    (f"{T}/branding/brandings.ftl", "-profiler-brand-name = Firefox Profiler", "-profiler-brand-name = Profiler", 1),
    (f"{T}/branding/brandings.ftl", "-relay-brand-name = Firefox Relay", "-relay-brand-name = Relay", 1),
    (f"{T}/branding/brandings.ftl", "-firefox-suggest-brand-name = Firefox Suggest", "-firefox-suggest-brand-name = Suggest", 1),
    (f"{T}/branding/brandings.ftl", "-firefox-home-brand-name = Firefox Home", "-firefox-home-brand-name = Nimbus Home", 1),
    (f"{T}/branding/brandings.ftl", "-firefoxview-brand-name = Firefox View", "-firefoxview-brand-name = Nimbus View", 1),
    (f"{T}/branding/brandings.ftl", "-firefoxlabs-brand-name = Firefox Labs", "-firefoxlabs-brand-name = Nimbus Labs", 1),
    (f"{B}/unifiedExtensions.ftl", ".label = Discover extensions", ".label = Find extensions", 1),
    (f"{B}/unifiedExtensions.ftl", "onboarding2 = A few extensions go a long way", "onboarding2 = No extensions yet", 1),
    (f"{B}/unifiedExtensions.ftl", "onboarding2 = We’ve got recommendations to help you improve focus, privacy, and more.", "onboarding2 = Extensions add features, like a password manager or a reading view.", 1),
    # Help pages Firefox carries for when there's no connection.
    (f"{N}/time-errors.html", "Firefox", "Nimbus", 2),
    (f"{N}/connection-not-secure.html", "description of the error, an option to report the error to Mozilla and a\n", "description of the error and a\n", 1),
    (f"{N}/connection-not-secure.html", "threat, an option to report the error to Mozilla and an\n", "threat and an\n", 1),
    (f"{N}/connection-not-secure.html", "Starting in Firefox version 74, the minimum TLS version", "The minimum TLS version", 1),
    (f"{N}/connection-not-secure.html", "however, Mozilla plans to\n        remove this option and permanently disable TLS 1.0 and 1.1 in a future\n        version of Firefox.", "however, a future\n        version of Nimbus will drop this option, and TLS 1.0 and 1.1 with it.", 1),
    (f"{N}/connection-not-secure.html", "Firefox", "Nimbus", 8),
    # Built-in themes.
    ("toolkit/mozapps/extensions/default-theme/manifest.json", '"author": "Mozilla"', '"author": "Nimbus"', 1),
    ("browser/themes/addons/dark/manifest.json", '"author": "Mozilla"', '"author": "Nimbus"', 1),
    ("browser/themes/addons/light/manifest.json", '"author": "Mozilla"', '"author": "Nimbus"', 1),
    ("browser/themes/addons/alpenglow/manifest.json", '"name": "Firefox Alpenglow"', '"name": "Alpenglow"', 1),
    ("browser/themes/addons/alpenglow/manifest.json", '"author": "Mozilla"', '"author": "Nimbus"', 1),
    # More of the developer tools, and what add-ons are told they can't do.
    (f"{D}/aboutdebugging.ftl", "This version of Firefox cannot debug", "This version of { -brand-shorter-name } cannot debug", 1),
    (f"{D}/aboutdebugging.ftl", "Please update Firefox. <a>", "Please update { -brand-shorter-name }. <a>", 1),
    (f"{D}/perftools.ftl", "Recordings launch profiler.firefox.com in a new tab.", "Recordings open in the Profiler, in a new tab.", 1),
    (f"{D}/perftools.ftl", "Recordings launch <a>profiler.firefox.com</a> in a new tab.", "Recordings open in <a>the Profiler</a>, in a new tab.", 1),
    ("devtools/client/aboutdebugging/src/components/connect/ConnectPage.js", "components to Firefox.", "components to Nimbus.", 1),
    ("devtools/client/performance-new/components/aboutprofiling/AboutProfiling.js", "Restart Firefox with startup profiling enabled", "Restart Nimbus with startup profiling enabled", 1),
    (f"{X}/parent/ext-browsingData.js", "Firefox does not support", "Nimbus does not support", 4),
    (f"{X}/Schemas.sys.mjs", "is unsupported by Firefox`", "is unsupported by Nimbus`", 1),
    (f"{X}/ExtensionPreferencesManager.sys.mjs", "`Firefox does not support", "`Nimbus does not support", 1),
    ("toolkit/components/aboutinference/content/aboutInference.html", "start Firefox with", "start Nimbus with", 1),
    ("toolkit/components/aboutinference/content/aboutInference.js", "you started Firefox with", "you started Nimbus with", 1),
    ("dom/locales/en-US/chrome/dom/dom.properties", "https://support.mozilla.org/kb/fix-video-audio-problems-firefox-windows", "https://primnox.github.io/nimbus/#fix-video-audio-problems", 2),
    # about: pages.
    (f"{T}/about/aboutSupport.ftl", "= Mozilla Location Service Key", "= Location Service Key", 1),
    (f"{T}/about/aboutTelemetry.ftl", ">Firefox Data Documentation<", ">Data Documentation<", 1),
    (f"{T}/about/aboutTelemetry.ftl", ">Firefox Telemetry client documentation<", ">Telemetry client documentation<", 1),
    (f"{T}/about/aboutTelemetry.ftl", "the data Mozilla receives via Telemetry", "the data received via Telemetry", 1),
    (f"{T}/global/processTypes.ftl", "= Privileged Mozilla Content", "= Privileged Content", 1),
    # The uninstaller's last page; its checkbox opens Nimbus's issues page.
    ("browser/locales/en-US/installer/custom.ftl", "= Tell Mozilla why you uninstalled", "= Tell us why you uninstalled", 1),
    # Product names other features use.
    (f"{T}/branding/brandings.ftl", "[sentence] Mozilla account", "[sentence] account", 1),
    (f"{T}/branding/brandings.ftl", "*[title] Mozilla Account", "*[title] Account", 1),
    (f"{T}/branding/brandings.ftl", "= Firefox Enterprise", "= { -brand-short-name } for business", 1),
    (f"{T}/branding/brandings.ftl", "= Mozilla Monitor", "= Monitor", 1),
    (f"{T}/branding/brandings.ftl", "= Mozilla Thunderbird", "= Thunderbird", 1),
]


def main():
    # The files this changes, for tools/update-firefox.sh.
    if sys.argv[1:] == ["--files"]:
        print("\n".join(sorted({rel for rel, *_ in CHANGES})))
        return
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
