/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Tab search: one field that finds any open tab, in every workspace and every
// window, brings back tabs closed lately, and closes extra copies of a page.
// Opened with Ctrl+Shift+A or from a tab's right-click menu. It is built the
// first time it opens; while it's closed it keeps no rows and listens to
// nothing.

import { h, icon } from "chrome://browser/content/nimbus/dom.mjs";

const { SessionStore } = ChromeUtils.importESModule("moz-src:///browser/components/sessionstore/SessionStore.sys.mjs");
const { TabStateFlusher } = ChromeUtils.importESModule("moz-src:///browser/components/sessionstore/TabStateFlusher.sys.mjs");
const { inUse } = ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusSites.sys.mjs");
const { PrivateBrowsingUtils } = ChromeUtils.importESModule("resource://gre/modules/PrivateBrowsingUtils.sys.mjs");

try {
  ChromeUtils.registerWindowActor("NimbusTabSearch", {
    // It only answers, so the window's side needs no code of its own.
    child: { esModuleURI: "chrome://browser/content/nimbus/NimbusTabSearchChild.sys.mjs" },
    allFrames: true,
    // The answer is a yes or a no.
    safeForUntrustedWebProcess: true,
  });
} catch {
  // Already registered by an earlier window.
}

const NIMBUS_PAGES = "chrome://browser/content/nimbus/";
const BLANK = ["about:blank", "about:home", "about:newtab", "about:privatebrowsing", `${NIMBUS_PAGES}newtab.html`];
const CLOSED_SHOWN = 5;
const PAGE_STEP = 8;
const TAB_EVENTS = ["TabOpen", "TabClose", "TabSelect", "TabAttrModified", "TabPinned", "TabUnpinned", "TabBrowserDiscarded", "TabBrowserInserted"];
const TOPICS = ["sessionstore-closed-objects-changed", "browser-delayed-startup-finished", "domwindowclosed"];

// ---- matching ----

// Letters that don't come apart into a plain letter and an accent.
const PLAIN = { ß: "ss", æ: "ae", œ: "oe", ø: "o", ł: "l", đ: "d", ı: "i" };

// The same text without capitals and accents, so "resume" finds "Résumé".
export function fold(text) {
  return String(text || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[ßæœøłđı]/g, (c) => PLAIN[c]);
}

// 2 when a word in the text starts with what was typed, 1 when it's only in
// the middle of one, 0 when it isn't there. Nearly every address has a word
// that starts with "com" or "org", so an address's ending counts as a middle.
function place(text, typed, ending = null) {
  let at = text.indexOf(typed);
  if (at < 0) {
    return 0;
  }
  for (; at >= 0; at = text.indexOf(typed, at + 1)) {
    const inEnding = ending && at >= ending[0] && at < ending[1];
    if (!inEnding && (at === 0 || !/[\p{L}\p{N}]/u.test(text[at - 1]))) {
      return 2;
    }
  }
  return 1;
}

// The items that have every typed word in their title or address, best first:
// starts of words before middles, then the most recently used. The tab you're
// already on comes after its equals, since it's the one you aren't looking for.
export function best(items, words) {
  const found = [];
  for (const item of items) {
    let score = 0;
    for (const word of words) {
      const s = Math.max(place(item.words, word), place(item.address, word, item.ending));
      score = s && score >= 0 ? score + s : -1;
    }
    if (score >= 0) {
      found.push({ item, score });
    }
  }
  found.sort((a, b) => b.score - a.score || !!a.item.here - !!b.item.here || b.item.at - a.item.at);
  return found.map((x) => x.item);
}

// ---- tabs ----

// The address as people read it: no https:// or www., no %C3%A9.
function addressOf(uri) {
  const text = uri.displaySpec.slice(0, 500).replace(/^https?:\/\/(www\.)?/i, "");
  try {
    return decodeURI(text);
  } catch {
    return text;
  }
}

