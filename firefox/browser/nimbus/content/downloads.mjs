/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The Nimbus downloads page. It reads the same downloads Firefox's Library
// does (session downloads and, outside private windows, the ones in history),
// listens to them live, and acts through Firefox's own download commands, so
// unblocking, deleting, retrying and the rest behave as they do there. Only
// what is drawn is new.

import { h } from "chrome://browser/content/nimbus/dom.mjs";
import { effectiveScene, sceneOf, inkOn } from "chrome://browser/content/nimbus/scenes.mjs";

const { Downloads } = ChromeUtils.importESModule("resource://gre/modules/Downloads.sys.mjs");
const { DownloadsCommon } = ChromeUtils.importESModule("moz-src:///browser/components/downloads/DownloadsCommon.sys.mjs");
const { DownloadsViewUI } = ChromeUtils.importESModule("moz-src:///browser/components/downloads/DownloadsViewUI.sys.mjs");
const { DownloadUtils } = ChromeUtils.importESModule("resource://gre/modules/DownloadUtils.sys.mjs");
const { PlacesUtils } = ChromeUtils.importESModule("resource://gre/modules/PlacesUtils.sys.mjs");
const { PrivateBrowsingUtils } = ChromeUtils.importESModule("resource://gre/modules/PrivateBrowsingUtils.sys.mjs");
const { FileUtils } = ChromeUtils.importESModule("resource://gre/modules/FileUtils.sys.mjs");
const { BrowserUtils } = ChromeUtils.importESModule("resource://gre/modules/BrowserUtils.sys.mjs");

const d = document;
let chromeWin = window.browsingContext.topChromeWindow;
// Dragged into another window, the tab takes this page along.
window.addEventListener("focus", () => (chromeWin = window.browsingContext.topChromeWindow));
// A private window shows its own downloads and none from history, as
// Firefox's private about:downloads does; every other window shows the
// session's downloads together with the ones in history.
const isPrivate = PrivateBrowsingUtils.isContentWindowPrivate(window);
const SEP = " · ";
const CS = DownloadsCommon;

const $ = (id) => d.getElementById(id);
const els = {
  search: $("search"),
  clear: $("clear"),
  folder: $("open-folder"),
  groups: $("groups"),
  empty: $("empty"),
  emptyTitle: $("empty-title"),
  emptyText: $("empty-text"),
  where: $("where"),
  settings: $("settings"),
  menu: $("menu"),
  note: $("private-note"),
};

// ---- look ------------------------------------------------------------------

function applyTone() {
  const win = chromeWin && chromeWin.gNimbus;
  const prefs = Services.prefs;
  const id = win && win.sceneId ? win.sceneId() : effectiveScene(prefs.getStringPref("nimbus.scene", "meadow"));
  const scene = sceneOf(id);
  const root = d.documentElement;
  const wall = ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusWallpapers.sys.mjs").NimbusWallpapers.get(id);
  root.dataset.tone = wall ? wall.tone : scene.tone;
  root.dataset.feel = scene.feel || "calm";
  root.dataset.shape = scene.shape || "default";
  root.dataset.type = scene.type || "default";
  root.toggleAttribute("data-still", !(win ? win.motion() : prefs.getBoolPref("nimbus.motion", true)));
  const accent = (wall && wall.accent) || scene.accent;
  root.style.setProperty("--accent", accent);
  root.style.setProperty("--on-accent", inkOn(accent));
}

const ICONS = {
  cancel: '<path d="m3 3 8 8M11 3l-8 8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" fill="none"/>',
  folder: '<path d="M2 4.5a1 1 0 0 1 1-1h3.2l1.3 1.5H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4.5Z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>',
  more: '<circle cx="3.5" cy="8" r="1.2" fill="currentColor"/><circle cx="8" cy="8" r="1.2" fill="currentColor"/><circle cx="12.5" cy="8" r="1.2" fill="currentColor"/>',
};

function icon(name, size) {
  const svg = d.createElementNS("http://www.w3.org/2000/svg", "svg");
  const box = name === "cancel" ? 14 : 16;
  svg.setAttribute("viewBox", `0 0 ${box} ${box}`);
  svg.setAttribute("width", size || box);
  svg.setAttribute("height", size || box);
  svg.setAttribute("aria-hidden", "true");
  const parsed = new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg">${ICONS[name]}</svg>`, "image/svg+xml");
  for (const child of [...parsed.documentElement.childNodes]) {
    svg.append(d.importNode(child, true));
  }
  return svg;
}

// ---- words and numbers -----------------------------------------------------

