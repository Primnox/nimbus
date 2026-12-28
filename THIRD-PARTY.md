# Third-party code and assets

Nimbus's own code is under the [Mozilla Public License 2.0](LICENSE). It
includes or builds on the following.

| What | Where | License |
|---|---|---|
| [Firefox](https://github.com/mozilla-firefox/firefox) (Mozilla and contributors) | built from the commit in `patches/BASE`, changed by `patches/firefox.patch` | MPL 2.0, with the third-party licenses listed in `about:license` |
| [Ghostery adblocker](https://github.com/ghostery/adblocker) 2.20.3, with `@ghostery/adblocker-content`, `adblocker-extended-selectors` and `url-parser` (Ghostery GmbH) | bundled in `firefox/browser/nimbus/content/adblocker.bundle.mjs` | MPL 2.0 |
| `@remusao/guess-url-type`, `small` and `smaz` (Rémi Berson) | in the same bundle | MPL 2.0 |
| [tldts-experimental](https://github.com/remusao/tldts) 7.6.10 (Thomas Parisot, Rémi Berson) | in the same bundle | MIT, [licenses/tldts-experimental-MIT.txt](licenses/tldts-experimental-MIT.txt) |
| [parsel](https://github.com/LeaVerou/parsel) (Lea Verou) | in the same bundle, license text beside the code | MIT |
| [autoconsent](https://github.com/duckduckgo/autoconsent) 19.6.0 (DuckDuckGo) | bundled in `firefox/browser/nimbus/content/consent.bundle.js`, with its rules in `consent-rules.json`, by `tools/build-consent.js` | MPL 2.0 |
| [Syne](https://gitlab.com/bonjour-monde/fonderie/syne-typeface) (The Syne Project Authors) | embedded in the wordmark SVGs | SIL OFL 1.1, [licenses/Syne-OFL-1.1.txt](licenses/Syne-OFL-1.1.txt) |
| wry, tao, serde_json, windows-sys, embed-resource and their dependencies | Rust libraries of `setup/`, fetched by cargo (versions in `setup/Cargo.lock`) | MIT or Apache 2.0, as each states |

The ad blocking filter lists (EasyList, EasyPrivacy, uBlock Origin's lists and
others) are not part of this repository: Nimbus downloads them while it runs,
each under its own license. So are the lists of scam and virus sites:
[phishing-filter](https://gitlab.com/malware-filter/phishing-filter) (CC BY-SA
4.0, from PhishTank, OpenPhish and IPThreat) and
[urlhaus-filter](https://gitlab.com/malware-filter/urlhaus-filter) (CC0, from
URLhaus by abuse.ch).

## Names and logo

"Nimbus", "Primnox" and the Nimbus logo are Primnox's. The license covers the
code and doesn't give permission to ship another browser under these names or
with this logo. A fork should use its own: change
`firefox/browser/branding/nimbus/`, `brand/` and the app name in
`firefox/mozconfig`, and point the updater (`NimbusUpdates.sys.mjs`) at your
own releases.

Firefox and Mozilla are trademarks of the Mozilla Foundation. Nimbus isn't
affiliated with or endorsed by Mozilla.
