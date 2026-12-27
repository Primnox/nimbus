/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The Nimbus new tab: a search field and a speed dial, over the painting that
// shows through from the window. Pinned sites come first, then the sites you
// visit most.

import { sceneOf, effectiveScene, inkOn } from "chrome://browser/content/nimbus/scenes.mjs";
import { h, icon } from "chrome://browser/content/nimbus/dom.mjs";
import { makeClock } from "chrome://browser/content/nimbus/clocks.mjs";
import { Nim } from "chrome://browser/content/nimbus/nim.mjs";

const { NewTabUtils } = ChromeUtils.importESModule("resource://gre/modules/NewTabUtils.sys.mjs");
const { PrivateBrowsingUtils } = ChromeUtils.importESModule("resource://gre/modules/PrivateBrowsingUtils.sys.mjs");
const { NimbusWallpapers: wallpapers, measureImage } = ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusWallpapers.sys.mjs");
const { NimbusUpdates } = ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusUpdates.sys.mjs");
const { SearchService } = ChromeUtils.importESModule("moz-src:///toolkit/components/search/SearchService.sys.mjs");

const chromeWin = window.browsingContext.topChromeWindow;
const isPrivate = PrivateBrowsingUtils.isContentWindowPrivate(window);
const root = document.getElementById("ntp");
const DIAL_PREF = "nimbus.speedDial";
const DIAL_SIZE = 8;
const NIM_PREF = "nimbus.newtab.nim";

function applyTone() {
  const win = chromeWin && chromeWin.gNimbus;
  const id = isPrivate ? "dusk" : win && win.sceneId ? win.sceneId() : effectiveScene(Services.prefs.getStringPref("nimbus.scene", "meadow"));
  const scene = sceneOf(id);
  const root = document.documentElement;
  const wall = wallpapers.get(id);
  root.dataset.tone = wall ? wall.tone : scene.tone;
  root.dataset.feel = scene.feel || "calm";
  root.dataset.shape = scene.shape || "default";
  root.dataset.type = scene.type || "default";
  root.toggleAttribute("data-still", !Services.prefs.getBoolPref("nimbus.motion", true));
  const accent = (wall && wall.accent) || scene.accent;
  root.style.setProperty("--accent", accent);
  root.style.setProperty("--on-accent", inkOn(accent));
  return scene;
}

// Things arrive one after another, in the theme's own way.
function enter(el, i) {
  el.classList.add("enter");
  el.style.setProperty("--i", i);
  return el;
}

function openSearch(text = "") {
  const urlbar = chromeWin && chromeWin.gURLBar;
  if (!urlbar) {
    return;
  }
  if (text) {
    urlbar.search(text);
  } else {
    urlbar.focus();
  }
}

async function engineIcon() {
  try {
    await SearchService.init();
    const url = await (await SearchService.getDefault()).getIconURL(32);
    if (url) {
      return h(document, "img", { class: "engine", src: url, alt: "" });
    }
  } catch {}
  return icon(document, "search", 18);
}

async function searchField() {
  return h(
    document,
    "button",
    { class: "search glass", onclick: () => openSearch() },
    await engineIcon(),
    h(document, "span", { text: "Search the web" })
  );
}

// Nim, the cloud on the search field. One for as long as the page is open, so
// a redraw doesn't start Nim over.
let nim = null;
function nimRoot() {
  const wanted = !!chromeWin && Services.prefs.getBoolPref(NIM_PREF, true);
  if (!wanted) {
    nim?.leave();
    nim = null;
    return null;
  }
  nim ??= new Nim(document, chromeWin, () => ({
    hour: new Date().getHours(),
    offline: !navigator.onLine,
    isPrivate,
    get ads() {
      return Services.prefs.getBoolPref("nimbus.adblock", true) ? Services.prefs.getIntPref("nimbus.adblock.count", 0) : 0;
    },
    get asleep() {
      return [...Services.wm.getEnumerator("navigator:browser")]
        .filter((w) => !w.closed && w.gBrowser && !PrivateBrowsingUtils.isWindowPrivate(w))
        .reduce((n, w) => n + w.gBrowser.tabs.filter((t) => !t.linkedPanel).length, 0);
    },
  }));
  nim.settle();
  return nim.root;
}

