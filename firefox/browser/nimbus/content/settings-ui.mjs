/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The controls Settings is built from. A switch, a choice or a set of
// segments is a position in a set of pref values: each option lists the prefs
// it stands for, the control shows the option whose prefs all hold, and
// choosing one writes them. Every control is also listed in `registry`, which
// is what tools/test-settings.js drives, so none can be left untested.

import { h, icon } from "chrome://browser/content/nimbus/dom.mjs";

const d = document;
let chromeWin = window.browsingContext.topChromeWindow;
// Dragged into another window, the tab takes this page along.
window.addEventListener("focus", () => (chromeWin = window.browsingContext.topChromeWindow));

// Clearing the user's value is a position too: `ui.prefersReducedMotion` is
// "follow Windows" until it is set.
export const CLEAR = null;

export const registry = { rows: [], dialogs: [] };
let pane = "";
export function inPane(id) {
  pane = id;
}

// ---- prefs ----

export function readPref(name) {
  switch (Services.prefs.getPrefType(name)) {
    case Services.prefs.PREF_BOOL:
      return Services.prefs.getBoolPref(name);
    case Services.prefs.PREF_INT:
      return Services.prefs.getIntPref(name);
    case Services.prefs.PREF_STRING:
      return Services.prefs.getStringPref(name);
    default:
      return undefined;
  }
}

export function writePref(name, value) {
  if (value === CLEAR) {
    Services.prefs.clearUserPref(name);
  } else if (typeof value === "boolean") {
    Services.prefs.setBoolPref(name, value);
  } else if (typeof value === "number") {
    Services.prefs.setIntPref(name, value);
  } else {
    Services.prefs.setStringPref(name, String(value));
  }
}

// `missing` says what to take a pref to be when it doesn't exist yet, like the
// switches whose code default is on but whose pref nobody has written.
function holds(prefs, missing = null) {
  return Object.entries(prefs).every(([name, value]) => (value === CLEAR ? !Services.prefs.prefHasUserValue(name) : (readPref(name) ?? missing?.[name]) === value));
}

function write(prefs) {
  for (const [name, value] of Object.entries(prefs)) {
    writePref(name, value);
  }
}

let watchers = [];
const observer = {
  observe(subject, topic, name) {
    for (const w of watchers) {
      if (w.names.has(name)) {
        w.run();
      }
    }
  },
};
Services.prefs.addObserver("", observer);

export function watch(names, run) {
  watchers.push({ names: new Set(names), run });
}

// Has every control look again, after something changed that isn't a pref.
export function recheck() {
  for (const w of watchers) {
    w.run();
  }
}

// Things a control listens to besides prefs (permissions, containers, site
// data) take themselves off again when the page is drawn anew.
let cleanups = [];
export function whenForgotten(cleanup) {
  cleanups.push(cleanup);
}

// A fresh page drops the old controls' watchers.
export function forgetWatchers() {
  watchers = [];
  registry.rows = [];
  registry.dialogs = [];
  for (const cleanup of cleanups) {
    cleanup();
  }
  cleanups = [];
}

export function stopWatching() {
  Services.prefs.removeObserver("", observer);
  forgetWatchers();
}

// ---- pieces ----

export function text(label, hint) {
  return h(d, "span", { class: "row-text" }, h(d, "span", { class: "row-label", text: label }), hint ? h(d, "span", { class: "row-hint", text: hint }) : null);
}

export function button(label, onclick, primary = false) {
  return h(d, "button", { class: `btn${primary ? " primary" : ""}`, text: label, onclick });
}

export function card(title, ...rows) {
  return h(d, "section", { class: "panel glass" }, title ? h(d, "h2", { text: title }) : null, ...rows);
}

// A line of explanation under a card's title.
export function lead(words) {
  return h(d, "p", { class: "lead", text: words });
}

function hintOf(def) {
  return typeof def.hint === "function" ? def.hint() : def.hint;
}

// Shows a hint that can change with the prefs.
function liveText(def, rowText) {
  if (typeof def.hint !== "function") {
    return () => {};
  }
  const el = rowText.querySelector(".row-hint") || rowText.appendChild(h(d, "span", { class: "row-hint" }));
  return () => (el.textContent = def.hint());
}

function prefNames(states) {
  return [...new Set(states.flatMap((s) => Object.keys(s.prefs)))];
}