// Where ".com" or ".co.uk" starts and stops in a folded address.
function endingOf(uri) {
  try {
    const host = uri.displayHost.replace(/^www\./, "");
    const ending = Services.eTLD.getPublicSuffix(uri);
    return [fold(host.slice(0, -ending.length)).length, fold(host).length];
  } catch {
    // An IP address, "localhost" or not a web page.
    return null;
  }
}

function siteOf(uri) {
  if (uri.spec.startsWith(NIMBUS_PAGES)) {
    return "Nimbus";
  }
  if (uri.schemeIs("about")) {
    return `about:${uri.filePath}`;
  }
  if (uri.schemeIs("moz-extension")) {
    return WebExtensionPolicy.getByURI(uri)?.name || "Extension";
  }
  if (uri.schemeIs("file")) {
    return "This PC";
  }
  try {
    return uri.displayHostPort.replace(/^www\./, "") || `${uri.scheme}:`;
  } catch {
    return `${uri.scheme}:`;
  }
}

// An icon that can be drawn without asking the web for it again.
function iconOf(image, uri) {
  return /^(https?|moz-remote-image):/.test(image || "") ? `page-icon:${uri.spec}` : image || null;
}

function itemOf(uri, title, more) {
  return { uri, title, site: siteOf(uri), words: fold(title), address: fold(addressOf(uri)), ending: endingOf(uri), ...more };
}

// The tab on show in a window was last used when that window was last in
// front, not now.
function lastUsed(tab) {
  return (tab.selected ? tab.lastSeenActive : tab.lastAccessed) || 0;
}

// ---- duplicates ----

// Whether closing this copy of a page leaves what you're doing alone. What
// was typed in the page takes longer to find out: see halfWritten.
function mayClose(tab) {
  const onShow = tab.selected || tab.splitview?.tabs.some((t) => t.selected);
  return !(tab.pinned || tab.closing || onShow || inUse(tab) || (tab.linkedPanel && tab.linkedBrowser.hasBeforeUnload));
}

function savedText(form) {
  if (!form) {
    return false;
  }
  const values = [...Object.values(form.id || {}), ...Object.values(form.xpath || {})];
  return !!form.innerHTML || values.some((v) => (typeof v === "string" ? v.trim() : v?.type === "file")) || (form.children || []).some(savedText);
}

// What `promise` gives, or `late` when a page takes longer than a second.
function inTime(promise, late) {
  return Promise.race([promise, new Promise((r) => setTimeout(r, 1000, late))]);
}

// Asks the page, or for a sleeping tab what was kept when it fell asleep. A
// page that doesn't answer in a second is left alone.
async function halfWritten(tab) {
  try {
    if (!tab.linkedPanel) {
      return savedText(JSON.parse(SessionStore.getTabState(tab)).formdata);
    }
    const frames = tab.linkedBrowser.browsingContext.getAllBrowsingContextsInSubtree().filter((bc) => bc.currentWindowGlobal);
    const answers = Promise.all(frames.map((bc) => bc.currentWindowGlobal.getActor("NimbusTabSearch").sendQuery("Written")));
    return (await inTime(answers, [true])).some(Boolean);
  } catch {
    return true;
  }
}

function closedIn(win) {
  try {
    return SessionStore.getClosedTabDataForWindow(win);
  } catch {
    // A window Firefox isn't keeping the session of yet.
    return [];
  }
}

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---- the panel ----

export class TabSearch {
  constructor(win) {
    this.win = win;
    this.doc = win.document;
    this.private = PrivateBrowsingUtils.isWindowPrivate(win);
    this.ids = 0;
    this.empty();
    this.build();
    win.addEventListener("unload", () => this.hide(false), { once: true });
  }

  empty() {
    this.tabs = [];
    this.closed = [];
    this.shown = [];
    this.active = null;
    this.extra = [];
    this.undo = null;
    this.before = null;
    // The row of each tab, kept while the panel is open so typing only has
    // to put rows in order.
    this.rows = new Map();
    this.items = new WeakMap();
  }

