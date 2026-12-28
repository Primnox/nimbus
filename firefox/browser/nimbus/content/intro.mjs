/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The setup intro, shown the first time Nimbus starts and from Settings. A few
// choices, each applied to the real window as you make it, so the browser
// around the page is the preview. A row of paint wells fills with the chosen
// painting's colors as you go.

import { SCENES, LAYOUTS, sceneOf, effectiveScene, inkOn, scenePreview, AUTO_PREVIEW } from "chrome://browser/content/nimbus/scenes.mjs";
import { h, icon } from "chrome://browser/content/nimbus/dom.mjs";
import { defaultBrowserRow, openImport } from "chrome://browser/content/nimbus/defaults.mjs";

const { NimbusApps } = ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusApps.sys.mjs");
const { NimbusWallpapers: wallpapers } = ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusWallpapers.sys.mjs");
const { SearchService } = ChromeUtils.importESModule("moz-src:///toolkit/components/search/SearchService.sys.mjs");

let chromeWin = window.browsingContext.topChromeWindow;
// Dragged into another window, the tab takes this page along.
window.addEventListener("focus", () => (chromeWin = window.browsingContext.topChromeWindow));
const d = document;
const root = d.getElementById("intro");
const NEWTAB_URL = "chrome://browser/content/nimbus/newtab.html";
const LOGO = "chrome://branding/content/about-logo.svg";

const STEPS = [
  { name: "Painting", draw: paintingStep },
  { name: "Layout", draw: layoutStep },
  { name: "Apps", draw: appsStep },
  { name: "Your things", draw: yoursStep },
];
// -1 is the welcome, STEPS.length the goodbye.
let step = -1;
// Listeners the current step set up, undone when it changes.
let undo = [];

const sceneId = () => (chromeWin.gNimbus && chromeWin.gNimbus.sceneId ? chromeWin.gNimbus.sceneId() : effectiveScene(Services.prefs.getStringPref("nimbus.scene", "meadow")));

function applyTone() {
  const id = sceneId();
  const scene = sceneOf(id);
  const el = d.documentElement;
  const wall = wallpapers.get(id);
  el.dataset.tone = wall ? wall.tone : scene.tone;
  el.dataset.feel = scene.feel || "calm";
  el.dataset.shape = scene.shape || "default";
  el.dataset.type = scene.type || "default";
  el.toggleAttribute("data-still", !(chromeWin.gNimbus ? chromeWin.gNimbus.motion() : Services.prefs.getBoolPref("nimbus.motion", true)));
  const accent = (wall && wall.accent) || scene.accent;
  el.style.setProperty("--accent", accent);
  el.style.setProperty("--on-accent", inkOn(accent));
}

// Things arrive one after another, in the theme's own way.
function enter(el, i) {
  el.classList.add("enter");
  el.style.setProperty("--i", i);
  return el;
}

function button(label, onclick, cls = "") {
  return h(d, "button", { class: `btn ${cls}`.trim(), text: label, onclick });
}

function rowText(label, hint) {
  return h(d, "span", { class: "row-text" }, h(d, "span", { class: "row-label", text: label }), hint ? h(d, "span", { class: "row-hint", text: hint }) : null);
}

function switchRow(label, hint, get, set) {
  const sw = h(d, "button", { class: "switch", role: "switch", "aria-checked": String(get()), "aria-label": label });
  sw.addEventListener("click", () => {
    set(!get());
    sw.setAttribute("aria-checked", String(get()));
  });
  return h(d, "div", { class: "row" }, rowText(label, hint), sw);
}

function prefSwitch(label, hint, pref, def) {
  return switchRow(
    label,
    hint,
    () => Services.prefs.getBoolPref(pref, def),
    (v) => Services.prefs.setBoolPref(pref, v)
  );
}

function go(to) {
  step = Math.max(-1, Math.min(STEPS.length, to));
  render();
}

function finish() {
  Services.prefs.setBoolPref("nimbus.intro.done", true);
  window.location.replace(NEWTAB_URL);
}

// ---- welcome and goodbye ----

function hello() {
  return h(
    d,
    "section",
    { class: "hello glass" },
    enter(h(d, "img", { class: "logo", src: LOGO, alt: "" }), 0),
    enter(h(d, "h1", { text: "Primnox's Nimbus" }), 1),
    enter(h(d, "p", { class: "lead", text: "Four quick choices. Each one shows up in the window as you pick it, and you can change any of them later in Settings." }), 2),
    enter(
      h(d, "div", { class: "actions" }, button("Set it up", () => go(0), "primary big"), h(d, "button", { class: "link quiet", text: "Skip, keep the defaults", onclick: finish })),
      3
    )
  );
}

