/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Firefox's import wizard, dressed as a Nimbus page: the theme's tone, accent
// and corners, Nimbus controls inside the wizard, and a glass card around it.

import { sceneOf, effectiveScene, inkOn } from "chrome://browser/content/nimbus/scenes.mjs";

const { NimbusWallpapers: wallpapers } = ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusWallpapers.sys.mjs");

const SHEET = "chrome://browser/content/nimbus/import.css";
const chromeWin = window.browsingContext.topChromeWindow;

function applyTone() {
  const nimbus = chromeWin && chromeWin.gNimbus;
  const id = nimbus && nimbus.sceneId ? nimbus.sceneId() : effectiveScene(Services.prefs.getStringPref("nimbus.scene", "meadow"));
  const scene = sceneOf(id);
  const wall = wallpapers.get(id);
  const root = document.documentElement;
  root.dataset.tone = wall ? wall.tone : scene.tone;
  root.dataset.shape = scene.shape || "default";
  root.dataset.type = scene.type || "default";
  const accent = (wall && wall.accent) || scene.accent;
  root.style.setProperty("--accent", accent);
  root.style.setProperty("--on-accent", inkOn(accent));
}

applyTone();

// The wizard keeps its parts in a shadow root, out of reach of this page's
// own style sheets.
const wizard = document.getElementById("wizard");
if (wizard && wizard.shadowRoot) {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = SHEET;
  wizard.shadowRoot.append(link);
}

// Over a tab, the box the dialog sits in belongs to the window; mark it so
// nimbus.css can make it glass.
const frame = window.browsingContext.embedderElement;
const box = frame && frame.closest(".dialogBox");
if (box) {
  box.setAttribute("nimbus-import", "");
  addEventListener("unload", () => box.removeAttribute("nimbus-import"), { once: true });
}