function list(def) {
  return def.options.map((o) => ({ value: o.value, label: o.label, prefs: o.prefs, also: o.also }));
}

function register(def, kind, el, states, extra = {}) {
  el.dataset.setting = def.id;
  registry.rows.push({ id: def.id, pane, kind, label: def.label, states, el, sample: def.sample, ...extra });
}

// Which option the prefs stand at now: the one whose prefs all hold, or one
// of its `also` spellings (Firefox leaves some prefs at an older value that
// means the same).
function matching(options, missing = null) {
  return options.findIndex((o) => holds(o.prefs, missing) || (o.also || []).some((p) => holds(p, missing)));
}

// A row that only shows while something else is on.
function showWhen(def, row) {
  if (def.visible) {
    row.toggleAttribute("data-gone", !def.visible());
  }
}

function lockedBy(names) {
  return names.some((n) => Services.prefs.prefIsLocked(n));
}

// The pref a simple switch stands for: `pref` alone, or `on` and `off` values
// for an int that means something else (3 and 2 for tabs or windows), or
// `invert` for a pref that asks the question the other way round.
export function switchStates(def) {
  if (def.states) {
    return def.states;
  }
  const on = def.invert ? false : (def.on ?? true);
  const off = def.invert ? true : (def.off ?? false);
  return [
    { value: true, prefs: { [def.pref]: on } },
    { value: false, prefs: { [def.pref]: off } },
  ];
}

export function switchRow(def) {
  const states = switchStates(def);
  const names = prefNames(states).concat(def.watch || []);
  const sw = h(d, "button", { class: "switch", role: "switch", "aria-checked": "false", "aria-label": def.aria || def.label });
  const rowText = text(def.label, hintOf(def));
  const hint = liveText(def, rowText);
  const missing = def.default === undefined ? null : { [def.pref]: def.default };
  const read = def.get || (() => holds(states[0].prefs, missing));
  const update = () => {
    sw.setAttribute("aria-checked", String(!!read()));
    sw.disabled = lockedBy(names) || (def.disabled ? def.disabled() : false);
    hint();
    if (row) {
      showWhen(def, row);
    }
  };
  let row;
  sw.addEventListener("click", async () => {
    const v = sw.getAttribute("aria-checked") !== "true";
    if (def.set) {
      await def.set(v);
    } else {
      write(states[v ? 0 : 1].prefs);
    }
    update();
    if (def.after) {
      def.after(v);
    }
  });
  watch(names, update);
  row = h(d, "div", { class: "row" }, ...(def.before || []), rowText, ...(def.extra || []), sw);
  update();
  register(def, "switch", row, def.get ? [] : states, { control: sw });
  return row;
}

// A short list of choices in a dropdown.
export function choiceRow(def) {
  const options = list(def);
  const names = prefNames(options).concat(def.watch || []);
  const select = h(d, "select", { class: "select", "aria-label": def.aria || def.label }, ...options.map((o, i) => h(d, "option", { value: String(i), text: o.label })));
  const rowText = text(def.label, hintOf(def));
  const hint = liveText(def, rowText);
  let row;
  const read = def.get || (() => matching(options, def.missing));
  const update = () => {
    const at = read();
    for (const odd of select.querySelectorAll("option[data-odd]")) {
      odd.remove();
    }
    if (at < 0) {
      select.append(h(d, "option", { "data-odd": "", value: "-1", text: def.otherLabel || "Other", disabled: true }));
    }
    select.value = String(at);
    select.disabled = lockedBy(names) || (def.disabled ? def.disabled() : false);
    hint();
    if (row) {
      showWhen(def, row);
    }
  };
  select.addEventListener("change", async () => {
    const o = options[Number(select.value)];
    if (!o) {
      return;
    }
    if (def.set) {
      await def.set(o);
    } else {
      write(o.prefs);
    }
    update();
    if (def.after) {
      def.after(o.value);
    }
  });
  watch(names, update);
  row = h(d, "div", { class: "row" }, ...(def.before || []), rowText, ...(def.extra || []), select);
  update();
  register(def, "choice", row, def.get ? [] : options.map((o) => ({ value: o.value, prefs: o.prefs })), { control: select });
  return row;
}

