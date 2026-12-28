/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Nimbus settings: the choices that make Nimbus what it is, with Firefox's
// full settings one link away.

import { SCENES, LAYOUTS, sceneOf, effectiveScene, inkOn, scenePreview, AUTO_PREVIEW, SURPRISE_PREVIEW } from "chrome://browser/content/nimbus/scenes.mjs";
import { h, icon } from "chrome://browser/content/nimbus/dom.mjs";
import { CLOCK_STYLES, makeClock } from "chrome://browser/content/nimbus/clocks.mjs";
import { defaultBrowserRow, openImport } from "chrome://browser/content/nimbus/defaults.mjs";
import { readWorkspaces, saveWorkspaces, colorOf } from "chrome://browser/content/nimbus/workspaces.mjs";
import * as ui from "chrome://browser/content/nimbus/settings-ui.mjs";
import { searchCards, tabsCards, languagesCards, accessibilityCards, mediaRows } from "chrome://browser/content/nimbus/settings-browsing.mjs";
import { downloadsCards } from "chrome://browser/content/nimbus/settings-files.mjs";
import { privacyCards, permissionsCards, passwordsCards } from "chrome://browser/content/nimbus/settings-privacy.mjs";

const { NimbusApps } = ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusApps.sys.mjs");
const { NimbusAdblock } = ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusAdblock.sys.mjs");
const { NimbusWallpapers: wallpapers, measureImage } = ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusWallpapers.sys.mjs");
const { SearchService } = ChromeUtils.importESModule("moz-src:///toolkit/components/search/SearchService.sys.mjs");
const { NimbusUpdates, VERSION } = ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusUpdates.sys.mjs");
const { NimbusTweaks, siteOf } = ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusTweaks.sys.mjs");

const chromeWin = window.browsingContext.topChromeWindow;
const toc = document.getElementById("toc");
const sections = document.getElementById("sections");
const d = document;
let appsUnsubscribe = null;
let updatesUnsubscribe = null;
let updatesLogUnsubscribe = null;
let tweaksUnsubscribe = null;

const prefs = {
  bool: (name, def) => Services.prefs.getBoolPref(name, def),
  str: (name, def) => Services.prefs.getStringPref(name, def),
  int: (name, def) => Services.prefs.getIntPref(name, def),
};

function applyTone() {
  const win = chromeWin && chromeWin.gNimbus;
  const id = win && win.sceneId ? win.sceneId() : effectiveScene(prefs.str("nimbus.scene", "meadow"));
  const scene = sceneOf(id);
  const root = d.documentElement;
  const wall = wallpapers.get(id);
  root.dataset.tone = wall ? wall.tone : scene.tone;
  root.dataset.feel = scene.feel || "calm";
  root.dataset.shape = scene.shape || "default";
  root.dataset.type = scene.type || "default";
  root.toggleAttribute("data-still", !(win ? win.motion() : prefs.bool("nimbus.motion", true)));
  const accent = (wall && wall.accent) || scene.accent;
  root.style.setProperty("--accent", accent);
  root.style.setProperty("--on-accent", inkOn(accent));
  return scene;
}

const { text, button } = ui;

// Every switch is a registered control, named by its pref unless it has an id.
function prefToggle(label, hint, pref, def, invert = false) {
  return ui.switchRow({ id: pref, label, hint, pref, default: def, invert });
}

function actionRow(label, hint, btnLabel, onclick) {
  return ui.actionRow({ label, hint, button: btnLabel, onclick });
}

// A card of rows.
function section(id, title, ...rows) {
  return ui.card(title, ...rows);
}

// ---- appearance ----

const FEELS = { calm: "Calm", breeze: "Springy", drift: "Sliding", night: "Glowing", flow: "Fluid", airy: "Floaty", spark: "Snappy", liquid: "Liquid" };
const AMBIENT_NAMES = {
  pollen: "pollen",
  fog: "fog",
  grains: "blowing sand",
  petals: "petals, with depth",
  stars: "stars",
  ripples: "ripples",
  bubbles: "bubbles",
  embers: "sparks",
  aurora: "aurora",
  orbs: "drifting glows",
  caustics: "rippling light",
  shimmer: "glints of sun",
  bokeh: "soft lights",
  droplets: "condensation",
  smoke: "smoke",
};

