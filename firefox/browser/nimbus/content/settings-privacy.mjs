/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The Privacy and safety panes of Settings: privacy and security, site
// permissions, and passwords and autofill. The prefs and the side effects are
// the ones Firefox's own settings page uses; its lists open as its own
// dialogs over this tab.

import { h, button, card, lead, switchRow, choiceRow, segmentRow, actionRow, dialogButton, dialogControl, openDialog, glyph, watch, whenForgotten, chromeWin } from "chrome://browser/content/nimbus/settings-ui.mjs";

const { NimbusAdblock } = ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusAdblock.sys.mjs");
const { AppConstants } = ChromeUtils.importESModule("resource://gre/modules/AppConstants.sys.mjs");
const googleKey = !/^no-/.test(AppConstants.MOZ_GOOGLE_SAFEBROWSING_API_KEY);

const d = document;
const DIALOGS = "chrome://browser/content/preferences/dialogs/";
const PERMISSIONS = `${DIALOGS}permissions.xhtml`;
const SANITIZE = "chrome://browser/content/sanitize_v2.xhtml";
const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  Sanitizer: "resource:///modules/Sanitizer.sys.mjs",
  SiteDataManager: "resource:///modules/SiteDataManager.sys.mjs",
  DownloadUtils: "resource://gre/modules/DownloadUtils.sys.mjs",
  ContextualIdentityService: "moz-src:///toolkit/components/contextualidentity/ContextualIdentityService.sys.mjs",
});

// ---- privacy and security ----

// Another tab or window may need a reload before a change reaches it.
let reloadNeeded = false;
function tabsToReload() {
  return chromeWin.gBrowser.tabs.length > 1 || [...Services.wm.getEnumerator("navigator:browser")].length > 1;
}

function exceptionCount(type) {
  return Services.perms.getAllByTypes([type]).length;
}

const sites = (n) => `${n} site${n === 1 ? "" : "s"}`;

// How fresh the ad blocking lists are, and a way to fetch them now.
function listsRow() {
  const ago = () => {
    const minutes = Math.round((Date.now() - NimbusAdblock.listsAt) / 60_000);
    const [n, unit] = minutes < 60 ? [minutes, "minute"] : minutes < 48 * 60 ? [Math.round(minutes / 60), "hour"] : [Math.round(minutes / 1440), "day"];
    return n < 1 ? "just now" : `${n} ${unit}${n === 1 ? "" : "s"} ago`;
  };
  const hint = () => {
    if (!NimbusAdblock.enabled()) {
      return "Ad blocking is off.";
    }
    if (NimbusAdblock.refreshing) {
      return "Getting the newest lists…";
    }
    const have = NimbusAdblock.engine ? `Updated ${ago()}.` : "No lists yet, so ads aren't blocked.";
    return NimbusAdblock.failures ? `${have} The lists couldn't be reached; Nimbus will try again by itself.` : `${have} Nimbus gets new ones every day.`;
  };
  const row = actionRow({ id: "privacy.ads.lists", label: "Ad blocking lists", hint, button: "Update now", onclick: () => NimbusAdblock.refresh(), watch: ["nimbus.adblock"] });
  const redraw = () => {
    row.querySelector("button").disabled = !NimbusAdblock.enabled() || !!NimbusAdblock.refreshing;
    row.querySelector(".row-hint").textContent = hint();
  };
  watch(["nimbus.adblock"], redraw);
  Services.obs.addObserver(redraw, "nimbus-adblock-lists");
  whenForgotten(() => Services.obs.removeObserver(redraw, "nimbus-adblock-lists"));
  redraw();
  return row;
}