// A few choices side by side, for the ones people compare.
export function segmentRow(def) {
  const options = list(def);
  const names = prefNames(options).concat(def.watch || []);
  const rowText = text(def.label, hintOf(def));
  const hint = liveText(def, rowText);
  const buttons = options.map((o, i) => h(d, "button", { type: "button", role: "radio", "aria-checked": "false", "data-index": String(i), text: o.label }));
  const group = h(d, "span", { class: "segment", role: "radiogroup", "aria-label": def.aria || def.label }, ...buttons);
  let row;
  const read = def.get || (() => matching(options, def.missing));
  const update = () => {
    const at = read();
    buttons.forEach((b, i) => {
      b.setAttribute("aria-checked", String(i === at));
      b.disabled = lockedBy(names);
    });
    hint();
    if (row) {
      showWhen(def, row);
    }
  };
  buttons.forEach((b, i) =>
    b.addEventListener("click", async () => {
      if (def.set) {
        await def.set(options[i]);
      } else {
        write(options[i].prefs);
      }
      update();
      if (def.after) {
        def.after(options[i].value);
      }
    })
  );
  watch(names, update);
  row = h(d, "div", { class: "row" }, ...(def.before || []), rowText, ...(def.extra || []), group);
  update();
  register(def, "segment", row, def.get ? [] : options.map((o) => ({ value: o.value, prefs: o.prefs })), { control: group });
  return row;
}

// ---- Firefox's own dialogs, over this tab ----

// Firefox's page keeps its dialogs in a stack inside the page. Here they go
// where tab-modal prompts go: over this tab, with the same frame, and gone
// when the tab is.
export function openDialog(url, options = {}, ...args) {
  const browser = window.browsingContext.embedderElement;
  const box = chromeWin.gBrowser.getTabDialogBox(browser);
  const opened = box.open(url, { features: options.features ?? null, allowDuplicateDialogs: false, keepOpenSameOriginNav: true, sizeTo: options.sizeTo }, ...args);
  if (options.closed) {
    opened.closedPromise.then(options.closed);
  }
  return opened;
}

export function dialogsOpen() {
  const box = chromeWin.gBrowser.getTabDialogBox(window.browsingContext.embedderElement);
  return box._tabDialogManager._dialogs.map((x) => x._openedURL);
}

// A row with buttons; a button with `dialog` opens that Firefox dialog.
export function actionRow(def) {
  const buttons = (def.buttons || [[def.button, def.onclick, def.primary]]).map(([label, onclick, primary, meta]) => {
    const b = button(label, onclick, primary);
    if (meta && meta.dialog) {
      b.dataset.dialog = meta.dialog;
      registry.dialogs.push({ id: def.id, pane, label, url: meta.dialog, el: b });
    }
    return b;
  });
  const rowText = def.label ? text(def.label, hintOf(def)) : h(d, "span", { class: "row-text" });
  const hint = liveText(def, rowText);
  const row = h(d, "div", { class: "row" }, ...(def.before || []), rowText, ...buttons, ...(def.extra || []));
  if (def.watch) {
    watch(def.watch, hint);
  }
  hint();
  if (def.id) {
    row.dataset.setting = def.id;
  }
  return row;
}

// A button that opens a Firefox dialog, listed for the tests, to put inside a
// row of another kind (a switch with a Manage button beside it).
export function dialogControl(id, label, url, args = [], options = {}) {
  const b = button(label, () => openDialog(url, options, ...(typeof args === "function" ? args() : args)));
  b.dataset.dialog = url;
  registry.dialogs.push({ id, pane, label, url, el: b });
  return b;
}

// Shorthand: a button that opens a Firefox dialog.
export function dialogButton(label, url, args = [], options = {}) {
  return [
    label,
    () => openDialog(url, options, ...(typeof args === "function" ? args() : args)),
    false,
    { dialog: url },
  ];
}

// The page's own icon set, for the few shapes Settings needs beyond dom.mjs.
export function glyph(name, size = 14) {
  const svg = d.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 14 14");
  svg.setAttribute("width", size);
  svg.setAttribute("height", size);
  svg.setAttribute("aria-hidden", "true");
  const path = d.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", { x: "m3 3 8 8M11 3l-8 8", grip: "M3 4h8M3 7h8M3 10h8", up: "m3 8.5 4-4 4 4", down: "m3 5.5 4 4 4-4" }[name]);
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.5");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  svg.append(path);
  return svg;
}

export { h, icon, chromeWin };