function themeCards() {
  const current = prefs.str("nimbus.scene", "meadow");
  const card = (id, name, background, hint, title) =>
    h(
      d,
      "button",
      { class: "card", title: title || name, "aria-pressed": String(current === id), onclick: () => Services.prefs.setStringPref("nimbus.scene", id) },
      h(d, "span", { class: "card-preview", style: { background } }),
      h(d, "span", { class: "card-name", text: name }),
      hint ? h(d, "span", { class: "card-hint", text: hint }) : null
    );
  const sceneCard = ([id, sc]) => card(id, sc.name, scenePreview(sc), `${FEELS[sc.feel] || "Calm"}, ${AMBIENT_NAMES[sc.ambient] || "still"}`, sc.mood);
  const shuffle = h(
    d,
    "button",
    {
      class: "btn",
      onclick: () => Services.prefs.setIntPref("nimbus.scene.shuffle", 1 + Math.floor(Math.random() * 1_000_000)),
    },
    "Shuffle the painting"
  );
  return h(
    d,
    "div",
    { class: "row stack" },
    text(
      "Theme",
      "Each theme has its own painting, its own moving layer, and its own way of moving and looking. Auto follows the time of day, Surprise picks a new theme each day, and Shuffle repaints the current one."
    ),
    h(d, "div", { class: "cards" }, card("auto", "Auto", AUTO_PREVIEW, "Through the day"), card("surprise", "Surprise", SURPRISE_PREVIEW, "A new one daily")),
    h(d, "div", { class: "cards" }, ...Object.entries(SCENES).map(sceneCard)),
    h(d, "div", {}, shuffle)
  );
}

// Your own picture in place of the current theme's painting.
function wallpaperRow() {
  const id = effectiveScene(prefs.str("nimbus.scene", "meadow"));
  const scene = sceneOf(id);
  const current = wallpapers.get(id);
  const input = h(d, "input", { type: "file", accept: "image/*", hidden: true, "aria-label": "Wallpaper image" });
  input.addEventListener("change", async () => {
    const file = input.files && input.files[0];
    if (!file) {
      return;
    }
    const look = await measureImage(d, file);
    await wallpapers.set(id, await file.arrayBuffer(), file.type, look);
  });
  return h(
    d,
    "div",
    { class: "row" },
    text(
      `Your wallpaper for ${scene.name}`,
      current
        ? "Your picture is showing. The theme's effects, motion and shape play over it, in colors taken from it."
        : "Use any picture instead of the painting. You can also drop one onto a new tab."
    ),
    h(d, "div", { class: "inline" }, input, button(current ? "Change" : "Choose image", () => input.click()), current ? button("Remove", () => wallpapers.clear(id)) : null)
  );
}

// Or paste the address of a picture on the web. Right-clicking any image in
// Nimbus offers the same.
function wallpaperLinkRow() {
  const id = effectiveScene(prefs.str("nimbus.scene", "meadow"));
  const field = h(d, "input", { class: "field", type: "url", placeholder: "Paste an image address, or right-click any picture on the web", "aria-label": "Image address" });
  const note = h(d, "span", { class: "row-hint" });
  const form = h(d, "form", { class: "inline" }, field, h(d, "button", { class: "btn", type: "submit", text: "Use" }));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const src = field.value.trim();
    if (!/^https?:\/\//i.test(src)) {
      note.textContent = "That needs to be a web address starting with https://";
      return;
    }
    note.textContent = "Fetching...";
    try {
      await chromeWin.gNimbus.setWallpaperFrom(src, id);
      field.value = "";
      note.textContent = "";
    } catch (err) {
      note.textContent = "Couldn't use that address as a picture.";
    }
  });
  return h(d, "div", { class: "row stack" }, form, note);
}

function layoutCards() {
  const current = prefs.str("nimbus.layout", "top");
  return h(
    d,
    "div",
    { class: "row stack" },
    text("Layout", "Where tabs and navigation live. Ctrl+Shift+B switches to the compact rail and Ctrl+\\ hides the sidebar."),
    h(
      d,
      "div",
      { class: "cards" },
      ...LAYOUTS.map((l) =>
        h(
          d,
          "button",
          { class: "card", "aria-pressed": String(current === l.id), onclick: () => Services.prefs.setStringPref("nimbus.layout", l.id) },
          h(
            d,
            "span",
            { class: "card-preview layout-preview" },
            ...l.boxes.map(([x, y, w, hh, pg]) => h(d, "span", { class: pg ? "pg" : "", style: { left: `${x}%`, top: `${y}%`, width: `${w}%`, height: `${hh}%` } }))
          ),
          h(d, "span", { class: "card-name", text: l.name }),
          h(d, "span", { class: "card-hint", text: l.hint })
        )
      )
    )
  );
}

const CLOCK_HINTS = {
  thin: "Large light digits",
  glass: "Tinted by the theme",
  daylight: "Where the sun is",
  weight: "Bolder toward midday",
  ink: "Painted in watercolor",
  words: "The time in words",
  regulator: "Three small dials",
};

