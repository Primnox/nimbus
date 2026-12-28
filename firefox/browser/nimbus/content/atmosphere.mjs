/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The watercolor painting behind the whole window, and the album-colored wash
// laid over it while music plays.

import { sceneOf } from "chrome://browser/content/nimbus/scenes.mjs";
import { paintScene } from "chrome://browser/content/nimbus/wash.mjs";

const { NimbusWallpapers } = ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusWallpapers.sys.mjs");
import { h } from "chrome://browser/content/nimbus/dom.mjs";

export class Atmosphere {
  constructor(doc) {
    this.doc = doc;
    this.sceneId = null;
    this.tintKey = "";
    this.root = h(doc, "div", { id: "nimbus-atmo", "aria-hidden": "true" });
    this.scenes = h(doc, "div", { class: "atmo-scenes" });
    this.tint = h(doc, "div", { class: "atmo-tint-wrap" });
    this.root.append(this.scenes, this.tint);
    // Settles once the first painting is on screen (or couldn't be made).
    this.ready = new Promise((resolve) => (this.markReady = resolve));
    this.onPaint = null;
    this.placeholder = null;
    this.placeholderLayer = null;
    // The scene key of the newest painting put up.
    this.painted = null;
  }

  mount(parent) {
    parent.prepend(this.root);
  }

  // The theme's painting, or your own wallpaper for it when you've set one.
  setScene(id, seed, wallpaper = null) {
    const scene = sceneOf(id);
    const key = `${id}:${seed ?? scene.seed}:${wallpaper ? wallpaper.name : ""}`;
    if (key === this.sceneKey) {
      return;
    }
    this.sceneKey = key;
    this.sceneId = id;
    const doc = this.doc;
    this.root.style.backgroundColor = wallpaper ? (wallpaper.tone === "dark" ? "#0b0b10" : "#f2f0ea") : scene.paper;
    // At start-up, the painting kept last time shows while this one is made.
    const kept = this.placeholder;
    this.placeholder = null;
    if (kept && kept.key === key) {
      const layer = h(doc, "div", { class: "atmo-scene" }, h(doc, "img", { class: "atmo-paint", src: kept.image, alt: "", draggable: "false" }));
      this.placeholderLayer = layer;
      this.scenes.append(layer);
      layer.firstChild.decode().then(
        () => this.markReady(),
        (e) => console.warn("Nimbus: the kept painting didn't load", e)
      );
    }
    const paint = () => paintScene(doc, id, scene, seed ?? scene.seed);
    const picture = wallpaper
      ? NimbusWallpapers.url(id).catch((e) => {
          console.warn("Nimbus: the wallpaper's file is gone, so the theme's painting shows", e);
          return paint();
        })
      : paint();
    picture
      .then((url) => {
        if (this.sceneKey !== key || !url) {
          return;
        }
        const layer = h(doc, "div", { class: `atmo-scene entering${wallpaper ? " custom" : ""}` }, h(doc, "img", { class: "atmo-paint", src: url, alt: "", draggable: "false" }));
        this.scenes.append(layer);
        this.painted = key;
        layer.firstChild
          .decode()
          .catch((e) => console.warn("Nimbus: the painting didn't decode", e))
          .then(() => {
            this.markReady();
            this.onPaint?.();
          });
        // Two frames so the fade-in transition actually runs.
        doc.defaultView.requestAnimationFrame(() =>
          doc.defaultView.requestAnimationFrame(() => {
            layer.classList.remove("entering");
            setTimeout(() => {
              // Only the ones under it: a newer one may have come meanwhile.
              while (layer.previousElementSibling) {
                layer.previousElementSibling.remove();
              }
              // Gone from the page, the kept painting mustn't stay decoded.
              if (this.placeholderLayer && !this.placeholderLayer.isConnected) {
                this.placeholderLayer.firstChild.removeAttribute("src");
                this.placeholderLayer = null;
              }
            }, 1400);
          })
        );
      })
      .catch((e) => {
        console.error("Nimbus: painting the scene failed", e);
        this.markReady();
      });
  }

  setTint(palette) {
    const key = palette ? palette.colors.join("|") : "";
    if (key === this.tintKey) {
      return;
    }
    this.tintKey = key;
    for (const old of [...this.tint.children]) {
      old.classList.add("leaving");
      setTimeout(() => old.remove(), 1900);
    }
    if (!palette) {
      return;
    }
    const c = palette.colors;
    const wash = h(this.doc, "div", {
      class: "atmo-tint entering",
      style: {
        background: `radial-gradient(ellipse 70% 60% at 22% 28%, ${c[0]}, transparent 72%), radial-gradient(ellipse 65% 60% at 82% 72%, ${c[1]}, transparent 72%), radial-gradient(ellipse 90% 70% at 58% 12%, ${c[2]}, transparent 76%)`,
      },
    });
    this.tint.append(wash);
    this.doc.defaultView.requestAnimationFrame(() => this.doc.defaultView.requestAnimationFrame(() => wash.classList.remove("entering")));
  }

  setStill(still) {
    this.root.classList.toggle("still", !!still);
  }
}