function protectionRows(allowedSites, adblockHint) {
  const customCard = card(
    "Custom protection",
    lead("You've chosen what to block. Standard and Strict set all of these for you."),
    choiceRow({
      id: "custom.cookies",
      label: "Cookies",
      options: [
        { value: 0, label: "Allow all", prefs: { "network.cookie.cookieBehavior": 0 } },
        { value: 1, label: "Block third-party cookies", prefs: { "network.cookie.cookieBehavior": 1 } },
        { value: 3, label: "Block cookies from sites you haven't visited", prefs: { "network.cookie.cookieBehavior": 3 } },
        { value: 4, label: "Block cross-site trackers' cookies", prefs: { "network.cookie.cookieBehavior": 4 } },
        { value: 5, label: "Keep each site's cookies apart", prefs: { "network.cookie.cookieBehavior": 5 } },
        { value: 2, label: "Block all cookies", prefs: { "network.cookie.cookieBehavior": 2 } },
      ],
    }),
    choiceRow({
      id: "custom.trackers",
      label: "Tracking content",
      options: [
        { value: "all", label: "Block in all windows", prefs: { "privacy.trackingprotection.enabled": true, "privacy.trackingprotection.pbmode.enabled": true } },
        { value: "private", label: "Block in private windows", prefs: { "privacy.trackingprotection.enabled": false, "privacy.trackingprotection.pbmode.enabled": true } },
        { value: "off", label: "Don't block", prefs: { "privacy.trackingprotection.enabled": false, "privacy.trackingprotection.pbmode.enabled": false } },
      ],
    }),
    switchRow({ id: "custom.cryptominers", label: "Block cryptominers", pref: "privacy.trackingprotection.cryptomining.enabled" }),
    switchRow({ id: "custom.fingerprinters", label: "Block known fingerprinters", pref: "privacy.trackingprotection.fingerprinting.enabled" }),
    switchRow({
      id: "custom.suspected",
      label: "Block suspected fingerprinters",
      hint: "Some sites may look different.",
      states: [
        { value: true, prefs: { "privacy.fingerprintingProtection": true, "privacy.fingerprintingProtection.pbmode": true } },
        { value: false, prefs: { "privacy.fingerprintingProtection": false, "privacy.fingerprintingProtection.pbmode": false } },
      ],
    })
  );
  const showCustom = () => customCard.toggleAttribute("data-gone", Services.prefs.getStringPref("browser.contentblocking.category", "standard") !== "custom");
  watch(["browser.contentblocking.category"], showCustom);
  showCustom();

  return [
    card(
      "Ads and trackers",
      switchRow({ id: "privacy.ads", label: "Block ads", hint: adblockHint, pref: "nimbus.adblock", default: true, watch: ["nimbus.adblock.count"] }),
      listsRow(),
      switchRow({
        id: "privacy.cookiePopups",
        label: "Say no to cookie pop-ups",
        hint: "Nimbus refuses for you and never accepts. Pop-ups that can't be refused may stay.",
        pref: "nimbus.cookiePopups",
        default: true,
      }),
      allowedSites,
      switchRow({
        id: "privacy.cleanLinks",
        label: "Remove tracking codes from links",
        hint: "In the pages you open and the links you copy. Everything a site needs to work stays.",
        pref: "nimbus.cleanLinks",
        default: true,
      }),
      segmentRow({
        id: "privacy.tracking",
        label: "Tracking protection",
        hint: () => `Strict blocks more, and a few sites may need an exception.${reloadNeeded ? " Reload open tabs for this to reach them." : ""}`,
        options: [
          { value: "standard", label: "Standard", prefs: { "browser.contentblocking.category": "standard" } },
          { value: "strict", label: "Strict", prefs: { "browser.contentblocking.category": "strict" } },
          { value: "custom", label: "Custom", prefs: { "browser.contentblocking.category": "custom" } },
        ],
        // Firefox's page offers a reload of other tabs once the level changes.
        after: () => (reloadNeeded = tabsToReload()),
      }),
      actionRow({
        id: "privacy.tracking.sites",
        label: "Sites where blocking is off",
        hint: () => sites(exceptionCount("trackingprotection")),
        buttons: [dialogButton("Manage", PERMISSIONS, [{ permissionType: "trackingprotection", disableETPVisible: true, prefilledHost: "", hideStatusColumn: true }])],
      })
    ),
    customCard,
  ];
}

// What the site data adds up to, from what SiteDataManager last counted.
async function sizeOf() {
  const [usage, cache] = await Promise.all([lazy.SiteDataManager.getTotalUsage(), lazy.SiteDataManager.getCacheSize()]);
  const [value, unit] = lazy.DownloadUtils.convertByteUnits(usage + cache);
  const list = await lazy.SiteDataManager.getSites();
  // convertByteUnits hands the number back already rounded, as text.
  return `${value} ${unit} across ${sites(list.length)}`;
}