// Each card shows the real clock, drawn full size on a stage and scaled down.
function clockCards(scene) {
  const current = prefs.str("nimbus.newtab.clock.style", "thin");
  return h(
    d,
    "div",
    { class: "row stack" },
    text("Clock style"),
    h(
      d,
      "div",
      { class: "cards clock-cards" },
      ...CLOCK_STYLES.map((s) =>
        h(
          d,
          "button",
          { class: "card", "aria-pressed": String(current === s.id), "data-clock": s.id, onclick: () => Services.prefs.setStringPref("nimbus.newtab.clock.style", s.id) },
          h(d, "span", { class: "card-preview clock-preview" }, h(d, "span", { class: "clock-stage" }, makeClock(d, s.id, scene))),
          h(d, "span", { class: "card-name", text: s.name }),
          h(d, "span", { class: "card-hint", text: CLOCK_HINTS[s.id] || "" })
        )
      )
    )
  );
}

// ---- tabs ----

function cleanupRow() {
  const choices = [
    [0, "Never"],
    [12, "12 hours"],
    [24, "A day"],
    [168, "A week"],
  ];
  const select = h(d, "select", { class: "select", "aria-label": "Close tabs you haven't used for" }, ...choices.map(([v, t]) => h(d, "option", { value: String(v), text: t })));
  const hours = prefs.int("nimbus.tabs.cleanupHours", 0);
  select.value = choices.some(([v]) => v === hours) ? String(hours) : "0";
  select.addEventListener("change", () => Services.prefs.setIntPref("nimbus.tabs.cleanupHours", Number(select.value)));
  const count = prefs.int("nimbus.tabs.cleaned", 0);
  const keep = "Pinned, grouped, split and playing tabs stay.";
  return h(
    d,
    "div",
    { class: "row" },
    text(
      "Close tabs you haven't used for",
      count ? `${count} closed so far. ${keep} Find them under History, Recently closed tabs.` : `${keep} Closed tabs are under History, Recently closed tabs.`
    ),
    select
  );
}

// ---- site tweaks ----

function tweakCard(site, t) {
  const n = (t.hide || []).length;
  const area = h(d, "textarea", { class: "field code", rows: "3", spellcheck: "false", placeholder: "Your CSS for this site", "aria-label": `Your CSS for ${site}` });
  area.value = t.css || "";
  area.addEventListener("change", () => NimbusTweaks.setCss(site, area.value));
  return h(
    d,
    "div",
    { class: "tweak" },
    h(
      d,
      "div",
      { class: "tweak-head" },
      h(d, "span", { class: "row-label", text: site }),
      h(d, "span", { class: "row-hint", text: n ? `${n} hidden part${n > 1 ? "s" : ""}` : "No hidden parts" }),
      h(d, "span", { class: "spacer" }),
      n ? h(d, "button", { class: "link", text: "Show them again", onclick: () => NimbusTweaks.clearHides(site) }) : null,
      h(d, "button", { class: "icon-btn", title: `Forget ${site}`, "aria-label": `Forget ${site}`, onclick: () => NimbusTweaks.remove(site) }, icon(d, "close", 14))
    ),
    area
  );
}

function tweaksSection() {
  const list = h(d, "div", { class: "tweak-list" });
  let drawn = null;
  const draw = (sites) => {
    const entries = Object.entries(sites).sort(([a], [b]) => a.localeCompare(b));
    // A style is saved by clicking elsewhere. If that drew the cards anew, the
    // button being clicked would be gone before the click was through.
    const cards = JSON.stringify(entries.map(([site, t]) => [site, (t.hide || []).length]));
    if (cards === drawn) {
      list.querySelectorAll("textarea").forEach((area, i) => (area.value = entries[i][1].css || ""));
      return;
    }
    drawn = cards;
    list.replaceChildren(
      ...(entries.length ? entries.map(([site, t]) => tweakCard(site, t)) : [h(d, "p", { class: "note", text: "Nothing yet. Right-click any part of a page and choose Hide this." })])
    );
  };
  if (tweaksUnsubscribe) {
    tweaksUnsubscribe();
  }
  tweaksUnsubscribe = NimbusTweaks.subscribe(draw);
  const site = h(d, "input", { class: "field", placeholder: "Site, like youtube.com", "aria-label": "Site" });
  const css = h(d, "textarea", { class: "field code", rows: "3", spellcheck: "false", placeholder: "Your CSS", "aria-label": "Your CSS" });
  const note = h(d, "span", { class: "row-hint" });
  const form = h(d, "form", { class: "tweak-add" }, site, css, h(d, "div", {}, h(d, "button", { class: "btn", type: "submit", text: "Add style" }), note));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    let host = site.value.trim();
    try {
      host = new URL(/^https?:\/\//.test(host) ? host : `https://${host}`).hostname;
    } catch {
      host = "";
    }
    if (!host || !css.value.trim()) {
      note.textContent = " A site and some CSS, please.";
      return;
    }
    await NimbusTweaks.setCss(siteOf(host), css.value);
    site.value = "";
    css.value = "";
    note.textContent = "";
  });
  return section(
    "tweaks",
    "Site tweaks",
    h(
      d,
      "div",
      { class: "row stack" },
      text("Hide parts of sites, or restyle them", "Right-click anything on a page and choose Hide this. Styles apply the next time the site loads."),
      list,
      form
    )
  );
}

