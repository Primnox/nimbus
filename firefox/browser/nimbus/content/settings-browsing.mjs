/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The Browsing panes of Settings: search and startup, tabs, languages and
// accessibility, plus the extra Media switches. Each control is bound to the
// pref Firefox's own settings page uses, so the two always agree.

import { backupCard } from "chrome://browser/content/nimbus/settings-backup.mjs";
import { h, text, button, card, lead, switchRow, choiceRow, actionRow, dialogButton, openDialog, glyph, watch, whenForgotten, chromeWin, CLEAR } from "chrome://browser/content/nimbus/settings-ui.mjs";

// Not a plain import: this page only takes those from chrome: addresses.
const { webContentLocales } = ChromeUtils.importESModule("moz-src:///intl/locale/webContentLocales.mjs");
const { NimbusSites, SHARE_PREF, putToSleep, sizeText } = ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusSites.sys.mjs");
const { NimbusTabCleanup } = ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusTabCleanup.sys.mjs");

const d = document;
const DIALOGS = "chrome://browser/content/preferences/dialogs/";

// ---- search and startup ----

export function searchCards({ engineRow, privateEngineRow, defaultBrowserRow, importBrowser }) {
  const suggest = (id, label, pref, hint) => switchRow({ id: `address.${id}`, label, hint, pref });
  return [
    card(
      "Search",
      engineRow,
      switchRow({ id: "search.private", label: "Another search engine in private windows", hint: "Chosen below once this is on.", pref: "browser.search.separatePrivateDefault.enabled" }),
      privateEngineRow,
      switchRow({ id: "search.suggest", label: "Suggest searches as you type", pref: "browser.search.suggest.enabled" }),
      switchRow({ id: "search.suggestPrivate", label: "Suggest searches in private windows", pref: "browser.search.suggest.enabled.private" })
    ),
    card(
      "Address bar",
      lead("What the address field offers when you type."),
      suggest("history", "Browsing history", "browser.urlbar.suggest.history"),
      suggest("bookmark", "Bookmarks", "browser.urlbar.suggest.bookmark"),
      suggest("openpage", "Open tabs", "browser.urlbar.suggest.openpage"),
      suggest("topsites", "Sites you visit most", "browser.urlbar.suggest.topsites"),
      suggest("engines", "Search engine shortcuts", "browser.urlbar.suggest.engines", "Type a search engine's name to search with it."),
      suggest("recent", "Recent searches", "browser.urlbar.suggest.recentsearches"),
      suggest("searches", "Search suggestions", "browser.urlbar.suggest.searches", "Suggestions from your search engine, among the results."),
      suggest("first", "Search suggestions above history", "browser.urlbar.showSearchSuggestionsFirst")
    ),
    card(
      "Startup and import",
      switchRow({
        id: "startup.restore",
        label: "Continue where you left off",
        hint: "Reopen your tabs and windows when Nimbus starts.",
        states: [
          { value: true, prefs: { "browser.startup.page": 3 } },
          { value: false, prefs: { "browser.startup.page": 1 } },
        ],
      }),
      actionRow({ label: "Import from another browser", hint: "Bookmarks, passwords and history from Chrome, Edge and others.", button: "Import", onclick: importBrowser }),
      defaultBrowserRow
    ),
    backupCard(),
  ];
}

// ---- tabs ----

function containerColor(color) {
  return { blue: "#37adff", turquoise: "#00c79a", green: "#51cd00", yellow: "#ffcb00", orange: "#ff9f00", red: "#ff613d", pink: "#ff4bda", purple: "#af51f5", toolbar: "#808080" }[color] || "#808080";
}

