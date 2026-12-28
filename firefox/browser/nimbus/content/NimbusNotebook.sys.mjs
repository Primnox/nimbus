/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The notebook: pages saved to read later, and quick notes. One copy for the
// whole browser, kept in the profile, so every window shows the same.

import { setTimeout, clearTimeout } from "resource://gre/modules/Timer.sys.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  CustomizableUI: "moz-src:///browser/components/customizableui/CustomizableUI.sys.mjs",
});

const FILE = "nimbus-notebook.json";
const LIMIT = 500;

class Notebook {
  constructor() {
    this.later = [];
    this.notes = [];
    this.loaded = null;
    this.listeners = new Set();
    this.timer = 0;
  }

  path() {
    return PathUtils.join(PathUtils.profileDir, FILE);
  }

  init() {
    if (!this.loaded) {
      // What was typed just before Nimbus closes is written too.
      IOUtils.profileBeforeChange.addBlocker("Nimbus: saving the notebook", () => this.timer && this.save());
      this.loaded = (async () => {
        try {
          const data = await IOUtils.readJSON(this.path());
          this.later = Array.isArray(data.later) ? data.later.filter((x) => x && /^https?:/.test(x.url)) : [];
          this.notes = Array.isArray(data.notes) ? data.notes.filter((x) => x && typeof x.id === "string") : [];
        } catch (e) {
          // A file that's there but can't be read is kept beside the new one,
          // or the next note would write over whatever is still in it.
          if (e.name !== "NotFoundError") {
            console.error("Nimbus: the notebook can't be read; a copy is kept", e);
            await IOUtils.copy(this.path(), `${this.path()}.kept`).catch(() => {});
          }
        }
      })();
    }
    return this.loaded;
  }

  subscribe(fn) {
    this.listeners.add(fn);
    this.init().then(() => fn(this));
    return () => this.listeners.delete(fn);
  }

  // Tells every window, and writes the file a moment later so typing a note
  // doesn't write on each key.
  changed({ quiet = false } = {}) {
    for (const fn of this.listeners) {
      try {
        fn(this, quiet);
      } catch (e) {
        console.error(e);
      }
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.save(), 400);
  }

  async save() {
    clearTimeout(this.timer);
    this.timer = 0;
    try {
      await IOUtils.writeJSON(this.path(), { later: this.later, notes: this.notes }, { tmpPath: this.path() + ".tmp" });
    } catch (e) {
      console.error("Nimbus: saving the notebook failed", e);
    }
  }

  // Saving a page that's already in the list moves it to the top.
  async addLater({ url, title, icon = null }) {
    await this.init();
    if (!/^https?:\/\//i.test(url || "")) {
      return false;
    }
    this.later = [{ url, title: String(title || url).slice(0, 300), icon, at: Date.now() }, ...this.later.filter((x) => x.url !== url)].slice(0, LIMIT);
    this.changed();
    return true;
  }

  async removeLater(url) {
    await this.init();
    this.later = this.later.filter((x) => x.url !== url);
    this.changed();
  }

  has(url) {
    return this.later.some((x) => x.url === url);
  }

  async addNote(text = "") {
    await this.init();
    const note = { id: `n-${Date.now().toString(36)}`, text, at: Date.now() };
    this.notes = [note, ...this.notes];
    this.changed();
    return note;
  }

  // Typing in a note: saved, but the windows aren't redrawn under your cursor.
  async setNote(id, text) {
    await this.init();
    const note = this.notes.find((n) => n.id === id);
    if (note) {
      note.text = String(text).slice(0, 50000);
      note.at = Date.now();
      this.changed({ quiet: true });
    }
  }

  async removeNote(id) {
    await this.init();
    this.notes = this.notes.filter((n) => n.id !== id);
    this.changed();
  }
}

export const NimbusNotebook = new Notebook();

// The toolbar button, made once here rather than by a window, so it keeps
// working after the window that started Nimbus closes.
export function notebookButton() {
  const id = "nimbus-notebook-button";
  if (lazy.CustomizableUI.getWidget(id) && lazy.CustomizableUI.getWidget(id).provider === lazy.CustomizableUI.PROVIDER_API) {
    return;
  }
  lazy.CustomizableUI.createWidget({
    id,
    type: "button",
    label: "Notebook",
    tooltiptext: "Read later and notes (Ctrl+Shift+L)",
    defaultArea: lazy.CustomizableUI.AREA_NAVBAR,
    onCommand: (e) => {
      const win = e.target.ownerDocument.defaultView;
      if (win && win.gNimbus && win.gNimbus.notebook) {
        win.gNimbus.notebook.toggle();
      }
    },
  });
}