const TIPS = [
  ["Ctrl+T", "A new tab, over your painting"],
  ["Ctrl+\\", "Hide or show the sidebar"],
  ["Right-click a tab", "Two pages side by side with Add Split View"],
  ["Ctrl+Shift+M", "The media player, for whatever is playing"],
];

function goodbye() {
  return h(
    d,
    "section",
    { class: "hello glass" },
    enter(h(d, "img", { class: "logo", src: LOGO, alt: "" }), 0),
    enter(h(d, "h1", { text: "You're all set" }), 1),
    enter(h(d, "p", { class: "lead", text: "A few things worth knowing:" }), 2),
    enter(h(d, "div", { class: "tips" }, ...TIPS.flatMap(([keys, what]) => [h(d, "kbd", { text: keys }), h(d, "span", { text: what })])), 3),
    enter(h(d, "div", { class: "actions" }, button("Start browsing", finish, "primary big"), h(d, "button", { class: "link quiet", text: "Go back", onclick: () => go(STEPS.length - 1) })), 4)
  );
}

// ---- the steps ----

function palette() {
  const scene = sceneOf(sceneId());
  return h(
    d,
    "nav",
    { class: "palette glass", "aria-label": "Setup steps" },
    ...STEPS.map((s, i) =>
      h(
        d,
        "button",
        {
          class: `well${i < step ? " done" : ""}${i === step ? " on" : ""}`,
          style: { "--wash": scene.washes[i % scene.washes.length].c },
          "aria-current": i === step ? "step" : null,
          onclick: () => go(i),
        },
        h(d, "i"),
        s.name
      )
    )
  );
}

function panel(title, lead, ...content) {
  const last = step === STEPS.length - 1;
  return h(
    d,
    "section",
    { class: "panel glass" },
    enter(h(d, "h1", { text: title }), 0),
    enter(h(d, "p", { class: "lead", text: lead }), 1),
    ...content.map((el, i) => enter(el, i + 2)),
    h(
      d,
      "div",
      { class: "foot" },
      h(d, "button", { class: "link quiet", text: "Back", onclick: () => go(step - 1) }),
      h(d, "span", { class: "spacer" }),
      h(d, "button", { class: "link quiet", text: "Skip setup", onclick: finish }),
      button(last ? "Finish" : "Next", () => go(step + 1), "primary")
    )
  );
}

function paintingStep() {
  const chosen = Services.prefs.getStringPref("nimbus.scene", "meadow");
  const card = (id, name, background, title) =>
    h(
      d,
      "button",
      { class: "card", "data-key": `scene-${id}`, title, "aria-pressed": String(chosen === id), onclick: () => Services.prefs.setStringPref("nimbus.scene", id) },
      h(d, "span", { class: "card-preview", style: { background } }),
      h(d, "span", { class: "card-name", text: name })
    );
  const scene = sceneOf(sceneId());
  return panel(
    "Pick a painting",
    "It fills every new tab and sets how Nimbus moves. Watch the window change as you choose.",
    h(d, "div", { class: "cards" }, card("auto", "Auto", AUTO_PREVIEW, "Follows the time of day"), ...Object.entries(SCENES).map(([id, sc]) => card(id, sc.name, scenePreview(sc), sc.mood))),
    h(d, "p", { class: "note", text: chosen === "auto" ? `Auto changes through the day. Right now it's ${scene.name}.` : `${scene.name}. ${scene.mood}` })
  );
}