const KINDS = {
  archive: "zip 7z rar gz tgz tar xz bz2 zst cab iso img".split(" "),
  program: "exe msi msix msixbundle appx appxbundle bat cmd ps1 apk dmg pkg deb rpm jar appimage vbs scr com".split(" "),
  document: "pdf doc docx odt rtf txt md xls xlsx ods csv ppt pptx odp epub mobi tex json xml html htm".split(" "),
  image: "jpg jpeg png gif webp svg bmp ico avif heic tif tiff raw psd".split(" "),
  media: "mp3 wav flac ogg oga m4a aac opus mp4 mkv mov avi webm wmv m4v ogv".split(" "),
};

// The extension a file ends in, lower case, or "" when it has none.
function extensionOf(name) {
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  return /^[a-z0-9]{1,8}$/.test(ext) ? ext : "";
}

function kindOf(ext) {
  return Object.keys(KINDS).find((k) => KINDS[k].includes(ext)) || "other";
}

function bytes(n) {
  const [value, unit] = DownloadUtils.convertByteUnits(n);
  // "24.0 KB" reads as "24 KB".
  return `${value.replace(/[.,]0$/, "")} ${unit}`;
}

function timeLeft(seconds) {
  if (seconds < 4) {
    return "almost done";
  }
  if (seconds < 10) {
    return "a few seconds left";
  }
  if (seconds < 60) {
    return `about ${Math.round(seconds / 5) * 5} seconds left`;
  }
  if (seconds < 3600) {
    const m = Math.round(seconds / 60);
    return `about ${m} minute${m === 1 ? "" : "s"} left`;
  }
  const hours = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  return `about ${hours} hour${hours === 1 ? "" : "s"}${m ? ` ${m} minute${m === 1 ? "" : "s"}` : ""} left`;
}

const MS_DAY = 86400000;
const startOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const weekday = new Intl.DateTimeFormat(undefined, { weekday: "long" });
const monthDay = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const monthDayYear = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });

// How long ago, in whole days, counting from midnight.
function daysAgo(date, now = new Date()) {
  return Math.round((startOfDay(now) - startOfDay(date)) / MS_DAY);
}

function whenLabel(date) {
  const ago = daysAgo(date);
  if (ago <= 1) {
    return clock.format(date);
  }
  if (ago < 7) {
    return weekday.format(date);
  }
  return (date.getFullYear() === new Date().getFullYear() ? monthDay : monthDayYear).format(date);
}

function groupLabel(date) {
  const ago = daysAgo(date);
  if (ago <= 0) {
    return "Today";
  }
  if (ago === 1) {
    return "Yesterday";
  }
  if (ago < 7) {
    return "Earlier this week";
  }
  const now = new Date();
  if (date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth()) {
    return "Earlier this month";
  }
  return new Intl.DateTimeFormat(undefined, date.getFullYear() === now.getFullYear() ? { month: "long" } : { month: "long", year: "numeric" }).format(date);
}

function hostOf(download) {
  const uri = URL.parse(download.source.url)?.URI;
  if (!uri || !(uri.schemeIs("http") || uri.schemeIs("https"))) {
    return "";
  }
  try {
    return BrowserUtils.formatURIForDisplay(uri, { onlyBaseDomain: true });
  } catch {
    return "";
  }
}

// What a row says about its file. Kept here: Firefox once had these ready-made
// and then took them away, which left the page empty.
const SAY = {
  stateStarting: "Starting…",
  statePaused: "Paused",
  stateCanceled: "Canceled",
  stateBlockedParentalControls: "Blocked by Parental Controls",
  sizeUnknown: "Unknown size",
  fileDeleted: "File deleted",
  fileMovedOrMissing: "File moved or missing",
  fileBlockedAndDeleted: "File discarded (Blocked)",
};

// Firefox's own sentences for blocked downloads come either as plain strings or
// as references to its localisation files; this page reads the two it uses.
function plain(text) {
  if (!text || typeof text === "string") {
    return text || "";
  }
  const { id, args } = text.l10n;
  if (id === "downloads-files-not-downloaded") {
    return args.num === 1 ? "File not downloaded." : `${args.num} files not downloaded.`;
  }
  if (id === "downloads-blocked-download-detailed-info") {
    return `${args.url} attempted to automatically download multiple files. The site could be broken or trying to store spam files on your device.`;
  }
  if (id === "downloads-blocked-from-url") {
    return `Downloads blocked from ${args.url}.`;
  }
  return "";
}

// ---- one download ----------------------------------------------------------

const B = Downloads.Error;