  build() {
    const d = this.doc;
    this.field = h(d, "input", {
      class: "ts-input",
      type: "text",
      placeholder: "Search tabs",
      autocomplete: "off",
      spellcheck: "false",
      role: "combobox",
      "aria-label": "Search tabs",
      "aria-expanded": "true",
      "aria-controls": "nimbus-tabsearch-list",
      "aria-autocomplete": "list",
      "aria-description": "Up and Down move, Enter goes to the tab, Shift+Delete closes it",
    });
    this.field.addEventListener("input", () => this.draw());
    this.list = h(d, "div", { id: "nimbus-tabsearch-list", class: "ts-list", role: "listbox", "aria-label": "Tabs", tabindex: "-1" });
    this.closedLabel = h(d, "div", { id: "nimbus-tabsearch-closed", class: "ts-label", role: "presentation", text: "Recently closed" });
    this.closedGroup = h(d, "div", { role: "group", "aria-labelledby": "nimbus-tabsearch-closed" });
    this.none = h(d, "p", { class: "ts-none", hidden: true, text: "No tabs match" });
    this.foot = h(d, "div", { class: "ts-foot", hidden: true });
    this.status = h(d, "div", { class: "ts-status", role: "status" });
    this.cross = h(d, "span", { class: "ts-close", title: "Close tab (Shift+Delete)", "aria-hidden": "true" }, icon(d, "close", 13));
    this.moon = h(d, "span", { class: "ts-asleep", role: "img", title: "Asleep", "aria-label": "Asleep" }, icon(d, "moon", 14));
    this.card = h(d, "div", { class: "ts-card", role: "dialog", "aria-modal": "true", "aria-label": "Search tabs" }, h(d, "div", { class: "ts-field" }, icon(d, "search", 16), this.field), this.list, this.none, this.foot, this.status);
    this.root = h(d, "div", { id: "nimbus-tabsearch", hidden: true }, this.card);
    this.root.addEventListener("click", (e) => this.click(e));
    this.root.addEventListener("auxclick", (e) => this.click(e));
    // A click on a row or a button leaves the cursor in the field.
    this.root.addEventListener("mousedown", (e) => e.target !== this.field && e.preventDefault());
    this.root.addEventListener("keydown", (e) => this.key(e));
    // Ctrl+L, Ctrl+F and the like take the cursor elsewhere in the window.
    this.root.addEventListener("focusout", (e) => e.relatedTarget && !this.root.contains(e.relatedTarget) && this.hide(false));
    d.getElementById("browser").parentNode.append(this.root);
  }

  get isOpen() {
    return !this.root.hidden;
  }

  toggle() {
    if (this.isOpen) {
      this.hide();
    } else {
      this.show();
    }
  }

  show() {
    if (this.isOpen || this.doc.documentElement.hasAttribute("inDOMFullscreen")) {
      return;
    }
    // The full player covers the window and takes the keys.
    this.win.gNimbus.player?.hide();
    this.before = this.doc.activeElement;
    this.root.hidden = false;
    this.field.focus();
    this.watch();
    this.refresh();
  }

  // `back` puts the cursor where it was; not when it's going somewhere new.
  hide(back = true) {
    if (!this.isOpen) {
      return;
    }
    const before = this.before;
    this.unwatch();
    this.root.hidden = true;
    this.field.value = "";
    this.status.textContent = "";
    this.list.replaceChildren();
    this.closedGroup.replaceChildren();
    this.empty();
    this.drawFoot();
    if (back) {
      const page = this.win.gBrowser.selectedBrowser;
      (before?.isConnected && before !== this.doc.body ? before : page).focus();
    }
  }

  // ---- what there is ----

  // The windows it looks in: every normal one, or for a private window only
  // itself, so private tabs never show up anywhere else.
  windows() {
    if (this.private) {
      return [this.win];
    }
    return [...Services.wm.getEnumerator("navigator:browser")].filter((w) => w === this.win || (!w.closed && w.gBrowser && w.toolbar.visible && !PrivateBrowsingUtils.isWindowPrivate(w)));
  }