function layoutStep() {
  const chosen = Services.prefs.getStringPref("nimbus.layout", "top");
  return panel(
    "Where should your tabs live?",
    "Try each one. The window rearranges as you pick.",
    h(
      d,
      "div",
      { class: "cards layouts" },
      ...LAYOUTS.map((l) =>
        h(
          d,
          "button",
          { class: "card", "data-key": `layout-${l.id}`, "aria-pressed": String(chosen === l.id), onclick: () => Services.prefs.setStringPref("nimbus.layout", l.id) },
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
    ),
    h(d, "p", { class: "note", text: "Any time later, Ctrl+Shift+B shrinks the sidebar to icons and Ctrl+\\ hides it." })
  );
}

const CATALOG = [
  ["WhatsApp", "https://web.whatsapp.com/"],
  ["Telegram", "https://web.telegram.org/a/"],
  ["Messenger", "https://www.messenger.com/"],
  ["Instagram", "https://www.instagram.com/direct/inbox/"],
  ["Discord", "https://discord.com/app"],
  ["Slack", "https://app.slack.com/client"],
  ["Gmail", "https://mail.google.com/"],
  ["Outlook", "https://outlook.live.com/mail/"],
  ["YouTube Music", "https://music.youtube.com/"],
  ["Spotify", "https://open.spotify.com/"],
  ["X", "https://x.com/"],
  ["Notion", "https://www.notion.so/"],
];

function appsStep() {
  const grid = h(d, "div", { class: "apps" });
  const hostOf = (url) => new URL(url).hostname;
  const draw = (apps) => {
    grid.replaceChildren(
      ...CATALOG.map(([name, url]) => {
        const pinned = apps.find((a) => hostOf(a.url) === hostOf(url));
        const letter = () => h(d, "span", { class: "letter", text: name.charAt(0) });
        let img = h(d, "img", { src: (pinned && pinned.icon) || `https://${hostOf(url)}/favicon.ico`, alt: "" });
        img.addEventListener("error", () => img.replaceWith(letter()), { once: true });
        return h(
          d,
          "button",
          {
            class: "app",
            "data-key": `app-${name}`,
            "aria-pressed": String(!!pinned),
            onclick: () => (pinned ? NimbusApps.remove(pinned.id) : NimbusApps.add(url, name)),
          },
          img,
          h(d, "span", { class: "name", text: name }),
          h(d, "span", { class: "mark" }, icon(d, "check", 13))
        );
      })
    );
    const focus = d.activeElement && d.activeElement.dataset && d.activeElement.dataset.key;
    if (focus) {
      const again = grid.querySelector(`[data-key="${focus}"]`);
      if (again) {
        again.focus();
      }
    }
  };
  undo.push(NimbusApps.subscribe(draw));
  return panel(
    "Pin your apps",
    "Chats and tools that stay signed in, a click away in the sidebar. They open in a panel beside the page.",
    grid,
    h(d, "p", { class: "note", text: "Any other site can be pinned later from Settings." })
  );
}

function yoursStep() {
  const defaultRow = defaultBrowserRow(d, chromeWin);

  const engines = h(d, "select", { class: "select", "aria-label": "Search engine" });
  (async () => {
    await SearchService.init();
    const list = await SearchService.getVisibleEngines();
    const current = await SearchService.getDefault();
    engines.replaceChildren(...list.map((e) => h(d, "option", { value: e.name, text: e.name, selected: e.name === current.name })));
  })().catch((e) => console.error("Nimbus: search engines", e));
  engines.addEventListener("change", async () => {
    const engine = SearchService.getEngineByName(engines.value);
    if (engine) {
      await SearchService.setDefault(engine, SearchService.CHANGE_REASON.USER);
    }
  });

  return panel(
    "Make it yours",
    "Bring what you had, and set a few defaults.",
    h(
      d,
      "div",
      { class: "rows" },
      h(d, "div", { class: "row" }, rowText("Bring your bookmarks and passwords", "From Chrome, Edge, Brave and others."), button("Import", () => openImport(chromeWin))),
      defaultRow,
      h(d, "div", { class: "row" }, rowText("Search with", null), engines),
      prefSwitch("Block ads", "Ads and trackers on every site, YouTube included.", "nimbus.adblock", true),
      switchRow(
        "Continue where you left off",
        "Reopen your tabs when Nimbus starts.",
        () => Services.prefs.getIntPref("browser.startup.page", 1) === 3,
        (v) => Services.prefs.setIntPref("browser.startup.page", v ? 3 : 1)
      )
    )
  );
}

// ---- drawing ----

function render() {
  for (const fn of undo) {
    fn();
  }
  undo = [];
  applyTone();
  // Keep focus on the same choice when a step redraws after a change.
  const focus = d.activeElement && d.activeElement.dataset && d.activeElement.dataset.key;
  if (step < 0) {
    root.replaceChildren(hello());
  } else if (step >= STEPS.length) {
    root.replaceChildren(goodbye());
  } else {
    root.replaceChildren(palette(), STEPS[step].draw());
  }
  const again = focus && root.querySelector(`[data-key="${focus}"]`);
  if (again) {
    again.focus();
  }
}

// The painting and layout change the page's own look, so the step redraws.
const observer = {
  observe(subject, topic, pref) {
    if (pref === "nimbus.scene" || pref === "nimbus.layout" || pref === "nimbus.motion" || pref.startsWith("nimbus.wallpaper.")) {
      render();
    }
  },
};
Services.prefs.addObserver("nimbus.", observer);
window.addEventListener("unload", () => {
  Services.prefs.removeObserver("nimbus.", observer);
  for (const fn of undo) {
    fn();
  }
});

// Enter moves on, unless it's pressing a control.
window.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.target.closest("button, select, input, a")) {
    e.preventDefault();
    go(step + 1);
  }
});

// The pointer steers the painting's parallax, as on the new tab.
window.addEventListener("mousemove", (e) => chromeWin.gNimbus.ambient.lookAt((e.clientX / innerWidth) * 2 - 1, (e.clientY / innerHeight) * 2 - 1));
d.documentElement.addEventListener("mouseleave", () => chromeWin.gNimbus.ambient.lookAt(0, 0));

render();