class Row {
  constructor(page, download) {
    this.page = page;
    this.download = download;
    this.el = h(d, "li", { class: "dl" });
    this.shell = this.makeShell();
    this.signature = "";
    this.lastSeconds = -1;
    this.checked = false;
    this.el.addEventListener("dblclick", (e) => {
      if (e.button === 0 && !e.target.closest("button")) {
        this.doDefault();
      }
    });
    this.el.addEventListener("contextmenu", (e) => {
      if (e.target.closest("input")) {
        return;
      }
      e.preventDefault();
      page.showMenu(this, { x: e.clientX, y: e.clientY });
    });
    this.el.addEventListener("dragstart", (e) => this.onDrag(e));
    this.update();
  }

  // The commands Firefox's download views run, taken from its own shell. Its
  // base needs only a `download`; the three that ask before unblocking are
  // defined by its views, and the ones that reach into a window are the page's.
  makeShell() {
    const shell = Object.create(DownloadsViewUI.DownloadElementShell.prototype);
    Object.defineProperty(shell, "download", { get: () => this.download });
    shell.element = this.el;
    shell.downloadsCmd_unblock = () => shell.confirmUnblock(window, "unblock");
    shell.downloadsCmd_unblockAndSave = () => shell.confirmUnblock(window, "unblock");
    shell.downloadsCmd_chooseUnblock = () => shell.confirmUnblock(window, "chooseUnblock");
    shell.downloadsCmd_chooseOpen = () => shell.confirmUnblock(window, "chooseOpen");
    shell.downloadsCmd_openReferrer = () => chromeWin.openWebLinkIn(this.download.source.referrerInfo.originalReferrer.spec, "tab");
    shell.downloadsCmd_retry = () => {
      const dl = this.download;
      if (dl.start) {
        // Errors when retrying are already reported as download failures.
        dl.start().catch(() => {});
        return;
      }
      // An old download from history has no way to start again; it is fetched anew.
      chromeWin.DownloadURL(dl.source.url, dl.target.path ? PathUtils.filename(dl.target.path) : null, chromeWin.document);
    };
    return shell;
  }

  get state() {
    return CS.stateOfDownload(this.download);
  }

  get name() {
    const name = DownloadsViewUI.getDisplayName(this.download);
    return typeof name === "string" ? name : plain(name);
  }

  // When it happened, for the day it sits under and the time shown. One still
  // coming in is happening now, so it stays at the top of Today.
  at(now = Date.now()) {
    const dl = this.download;
    return new Date(dl.stopped ? dl.endTime || dl.startTime || now : now);
  }

  // What decides where this row goes, apart from the passing time.
  get place() {
    const dl = this.download;
    return `${dl.stopped}|${dl.stopped ? dl.endTime : ""}`;
  }

  matches(term) {
    const dl = this.download;
    return !term || this.name.toLowerCase().includes(term) || (dl.source.originalUrl || dl.source.url || "").toLowerCase().includes(term);
  }

  get exists() {
    return !!this.download.target.exists && !this.download.deleted;
  }

  doDefault() {
    const name = this.shell.currentDefaultCommandName;
    if (name && this.shell.isCommandEnabled(name)) {
      this.run(name);
    }
  }

  run(command) {
    try {
      this.shell.doCommand(command);
    } catch (e) {
      console.error(`Nimbus: ${command}`, e);
    }
  }

  onDrag(e) {
    const path = this.download.target.path;
    if (!path || !this.exists) {
      e.preventDefault();
      return;
    }
    const file = new FileUtils.File(path);
    e.dataTransfer.mozSetDataAt("application/x-moz-file", file, 0);
    e.dataTransfer.setData("text/uri-list", Services.io.newFileURI(file).spec);
    e.dataTransfer.effectAllowed = "copyMove";
  }

