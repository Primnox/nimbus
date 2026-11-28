/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Site tweaks: parts of a site you've hidden, and styles of your own, per
// site. Kept in the profile and shared with page processes, which apply them
// as each page loads.

const FILE = "nimbus-tweaks.json";
const SHARED = "nimbus:tweaks";

// "www.example.com" and "example.com" are the same site here.
export function siteOf(host) {
  return String(host || "").toLowerCase().replace(/^www\./, "");
}

class Tweaks {
  constructor() {
    this.sites = {};
    this.loaded = null;
    this.listeners = new Set();
  }

  init() {
    if (this.started) {
      return this.loaded;
    }
    this.started = true;
    try {
      ChromeUtils.registerWindowActor("NimbusTweaks", {
        parent: { esModuleURI: "chrome://browser/content/nimbus/NimbusTweaksParent.sys.mjs" },
        child: {
          esModuleURI: "chrome://browser/content/nimbus/NimbusTweaksChild.sys.mjs",
          events: { DOMDocElementInserted: { capture: true }, contextmenu: { capture: true } },
        },
        matches: ["http://*/*", "https://*/*"],
        allFrames: true,
        safeForUntrustedWebProcess: true,
      });
    } catch {
      // Already registered.
    }
    this.loaded = this.load();
    return this.loaded;
  }

  path() {
    return PathUtils.join(PathUtils.profileDir, FILE);
  }

  async load() {
    try {
      const data = await IOUtils.readJSON(this.path());
      this.sites = data && typeof data.sites === "object" && data.sites ? data.sites : {};
    } catch {
      this.sites = {};
    }
    this.publish();
  }

  async save() {
    // Sites with nothing left are dropped.
    for (const [site, t] of Object.entries(this.sites)) {
      if (!(t.hide && t.hide.length) && !(t.css && t.css.trim())) {
        delete this.sites[site];
      }
    }
    this.publish();
    try {
      await IOUtils.writeJSON(this.path(), { sites: this.sites }, { tmpPath: this.path() + ".tmp" });
    } catch (e) {
      console.error("Nimbus: saving site tweaks failed", e);
    }
  }

  publish() {
    Services.ppmm.sharedData.set(SHARED, this.sites);
    Services.ppmm.sharedData.flush();
    for (const fn of this.listeners) {
      try {
        fn(this.sites);
      } catch (e) {
        console.error(e);
      }
    }
  }

  subscribe(fn) {
    this.listeners.add(fn);
    this.init().then(() => fn(this.sites));
    return () => this.listeners.delete(fn);
  }

  get(site) {
    return this.sites[siteOf(site)] || { hide: [], css: "" };
  }

  entry(site) {
    const key = siteOf(site);
    if (!this.sites[key]) {
      this.sites[key] = { hide: [], css: "" };
    }
    return this.sites[key];
  }

  async addHide(site, selector) {
    await this.init();
    const t = this.entry(site);
    if (selector && !t.hide.includes(selector)) {
      t.hide.push(selector);
    }
    await this.save();
  }

  async clearHides(site) {
    await this.init();
    this.entry(site).hide = [];
    await this.save();
  }

  async setCss(site, css) {
    await this.init();
    this.entry(site).css = String(css || "").slice(0, 20000);
    await this.save();
  }

  async remove(site) {
    await this.init();
    delete this.sites[siteOf(site)];
    await this.save();
  }
}

export const NimbusTweaks = new Tweaks();