async function searchSpot() {
  return h(document, "div", { class: "search-spot" }, await searchField(), nimRoot());
}

function pinned() {
  try {
    const list = JSON.parse(Services.prefs.getStringPref(DIAL_PREF, "[]"));
    return Array.isArray(list) ? list.filter((s) => s && typeof s.url === "string") : [];
  } catch {
    return [];
  }
}

function savePinned(list) {
  Services.prefs.setStringPref(DIAL_PREF, JSON.stringify(list));
}

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

async function frequent() {
  try {
    return (await NewTabUtils.activityStreamLinks.getTopSites({ numItems: 16 })) || [];
  } catch {
    return [];
  }
}

function tile(site, isPinned) {
  const host = hostOf(site.url);
  const letter = h(document, "span", { text: (host[0] || "?").toUpperCase() });
  const img = h(document, "img", { src: `page-icon:${site.url}`, alt: "" });
  img.addEventListener("error", () => img.replaceWith(letter), { once: true });
  const a = h(
    document,
    "a",
    { class: "site", href: site.url, title: site.title || host },
    h(document, "span", { class: "site-icon" }, img),
    h(document, "span", { class: "site-name", text: site.title && site.title.length < 18 ? site.title : host })
  );
  if (isPinned) {
    a.append(
      h(
        document,
        "button",
        {
          class: "unpin",
          title: "Remove from speed dial",
          onclick: (e) => {
            e.preventDefault();
            savePinned(pinned().filter((p) => p.url !== site.url));
          },
        },
        icon(document, "close", 12)
      )
    );
  }
  return a;
}

function addTile(dial) {
  const button = h(
    document,
    "button",
    { class: "site add", title: "Add a site" },
    h(document, "span", { class: "site-icon" }, icon(document, "plus", 20)),
    h(document, "span", { class: "site-name", text: "Add a site" })
  );
  button.addEventListener("click", () => {
    const input = h(document, "input", { type: "url", placeholder: "Paste a site address", "aria-label": "Site address" });
    const form = h(document, "form", { class: "add-form" }, input, h(document, "button", { type: "submit", text: "Add" }));
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      let url = input.value.trim();
      if (!url) {
        return;
      }
      if (!/^https?:\/\//i.test(url)) {
        url = `https://${url}`;
      }
      if (!hostOf(url)) {
        input.select();
        return;
      }
      savePinned([...pinned().filter((p) => p.url !== url), { url, title: "" }]);
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        render();
      }
    });
    dial.append(form);
    button.remove();
    input.focus();
  });
  return button;
}

async function speedDial() {
  const dial = h(document, "div", { class: "dial" });
  const mine = pinned();
  const seen = new Set(mine.map((s) => hostOf(s.url)));
  const tiles = mine.slice(0, DIAL_SIZE).map((s) => tile(s, true));
  for (const l of await frequent()) {
    if (tiles.length >= DIAL_SIZE - 1) {
      break;
    }
    const host = hostOf(l.url);
    if (!host || seen.has(host) || !/^https?:/.test(l.url)) {
      continue;
    }
    seen.add(host);
    tiles.push(tile(l, false));
  }
  dial.append(...tiles);
  if (tiles.length < DIAL_SIZE) {
    dial.append(addTile(dial));
  }
  return dial;
}