  // What the second line says, and whether it is an error.
  status(state) {
    const dl = this.download;
    const s = SAY;
    const place = [hostOf(dl), whenLabel(this.at())].filter(Boolean);
    const line = (...head) => ({ text: [...head, ...place].filter(Boolean).join(SEP) });
    // A file taken off the disk by "Delete" or "Remove file" says so, whatever
    // else was true of the download, as in the Library.
    if (dl.deleted && dl.stopped) {
      return line(dl.error?.becauseBlocked ? s.fileBlockedAndDeleted : s.fileDeleted);
    }
    switch (state) {
      case CS.DOWNLOAD_DOWNLOADING:
      case CS.DOWNLOAD_NOTSTARTED: {
        if (!dl.currentBytes && !dl.speed && state === CS.DOWNLOAD_NOTSTARTED) {
          return { text: s.stateStarting };
        }
        const parts = [];
        const total = dl.hasProgress ? dl.totalBytes : -1;
        if (total > 0) {
          parts.push(`${Math.floor(dl.progress)}%`, `${bytes(dl.currentBytes)} of ${bytes(total)}`);
        } else {
          parts.push(bytes(dl.currentBytes));
        }
        if (dl.speed > 0) {
          parts.push(`${bytes(dl.speed)}/s`);
          if (total > 0) {
            this.lastSeconds = CS.smoothSeconds((total - dl.currentBytes) / dl.speed, this.lastSeconds);
            parts.push(timeLeft(this.lastSeconds));
          }
        }
        return { text: parts.join(SEP) };
      }
      case CS.DOWNLOAD_PAUSED: {
        const total = dl.hasProgress ? dl.totalBytes : -1;
        return { text: [s.statePaused, total > 0 ? `${bytes(dl.currentBytes)} of ${bytes(total)}` : bytes(dl.currentBytes)].join(SEP) };
      }
      case CS.DOWNLOAD_FINISHED:
        return line(this.exists ? (dl.target.size === undefined ? s.sizeUnknown : bytes(dl.target.size)) : s.fileMovedOrMissing);
      case CS.DOWNLOAD_FAILED: {
        const err = dl.error;
        const reason = err.localizedReason || (err.becauseSourceFailed ? "the site stopped sending it" : err.becauseTargetFailed ? "Nimbus couldn't save it to your computer" : "");
        return { text: reason ? `Didn't finish: ${reason}` : "Didn't finish", bad: true };
      }
      case CS.DOWNLOAD_CANCELED:
        return line(s.stateCanceled);
      case CS.DOWNLOAD_BLOCKED_PARENTAL:
        return { ...line(s.stateBlockedParentalControls), bad: true };
      case CS.DOWNLOAD_DIRTY:
      case CS.DOWNLOAD_BLOCKED_CONTENT_ANALYSIS: {
        const [title] = this.shell.rawBlockedTitleAndDetails;
        return { ...line(plain(title)), bad: true };
      }
    }
    return { text: "" };
  }

  // The buttons on the right. Which ones depends on what can be done now.
  actions(state) {
    const sh = this.shell;
    const dl = this.download;
    const can = (c) => sh.isCommandEnabled(c);
    const name = this.name;
    const pill = (label, command, title) => h(d, "button", { class: "act", type: "button", title, onclick: () => this.run(command) }, label);
    const ico = (kind, label, command) =>
      h(d, "button", { class: "ico", type: "button", "aria-label": label, title: label, onclick: () => this.run(command) }, icon(kind));
    const more = () =>
      h(d, "button", { class: "ico", type: "button", "aria-label": `More options for ${name}`, title: "More options", "aria-haspopup": "menu", onclick: (e) => this.page.showMenu(this, e.currentTarget) }, icon("more"));
    const remove = () => ico("cancel", `Remove ${name} from the list`, "cmd_delete");

    switch (state) {
      case CS.DOWNLOAD_DOWNLOADING:
      case CS.DOWNLOAD_NOTSTARTED:
        return [can("downloadsCmd_pauseResume") && pill("Pause", "downloadsCmd_pauseResume"), ico("cancel", `Cancel download of ${name}`, "downloadsCmd_cancel")];
      case CS.DOWNLOAD_PAUSED:
        return [pill("Resume", "downloadsCmd_pauseResume"), ico("cancel", `Cancel download of ${name}`, "downloadsCmd_cancel")];
      case CS.DOWNLOAD_FINISHED:
        if (this.exists) {
          return [pill("Open", "downloadsCmd_open"), ico("folder", `Show ${name} in its folder`, "downloadsCmd_show"), more()];
        }
        return [remove(), more()];
      case CS.DOWNLOAD_FAILED:
      case CS.DOWNLOAD_CANCELED:
        return [can("downloadsCmd_retry") && pill("Try again", "downloadsCmd_retry"), remove()];
      case CS.DOWNLOAD_DIRTY:
      case CS.DOWNLOAD_BLOCKED_CONTENT_ANALYSIS: {
        // The choice Firefox's Library offers for this kind of block: the
        // milder verdicts let you allow the file, the worst only remove it.
        let command = "";
        if (dl.hasBlockedData) {
          command = "downloadsCmd_confirmBlock";
          const verdict = dl.error.reputationCheckVerdict;
          const mild = [B.BLOCK_VERDICT_UNCOMMON, B.BLOCK_VERDICT_INSECURE, B.BLOCK_VERDICT_POTENTIALLY_UNWANTED, B.BLOCK_VERDICT_DOWNLOAD_SPAM].includes(verdict);
          // With overriding turned off by policy, the file can only be removed.
          if (mild && can("downloadsCmd_chooseUnblock")) {
            command = dl.launchWhenSucceeded && verdict !== B.BLOCK_VERDICT_DOWNLOAD_SPAM ? "downloadsCmd_chooseOpen" : "downloadsCmd_chooseUnblock";
          }
        }
        const label = { downloadsCmd_confirmBlock: "Remove file", downloadsCmd_chooseUnblock: "Remove or allow", downloadsCmd_chooseOpen: "Open or remove" }[command];
        const title = { downloadsCmd_confirmBlock: "Remove File", downloadsCmd_chooseUnblock: "Remove File or Allow Download", downloadsCmd_chooseOpen: "Open or Remove File" }[command];
        return [command && pill(label, command, title), command ? more() : remove()];
      }
    }
    return [remove(), more()];
  }