  // The name of a tab's workspace, when it isn't the one you're in.
  workspaceOf(win, tab) {
    const here = this.win.gNimbus.workspaces;
    const there = win.gNimbus?.workspaces;
    if (this.private || !here || !there || tab.pinned) {
      return "";
    }
    const id = there.of(tab);
    return id === here.currentId ? "" : there.list.find((w) => w.id === id).name;
  }

  openTabs() {
    const items = [];
    for (const win of this.windows()) {
      for (const tab of win.gBrowser.tabs) {
        if (tab.closing || tab === win.FirefoxViewHandler?.tab) {
          continue;
        }
        // Reading the address and the icon doesn't wake a sleeping tab.
        const uri = tab.linkedBrowser.currentURI;
        items.push(
          itemOf(uri, tab.label, {
            win,
            tab,
            here: win === this.win && tab.selected,
            at: lastUsed(tab),
            asleep: !tab.linkedPanel,
            workspace: this.workspaceOf(win, tab),
            icon: iconOf(tab.getAttribute("image"), uri),
          })
        );
      }
    }
    return items;
  }

  closedTabs() {
    const list = this.windows().flatMap(closedIn);
    if (!this.private) {
      list.push(...SessionStore.getClosedTabDataFromClosedWindows());
    }
    const items = [];
    const seen = new Set();
    for (const t of list.sort((a, b) => b.closedAt - a.closedAt)) {
      const { entries, index } = t.state;
      const url = (entries[(index || entries.length) - 1] || entries.at(-1))?.url;
      if (!url || seen.has(url) || BLANK.includes(url)) {
        continue;
      }
      seen.add(url);
      try {
        const uri = Services.io.newURI(url);
        items.push(itemOf(uri, t.title || url, { closedId: t.closedId, from: t.sourceClosedId, at: t.closedAt, icon: iconOf(t.image, uri) }));
      } catch {
        // An address this version can't read.
      }
    }
    return items;
  }

  refresh() {
    this.tabs = this.openTabs();
    this.closed = this.closedTabs();
    this.draw(true);
    this.findDuplicates();
  }

  // Follows the tabs while the panel is open, and only then.
  watch() {
    this.watched = this.windows();
    for (const win of this.watched) {
      TAB_EVENTS.forEach((type) => win.gBrowser.tabContainer.addEventListener(type, this));
      win.addEventListener("DOMWillOpenModalDialog", this);
    }
    TOPICS.forEach((topic) => Services.obs.addObserver(this, topic));
  }

  unwatch() {
    for (const win of this.watched) {
      TAB_EVENTS.forEach((type) => win.gBrowser?.tabContainer.removeEventListener(type, this));
      win.removeEventListener("DOMWillOpenModalDialog", this);
    }
    this.watched = [];
    TOPICS.forEach((topic) => Services.obs.removeObserver(this, topic));
    this.win.clearTimeout(this.timer);
    this.timer = 0;
  }

  handleEvent(e) {
    if (e.type === "DOMWillOpenModalDialog") {
      // The page being closed asks first, or the page behind has something
      // to say: that needs the window more than this does.
      const win = e.currentTarget;
      const asks = this.busy && win.gBrowser.getTabForBrowser(e.target) === this.busy;
      if (asks || e.target === this.win.gBrowser.selectedBrowser) {
        this.hide(false);
        win.focus();
      }
      return;
    }
    // Another tab came up in this window, by Ctrl+T or Ctrl+Tab, say.
    if (e.type === "TabSelect" && !this.busy && e.target.ownerDocument === this.doc) {
      this.hide(false);
      return;
    }
    this.later();
  }

  observe(subject, topic) {
    if (topic === "browser-delayed-startup-finished") {
      this.unwatch();
      this.watch();
    }
    this.later();
  }