function containersCard() {
  const { ContextualIdentityService } = ChromeUtils.importESModule("moz-src:///toolkit/components/contextualidentity/ContextualIdentityService.sys.mjs");
  const list = h(d, "div", { class: "containers" });
  const open = (id) => {
    const identity = id
      ? { ...ContextualIdentityService.getPublicIdentityFromId(id), name: ContextualIdentityService.getUserContextLabel(id) }
      : { name: "", icon: ContextualIdentityService.containerIcons[0], color: ContextualIdentityService.containerColors[0] };
    return [`${DIALOGS}containers.xhtml`, undefined, { userContextId: id, identity }];
  };
  const draw = () => {
    const rows = ContextualIdentityService.getPublicIdentities().map((identity) => {
      const id = identity.userContextId;
      const edit = button("Edit", () => openDialog(...open(id)));
      edit.dataset.dialog = `${DIALOGS}containers.xhtml`;
      return h(
        d,
        "div",
        { class: "row slim", "data-container": String(id) },
        h(d, "span", { class: "dot", style: { background: containerColor(identity.color) } }),
        h(d, "span", { class: "row-label", text: ContextualIdentityService.getUserContextLabel(id) }),
        edit,
        h(d, "button", { class: "icon-btn", title: `Delete ${identity.name}`, "aria-label": `Delete ${ContextualIdentityService.getUserContextLabel(id)}`, onclick: () => removeContainer(id) }, glyph("x"))
      );
    });
    list.replaceChildren(...rows);
  };
  const removeContainer = (id) => {
    const count = ContextualIdentityService.countContainerTabs(id);
    if (count && !Services.prompt.confirm(chromeWin, "Delete this container?", `${count} open tab${count === 1 ? "" : "s"} in it will close.`)) {
      return;
    }
    ContextualIdentityService.closeContainerTabs(id);
    ContextualIdentityService.remove(id);
  };
  const topics = ["contextual-identity-created", "contextual-identity-updated", "contextual-identity-deleted"];
  const obs = { observe: draw };
  topics.forEach((t) => Services.obs.addObserver(obs, t));
  whenForgotten(() => topics.forEach((t) => Services.obs.removeObserver(obs, t)));
  draw();
  return card(
    "Containers",
    switchRow({
      id: "tabs.containers",
      label: "Container tabs",
      hint: "Tabs with their own cookies, so one site's sign-ins stay apart from another's.",
      pref: "privacy.userContext.enabled",
      set: (on) => {
        const open = ContextualIdentityService.getPublicIdentities().reduce((n, i) => n + ContextualIdentityService.countContainerTabs(i.userContextId), 0);
        if (!on && open && !Services.prompt.confirm(chromeWin, "Turn off container tabs?", `${open} open tab${open === 1 ? "" : "s"} in a container will close.`)) {
          return;
        }
        if (!on) {
          ContextualIdentityService.closeContainerTabs();
        }
        Services.prefs.setBoolPref("privacy.userContext.enabled", on);
      },
    }),
    list,
    actionRow({
      id: "tabs.containers.add",
      buttons: [
        ["Add a container", () => openDialog(...open()), false, { dialog: `${DIALOGS}containers.xhtml` }],
        dialogButton("Sites in containers", `${DIALOGS}siteContainer.xhtml`),
      ],
    })
  );
}

// How much memory Nimbus may use, with what it uses now underneath. Only
// limits this PC has the memory for are offered.
const LIMIT_PREF = "nimbus.memory.limitMB";
const LIMITS_GB = [1, 2, 3, 4, 6, 8, 12, 16];

function limitRow() {
  const has = Services.sysinfo.getProperty("memsize") / 1024 ** 3;
  const limit = () => Services.prefs.getIntPref(LIMIT_PREF, 0);
  const row = choiceRow({
    id: "perf.limit",
    label: "Memory limit",
    hint: "Checked once a minute. Over the limit, Nimbus frees memory it only keeps to be quick, then puts the tabs you haven't used for longest to sleep. The tabs that always stay awake still do, so it can go over.",
    options: [0, ...LIMITS_GB.filter((gb) => gb < has)].map((gb) => ({ value: gb * 1024, label: gb ? `${gb} GB` : "Off", prefs: { [LIMIT_PREF]: gb * 1024 } })),
    otherLabel: sizeText(limit() * 1024 ** 2),
    after: () => show(),
  });
  const now = h(d, "span", { class: "row-hint memory-now" });
  row.querySelector(".row-text").append(now);
  let used = 0;
  const show = (total = used) => {
    used = total;
    const over = limit() > 0 && used > limit() * 1024 ** 2;
    const why = NimbusTabCleanup.cannotGoLower() ? " That's over the limit, but the tabs left are in use or have to stay awake. It tries again every few minutes." : " That's over the limit.";
    now.textContent = used ? `Nimbus is using ${sizeText(used)} now.${over ? why : ""}` : "";
  };
  return { row, show };
}