  // Shows the download as it is now. The buttons are only drawn again when
  // something that decides them changes, so a press isn't lost to a progress
  // update.
  update() {
    const dl = this.download;
    const state = this.state;
    const live = state === CS.DOWNLOAD_DOWNLOADING || state === CS.DOWNLOAD_NOTSTARTED || state === CS.DOWNLOAD_PAUSED;
    const name = this.name;
    const ext = extensionOf(name);
    const el = this.el;

    const key = [state, this.exists, dl.deleted, dl.hasPartialData, dl.hasBlockedData, dl.error?.reputationCheckVerdict, dl.target.path, !!dl.source.referrerInfo, dl.launchWhenSucceeded].join("|");
    const status = this.status(state);

    if (key !== this.signature) {
      this.signature = key;
      this.type = h(d, "span", { class: "dl-type", "aria-hidden": "true" });
      this.nameEl = h(d, "span", { class: "dl-name", dir: "auto" });
      this.meta = h(d, "span", { class: "dl-meta" });
      this.fill = h(d, "span", { class: "dl-fill" });
      this.bar = h(d, "span", { class: "dl-bar", role: "progressbar", "aria-label": `Progress of ${name}`, "aria-valuemin": "0", "aria-valuemax": "100" }, this.fill);
      this.acts = h(d, "span", { class: "dl-acts" }, ...this.actions(state));
      el.replaceChildren(this.type, h(d, "span", { class: "dl-main" }, this.nameEl, live ? this.bar : null, this.meta), this.acts);
    }

    el.dataset.state = String(state);
    el.dataset.kind = kindOf(ext);
    el.toggleAttribute("data-live", live);
    el.toggleAttribute("data-paused", state === CS.DOWNLOAD_PAUSED);
    el.draggable = state === CS.DOWNLOAD_FINISHED && this.exists;
    this.type.textContent = (ext || "file").toUpperCase().slice(0, 4);
    this.nameEl.textContent = name;
    this.nameEl.title = dl.target.path || dl.source.url || "";
    this.meta.textContent = status.text;
    this.meta.classList.toggle("bad", !!status.bad);
    if (live) {
      const known = dl.hasProgress && dl.totalBytes > 0;
      this.bar.toggleAttribute("data-unknown", !known);
      this.fill.style.width = known ? `${Math.max(0, Math.min(100, dl.progress))}%` : "";
      if (known) {
        this.bar.setAttribute("aria-valuenow", String(Math.floor(dl.progress)));
      } else {
        this.bar.removeAttribute("aria-valuenow");
      }
    }
  }

  // Past downloads are assumed to be on disk until someone looks; this looks.
  check() {
    const dl = this.download;
    if (this.state === CS.DOWNLOAD_FINISHED && dl.target.path && dl.refresh) {
      dl.refresh().catch(() => {});
    }
  }
}

// ---- the page --------------------------------------------------------------