  // Loading pages change their tabs many times a second.
  later() {
    this.timer ||= this.win.setTimeout(() => {
      this.timer = 0;
      this.refresh();
    }, 120);
  }

  // ---- the list ----

  draw(keep = false) {
    // An address pasted whole matches without its https:// and www.
    const typed = this.field.value.trim().replace(/^(https?:\/\/)?(www\.)?/i, "");
    const words = fold(typed).split(/\s+/).filter(Boolean);
    const open = best(this.tabs, words);
    const closed = best(this.closed, words).slice(0, CLOSED_SHOWN);
    const was = this.active;
    const wasAt = this.shown.indexOf(was);
    this.shown = [...open, ...closed];
    this.closedGroup.replaceChildren(this.closedLabel, ...closed.map((x) => this.rowOf(x)));
    this.list.replaceChildren(...open.map((x) => this.rowOf(x)), ...(closed.length ? [this.closedGroup] : []));
    this.list.hidden = !this.shown.length;
    this.none.hidden = !!this.shown.length;
    // The same tab stays picked when the tabs change under it, or the one
    // that took its place.
    const same = keep && was ? this.shown.findIndex((x) => x.key === was.key) : -1;
    this.pick(same >= 0 ? same : keep ? Math.max(0, wasAt) : 0);
    if (!keep) {
      this.list.scrollTop = 0;
      this.status.textContent = this.shown.length ? count(open.length, "tab") : "No tabs match";
    }
  }

  rowOf(item) {
    item.key = item.tab || item.closedId;
    const looks = [item.title, item.uri.spec, item.icon, item.workspace, item.asleep].join("\n");
    let kept = this.rows.get(item.key);
    if (kept?.looks !== looks) {
      kept = { looks, row: this.makeRow(item) };
      this.rows.set(item.key, kept);
    }
    this.items.set(kept.row, item);
    item.row = kept.row;
    return kept.row;
  }

  makeRow(item) {
    const d = this.doc;
    const letter = () => h(d, "span", { class: "ts-icon ts-letter", "aria-hidden": "true", text: item.site.charAt(0).toUpperCase() });
    const picture = item.icon ? h(d, "img", { class: "ts-icon", src: item.icon, alt: "" }) : letter();
    if (item.icon) {
      picture.addEventListener("error", () => picture.replaceWith(letter()), { once: true });
    }
    return h(
      d,
      "div",
      { id: `nimbus-tabsearch-${++this.ids}`, class: "ts-row", role: "option", "aria-selected": "false", title: `${item.title}\n${addressOf(item.uri)}` },
      picture,
      h(d, "span", { class: "ts-text" }, h(d, "span", { class: "ts-title", text: item.title }), h(d, "span", { class: "ts-site", text: item.site })),
      item.asleep ? this.moon.cloneNode(true) : null,
      item.workspace ? h(d, "span", { class: "ts-workspace", title: `In ${item.workspace}`, text: item.workspace }) : null,
      item.tab ? this.cross.cloneNode(true) : null
    );
  }

  pick(at) {
    this.active?.row?.setAttribute("aria-selected", "false");
    this.active = this.shown[at] || this.shown.at(-1) || null;
    if (!this.active) {
      this.field.removeAttribute("aria-activedescendant");
      return;
    }
    const { row } = this.active;
    row.setAttribute("aria-selected", "true");
    row.scrollIntoView({ block: "nearest" });
    this.field.setAttribute("aria-activedescendant", row.id);
  }

  // Past either end, one step comes round to the other; a page stops there.
  step(by) {
    const n = this.shown.length;
    if (n) {
      const to = this.shown.indexOf(this.active) + by;
      this.pick(Math.abs(by) === 1 ? (to + n) % n : Math.min(n - 1, Math.max(0, to)));
    }
  }

  // ---- hands ----