function cookiesCard() {
  lazy.Sanitizer.maybeMigratePrefs("clearOnShutdown");
  const stored = actionRow({
    id: "privacy.stored",
    label: "Stored by sites",
    hint: "Counting...",
    buttons: [dialogButton("Manage", `${DIALOGS}siteDataSettings.xhtml`), dialogButton("Clear", SANITIZE, [{ mode: "clearSiteData", entryPoint: lazy.Sanitizer.DIALOG_ENTRY_POINTS.SETTINGS_SITE_DATA }], { features: "resizable=no" })],
  });
  const note = stored.querySelector(".row-hint");
  // The count comes back through the observer once SiteDataManager has looked,
  // which is the slow part (it asks the disk cache), so it only looks once this
  // section is on show, and never again because of its own answer.
  const show = () =>
    sizeOf().then(
      (words) => (note.textContent = words),
      () => (note.textContent = "")
    );
  const sitesObserver = { observe: show };
  Services.obs.addObserver(sitesObserver, "sitedatamanager:sites-updated");
  let counted = false;
  const onPane = (e) => {
    if (e.detail === "privacy" && !counted) {
      counted = true;
      lazy.SiteDataManager.updateSites();
    }
  };
  d.addEventListener("nimbus-pane", onPane);
  whenForgotten(() => {
    Services.obs.removeObserver(sitesObserver, "sitedatamanager:sites-updated");
    d.removeEventListener("nimbus-pane", onPane);
  });

  const clearing = ["privacy.sanitize.sanitizeOnShutdown", "privacy.clearOnShutdown_v2.cookiesAndStorage", "privacy.clearOnShutdown_v2.cache"];
  return card(
    "Cookies and site data",
    stored,
    actionRow({
      id: "privacy.cookieSites",
      label: "Sites that always or never keep cookies",
      buttons: [dialogButton("Manage", PERMISSIONS, [{ blockVisible: true, sessionVisible: true, allowVisible: true, prefilledHost: "", permissionType: "cookie" }])],
    }),
    switchRow({
      id: "privacy.deleteOnClose",
      label: "Delete them when Nimbus closes",
      hint: "You'll be signed out of sites each time.",
      aria: "Delete cookies and site data when Nimbus closes",
      states: [
        { value: true, prefs: { "privacy.sanitize.sanitizeOnShutdown": true, "privacy.clearOnShutdown_v2.cookiesAndStorage": true, "privacy.clearOnShutdown_v2.cache": true } },
        { value: false, prefs: { "privacy.clearOnShutdown_v2.cookiesAndStorage": false, "privacy.clearOnShutdown_v2.cache": false } },
      ],
      get: () => clearing.every((p) => Services.prefs.getBoolPref(p, false)) || Services.prefs.getBoolPref("browser.privatebrowsing.autostart", false),
      set: (on) => {
        Services.prefs.setBoolPref("privacy.clearOnShutdown_v2.cookiesAndStorage", on);
        Services.prefs.setBoolPref("privacy.clearOnShutdown_v2.cache", on);
        // Clearing at close stays on if something else is still set to clear.
        const others = ["privacy.clearOnShutdown_v2.browsingHistoryAndDownloads", "privacy.clearOnShutdown_v2.siteSettings", "privacy.clearOnShutdown_v2.formdata"].some((p) => Services.prefs.getBoolPref(p, false));
        Services.prefs.setBoolPref("privacy.sanitize.sanitizeOnShutdown", on || others);
      },
      watch: clearing,
    })
  );
}

function askRestart(why) {
  const restart = Services.prompt.confirm(chromeWin, "Restart Nimbus?", why);
  if (restart) {
    Services.startup.quit(Ci.nsIAppStartup.eAttemptQuit | Ci.nsIAppStartup.eRestart);
  }
  return restart;
}