class Page {
  constructor() {
    // Download -> Row, and the downloads in the order the list gave them
    // (oldest first, as Firefox's views receive them).
    this.rows = new Map();
    this.order = [];
    this.term = "";
    this.dirty = new Set();
    this.timer = 0;
    this.layoutTimer = 0;
    this.loaded = false;
    this.menuFor = null;
    // The rows in view are the ones whose files are looked at.
    this.visible = new Set();
    this.seen = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const row = e.target._row;
        if (!row) {
          continue;
        }
        if (!e.isIntersecting) {
          this.visible.delete(row);
          continue;
        }
        this.visible.add(row);
        if (!row.checked) {
          row.checked = true;
          row.check();
        }
      }
    });
  }

  // The view interface the downloads lists call.
  onDownloadBatchStarting() {
    this.batching = true;
  }

  onDownloadBatchEnded() {
    this.batching = false;
    this.loaded = true;
    this.layout();
  }

  onDownloadAdded(download, { insertBefore } = {}) {
    const row = new Row(this, download);
    row.el._row = row;
    this.rows.set(download, row);
    const at = insertBefore ? this.order.indexOf(insertBefore) : -1;
    if (at >= 0) {
      this.order.splice(at, 0, download);
    } else {
      this.order.push(download);
    }
    if (!this.batching) {
      this.loaded = true;
      this.queueLayout();
    }
  }

  onDownloadChanged(download) {
    const row = this.rows.get(download);
    if (row) {
      this.dirty.add(row);
      this.queueUpdate();
    }
  }

  onDownloadRemoved(download) {
    const row = this.rows.get(download);
    if (!row) {
      return;
    }
    this.seen.unobserve(row.el);
    this.visible.delete(row);
    this.rows.delete(download);
    this.dirty.delete(row);
    this.order.splice(this.order.indexOf(download), 1);
    if (this.menuFor === row) {
      this.closeMenu();
    }
    if (!this.batching) {
      this.queueLayout();
    }
  }

  // Updates come one after another as a file arrives; they are drawn together.
  queueUpdate() {
    if (!this.timer) {
      this.timer = setTimeout(() => this.flush(), 120);
    }
  }

  flush() {
    this.timer = 0;
    let relayout = false;
    for (const row of this.dirty) {
      const before = row.place;
      row.update();
      relayout ||= before !== row.place;
    }
    this.dirty.clear();
    if (relayout) {
      this.layout();
    } else {
      this.syncControls();
    }
  }

  queueLayout() {
    if (!this.layoutTimer) {
      this.layoutTimer = setTimeout(() => {
        this.layoutTimer = 0;
        this.layout();
      }, 0);
    }
  }

  // Newest first, grouped by day; rows not matching the search are left out.
  layout() {
    clearTimeout(this.layoutTimer);
    this.layoutTimer = 0;
    const index = new Map(this.order.map((dl, i) => [dl, i]));
    const now = Date.now();
    const when = new Map([...this.rows.values()].map((row) => [row, row.at(now)]));
    const rows = [...this.rows.values()].sort((a, b) => when.get(b) - when.get(a) || index.get(b.download) - index.get(a.download));
    const shown = rows.filter((row) => row.matches(this.term));
    const groups = [];
    for (const row of shown) {
      const label = groupLabel(when.get(row));
      if (!groups.length || groups[groups.length - 1].label !== label) {
        groups.push({ label, rows: [] });
      }
      groups[groups.length - 1].rows.push(row);
    }
    els.groups.replaceChildren(
      ...groups.map((g, n) => {
        const id = `group-${n}`;
        return h(d, "section", { class: "group", "aria-labelledby": id }, h(d, "h2", { id, text: g.label }), h(d, "ul", {}, ...g.rows.map((row) => row.el)));
      })
    );
    for (const row of shown) {
      this.seen.observe(row.el);
    }
    this.shown = shown.length;
    this.day = startOfDay(new Date());
    this.syncControls(rows.length);
  }

  syncControls(total = this.rows.size) {
    const none = this.loaded && !total;
    const noMatch = this.loaded && total && !this.shown;
    els.empty.hidden = !(none || noMatch);
    els.emptyTitle.textContent = noMatch ? `Nothing matches “${els.search.value.trim()}”` : "No downloads yet";
    els.emptyText.textContent = noMatch ? "Try another word, or part of the site's name." : "Files you download show up here, with their progress.";
    // As in the Library, only finished, failed, canceled and blocked downloads
    // can be cleared; ones being downloaded or paused stay.
    els.clear.disabled = ![...this.rows.values()].some(({ download: dl }) => dl.stopped && !(dl.canceled && dl.hasPartialData));
  }

  setTerm(value) {
    this.term = value.trim().toLowerCase();
    this.layout();
  }

  // Left open past midnight, what's under Today is yesterday's.
  checkDay() {
    if (this.day && this.day !== startOfDay(new Date())) {
      for (const row of this.rows.values()) {
        row.update();
      }
      this.layout();
    }
  }

  // Looks at the files in view again, such as after being away from the page.
  recheck() {
    this.checkDay();
    for (const row of this.visible) {
      row.check();
    }
  }

  // ---- the menu behind the three dots, and a right click ----

  menuItems(row) {
    const sh = row.shell;
    const dl = row.download;
    const state = row.state;
    const can = (c) => sh.isCommandEnabled(c);
    const items = [];
    const add = (label, command, checked) => items.push({ label, command, checked });
    const rule = () => items.length && items[items.length - 1] !== "rule" && items.push("rule");

    if (state === CS.DOWNLOAD_DOWNLOADING && can("downloadsCmd_pauseResume")) {
      add("Pause", "downloadsCmd_pauseResume");
    }
    if (state === CS.DOWNLOAD_PAUSED) {
      add("Resume", "downloadsCmd_pauseResume");
    }
    // A blocked download kept in a temporary file may be allowed anyway.
    if (state === CS.DOWNLOAD_DIRTY && dl.hasBlockedData && can("downloadsCmd_unblock")) {
      add("Allow download", "downloadsCmd_unblock");
    }

    // Opening a file the browser can show itself, with the system's viewer.
    const mime = CS.getMimeInfo(dl);
    const viewable = can("downloadsCmd_openInSystemViewer");
    const handler = mime && mime.defaultDescription && mime.defaultDescription.length < 40 ? mime.defaultDescription : "system viewer";
    if (CS.openInSystemViewerItemEnabled && viewable && dl.target?.exists) {
      add(`Open in ${handler}`, "downloadsCmd_openInSystemViewer");
    }
    const always = mime && mime.preferredAction === mime.useSystemDefault;
    if (CS.alwaysOpenInSystemViewerItemEnabled && viewable) {
      add(`Always open in ${handler}`, "downloadsCmd_alwaysOpenInSystemViewer", !!always);
    }
    if (!viewable && state === CS.DOWNLOAD_FINISHED && this.canRememberChoice(dl, mime)) {
      add("Always open similar files", "downloadsCmd_alwaysOpenSimilarFiles", !!always);
    }
    if (
      [CS.DOWNLOAD_NOTSTARTED, CS.DOWNLOAD_DOWNLOADING, CS.DOWNLOAD_FINISHED, CS.DOWNLOAD_PAUSED].includes(state) &&
      (state !== CS.DOWNLOAD_FINISHED || row.exists) &&
      can("downloadsCmd_show")
    ) {
      add("Show in folder", "downloadsCmd_show");
    }
    rule();
    if (can("downloadsCmd_openReferrer")) {
      add("Go to download page", "downloadsCmd_openReferrer");
    }
    if (dl.source?.url && !dl.source.isDataURICleared) {
      add("Copy download link", "copyLink");
    }
    rule();
    if (!dl.deleted && can("downloadsCmd_deleteFile")) {
      add("Delete file", "downloadsCmd_deleteFile");
    }
    if (
      [CS.DOWNLOAD_FINISHED, CS.DOWNLOAD_FAILED, CS.DOWNLOAD_CANCELED, CS.DOWNLOAD_BLOCKED_PARENTAL, CS.DOWNLOAD_DIRTY, CS.DOWNLOAD_BLOCKED_POLICY].includes(state) &&
      can("cmd_delete")
    ) {
      add("Remove from list", "cmd_delete");
    }
    while (items[items.length - 1] === "rule") {
      items.pop();
    }
    return items;
  }

  // Firefox's rule for offering to open this kind of file without asking again:
  // not for programs, binaries disguised as text, or types with no handler.
  canRememberChoice(dl, mime) {
    const filename = PathUtils.filename(dl.target.path);
    const reputation = Cc["@mozilla.org/reputationservice/application-reputation-service;1"].getService(Ci.nsIApplicationReputationService);
    const exempt = Services.policies.isExemptExecutableExtension(dl.source.originalUrl || dl.source.url, filename?.split(".").at(-1));
    return !(
      !mime?.type ||
      mime.type === "application/octet-stream" ||
      mime.type === "application/x-msdownload" ||
      mime.type === "application/x-msdos-program" ||
      (reputation.isExecutable(filename) && !exempt) ||
      (mime.type === "text/plain" && reputation.isBinary(dl.target.path))
    );
  }

  // `at` is the button it opens from or the pointer's place.
  showMenu(row, at) {
    this.closeMenu();
    const items = this.menuItems(row);
    if (!items.length) {
      return;
    }
    this.menuFor = row;
    this.menuOrigin = at.nodeType ? at : null;
    els.menu.replaceChildren(
      ...items.map((item) =>
        item === "rule"
          ? h(d, "hr")
          : h(d, "button", {
              type: "button",
              role: item.checked === undefined ? "menuitem" : "menuitemcheckbox",
              "aria-checked": item.checked === undefined ? null : String(item.checked),
              text: item.label,
              onclick: () => {
                this.closeMenu();
                this.choose(row, item.command);
              },
            })
      )
    );
    // Room for a tick only where there is one to draw.
    els.menu.toggleAttribute("data-checks", items.some((item) => item !== "rule" && item.checked !== undefined));
    els.menu.hidden = false;
    const w = els.menu.offsetWidth;
    const h2 = els.menu.offsetHeight;
    const box = at.nodeType ? at.getBoundingClientRect() : null;
    let x = box ? box.right - w : at.x;
    let y = box ? box.bottom + 4 : at.y;
    x = Math.max(8, Math.min(x, window.innerWidth - w - 8));
    if (y + h2 > window.innerHeight - 8) {
      y = Math.max(8, box ? box.top - h2 - 4 : window.innerHeight - h2 - 8);
    }
    els.menu.style.left = `${x}px`;
    els.menu.style.top = `${y}px`;
    els.menu.querySelector("button")?.focus();
  }

  closeMenu() {
    if (els.menu.hidden) {
      return;
    }
    els.menu.hidden = true;
    els.menu.replaceChildren();
    const origin = this.menuOrigin;
    this.menuFor = null;
    this.menuOrigin = null;
    if (origin && origin.isConnected) {
      origin.focus();
    }
  }

  choose(row, command) {
    if (command === "copyLink") {
      CS.copyDownloadLink(row.download);
    } else {
      row.run(command);
    }
  }

  onMenuKey(e) {
    const buttons = [...els.menu.querySelectorAll("button")];
    const at = buttons.indexOf(d.activeElement);
    if (e.key === "Escape") {
      e.preventDefault();
      this.closeMenu();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      buttons[(at + step + buttons.length) % buttons.length].focus();
    } else if (e.key === "Tab") {
      this.closeMenu();
    }
  }
}