async function render() {
  const scene = applyTone();
  const parts = [];
  if (isPrivate) {
    parts.push(
      h(document, "div", { class: "private-badge glass" }, icon(document, "moon", 28)),
      h(document, "h1", { class: "private-title", text: "You're browsing privately" }),
      h(document, "p", {
        class: "private-text",
        text: "Nimbus forgets this window's history, cookies and site data when you close it. Downloads and bookmarks you make here are kept.",
      }),
      await searchSpot()
    );
  } else {
    if (Services.prefs.getBoolPref("nimbus.newtab.clock", false)) {
      const styleId = Services.prefs.getStringPref("nimbus.newtab.clock.style", "thin");
      parts.push(makeClock(document, styleId, scene));
    }
    parts.push(await searchSpot(), await speedDial());
  }
  let i = 0;
  for (const part of parts) {
    enter(part, i++);
  }
  for (const site of parts.flatMap((p) => [...p.querySelectorAll(".site")])) {
    enter(site, i++);
  }
  root.replaceChildren(...parts);
  document.body.classList.add("ready");
}

render();

// A newer Nimbus, when one is out.
const notice = h(document, "div", { class: "update-notice glass", hidden: true });
document.body.append(notice);
const unwatchUpdates = NimbusUpdates.subscribe((st) => {
  const show = !isPrivate && (st.status === "available" || st.status === "ready");
  notice.hidden = !show;
  if (show) {
    notice.replaceChildren(
      h(document, "span", { text: st.status === "ready" ? `Nimbus ${st.version} is ready to install.` : `Nimbus ${st.version} is out.` }),
      h(document, "button", { class: "link", text: "See it in Settings", onclick: () => chromeWin.gNimbus.openSettings("updates") })
    );
  }
});
window.addEventListener("unload", unwatchUpdates);

const observer = { observe: () => render() };
for (const pref of ["nimbus.scene", "nimbus.newtab.clock", "nimbus.motion", "nimbus.wallpaper.", DIAL_PREF, NIM_PREF]) {
  Services.prefs.addObserver(pref, observer);
}
// The window's painting changed, from a workspace switch for instance.
const sceneWatch = { observe: (subject) => subject === chromeWin && render() };
Services.obs.addObserver(sceneWatch, "nimbus-scene-changed");
window.addEventListener("unload", () => {
  for (const pref of ["nimbus.scene", "nimbus.newtab.clock", "nimbus.motion", "nimbus.wallpaper.", DIAL_PREF, NIM_PREF]) {
    Services.prefs.removeObserver(pref, observer);
  }
  Services.obs.removeObserver(sceneWatch, "nimbus-scene-changed");
});

// Drop any picture here to make it this theme's wallpaper.
const hasImage = (e) => [...(e.dataTransfer ? e.dataTransfer.items : [])].some((i) => i.kind === "file" && i.type.startsWith("image/"));
window.addEventListener("dragover", (e) => {
  if (!isPrivate && hasImage(e)) {
    e.preventDefault();
    document.body.classList.add("dropping");
  }
});
window.addEventListener("dragleave", (e) => {
  if (!e.relatedTarget) {
    document.body.classList.remove("dropping");
  }
});
window.addEventListener("drop", async (e) => {
  document.body.classList.remove("dropping");
  const file = [...(e.dataTransfer ? e.dataTransfer.files : [])].find((f) => f.type.startsWith("image/"));
  if (isPrivate || !file) {
    return;
  }
  e.preventDefault();
  const id = effectiveScene(Services.prefs.getStringPref("nimbus.scene", "meadow"));
  const look = await measureImage(document, file);
  await wallpapers.set(id, await file.arrayBuffer(), file.type, look);
});

// The pointer over the page steers the parallax, like it does over the toolbars.
window.addEventListener("mousemove", (e) => chromeWin.gNimbus.ambient.lookAt((e.clientX / innerWidth) * 2 - 1, (e.clientY / innerHeight) * 2 - 1));
document.documentElement.addEventListener("mouseleave", () => chromeWin.gNimbus.ambient.lookAt(0, 0));

// Typing anywhere on the page starts a search.
window.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1 || e.target.closest("input")) {
    return;
  }
  e.preventDefault();
  openSearch(e.key);
});