function historyCard() {
  const get = (p, def = false) => Services.prefs.getBoolPref(p, def);
  const mode = () => {
    if (get("privacy.history.custom")) {
      return 2;
    }
    if (get("browser.privatebrowsing.autostart")) {
      return 1;
    }
    return get("places.history.enabled", true) && get("browser.formfill.enable", true) && !get("privacy.sanitize.sanitizeOnShutdown") ? 0 : 2;
  };
  const custom = () => mode() === 2;
  const set = (o) => {
    const before = { custom: get("privacy.history.custom"), history: get("places.history.enabled", true), form: get("browser.formfill.enable", true), clear: get("privacy.sanitize.sanitizeOnShutdown"), pbm: get("browser.privatebrowsing.autostart") };
    Services.prefs.setBoolPref("privacy.history.custom", o.value === "custom");
    if (o.value === "remember") {
      Services.prefs.setBoolPref("places.history.enabled", true);
      Services.prefs.setBoolPref("browser.formfill.enable", true);
      Services.prefs.setBoolPref("privacy.sanitize.sanitizeOnShutdown", false);
      Services.prefs.setBoolPref("browser.privatebrowsing.autostart", false);
    } else if (o.value === "never") {
      Services.prefs.setBoolPref("browser.privatebrowsing.autostart", true);
    }
    // Private browsing from the start only takes hold after a restart; a
    // cancelled one puts everything back.
    if (get("browser.privatebrowsing.autostart") !== before.pbm && !askRestart(get("browser.privatebrowsing.autostart") ? "Nimbus restarts to stop remembering history." : "Nimbus restarts to remember history again.")) {
      Services.prefs.setBoolPref("privacy.history.custom", before.custom);
      Services.prefs.setBoolPref("places.history.enabled", before.history);
      Services.prefs.setBoolPref("browser.formfill.enable", before.form);
      Services.prefs.setBoolPref("privacy.sanitize.sanitizeOnShutdown", before.clear);
      Services.prefs.setBoolPref("browser.privatebrowsing.autostart", before.pbm);
    }
  };
  const names = ["privacy.history.custom", "browser.privatebrowsing.autostart", "places.history.enabled", "browser.formfill.enable", "privacy.sanitize.sanitizeOnShutdown"];
  return card(
    "History",
    choiceRow({
      id: "privacy.history",
      label: "Nimbus will",
      aria: "History",
      options: [
        { value: "remember", label: "Remember history", prefs: {} },
        { value: "never", label: "Never remember history", prefs: {} },
        { value: "custom", label: "Use custom settings", prefs: {} },
      ],
      get: mode,
      set,
      watch: names,
    }),
    switchRow({ id: "privacy.history.pages", label: "Remember browsing and download history", pref: "places.history.enabled", visible: custom, watch: names }),
    switchRow({ id: "privacy.history.forms", label: "Remember search and form history", pref: "browser.formfill.enable", visible: custom, watch: names }),
    switchRow({
      id: "privacy.history.clear",
      label: "Clear history when Nimbus closes",
      pref: "privacy.sanitize.sanitizeOnShutdown",
      visible: custom,
      watch: names,
      extra: [dialogControl("privacy.history.clear.settings", "Choose what", SANITIZE, [{ mode: "clearOnShutdown" }], { features: "resizable=no" })],
    }),
    actionRow({
      id: "privacy.clearHistory",
      label: "Clear history",
      hint: "Pages, downloads, cookies and cache, for a time range you pick.",
      buttons: [dialogButton("Clear", SANITIZE, [{ entryPoint: lazy.Sanitizer.DIALOG_ENTRY_POINTS.SETTINGS_HISTORY }], { features: "resizable=no" })],
    })
  );
}

function proxyWords() {
  const type = Services.prefs.getIntPref("network.proxy.type", 5);
  return { 0: "Nimbus connects directly.", 1: "Uses the proxy you set.", 2: "Uses a proxy script.", 4: "Finds a proxy by itself.", 5: "Uses Windows' proxy settings." }[type] || "";
}

function providerWords() {
  const uri = Services.prefs.getStringPref("network.trr.uri", "") || Services.prefs.getStringPref("network.trr.default_provider_uri", "");
  try {
    return `Asks ${new URL(uri).host}.`;
  } catch {
    return "Looks up sites over an encrypted connection.";
  }
}