// ---- start -----------------------------------------------------------------

const page = new Page();

els.search.addEventListener("input", () => page.setTerm(els.search.value));
els.search.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && els.search.value) {
    els.search.value = "";
    page.setTerm("");
  }
});

// What the Library's "Clear Downloads" does: take the finished ones off the
// list and, for a normal window, out of the history of downloads too. The
// files stay.
els.clear.addEventListener("click", () => {
  data.removeFinished();
  if (!isPrivate) {
    PlacesUtils.history.removeVisitsByFilter({ transition: PlacesUtils.history.TRANSITIONS.DOWNLOAD }).catch(console.error);
  }
});

async function downloadsFolder() {
  return new FileUtils.File(await Downloads.getPreferredDownloadsDirectory());
}

els.folder.addEventListener("click", async () => {
  try {
    CS.showDirectory(await downloadsFolder());
  } catch (e) {
    console.error("Nimbus: opening the downloads folder", e);
  }
});

els.settings.addEventListener("click", () => chromeWin.gNimbus.openSettings("downloads"));

async function drawWhere() {
  if (!Services.prefs.getBoolPref("browser.download.useDownloadDir", true)) {
    els.where.textContent = "Nimbus asks where to save each file.";
    return;
  }
  try {
    els.where.textContent = `Files save to ${(await downloadsFolder()).leafName}.`;
  } catch {
    els.where.textContent = "";
  }
}