// ---- workspaces ----

// While a new name is being saved: the page isn't drawn anew for that, or the
// next field, clicked to get here, would lose what's typed in it.
let naming = false;

function workspacesSection() {
  const list = readWorkspaces();
  const change = (id, fn) => {
    const all = readWorkspaces();
    const ws = all.find((w) => w.id === id);
    if (ws) {
      fn(ws);
      saveWorkspaces(all);
    }
  };
  const rows = list.map((ws) => {
    const name = h(d, "input", { class: "field", value: ws.name, maxlength: "24", "aria-label": "Workspace name" });
    name.addEventListener("change", () => {
      const v = name.value.trim();
      if (v) {
        naming = true;
        change(ws.id, (w) => (w.name = v));
        naming = false;
      }
    });
    const paint = h(
      d,
      "select",
      { class: "select", "aria-label": `Painting for ${ws.name}` },
      h(d, "option", { value: "", text: "Same as Nimbus" }),
      ...Object.entries(SCENES).map(([id, sc]) => h(d, "option", { value: id, text: sc.name }))
    );
    paint.value = ws.scene || "";
    paint.addEventListener("change", () => change(ws.id, (w) => (w.scene = paint.value || null)));
    const remove =
      list.length > 1
        ? h(d, "button", { class: "icon-btn", title: `Delete ${ws.name}`, "aria-label": `Delete ${ws.name}`, onclick: () => chromeWin.gNimbus.workspaces.remove(ws.id) }, icon(d, "close", 14))
        : h(d, "span", { class: "icon-btn" });
    return h(d, "div", { class: "ws-row" }, h(d, "span", { class: "ws-swatch", style: { background: colorOf(list, ws) } }), name, paint, remove);
  });
  const add = () => {
    const all = readWorkspaces();
    let n = all.length + 1;
    while (all.some((w) => w.name === `Workspace ${n}`)) {
      n++;
    }
    all.push({ id: `ws-${Date.now().toString(36)}`, name: `Workspace ${n}`, scene: null });
    saveWorkspaces(all);
  };
  return section(
    "workspaces",
    "Workspaces",
    h(
      d,
      "div",
      { class: "row stack" },
      text("Separate sets of tabs", "Switch with the chips above your tabs, or Alt+1 to Alt+9. Pinned tabs show in every workspace. Right-click a tab to move it, and give a workspace its own painting here."),
      h(d, "div", { class: "ws-rows" }, ...rows),
      h(d, "div", {}, button("New workspace", add))
    )
  );
}

// ---- updates ----

function updatesRow() {
  const row = h(d, "div", { class: "row" });
  const draw = (st) => {
    const mb = st.asset && st.asset.size ? st.asset.size / 1048576 : 0;
    const size = mb ? (mb < 1 ? ", under 1 MB" : `, ${Math.round(mb)} MB`) : "";
    const say = {
      idle: ["Updates", "Nimbus looks for a newer version once a day.", "Check now", () => NimbusUpdates.check()],
      checking: ["Updates", "Checking...", null],
      none: ["Updates", "You have the newest Nimbus.", "Check again", () => NimbusUpdates.check()],
      available: st.installable
        ? [`Nimbus ${st.version} is out`, `Download it now${size}. It installs only when you restart.`, "Download", () => NimbusUpdates.download()]
        : [`Nimbus ${st.version} is out`, "This copy of Nimbus isn't installed, so it can't update itself. Get the installer to update.", "Get the installer", () => chromeWin.openTrustedLinkIn(st.page || "https://github.com/Primnox/nimbus/releases/latest", "tab")],
      downloading: [`Downloading Nimbus ${st.version}`, `${Math.round(st.progress || 0)}%`, null],
      ready: [`Nimbus ${st.version} is ready`, "Nimbus closes, installs it and opens again with your tabs. Windows may ask for permission.", "Restart and update", () => NimbusUpdates.install()],
      error: ["Updates", `Couldn't update: ${st.error}.`, "Try again", () => NimbusUpdates.check()],
    }[st.status] || ["Updates", "", null];
    const [label, hint, btnLabel, onclick] = say;
    row.replaceChildren(text(label, hint), btnLabel ? button(btnLabel, onclick, st.status === "ready" || st.status === "available") : h(d, "span"));
  };
  if (updatesUnsubscribe) {
    updatesUnsubscribe();
  }
  updatesUnsubscribe = NimbusUpdates.subscribe(draw);
  return row;
}