function securityCard() {
  return card(
    "Secure connections and safety",
    switchRow({
      id: "privacy.https",
      label: "Always use secure connections",
      hint: "Switches sites to HTTPS, and warns before one that can't.",
      states: [
        { value: true, prefs: { "dom.security.https_only_mode": true, "dom.security.https_only_mode_pbm": false } },
        { value: false, prefs: { "dom.security.https_only_mode": false, "dom.security.https_only_mode_pbm": false } },
      ],
      extra: [dialogControl("privacy.https.sites", "Exceptions", PERMISSIONS, [{ blockVisible: false, sessionVisible: true, allowVisible: false, prefilledHost: "", permissionType: "https-only-load-insecure", forcedHTTP: true }])],
    }),
    choiceRow({
      id: "privacy.dns",
      label: "Private DNS",
      hint: providerWords,
      aria: "Private DNS",
      watch: ["network.trr.uri", "network.trr.default_provider_uri"],
      options: [
        { value: "off", label: "Off", prefs: { "network.trr.mode": 5 }, also: [{ "network.trr.mode": 0 }] },
        { value: "available", label: "When available", prefs: { "network.trr.mode": 2 } },
        { value: "always", label: "Always", prefs: { "network.trr.mode": 3 } },
      ],
    }),
    actionRow({ id: "privacy.dns.sites", label: "Sites that skip Private DNS", buttons: [dialogButton("Manage", `${DIALOGS}dohExceptions.xhtml`)] }),
    switchRow({
      id: "privacy.safe",
      label: "Warn before scam and virus sites",
      hint: `Nimbus looks sites up on this computer, in lists from PhishTank, OpenPhish, IPThreat and URLhaus${googleKey ? ", and in Google Safe Browsing, which checks downloads too" : ""}.`,
      states: [
        { value: true, prefs: { "browser.safebrowsing.malware.enabled": true, "browser.safebrowsing.phishing.enabled": true, "browser.safebrowsing.downloads.enabled": true } },
        { value: false, prefs: { "browser.safebrowsing.malware.enabled": false, "browser.safebrowsing.phishing.enabled": false, "browser.safebrowsing.downloads.enabled": false } },
      ],
    }),
    switchRow({
      id: "privacy.unwanted",
      label: "Warn about unwanted and uncommon software",
      // Google answers this one, and only builds with a key can ask.
      visible: () => googleKey,
      states: [
        { value: true, prefs: { "browser.safebrowsing.downloads.remote.block_uncommon": true, "browser.safebrowsing.downloads.remote.block_potentially_unwanted": true } },
        { value: false, prefs: { "browser.safebrowsing.downloads.remote.block_uncommon": false, "browser.safebrowsing.downloads.remote.block_potentially_unwanted": false } },
      ],
    }),
    switchRow({ id: "privacy.gpc", label: "Tell sites not to sell or share my data", hint: "Sends the Global Privacy Control signal.", pref: "privacy.globalprivacycontrol.enabled" }),
    switchRow({ id: "privacy.dnt", label: "Send \"Do Not Track\"", pref: "privacy.donottrackheader.enabled" }),
    actionRow({
      id: "privacy.certificates",
      label: "Certificates",
      buttons: [dialogButton("View certificates", "chrome://pippki/content/certManager.xhtml"), dialogButton("Security devices", "chrome://pippki/content/device_manager.xhtml")],
    }),
    switchRow({ id: "privacy.windowsRoots", label: "Trust certificates added to Windows", hint: "For work and school networks.", pref: "security.enterprise_roots.enabled" }),
    actionRow({
      id: "privacy.network",
      label: "Connection settings",
      hint: proxyWords,
      watch: ["network.proxy.type"],
      buttons: [dialogButton("Settings", `${DIALOGS}connection.xhtml`)],
    })
  );
}

// Nimbus switches the reports to Mozilla off at the source, so there's no
// switch to offer: say so, and say it differently if that ever changes.
function dataCard() {
  const quiet = () => !Services.prefs.getBoolPref("datareporting.healthreport.uploadEnabled", false) && !Services.prefs.getBoolPref("datareporting.policy.dataSubmissionEnabled", false) && !Services.prefs.getBoolPref("toolkit.telemetry.enabled", false);
  return card(
    "What Nimbus sends",
    actionRow({
      id: "privacy.reports",
      label: "Usage data, health reports and studies",
      hint: () => (quiet() ? "None. Nimbus has them switched off and no server to send them to." : "Switched on outside Settings, in about:config."),
      watch: ["datareporting.healthreport.uploadEnabled", "datareporting.policy.dataSubmissionEnabled", "toolkit.telemetry.enabled"],
      buttons: [],
    })
  );
}

export function privacyCards({ allowedSites, adblockHint }) {
  return [...protectionRows(allowedSites, adblockHint), cookiesCard(), historyCard(), securityCard(), dataCard()];
}

// ---- site permissions ----