export function tabsCards({ cleanupRow, prefRow }) {
  const limit = limitRow();
  return [
    card(
      "Tabs",
      cleanupRow,
      prefRow("Mouse gestures", "Hold the right button and draw: left for back, right for forward, down for a new tab, down then right to close the tab, up then down to reload.", "nimbus.gestures", false),
      prefRow("Peek at links with Alt+click", "The link opens in a floating card over the page. Right-click a link for the same.", "nimbus.peek", true),
      prefRow("Close the window with its last tab", null, "browser.tabs.closeWindowWithLastTab", true),
      switchRow({ id: "tabs.warnClose", label: "Warn before closing several tabs", pref: "browser.tabs.warnOnClose" }),
      switchRow({ id: "tabs.warnQuit", label: "Warn before quitting with Ctrl+Q", pref: "browser.warnOnQuitShortcut" }),
      switchRow({
        id: "tabs.links",
        label: "Open links in tabs instead of new windows",
        states: [
          { value: true, prefs: { "browser.link.open_newwindow": 3 } },
          { value: false, prefs: { "browser.link.open_newwindow": 2 } },
        ],
      }),
      switchRow({ id: "tabs.switch", label: "Switch to a new tab right away", hint: "Off opens links in the background.", pref: "browser.tabs.loadInBackground", invert: true }),
      switchRow({ id: "tabs.ctrlTab", label: "Ctrl+Tab goes through tabs in the order you used them", pref: "browser.ctrlTab.sortByRecentlyUsed" }),
      switchRow({ id: "tabs.previews", label: "Preview a tab when you point at it", pref: "browser.tabs.hoverPreview.enabled" }),
      switchRow({ id: "tabs.thumbnails", label: "Show a picture of the page in the preview", pref: "browser.tabs.hoverPreview.showThumbnails" }),
      switchRow({ id: "tabs.taskbar", label: "Show tab previews in the Windows taskbar", pref: "browser.taskbar.previews.enable" })
    ),
    containersCard(),
    card(
      "Memory and speed",
      choiceRow({
        id: "perf.sleep",
        label: "Put tabs to sleep when you haven't used them for",
        hint: "A sleeping tab gives its memory back and loads again when you select it. Pinned tabs, tabs playing sound or on a call, half-written forms and sites that send you notifications stay awake.",
        options: [
          [0, "Never"],
          [15, "15 minutes"],
          [30, "30 minutes"],
          [60, "An hour"],
          [180, "3 hours"],
          [720, "12 hours"],
        ].map(([value, label]) => ({ value, label, prefs: { "nimbus.tabs.sleepMinutes": value } })),
      }),
      limit.row,
      switchRow({
        id: "perf.tidy",
        label: "Give memory back while you're in another app",
        hint: "After two minutes, Nimbus frees memory it only keeps to be quick. Your tabs stay open and nothing reloads. It waits while something is playing or you're on a call.",
        pref: "nimbus.memory.tidyWhenAway",
      }),
      switchRow({
        id: "perf.battery",
        label: "Save the battery",
        hint: "While this PC runs on battery, the painting and Nimbus's other motion hold still, and unused tabs go to sleep after a quarter of the time you chose above. Websites aren't slowed down. Plugged in, nothing changes.",
        pref: "nimbus.battery.saver",
      }),
      prefRow("Put tabs to sleep when memory runs low", "Sleeping tabs reload when you return to them.", "browser.tabs.unloadOnLowMemory", true),
      // Firefox runs each site's tabs in up to 4 processes of their own, each
      // with its own copy of the site's code, styles, fonts and images. One
      // process lets the tabs share them; each tab keeps its own page.
      switchRow({
        id: "perf.sharePerSite",
        label: "Tabs of the same site share memory",
        hint: "They run in one process and share the site's code, styles and images. A busy tab can slow the site's other tabs. Applies to tabs opened from now on.",
        states: [
          { value: true, prefs: { [SHARE_PREF]: 1 } },
          { value: false, prefs: { [SHARE_PREF]: 4 } },
        ],
      }),
      switchRow({ id: "perf.recommended", label: "Use the recommended performance settings", hint: "Nimbus picks for this computer. Turn off to choose below.", pref: "browser.preferences.defaultPerformanceSettings.enabled" }),
      switchRow({
        id: "perf.gpu",
        label: "Use the graphics card when it helps",
        pref: "layers.acceleration.disabled",
        invert: true,
        visible: () => !Services.prefs.getBoolPref("browser.preferences.defaultPerformanceSettings.enabled", true),
        watch: ["browser.preferences.defaultPerformanceSettings.enabled"],
      })
    ),
    sitesCard(limit.show),
  ];
}

