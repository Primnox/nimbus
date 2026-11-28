/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The apps pinned to the sidebar: web apps such as messengers that open in a
// panel beside the page and stay signed in and running. One list for every
// window and the settings page, saved in the profile.

const FILE = "nimbus-apps.json";

const DEFAULTS = [
  { id: "whatsapp", name: "WhatsApp", url: "https://web.whatsapp.com/" },
  { id: "telegram", name: "Telegram", url: "https://web.telegram.org/a/" },
  { id: "messenger", name: "Messenger", url: "https://www.messenger.com/" },
  { id: "instagram", name: "Instagram", url: "https://www.instagram.com/direct/inbox/" },
];

function cleanUrl(text) {
  let url = String(text || "").trim();
  if (!url) {
    return null;
  }
  if (!/^https?:\/\//i.test(url)) {
    url = `https://${url}`;
  }
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

function nameFromUrl(url) {
  const host = new URL(url).hostname.replace(/^(www|web|app|m)\./, "");
  const word = host.split(".")[0];
  return word.charAt(0).toUpperCase() + word.slice(1);
}

class Apps {
  constructor() {
    this.list = null;
    this.width = 420;
    this.listeners = new Set();
    this.loading = null;
  }

  path() {
    return PathUtils.join(PathUtils.profileDir, FILE);
  }

  async load() {
    if (this.list) {
      return this.list;
    }
    if (!this.loading) {
      this.loading = (async () => {
        let data = null;
        try {
          data = await IOUtils.readJSON(this.path());
        } catch {}
        const saved = data && Array.isArray(data.apps) ? data.apps.filter((a) => a && typeof a.id === "string" && cleanUrl(a.url)) : null;
        this.list = saved || DEFAULTS.map((a) => ({ ...a, icon: null }));
        if (data && Number.isFinite(data.width)) {
          this.width = Math.min(900, Math.max(320, data.width));
        }
        for (const app of this.list) {
          if (!app.icon) {
            this.fetchIcon(app);
          }
        }
        return this.list;
      })();
    }
    return this.loading;
  }

  async save() {
    try {
      await IOUtils.writeJSON(this.path(), { apps: this.list, width: this.width }, { tmpPath: this.path() + ".tmp" });
    } catch (e) {
      console.error("Nimbus: saving apps failed", e);
    }
  }

  subscribe(fn) {
    this.listeners.add(fn);
    this.load().then(() => fn(this.list));
    return () => this.listeners.delete(fn);
  }

  changed() {
    this.save();
    for (const fn of this.listeners) {
      try {
        fn(this.list);
      } catch (e) {
        console.error(e);
      }
    }
  }

  async add(text, name = "") {
    await this.load();
    const url = cleanUrl(text);
    if (!url) {
      return null;
    }
    const host = new URL(url).hostname;
    const existing = this.list.find((a) => new URL(a.url).hostname === host);
    if (existing) {
      return existing;
    }
    const app = { id: `app-${Date.now().toString(36)}`, name: name.trim() || nameFromUrl(url), url, icon: null };
    this.list.push(app);
    this.changed();
    this.fetchIcon(app);
    return app;
  }

  async remove(id) {
    await this.load();
    this.list = this.list.filter((a) => a.id !== id);
    this.changed();
  }

  async move(id, toIndex) {
    await this.load();
    const from = this.list.findIndex((a) => a.id === id);
    if (from < 0) {
      return;
    }
    const [app] = this.list.splice(from, 1);
    this.list.splice(Math.max(0, Math.min(this.list.length, toIndex)), 0, app);
    this.changed();
  }

  async reset() {
    this.list = DEFAULTS.map((a) => ({ ...a, icon: null }));
    this.changed();
    for (const app of this.list) {
      this.fetchIcon(app);
    }
  }

  setWidth(width) {
    this.width = Math.round(Math.min(900, Math.max(320, width)));
    this.save();
  }

  // The site's own icon, fetched once and kept as a data URL. Pages can offer a
  // better one later through setIcon().
  async fetchIcon(app) {
    try {
      const res = await fetch(new URL("/favicon.ico", app.url).href, { credentials: "omit", cache: "force-cache" });
      if (!res.ok) {
        return;
      }
      const blob = await res.blob();
      if (!blob.type.startsWith("image/") || blob.size > 200_000) {
        return;
      }
      const data = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      this.setIcon(app.id, data);
    } catch {}
  }

  setIcon(id, data) {
    const app = this.list && this.list.find((a) => a.id === id);
    if (!app || typeof data !== "string" || !data.startsWith("data:image/") || app.icon === data) {
      return;
    }
    app.icon = data;
    this.changed();
  }
}

export const NimbusApps = new Apps();
export { cleanUrl };