const svg16 = (...parts) => {
  const el = d.createElementNS("http://www.w3.org/2000/svg", "svg");
  el.setAttribute("viewBox", "0 0 16 16");
  el.setAttribute("width", "18");
  el.setAttribute("height", "18");
  el.setAttribute("aria-hidden", "true");
  for (const [tag, attrs] of parts) {
    const shape = d.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [k, v] of Object.entries({ fill: "none", stroke: "currentColor", "stroke-width": "1.3", "stroke-linecap": "round", "stroke-linejoin": "round", ...attrs })) {
      shape.setAttribute(k, v);
    }
    el.append(shape);
  }
  return el;
};
const ICONS = {
  geo: () => svg16(["path", { d: "M8 14.5s4.5-4.2 4.5-7.8a4.5 4.5 0 0 0-9 0c0 3.6 4.5 7.8 4.5 7.8Z" }], ["circle", { cx: 8, cy: 6.5, r: 1.6 }]),
  camera: () => svg16(["rect", { x: 2, y: 4.5, width: 8.5, height: 7, rx: 1.5 }], ["path", { d: "m10.5 7 3.5-2v6l-3.5-2" }]),
  microphone: () => svg16(["rect", { x: 5.5, y: 1.8, width: 5, height: 8, rx: 2.5 }], ["path", { d: "M3.5 8a4.5 4.5 0 0 0 9 0M8 12.5v2" }]),
  bell: () => svg16(["path", { d: "M4 11V7.5a4 4 0 0 1 8 0V11l1.2 1.5H2.8L4 11ZM6.5 14h3" }]),
  sound: () => svg16(["path", { d: "M3 6h2.5L9 3v10L5.5 10H3V6Z" }], ["path", { d: "M11.5 6.2a2.5 2.5 0 0 1 0 3.6" }]),
  popup: () => svg16(["rect", { x: 2, y: 3, width: 9, height: 8, rx: 1.5 }], ["rect", { x: 6, y: 6.5, width: 8, height: 6.5, rx: 1.5 }]),
  headset: () => svg16(["path", { d: "M2.5 9V8a5.5 5.5 0 0 1 11 0v1M2.5 9h2v3.5h-2zM11.5 9h2v3.5h-2z" }]),
};

const askOrBlock = (pref) => [
  { value: "ask", label: "Ask first", prefs: { [pref]: 0 } },
  { value: "block", label: "Block", prefs: { [pref]: 2 } },
];

// The kinds of permission a site can be given, with the Firefox permission
// type each is stored under.
const KINDS = {
  geo: "Location",
  camera: "Camera",
  microphone: "Microphone",
  "desktop-notification": "Notifications",
  "autoplay-media": "Autoplay",
  popup: "Pop-ups",
  xr: "Virtual reality",
};

function setSites() {
  const list = h(d, "ul", { class: "site-list", "aria-label": "Sites you've set" });
  const draw = () => {
    const byHost = new Map();
    for (const perm of Services.perms.all) {
      const p = perm.principal;
      const host = p.isContentPrincipal && (p.schemeIs("https") || p.schemeIs("http")) ? p.host : null;
      if (!host || !KINDS[perm.type] || perm.capability === Ci.nsIPermissionManager.UNKNOWN_ACTION) {
        continue;
      }
      if (!byHost.has(host)) {
        byHost.set(host, []);
      }
      byHost.get(host).push(perm);
    }
    const words = (perm) => ({ [Ci.nsIPermissionManager.ALLOW_ACTION]: "allowed", [Ci.nsIPermissionManager.DENY_ACTION]: "blocked", [Ci.nsIPermissionManager.PROMPT_ACTION]: "ask first" })[perm.capability] || "set";
    const rows = [...byHost.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([host, perms]) => {
        // "Camera and microphone: allowed" when the answers agree.
        const groups = new Map();
        for (const p of perms) {
          groups.set(words(p), [...(groups.get(words(p)) || []), KINDS[p.type]]);
        }
        const said = [...groups.entries()].map(([state, kinds]) => `${kinds.map((k, i) => (i ? k.toLowerCase() : k)).join(" and ")}: ${state}`).join(", ");
        const tone = (host.charCodeAt(0) + host.length) % 3;
        const edit = button("Edit", () => openDialog(`${DIALOGS}sitePermissions.xhtml`, { features: "resizable=yes" }, { permissionType: perms[0].type }));
        edit.dataset.dialog = `${DIALOGS}sitePermissions.xhtml`;
        return h(
          d,
          "li",
          { class: "row slim", "data-host": host },
          h(d, "span", { class: `badge tone${tone}`, "aria-hidden": "true", text: host.replace(/^www\./, "").charAt(0).toUpperCase() }),
          h(d, "span", { class: "row-text" }, h(d, "span", { class: "row-label", text: host }), h(d, "span", { class: "row-hint", text: said })),
          edit,
          h(d, "button", { class: "icon-btn", title: `Reset ${host} to the defaults`, "aria-label": `Reset ${host} to the defaults`, onclick: () => perms.forEach((p) => Services.perms.removeFromPrincipal(p.principal, p.type)) }, glyph("x"))
        );
      });
    list.replaceChildren(...(rows.length ? rows : [h(d, "li", { class: "row slim empty", text: "None yet. Sites you allow or block show up here." })]));
  };
  const observer = { observe: draw };
  Services.obs.addObserver(observer, "perm-changed");
  whenForgotten(() => Services.obs.removeObserver(observer, "perm-changed"));
  draw();
  return list;
}