const LOG_SHOWN = 40;

// What this copy is running against what's in its files, and every step the
// updater and the installer script took, newest first.
function updatesSection() {
  const facts = h(d, "dl", { class: "update-facts" });
  const list = h(d, "ol", { class: "update-log", "aria-label": "Update log" });
  const folder = Services.dirsvc.get("XREExeF", Ci.nsIFile).parent.path;
  const when = (t) => new Date(t).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" });
  const draw = (st) => {
    const fact = (term, value, problem = false) => [h(d, "dt", { text: term }), h(d, "dd", { class: problem ? "problem" : null, text: value })];
    const stale = !!st.files && st.files !== VERSION;
    const last = prefs.int("nimbus.update.lastCheck", 0);
    facts.replaceChildren(
      ...fact("Running", `Nimbus ${VERSION}`),
      ...fact("Installed files", st.files ? `Nimbus ${st.files}${stale ? ", not the version running" : ""}` : "Not read yet", stale),
      ...fact("Engine", `Gecko ${Services.appinfo.version}, build ${Services.appinfo.appBuildID}`),
      ...fact("Folder", folder),
      ...fact("Updates itself", NimbusUpdates.installable() ? "Yes, the installer put this copy here" : "No, the installer didn't put this copy here"),
      ...fact("Checks", NimbusUpdates.feeds()[0]),
      ...fact("Last check", last ? when(last * 1000) : "Never")
    );
    const shown = (st.log || []).slice(-LOG_SHOWN).reverse();
    list.replaceChildren(
      ...(shown.length
        ? shown.map((e) => h(d, "li", { class: `log-${e.level || "info"}` }, h(d, "time", { datetime: e.t, text: when(e.t) }), h(d, "span", { text: e.text })))
        : [h(d, "li", { class: "log-empty", text: "Nothing yet. Checks, downloads and installs show up here." })])
    );
  };
  if (updatesLogUnsubscribe) {
    updatesLogUnsubscribe();
  }
  updatesLogUnsubscribe = NimbusUpdates.subscribe(draw);
  const copy = button("Copy", () => {
    Cc["@mozilla.org/widget/clipboardhelper;1"].getService(Ci.nsIClipboardHelper).copyString(NimbusUpdates.logText());
    copy.textContent = "Copied";
    setTimeout(() => (copy.textContent = "Copy"), 1500);
  });
  return section(
    "updates",
    "Updates",
    updatesRow(),
    prefToggle("Check for updates automatically", "Once a day. Nothing installs until you say so.", "nimbus.update.auto", true),
    h(d, "div", { class: "row stack" }, text("This copy", null), facts),
    h(
      d,
      "div",
      { class: "row stack" },
      h(
        d,
        "div",
        { class: "log-head" },
        text("Log", "Every check, download and install, including what the installer did after Nimbus closed. Newest first."),
        copy,
        button("Open the file", () => NimbusUpdates.revealLog())
      ),
      list
    )
  );
}

// ---- apps ----