  key(e) {
    // Enter and Escape that belong to typing in Chinese, Japanese or Korean.
    if (e.isComposing) {
      return;
    }
    const inField = e.target === this.field;
    const steps = { ArrowDown: 1, ArrowUp: -1, PageDown: PAGE_STEP, PageUp: -PAGE_STEP };
    // Some systems keep Ctrl+Shift+A in a text field for themselves, so the
    // shortcut that opened this wouldn't close it.
    const shortcut = e.key === "A" && e.ctrlKey && e.shiftKey && !e.altKey;
    if (e.key === "Escape" || shortcut) {
      this.hide();
    } else if (e.key === "Tab" && !e.ctrlKey) {
      this.turn();
    } else if (steps[e.key] && !e.shiftKey && !e.ctrlKey && !e.altKey) {
      this.field.focus();
      this.step(steps[e.key]);
    } else if (e.key === "Enter" && inField) {
      this.go(this.active);
    } else if (e.key === "Delete" && inField && (e.shiftKey || !this.field.value)) {
      // Held down it would empty the window.
      if (!e.repeat) {
        this.close(this.active);
      }
    } else {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  }

  // Tab goes between the field and the button under the list.
  turn() {
    const button = this.foot.querySelector("button");
    (button && this.doc.activeElement === this.field ? button : this.field).focus();
  }

  click(e) {
    if (e.target === this.root) {
      this.hide();
      return;
    }
    const item = this.items.get(e.target.closest(".ts-row"));
    if (!item || e.button === 2) {
      return;
    }
    if (e.button === 1 || e.target.closest(".ts-close")) {
      this.close(item);
    } else {
      this.go(item);
    }
  }

  go(item) {
    if (!item) {
      return;
    }
    this.hide(false);
    if (item.tab) {
      this.goToTab(item);
    } else {
      this.reopen(item);
    }
    this.win.gBrowser.selectedBrowser.focus();
    if (item.win && item.win !== this.win && !item.win.closed) {
      if (item.win.windowState === item.win.STATE_MINIMIZED) {
        item.win.restore();
      }
      item.win.focus();
    }
  }

  // Selecting a tab of another workspace switches to it: see workspaces.mjs.
  goToTab({ win, tab }) {
    if (!win.closed && !tab.closing) {
      win.gBrowser.selectedTab = tab;
    }
  }

  reopen({ closedId, from }) {
    const tab = from === undefined ? SessionStore.undoCloseById(closedId, this.private, this.win) : SessionStore.undoClosedTabFromClosedWindow({ sourceClosedId: from }, closedId, this.win);
    // It comes back in the workspace it was closed in.
    const ws = this.win.gNimbus.workspaces;
    if (tab && ws?.ready && !tab.pinned && ws.of(tab) !== ws.currentId) {
      ws.switchTo(ws.of(tab), tab);
    }
  }

  close(item) {
    if (!item?.tab || item.tab.closing) {
      return;
    }
    const { win, tab } = item;
    // This window's last tab leaves a new tab, so the panel can stay.
    const options = win === this.win ? { animate: false, closeWindowWithLastTab: false } : { animate: false };
    this.quietly(tab, () => win.gBrowser.removeTab(tab, options));
    if (this.isOpen) {
      // A new tab in the place of the last one takes the cursor with it.
      this.field.focus();
      this.refresh();
      this.status.textContent = `Closed ${item.title}`;
    }
  }

  // Runs something that selects other tabs on the way without taking that
  // for you leaving the panel. `tab` is the one being closed, if any.
  quietly(tab, fn) {
    this.busy = tab || true;
    try {
      fn();
    } finally {
      this.busy = null;
    }
  }

  // ---- duplicates ----

  // Every copy of a page but the one used last, leaving out the tabs that
  // have to stay. No more at once than can be brought back.
  duplicates() {
    const seen = new Set();
    const extra = [];
    for (const item of this.tabs.toSorted((a, b) => b.at - a.at)) {
      const { spec } = item.uri;
      if (BLANK.includes(spec)) {
        continue;
      }
      const page = `${item.tab.userContextId} ${spec}`;
      if (seen.has(page) && mayClose(item.tab)) {
        extra.push(item);
      }
      seen.add(page);
    }
    return extra;
  }

  // The duplicates that nobody has written in either. Shows how many there are,
  // unless something changed and a newer look is on its way.
  async findDuplicates() {
    const turn = (this.lookup = {});
    const found = this.duplicates();
    const written = await Promise.all(found.map((x) => halfWritten(x.tab)));
    const extra = found.filter((x, i) => !written[i]).slice(0, Services.prefs.getIntPref("browser.sessionstore.max_tabs_undo", 25));
    if (turn === this.lookup && this.isOpen) {
      this.extra = extra;
      this.drawFoot();
    }
    return extra;
  }

  drawFoot() {
    const d = this.doc;
    const focused = this.foot.contains(d.activeElement);
    const n = this.undo ? this.undo.tabs : this.extra.length;
    const button = (label, onclick) => h(d, "button", { class: "ts-action", onclick }, label);
    if (this.undo) {
      this.foot.replaceChildren(h(d, "span", { class: "ts-done", text: `Closed ${count(n, "duplicate tab")}` }), button("Undo", () => this.undoDuplicates()));
    } else {
      this.foot.replaceChildren(button(`Close ${count(n, "duplicate tab")}`, () => this.closeDuplicates()));
    }
    this.foot.hidden = !n;
    if (focused) {
      (n ? this.foot.querySelector("button") : this.field).focus();
    }
  }

  async closeDuplicates() {
    // A double click is one click.
    if (this.sweeping) {
      return;
    }
    this.sweeping = true;
    try {
      // Someone may have typed in one of them since the button was drawn.
      this.tabs = this.openTabs();
      const extra = await this.findDuplicates();
      // A page is only sure to be among the closed tabs, to be brought back
      // from there, once it has handed over what it has open.
      await inTime(Promise.all(extra.filter((x) => x.tab.linkedPanel).map((x) => TabStateFlusher.flush(x.tab.linkedBrowser))));
      if (this.isOpen) {
        this.sweep(extra.filter((x) => !x.win.closed && mayClose(x.tab)));
      }
    } finally {
      this.sweeping = false;
    }
  }

  sweep(extra) {
    const undo = { tabs: 0, windows: [] };
    for (const [win, items] of Map.groupBy(extra, (x) => x.win)) {
      const before = new Set(closedIn(win).map((t) => t.closedId));
      this.quietly(null, () => win.gBrowser.removeTabs(items.map((x) => x.tab), { animate: false, suppressWarnAboutClosingWindow: true }));
      const closed = closedIn(win).filter((t) => !before.has(t.closedId));
      undo.windows.push({ win, closed: closed.map((t) => ({ id: t.closedId, at: t.state.lastAccessed })) });
      undo.tabs += closed.length;
    }
    this.undo = undo.tabs ? undo : null;
    this.extra = [];
    this.refresh();
    this.drawFoot();
    this.status.textContent = `Closed ${count(undo.tabs, "duplicate tab")}`;
  }

  undoDuplicates() {
    const { tabs, windows } = this.undo;
    this.undo = null;
    for (const { win, closed } of windows) {
      if (!win.closed) {
        this.quietly(null, () => this.bringBack(win, closed));
      }
    }
    this.refresh();
    this.drawFoot();
    this.status.textContent = `Brought back ${count(tabs, "tab")}`;
  }

  // Firefox selects each tab it brings back. These go back where they were,
  // as old as they were, and out of sight if that's another workspace.
  bringBack(win, closed) {
    const gb = win.gBrowser;
    const here = gb.selectedTab;
    const back = closed.map(({ id, at }) => [SessionStore.undoCloseById(id, this.private, win), at]);
    gb.selectedTab = here;
    back.forEach(([tab, at]) => tab?.updateLastAccessed(at));
    const ws = win.gNimbus?.workspaces;
    if (ws?.ready) {
      ws.switchTo(ws.currentId, here);
    }
  }
}