d.addEventListener("pointerdown", (e) => {
  if (!els.menu.hidden && !e.target.closest("#menu") && !e.target.closest("[aria-haspopup]")) {
    page.closeMenu();
  }
});
d.addEventListener("keydown", (e) => {
  if (!els.menu.hidden) {
    page.onMenuKey(e);
  }
});
window.addEventListener("blur", () => page.closeMenu());
window.addEventListener("focus", () => page.checkDay());
window.addEventListener("scroll", () => page.closeMenu(), { passive: true });
window.addEventListener("resize", () => page.closeMenu());

// Pauses the toolbar button's attention badge while this page is in front, as
// Firefox's own downloads page does, and gives it back when it isn't.
const suppress = CS.SUPPRESS_CONTENT_AREA_DOWNLOADS_OPEN;
function syncIndicator() {
  const indicator = CS.getIndicatorData(window);
  if (d.visibilityState === "visible") {
    indicator.attentionSuppressed |= suppress;
    page.recheck();
  } else {
    indicator.attentionSuppressed &= ~suppress;
  }
}
d.addEventListener("visibilitychange", syncIndicator);

const toneObserver = { observe: applyTone };
const whereObserver = { observe: drawWhere };
Services.prefs.addObserver("nimbus.", toneObserver);
// Also when the laptop goes on battery, and Nimbus holds still.
Services.obs.addObserver(toneObserver, "nimbus-scene-changed");
Services.prefs.addObserver("browser.download.", whereObserver);

applyTone();
drawWhere();
els.note.hidden = !isPrivate;
CS.initializeAllDataLinks();
const data = CS.getData(window, true);
data.addView(page);
syncIndicator();

window.addEventListener(
  "unload",
  () => {
    data.removeView(page);
    CS.getIndicatorData(window).attentionSuppressed &= ~suppress;
    Services.prefs.removeObserver("nimbus.", toneObserver);
    Services.obs.removeObserver(toneObserver, "nimbus-scene-changed");
    Services.prefs.removeObserver("browser.download.", whereObserver);
  },
  { once: true }
);