function appsSection() {
  const list = h(d, "div", { class: "apps-list" });
  const input = h(d, "input", { class: "field", type: "url", placeholder: "Site address, like web.whatsapp.com", "aria-label": "Site address" });
  const note = h(d, "p", { class: "note", text: "Apps open in a panel beside the page and stay signed in. Right-click an app in the sidebar for more." });
  const form = h(d, "form", { class: "inline" }, input, h(d, "button", { class: "btn primary", type: "submit", text: "Add" }));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (await NimbusApps.add(input.value)) {
      input.value = "";
      note.textContent = "Added to the sidebar.";
    } else {
      note.textContent = "That doesn't look like a web address.";
    }
  });
  const draw = (apps) => {
    list.replaceChildren(
      ...apps.map((app) =>
        h(
          d,
          "div",
          { class: "app-row" },
          app.icon ? h(d, "img", { src: app.icon, alt: "" }) : h(d, "span", { class: "letter", text: app.name.charAt(0).toUpperCase() }),
          h(d, "span", { class: "app-name", text: app.name }),
          h(d, "span", { class: "app-url", text: app.url.replace(/^https?:\/\//, "").replace(/\/$/, "") }),
          h(d, "button", { class: "icon-btn", title: `Remove ${app.name}`, "aria-label": `Remove ${app.name}`, onclick: () => NimbusApps.remove(app.id) }, icon(d, "close", 14))
        )
      )
    );
  };
  if (appsUnsubscribe) {
    appsUnsubscribe();
  }
  appsUnsubscribe = NimbusApps.subscribe(draw);
  return section(
    "apps",
    "Sidebar apps",
    h(d, "div", { class: "row stack" }, list, form, note, h(d, "div", {}, h(d, "button", { class: "link", text: "Restore the default apps", onclick: () => NimbusApps.reset() })))
  );
}

// ---- search ----

async function engineRow() {
  const select = h(d, "select", { class: "select", "aria-label": "Search engine" });
  try {
    await SearchService.init();
    const engines = await SearchService.getVisibleEngines();
    const current = await SearchService.getDefault();
    for (const e of engines) {
      const opt = h(d, "option", { value: e.name, text: e.name });
      if (e.name === current.name) {
        opt.selected = true;
      }
      select.append(opt);
    }
    select.addEventListener("change", async () => {
      const engine = SearchService.getEngineByName(select.value);
      if (engine) {
        await SearchService.setDefault(engine, SearchService.CHANGE_REASON.USER);
      }
    });
  } catch (e) {
    console.error(e);
  }
  return h(d, "div", { class: "row", "data-setting": "search.engine" }, text("Search engine", "Used by the address field and on new tabs."), select);
}

// The engine private windows use, which only matters once they have their own.
async function privateEngineRow() {
  const select = h(d, "select", { class: "select", "aria-label": "Search engine in private windows" });
  try {
    await SearchService.init();
    const current = await SearchService.getDefaultPrivate();
    for (const e of await SearchService.getVisibleEngines()) {
      select.append(h(d, "option", { value: e.name, text: e.name, selected: e.name === current.name }));
    }
    select.addEventListener("change", async () => {
      const engine = SearchService.getEngineByName(select.value);
      if (engine) {
        await SearchService.setDefaultPrivate(engine, SearchService.CHANGE_REASON.USER);
      }
    });
  } catch (e) {
    console.error(e);
  }
  const row = h(d, "div", { class: "row", "data-setting": "search.privateEngine" }, text("Private window search engine", null), select);
  const show = () => row.toggleAttribute("data-gone", !Services.prefs.getBoolPref("browser.search.separatePrivateDefault.enabled", false));
  ui.watch(["browser.search.separatePrivateDefault.enabled"], show);
  show();
  return row;
}

function importBrowser() {
  openImport(chromeWin);
}

function clearData() {
  const { Sanitizer } = ChromeUtils.importESModule("resource:///modules/Sanitizer.sys.mjs");
  Sanitizer.showUI(chromeWin);
}

function adblockHint() {
  const n = prefs.int("nimbus.adblock.count", 0);
  const base = "Nimbus's own blocker. It stops ads and the trackers they bring.";
  return n ? `${base} ${n.toLocaleString()} blocked so far.` : base;
}

// Sites where ads are allowed, from the page's right-click menu.
function allowedSites() {
  const hosts = prefs.str("nimbus.adblock.allow", "").split(",").filter(Boolean);
  const drop = (host) => {
    NimbusAdblock.setAllowed(host, false);
    render();
  };
  return h(
    d,
    "div",
    { class: "row stack" },
    text("Sites where ads are allowed", hosts.length ? "Their cookie pop-ups are left to you too." : "None yet. Right-click a page and choose Allow ads on this site. Its cookie pop-ups are then left to you too."),
    hosts.length
      ? h(
          d,
          "div",
          { class: "apps-list" },
          ...hosts.map((host) =>
            h(
              d,
              "div",
              { class: "app-row" },
              h(d, "span", { class: "app-url", text: host }),
              h(d, "button", { class: "icon-btn", title: `Block ads on ${host} again`, "aria-label": `Block ads on ${host} again`, onclick: () => drop(host) }, icon(d, "close", 14))
            )
          )
        )
      : null
  );
}

const SHORTCUTS = [
  ["Search or enter address", "Ctrl+L"],
  ["New tab", "Ctrl+T"],
  ["Reopen closed tab", "Ctrl+Shift+T"],
  ["Search tabs", "Ctrl+Shift+A"],
  ["Compact sidebar", "Ctrl+Shift+B"],
  ["Hide or show the sidebar", "Ctrl+\\"],
  ["Open the player", "Ctrl+Shift+M"],
  ["Find in page", "Ctrl+F"],
  ["Private window", "Ctrl+Shift+P"],
  ["Peek at a link", "Alt+click"],
  ["Notebook: read later and notes", "Ctrl+Shift+L"],
  ["Switch workspace", "Alt+1 to Alt+9"],
];

// ---- the page ----

// The left list: groups, and the sections in each.
const GROUPS = [
  ["Nimbus", ["appearance", "workspaces", "apps", "tweaks", "media"]],
  ["Browsing", ["search", "tabs", "downloads", "languages", "accessibility"]],
  ["Privacy and safety", ["privacy", "permissions", "passwords"]],
  ["This copy", ["updates", "shortcuts", "about"]],
];
const NAMES = {
  appearance: "Appearance",
  workspaces: "Workspaces",
  apps: "Sidebar apps",
  tweaks: "Site tweaks",
  media: "Media",
  search: "Search and startup",
  tabs: "Tabs",
  downloads: "Downloads",
  languages: "Languages",
  accessibility: "Accessibility",
  privacy: "Privacy and security",
  permissions: "Site permissions",
  passwords: "Passwords and autofill",
  updates: "Updates",
  shortcuts: "Shortcuts",
  about: "About",
};

const find = document.getElementById("find");
let current = null;
let building = 0;
// The theme the page was last drawn in; the clock cards draw in it.
let toneScene = null;

function paneFromHash() {
  const id = decodeURIComponent(location.hash.slice(1));
  return Object.hasOwn(NAMES, id) ? id : "appearance";
}

// What the Find box matches: a row's words, or its card's title, which keeps
// the whole card.
function filter(query) {
  const q = query.trim().toLowerCase();
  d.body.classList.toggle("finding", !!q);
  for (const pane of sections.children) {
    let any = false;
    for (const panel of pane.querySelectorAll(".panel")) {
      const titled = !!q && (panel.querySelector("h2")?.textContent.toLowerCase().includes(q) ?? false);
      let hits = 0;
      for (const row of panel.querySelectorAll(".row")) {
        const miss = !!q && !titled && !row.textContent.toLowerCase().includes(q);
        row.toggleAttribute("data-miss", miss);
        hits += miss ? 0 : 1;
      }
      panel.toggleAttribute("data-miss", !!q && hits === 0 && !titled);
      any ||= !panel.hasAttribute("data-miss");
    }
    pane.hidden = q ? !any : pane.dataset.pane !== current;
  }
}

function showPane(id) {
  current = id;
  for (const a of toc.querySelectorAll("a")) {
    const on = a.dataset.id === id;
    a.classList.toggle("on", on);
    if (on) {
      a.setAttribute("aria-current", "page");
    } else {
      a.removeAttribute("aria-current");
    }
  }
  find.value = "";
  filter("");
  window.scrollTo(0, 0);
  // Sections that are slow to fill in wait until they are shown.
  d.dispatchEvent(new CustomEvent("nimbus-pane", { detail: id }));
}

async function buildPane(id) {
  ui.inPane(id);
  switch (id) {
    case "appearance":
      return [
        section(
          "appearance",
          "Appearance",
          themeCards(),
          wallpaperRow(),
          wallpaperLinkRow(),
          layoutCards(),
          prefToggle("Show the clock on new tabs", null, "nimbus.newtab.clock", false),
          prefs.bool("nimbus.newtab.clock", false) ? clockCards(toneScene || applyTone()) : null,
          ui.switchRow({
            id: "nimbus.motion",
            label: "Let the painting breathe",
            hint: () => (chromeWin.gNimbus?.saving() ? "Resting while this PC runs on battery. You can change that in Tabs, under Memory and speed." : "A very slow drift. Turn it off to keep everything still."),
            pref: "nimbus.motion",
            default: true,
          }),
          ui.segmentRow({
            id: "appearance.websites",
            label: "Websites look",
            hint: "For sites that follow light and dark.",
            options: [
              { value: "auto", label: "Automatic", prefs: { "layout.css.prefers-color-scheme.content-override": 2 } },
              { value: "light", label: "Light", prefs: { "layout.css.prefers-color-scheme.content-override": 1 } },
              { value: "dark", label: "Dark", prefs: { "layout.css.prefers-color-scheme.content-override": 0 } },
            ],
          })
        ),
      ];
    case "workspaces":
      return [workspacesSection()];
    case "apps":
      return [appsSection()];
    case "tweaks":
      return [tweaksSection()];
    case "media":
      return [
        section(
          "media",
          "Media",
          prefToggle("Mini player in the sidebar", "Appears while something is playing or paused mid-track.", "nimbus.media.miniPlayer", true),
          prefToggle("Tint the painting with album art", "The background takes on the colors of what's playing.", "nimbus.media.tint", true),
          prefToggle("Control music in other apps", "Spotify and other players that use Windows media controls show up in the Nimbus player.", "nimbus.media.systemSessions", true),
          ...mediaRows()
        ),
      ];
    case "search":
      return searchCards({ engineRow: await engineRow(), privateEngineRow: await privateEngineRow(), defaultBrowserRow: defaultBrowserRow(d, chromeWin), importBrowser });
    case "tabs":
      return tabsCards({ cleanupRow: cleanupRow(), prefRow: prefToggle });
    case "downloads":
      return downloadsCards();
    case "languages":
      return languagesCards();
    case "accessibility":
      return accessibilityCards();
    case "privacy":
      return privacyCards({ allowedSites: allowedSites(), adblockHint });
    case "permissions":
      return permissionsCards();
    case "passwords":
      return passwordsCards({ importBrowser });
    case "updates":
      return [updatesSection()];
    case "shortcuts":
      return [section("shortcuts", "Shortcuts", h(d, "div", { class: "keys" }, ...SHORTCUTS.flatMap(([label, keys]) => [h(d, "span", { text: label }), h(d, "kbd", { text: keys })])))];
    case "about":
      return [
        section(
          "about",
          "About",
          h(d, "div", { class: "row" }, text("Nimbus", `Version ${VERSION}, with the Gecko engine ${Services.appinfo.version}.`)),
          actionRow("License", "Nimbus is free and open source. Who made its parts, and the terms they come under.", "Read it", () => chromeWin.gNimbus.openLicense()),
          actionRow("Setup", "Walk through the first-run choices again.", "Run setup", () => chromeWin.gNimbus.openIntro())
        ),
      ];
  }
  return [];
}

async function render() {
  const mine = ++building;
  toneScene = applyTone();
  ui.forgetWatchers();
  const built = [];
  for (const [, ids] of GROUPS) {
    for (const id of ids) {
      // One section that can't be built must not take the others with it.
      try {
        built.push([id, await buildPane(id)]);
      } catch (e) {
        console.error(`Nimbus Settings: the ${id} section failed`, e);
        built.push([id, [ui.card(null, h(d, "div", { class: "row" }, text("This section couldn't load", String(e.message || e))))]]);
      }
    }
  }
  // A newer draw started while this one waited on Firefox; let that one finish.
  if (mine !== building) {
    return;
  }
  current ??= paneFromHash();
  sections.replaceChildren(
    ...built.map(([id, cards]) => h(d, "section", { class: "pane", id: `pane-${id}`, "data-pane": id, hidden: id !== current }, h(d, "h1", { class: "pane-title", text: NAMES[id] }), ...cards))
  );
  toc.replaceChildren(
    h(d, "h1", { text: "Settings" }),
    ...GROUPS.flatMap(([group, ids]) => [
      h(d, "span", { class: "toc-group", text: group }),
      ...ids.map((id) =>
        h(d, "a", {
          href: `#${id}`,
          "data-id": id,
          text: NAMES[id],
          onclick: (e) => {
            e.preventDefault();
            history.replaceState(null, "", `#${id}`);
            showPane(id);
          },
        })
      ),
    ])
  );
  const query = find.value;
  showPane(current);
  find.value = query;
  filter(query);
  d.body.dataset.built = String(mine);
}

find.addEventListener("input", () => filter(find.value));
find.before(icon(d, "search", 15));
window.addEventListener("hashchange", () => {
  const id = paneFromHash();
  if (id !== current) {
    showPane(id);
  }
});

// The row under a removed one moves up to where the mouse is, and the second
// click of a double-click would remove that one too.
d.addEventListener(
  "click",
  (e) => {
    if (e.detail > 1 && e.target.closest(".icon-btn")) {
      e.stopImmediatePropagation();
    }
  },
  true
);

// What tools/test-settings.js drives: every control, the sections, the dialogs.
window.nimbusSettings = {
  registry: ui.registry,
  groups: GROUPS,
  names: NAMES,
  openDialog: ui.openDialog,
  dialogsOpen: ui.dialogsOpen,
  show: (id) => showPane(id),
  get current() {
    return current;
  },
};

render();

// Redraw the cards when a choice changes here or anywhere else.
const observer = {
  observe() {
    if (naming) {
      return;
    }
    const y = window.scrollY;
    render().then(() => window.scrollTo(0, y));
  },
};
for (const pref of ["nimbus.scene", "nimbus.layout", "nimbus.wallpaper.", "nimbus.workspaces", "nimbus.newtab.clock"]) {
  Services.prefs.addObserver(pref, observer);
}
// The window also says when it starts or stops holding still.
const stillWatch = {
  observe(subject) {
    if (subject === chromeWin) {
      applyTone();
      ui.recheck();
    }
  },
};
Services.obs.addObserver(stillWatch, "nimbus-scene-changed");
window.addEventListener("unload", () => {
  for (const unsubscribe of [appsUnsubscribe, updatesUnsubscribe, updatesLogUnsubscribe, tweaksUnsubscribe]) {
    if (unsubscribe) {
      unsubscribe();
    }
  }
  Services.obs.removeObserver(stillWatch, "nimbus-scene-changed");
  ui.stopWatching();
  for (const pref of ["nimbus.scene", "nimbus.layout", "nimbus.wallpaper.", "nimbus.workspaces", "nimbus.newtab.clock"]) {
    Services.prefs.removeObserver(pref, observer);
  }
});