// ---- memory by site and tab ----

function plural(n, one, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

// All the memory Nimbus uses, then each open site and each of its tabs with
// theirs, redrawn every few seconds while Settings is in view. Background tabs
// can be put to sleep from here, one, a site's or all; they load again when
// selected. `onTotal` hears the total too, for the row with the memory limit.
const MOST_SITES = 12;
const MOST_TABS = 10;

function sitesCard(onTotal) {
  const list = h(d, "div", { class: "site-list memory-sites" });
  const total = h(d, "span", { class: "row-label memory-total" });
  const split = h(d, "span", { class: "row-hint" });
  // Runs, then shows the result; a process takes a moment to give its memory back.
  const then = async (sleep) => {
    await sleep;
    draw();
    setTimeout(draw, 1500);
  };
  const all = button("Sleep all", () => then(NimbusSites.sleep()));
  const line = (site, name, about, memory, sleep) => h(d, "div", { class: `row slim${site ? "" : " one-tab"}`, ...(site ? { "data-site": site } : {}) }, text(name, about), h(d, "span", { class: "site-mem", text: memory }), sleep);
  let drawing = false;
  const draw = async () => {
    if (drawing) {
      return;
    }
    drawing = true;
    try {
      const usage = await NimbusSites.usage();
      const sites = usage.sites.slice(0, MOST_SITES);
      total.textContent = `Nimbus is using ${sizeText(usage.total)}`;
      onTotal(usage.total);
      split.textContent = usage.tabs ? `${sizeText(usage.tabs)} for your tabs, ${sizeText(usage.total - usage.tabs)} for the browser itself.` : "";
      const sleepable = usage.sites.reduce((n, s) => n + s.sleepable, 0);
      all.disabled = !sleepable;
      all.title = sleepable ? `Put ${plural(sleepable, "background tab")} to sleep` : "No background tabs can sleep";
      if (!sites.length) {
        list.replaceChildren(h(d, "div", { class: "row slim empty", text: "No sites are open." }));
        return;
      }
      list.replaceChildren(
        ...sites.flatMap((s) => {
          const parts = [plural(s.tabs, "tab")];
          if (s.processes) {
            parts.push(plural(s.processes, "process", "processes"));
          }
          if (s.asleep) {
            parts.push(`${s.asleep} asleep`);
          }
          const sleep = button(s.sleepable ? `Sleep ${s.sleepable}` : "Sleep", () => then(NimbusSites.sleep(s.site)));
          sleep.disabled = !s.sleepable;
          sleep.title = s.sleepable ? `Put ${plural(s.sleepable, "background tab")} of ${s.site} to sleep` : "No background tabs of this site can sleep";
          const rows = [line(s.site, s.site, parts.join(", "), s.processes ? sizeText(s.memory) : "Asleep", sleep)];
          // The site's line says it all for a single tab.
          if (s.tabs > 1) {
            for (const t of s.list.slice(0, MOST_TABS)) {
              const one = button("Sleep", () => then(putToSleep(t.tab)));
              one.disabled = !t.sleepable;
              rows.push(line(null, t.title, null, t.asleep ? "Asleep" : sizeText(t.memory), one));
            }
            if (s.list.length > MOST_TABS) {
              rows.push(h(d, "div", { class: "row slim one-tab empty", text: `and ${plural(s.list.length - MOST_TABS, "more tab", "more tabs")}` }));
            }
          }
          return rows;
        })
      );
    } finally {
      drawing = false;
    }
  };
  const timer = setInterval(() => d.visibilityState === "visible" && draw(), 5000);
  whenForgotten(() => clearInterval(timer));
  draw();
  return card(
    "Memory by site and tab",
    lead("What each open site and tab uses. Tabs of one site share its code, styles and images, and that part is split evenly between them. A sleeping tab gives its memory back and loads again when you select it. Private windows aren't listed."),
    h(d, "div", { class: "row" }, h(d, "span", { class: "row-text" }, total, split), all),
    list
  );
}

// ---- languages ----

function languageName(code) {
  try {
    return new Intl.DisplayNames(["en"], { type: "language", languageDisplay: "standard" }).of(code) || code;
  } catch {
    return code;
  }
}

// Until someone sets it, the pref's default is kept in a locale file, and
// reading it as plain text gives the file's name. Without the file, the
// languages the web sees are the ones to show.
function languagesNow() {
  if (Services.prefs.prefHasUserValue("intl.accept_languages")) {
    return Services.prefs.getStringPref("intl.accept_languages");
  }
  try {
    return Services.prefs.getComplexValue("intl.accept_languages", Ci.nsIPrefLocalizedString).data;
  } catch {
    return Services.locale.webExposedLocales.join(", ");
  }
}

function acceptedLanguages() {
  return languagesNow()
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
}

function saveLanguages(list) {
  Services.prefs.setStringPref("intl.accept_languages", list.join(", "));
}

function websiteLanguages() {
  const ol = h(d, "ol", { class: "languages", "aria-label": "Languages for websites" });
  const draw = () => {
    const langs = acceptedLanguages();
    let dragged = -1;
    const move = (from, to) => {
      const next = [...acceptedLanguages()];
      if (to < 0 || to >= next.length || from === to) {
        return;
      }
      next.splice(to, 0, next.splice(from, 1)[0]);
      saveLanguages(next);
    };
    ol.replaceChildren(
      ...langs.map((code, i) => {
        const li = h(
          d,
          "li",
          { class: "row slim", draggable: "true", tabindex: "0", "data-language": code },
          h(d, "span", { class: "grip" }, glyph("grip")),
          h(d, "span", { class: "row-label", text: languageName(code) }),
          h(d, "button", { class: "icon-btn", title: `Remove ${languageName(code)}`, "aria-label": `Remove ${languageName(code)}`, onclick: () => saveLanguages(acceptedLanguages().filter((x) => x !== code)) }, glyph("x"))
        );
        li.addEventListener("dragstart", (e) => {
          dragged = i;
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", code);
        });
        li.addEventListener("dragover", (e) => e.preventDefault());
        li.addEventListener("drop", (e) => {
          e.preventDefault();
          move(dragged, i);
        });
        li.addEventListener("keydown", (e) => {
          if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
            e.preventDefault();
            move(i, i + (e.key === "ArrowUp" ? -1 : 1));
          }
        });
        return li;
      })
    );
  };
  watch(["intl.accept_languages"], draw);
  draw();
  return ol;
}