function doNotDisturb() {
  let service;
  try {
    service = Cc["@mozilla.org/alerts-service;1"].getService(Ci.nsIAlertsService).QueryInterface(Ci.nsIAlertsDoNotDisturb);
    service.manualDoNotDisturb;
  } catch {
    return null;
  }
  return switchRow({
    id: "permissions.pause",
    label: "Pause notifications",
    hint: "Until Nimbus restarts.",
    aria: "Pause notifications until Nimbus restarts",
    states: [],
    get: () => service.manualDoNotDisturb,
    set: (on) => (service.manualDoNotDisturb = on),
  });
}

export function permissionsCards() {
  const lineup = (id, label, icon, options, extra = {}) => choiceRow({ id: `permissions.${id}`, label, aria: label, before: [h(d, "span", { class: "perm-icon" }, ICONS[icon]())], missing: extra.missing, options });
  return [
    card(
      "What sites can ask for",
      lead("What every site gets unless you've set something else for it below."),
      lineup("geo", "Location", "geo", askOrBlock("permissions.default.geo"), { missing: { "permissions.default.geo": 0 } }),
      lineup("camera", "Camera", "camera", askOrBlock("permissions.default.camera"), { missing: { "permissions.default.camera": 0 } }),
      lineup("microphone", "Microphone", "microphone", askOrBlock("permissions.default.microphone"), { missing: { "permissions.default.microphone": 0 } }),
      lineup("notifications", "Notifications", "bell", askOrBlock("permissions.default.desktop-notification"), { missing: { "permissions.default.desktop-notification": 0 } }),
      lineup("xr", "Virtual reality", "headset", askOrBlock("permissions.default.xr"), { missing: { "permissions.default.xr": 0 } }),
      lineup("autoplay", "Autoplay", "sound", [
        { value: "allow", label: "Allow", prefs: { "media.autoplay.default": 0 } },
        { value: "sound", label: "Block sound", prefs: { "media.autoplay.default": 1 } },
        { value: "all", label: "Block all", prefs: { "media.autoplay.default": 5 } },
      ]),
      lineup("popups", "Pop-ups and redirects", "popup", [
        { value: "block", label: "Block", prefs: { "dom.disable_open_during_load": true } },
        { value: "allow", label: "Allow", prefs: { "dom.disable_open_during_load": false } },
      ]),
      doNotDisturb(),
      switchRow({ id: "permissions.installs", label: "Ask before a site installs an add-on", pref: "xpinstall.whitelist.required" })
    ),
    card("Sites you've set", setSites()),
  ];
}

// ---- passwords and autofill ----

function primaryPasswordRow() {
  const row = h(d, "div", { class: "row", "data-setting": "passwords.primary" });
  const draw = () => {
    const { LoginHelper } = ChromeUtils.importESModule("resource://gre/modules/LoginHelper.sys.mjs");
    const has = LoginHelper.isPrimaryPasswordSet();
    const closed = () => draw();
    const change = dialogControl("passwords.primary.change", has ? "Change" : "Set one", "chrome://mozapps/content/preferences/changemp.xhtml", [], { features: "resizable=no", closed });
    const remove = has ? dialogControl("passwords.primary.remove", "Remove", "chrome://mozapps/content/preferences/removemp.xhtml", [], { closed }) : null;
    row.replaceChildren(
      h(d, "span", { class: "row-text" }, h(d, "span", { class: "row-label", text: "Primary password" }), h(d, "span", { class: "row-hint", text: has ? "On. Asked for before Nimbus shows or fills a saved password." : "Asked for before Nimbus shows or fills a saved password." })),
      ...[change, remove].filter(Boolean)
    );
  };
  draw();
  return row;
}