// Any of the languages Firefox knows websites by.
function addLanguageRow() {
  const select = h(d, "select", { class: "select", "aria-label": "Language to add" });
  const add = button("Add", () => saveLanguages([select.value, ...acceptedLanguages()]));
  const draw = () => {
    const have = new Set(acceptedLanguages().map((x) => x.toLowerCase()));
    const names = webContentLocales.filter((code) => !have.has(code.toLowerCase())).map((code) => [code, languageName(code)]);
    names.sort((a, b) => a[1].localeCompare(b[1]));
    select.replaceChildren(...names.map(([value, name]) => h(d, "option", { value, text: name })));
  };
  watch(["intl.accept_languages"], draw);
  draw();
  const row = h(d, "div", { class: "row" }, text("Add a language", "It goes first in the list."), select, add);
  row.dataset.setting = "languages.add";
  return row;
}

// The languages and sites the translation panel was told to leave alone, each
// with a way to take that back.
function neverTranslated() {
  const { TranslationsParent } = ChromeUtils.importESModule("resource://gre/actors/TranslationsParent.sys.mjs");
  // Read from the pref: TranslationsParent hears of a change after this does.
  const PREF = "browser.translations.neverTranslateLanguages";
  const languages = () => Services.prefs.getStringPref(PREF, "").split(",").map((x) => x.trim()).filter(Boolean);
  const label = text("Never translated", "Nothing yet. The translation panel's menu can leave out a language or a site.");
  const list = h(d, "div", { class: "site-list never-translated" });
  const line = (name, undo) => {
    const again = `Offer to translate ${name} again`;
    return h(d, "div", { class: "row slim" }, text(name), h(d, "button", { class: "icon-btn", title: again, "aria-label": again, onclick: undo }, glyph("x")));
  };
  const draw = () => {
    const lines = [
      ...languages().map((code) => line(languageName(code), () => Services.prefs.setStringPref(PREF, languages().filter((x) => x !== code).join(",")))),
      ...TranslationsParent.listNeverTranslateSites().map((origin) => line(origin.replace(/^https?:\/\//, ""), () => TranslationsParent.setNeverTranslateSiteByOrigin(false, origin))),
    ];
    list.replaceChildren(...lines);
    label.querySelector(".row-hint").toggleAttribute("data-gone", lines.length > 0);
  };
  watch([PREF], draw);
  Services.obs.addObserver(draw, "perm-changed");
  whenForgotten(() => Services.obs.removeObserver(draw, "perm-changed"));
  draw();
  return [h(d, "div", { class: "row" }, label), list];
}

// The languages Nimbus's own menus can use: the ones installed.
function interfaceLanguageRow() {
  const available = [...Services.locale.availableLocales];
  const requested = Services.locale.requestedLocales[0] || Services.locale.appLocaleAsBCP47;
  const names = available.map((code) => ({ value: code, label: languageName(code), prefs: { "intl.locale.requested": code } }));
  return choiceRow({
    id: "languages.interface",
    label: "Menus and messages in",
    hint: available.length > 1 ? "Nimbus restarts to switch." : `${languageName(available[0] || requested)} is the only language installed.`,
    aria: "Nimbus's language",
    options: names.length ? names : [{ value: requested, label: languageName(requested), prefs: { "intl.locale.requested": requested } }],
    // An empty request follows the system, which is the first language here.
    get: () => Math.max(0, names.findIndex((n) => n.value === (Services.locale.requestedLocales[0] || Services.locale.appLocaleAsBCP47))),
    states: [],
    watch: ["intl.locale.requested"],
    set: async (o) => {
      Services.prefs.setStringPref("intl.locale.requested", o.value);
      const restart = Services.prompt.confirm(chromeWin, "Restart Nimbus?", "Nimbus restarts to show its menus in this language.");
      if (restart) {
        Services.startup.quit(Ci.nsIAppStartup.eAttemptQuit | Ci.nsIAppStartup.eRestart);
      }
    },
  });
}

export function languagesCards() {
  return [
    card("Nimbus's language", interfaceLanguageRow()),
    card(
      "Languages for websites",
      lead("Sites that have several use the first one they offer. Drag to reorder."),
      websiteLanguages(),
      addLanguageRow()
    ),
    card(
      "Dates and numbers",
      switchRow({ id: "languages.regional", label: "Format them the way Windows does", hint: "Dates, times and numbers follow your Windows region, not Nimbus's language.", pref: "intl.regional_prefs.use_os_locales" })
    ),
    card(
      "Spelling and translation",
      switchRow({
        id: "languages.spelling",
        label: "Check spelling as you type",
        states: [
          { value: true, prefs: { "layout.spellcheckDefault": 1 } },
          { value: false, prefs: { "layout.spellcheckDefault": 0 } },
        ],
        extra: [button("Dictionaries", () => chromeWin.BrowserAddonUI.openAddonsMgr("addons://list/dictionary"))],
      }),
      switchRow({
        id: "languages.translate",
        label: "Offer to translate pages",
        hint: "Translation happens on this PC; pages aren't sent anywhere. Each language's model is downloaded once.",
        pref: "browser.translations.automaticallyPopup",
      }),
      ...neverTranslated()
    ),
  ];
}

// ---- accessibility ----

const GROUP = () => Services.locale.fontLanguageGroup;

function fontOptions() {
  const group = GROUP();
  const type = Services.prefs.getCharPref(`font.default.${group}`, "serif");
  const pref = `font.name.${type}.${group}`;
  const enumerator = Cc["@mozilla.org/gfx/fontenumerator;1"].createInstance(Ci.nsIFontEnumerator);
  let fonts = enumerator.EnumerateFonts(group, type);
  let fallback = enumerator.getDefaultFont(group, type);
  if (!fonts.length) {
    fonts = enumerator.EnumerateFonts(group, "");
    fallback = enumerator.getDefaultFont(group, "");
  }
  // The emoji font that comes with the browser isn't one to read in.
  fonts = fonts.filter((f) => !/^Twemoji/.test(f));
  return [{ value: "", label: fallback ? `${fallback} (default)` : "Default", prefs: { [pref]: "" } }, ...fonts.map((f) => ({ value: f, label: f, prefs: { [pref]: f } }))];
}

async function zoomRow() {
  const win = chromeWin;
  const { ZoomManager, ZoomUI } = win;
  let now = Math.round((await ZoomUI.getGlobalValue()) * 100);
  const values = ZoomManager.zoomValues.map((v) => Math.round(v * 100));
  return choiceRow({
    id: "access.zoom",
    label: "Zoom pages to",
    hint: "Ctrl and + or − changes one site at a time.",
    aria: "Default zoom",
    options: values.map((v) => ({ value: v, label: `${v}%`, prefs: {} })),
    get: () => Math.max(0, values.indexOf(now)),
    states: [],
    set: async (o) => {
      now = o.value;
      // The default zoom lives in content prefs, for private windows too.
      const cps2 = Cc["@mozilla.org/content-pref/service;1"].getService(Ci.nsIContentPrefService2);
      await new Promise((resolve, reject) => cps2.setGlobal("browser.content.full-zoom", o.value / 100, Cu.createLoadContext(), { handleCompletion: resolve, handleError: reject }));
    },
  });
}

// The font and its size are one line, as the design draws them.
function fontRow(sizes, group) {
  const sizeRow = choiceRow({
    id: "access.fontSize",
    label: "Text size",
    aria: "Default size",
    options: sizes.map((n) => ({ value: n, label: String(n), prefs: { [`font.size.variable.${group}`]: n } })),
  });
  const row = choiceRow({ id: "access.font", label: "Pages use", aria: "Default font", options: fontOptions(), sample: 3 });
  row.append(sizeRow.querySelector("select"));
  return row;
}

export async function accessibilityCards() {
  const group = GROUP();
  const sizes = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 20, 22, 24, 26, 28, 30, 32, 34, 36, 40, 44, 48, 56, 64, 72];
  const smallest = [0, 9, 10, 12, 14, 16, 18, 20, 24];
  const colors = [
    { value: 0, label: "Match Windows", prefs: { "browser.display.document_color_use": 0 } },
    { value: 1, label: "The page's own", prefs: { "browser.display.document_color_use": 1 } },
    { value: 2, label: "My colors", prefs: { "browser.display.document_color_use": 2 } },
  ];
  return [
    card(
      "Size",
      await zoomRow(),
      switchRow({ id: "access.zoomText", label: "Zoom text only", hint: "Images stay their size.", pref: "browser.zoom.full", invert: true }),
      choiceRow({
        id: "access.smallest",
        label: "Smallest text",
        hint: "Text smaller than this is made bigger.",
        options: smallest.map((n) => ({ value: n, label: n ? `${n}` : "None", prefs: { [`font.minimum-size.${group}`]: n } })),
      })
    ),
    card(
      "Fonts",
      fontRow(sizes, group),
      switchRow({
        id: "access.siteFonts",
        label: "Let sites pick their own fonts",
        hint: "Turned off, every page uses the font above.",
        states: [
          { value: true, prefs: { "browser.display.use_document_fonts": 1 } },
          { value: false, prefs: { "browser.display.use_document_fonts": 0 } },
        ],
      }),
      actionRow({ label: "Fonts for each script, and more", buttons: [dialogButton("Advanced", `${DIALOGS}fonts.xhtml`, [], { features: "resizable=no" })] })
    ),
    card(
      "Seeing and moving around",
      choiceRow({ id: "access.colors", label: "Page colors", hint: "\"Match Windows\" follows high contrast when it's on.", options: colors }),
      actionRow({ label: "Text and link colors", hint: "Used when page colors are \"My colors\".", buttons: [dialogButton("Choose colors", `${DIALOGS}colors.xhtml`, [], { features: "resizable=no" })] }),
      switchRow({ id: "access.caret", label: "Move through pages with a cursor", hint: "Like in a document. F7 turns it on and off.", pref: "accessibility.browsewithcaret" }),
      switchRow({ id: "access.typeahead", label: "Search as you type", hint: "Typing on a page finds the text.", pref: "accessibility.typeaheadfind" }),
      switchRow({
        id: "access.motion",
        label: "Less motion",
        hint: "Follows Windows' animation setting. Also stills the painting.",
        states: [
          { value: true, prefs: { "ui.prefersReducedMotion": 1, "nimbus.motion": false } },
          { value: false, prefs: { "ui.prefersReducedMotion": CLEAR, "nimbus.motion": true } },
        ],
        // The painting can also be stilled from Appearance.
        get: () => Services.prefs.getIntPref("ui.prefersReducedMotion", 0) === 1 || !Services.prefs.getBoolPref("nimbus.motion", true),
        set: (on) => {
          if (on) {
            Services.prefs.setIntPref("ui.prefersReducedMotion", 1);
          } else {
            Services.prefs.clearUserPref("ui.prefersReducedMotion");
          }
          Services.prefs.setBoolPref("nimbus.motion", !on);
        },
        watch: ["ui.prefersReducedMotion", "nimbus.motion"],
      }),
      switchRow({ id: "access.underline", label: "Always underline links", pref: "layout.css.always_underline_links" }),
      switchRow({ id: "access.smooth", label: "Smooth scrolling", pref: "general.smoothScroll" }),
      switchRow({ id: "access.autoscroll", label: "Scroll with the middle button", hint: "Click the wheel and move the mouse.", pref: "general.autoScroll" }),
      switchRow({ id: "access.osk", label: "Show the touch keyboard when needed", pref: "ui.osk.enabled" }),
      switchRow({ id: "access.refresh", label: "Ask before a page reloads or redirects itself", pref: "accessibility.blockautorefresh" })
    ),
  ];
}

// ---- media, beyond Nimbus's own switches ----

export function mediaRows() {
  return [
    switchRow({ id: "media.drm", label: "Play protected video", hint: "Netflix and others. Nimbus gets the Widevine module from Google the first time a site asks.", aria: "Play DRM-controlled content", pref: "media.eme.enabled" }),
    switchRow({ id: "media.pip", label: "Picture-in-picture button on videos", pref: "media.videocontrols.picture-in-picture.video-toggle.enabled" }),
    switchRow({ id: "media.pipSwitch", label: "Pop a video out when you switch tabs", pref: "media.videocontrols.picture-in-picture.enable-when-switching-tabs.enabled" }),
    switchRow({ id: "media.keys", label: "Play and pause with media keys", hint: "On the keyboard or a headset.", pref: "media.hardwaremediakeys.enabled" }),
  ];
}