async function savedCount(kind) {
  try {
    const { formAutofillStorage } = ChromeUtils.importESModule("resource://autofill/FormAutofillStorage.sys.mjs");
    await formAutofillStorage.initialize();
    return (await formAutofillStorage[kind].getAll()).length;
  } catch {
    return null;
  }
}

function autofillRow(id, label, hintText, pref, kind, manage) {
  const row = switchRow({ id, label, hint: hintText || "Counting...", pref, extra: [dialogControl(`${id}.manage`, "Manage", manage)] });
  savedCount(kind).then((n) => {
    const hint = row.querySelector(".row-hint");
    if (hint) {
      hint.textContent = n === null ? hintText : `${n} saved${hintText ? `. ${hintText}` : ""}`;
    }
  });
  return row;
}

async function importPasswordFile() {
  const picker = Cc["@mozilla.org/filepicker;1"].createInstance(Ci.nsIFilePicker);
  picker.init(chromeWin.browsingContext, "Choose a passwords file", Ci.nsIFilePicker.modeOpen);
  picker.appendFilter("Passwords file (.csv)", "*.csv");
  const result = await new Promise((resolve) => picker.open(resolve));
  if (result !== Ci.nsIFilePicker.returnOK) {
    return;
  }
  const { LoginCSVImport } = ChromeUtils.importESModule("resource://gre/modules/LoginCSVImport.sys.mjs");
  const summary = await LoginCSVImport.importFromCSV(picker.file.path);
  const added = summary.filter((r) => r.result === "added").length;
  Services.prompt.alert(chromeWin, "Passwords imported", `${added} password${added === 1 ? "" : "s"} added.`);
}

export function passwordsCards({ importBrowser }) {
  const system = Services.scriptSecurityManager.getSystemPrincipal();
  const saved = actionRow({
    id: "passwords.open",
    label: "Saved passwords",
    hint: "Saved on this PC",
    buttons: [["Open Passwords", () => chromeWin.switchToTabHavingURI("about:logins", true, { triggeringPrincipal: system })]],
  });
  Services.logins.countLoginsAsync("", "", "").then(
    (n) => (saved.querySelector(".row-hint").textContent = `${n} saved on this PC`),
    (e) => console.error("Nimbus: counting passwords", e)
  );
  return [
    card(
      "Passwords",
      saved,
      switchRow({ id: "passwords.save", label: "Offer to save passwords", hint: "Nimbus asks after you sign in somewhere new.", pref: "signon.rememberSignons" }),
      switchRow({ id: "passwords.fill", label: "Fill in usernames and passwords", pref: "signon.autofillForms" }),
      switchRow({ id: "passwords.suggest", label: "Suggest strong passwords", hint: "When you make a new account.", pref: "signon.generation.enabled" }),
      primaryPasswordRow(),
      actionRow({
        id: "passwords.never",
        label: "Sites never to save for",
        buttons: [dialogButton("Manage", PERMISSIONS, [{ blockVisible: true, sessionVisible: false, allowVisible: false, hideStatusColumn: true, prefilledHost: "", permissionType: "login-saving" }])],
      }),
      switchRow({ id: "passwords.sso", label: "Sign in with Windows accounts automatically", hint: "Microsoft, work and school accounts.", pref: "network.http.windows-sso.enabled" })
    ),
    card(
      "Addresses and cards",
      autofillRow("passwords.addresses", "Save and fill addresses", "", "extensions.formautofill.addresses.enabled", "addresses", "chrome://formautofill/content/manageAddresses.xhtml"),
      autofillRow("passwords.cards", "Save and fill payment cards", "Windows asks you to sign in before a card is filled.", "extensions.formautofill.creditCards.enabled", "creditCards", "chrome://formautofill/content/manageCreditCards.xhtml")
    ),
    card(
      "Bring them over",
      actionRow({ id: "passwords.import", label: "From another browser", hint: "Chrome, Edge, Brave, Arc and others.", button: "Import", onclick: importBrowser }),
      actionRow({ id: "passwords.csv", label: "From a CSV file", button: "Choose a file", onclick: importPasswordFile })
    ),
  ];
}
