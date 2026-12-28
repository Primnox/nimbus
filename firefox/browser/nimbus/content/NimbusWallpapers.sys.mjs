/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Your own wallpaper for any theme, kept in the profile. When one is set, it
// replaces the theme's painting; the theme keeps its effects, motion and
// shape, and takes its light or dark tone and accent color from the picture.

const DIR = "nimbus-wallpapers";
const TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif", "image/bmp": "bmp" };

// The pictures in use, by file name, one copy for every window: what a blob's
// address stands for stays in memory until it's let go.
const urls = new Map();

function letGo(name) {
  urls.get(name)?.then(
    (url) => URL.revokeObjectURL(url),
    () => {}
  );
  urls.delete(name);
}

function pref(themeId) {
  return `nimbus.wallpaper.${themeId}`;
}

export const NimbusWallpapers = {
  dir() {
    return PathUtils.join(PathUtils.profileDir, DIR);
  },

  // { path, tone, accent } for the theme's wallpaper, or null.
  get(themeId) {
    const raw = Services.prefs.getStringPref(pref(themeId), "");
    if (!raw) {
      return null;
    }
    try {
      const { name, tone, accent } = JSON.parse(raw);
      return name ? { path: PathUtils.join(this.dir(), name), name, tone: tone === "dark" ? "dark" : "light", accent: /^#[0-9a-f]{6}$/i.test(accent || "") ? accent : null } : null;
    } catch {
      return null;
    }
  },

  // Saves an image for a theme. `look` is { tone, accent }, measured by the
  // page that received the image (it has a canvas to measure with).
  async set(themeId, bytes, type, look) {
    const ext = TYPES[type];
    if (!ext || !bytes || !bytes.byteLength) {
      throw new Error("Not an image Nimbus can use");
    }
    await IOUtils.makeDirectory(this.dir(), { ignoreExisting: true });
    const name = `${themeId}-${Date.now()}.${ext}`;
    await IOUtils.write(PathUtils.join(this.dir(), name), new Uint8Array(bytes));
    const old = this.get(themeId);
    Services.prefs.setStringPref(pref(themeId), JSON.stringify({ name, tone: look && look.tone, accent: look && look.accent }));
    if (old) {
      letGo(old.name);
      IOUtils.remove(old.path, { ignoreAbsent: true }).catch(() => {});
    }
  },

  async clear(themeId) {
    const old = this.get(themeId);
    Services.prefs.clearUserPref(pref(themeId));
    if (old) {
      letGo(old.name);
      await IOUtils.remove(old.path, { ignoreAbsent: true }).catch(() => {});
    }
  },

  // A blob URL for showing the image, read straight from the profile.
  async url(themeId) {
    const w = this.get(themeId);
    if (!w) {
      return null;
    }
    if (!urls.has(w.name)) {
      const ext = w.name.split(".").pop();
      const type = Object.keys(TYPES).find((k) => TYPES[k] === ext) || "image/jpeg";
      const url = IOUtils.read(w.path).then((bytes) => URL.createObjectURL(new Blob([bytes], { type })));
      url.catch(() => urls.delete(w.name));
      urls.set(w.name, url);
    }
    return urls.get(w.name);
  },
};

// Measures a picture: light or dark overall, and its most vivid color.
// Runs in a document, which has a canvas.
export async function measureImage(doc, blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new doc.defaultView.Image();
    img.src = url;
    await img.decode();
    const size = 48;
    const c = doc.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
    c.width = size;
    c.height = size;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, size, size);
    const { data } = ctx.getImageData(0, 0, size, size);
    let lum = 0;
    let best = null;
    let bestScore = -1;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i] / 255;
      const g = data[i + 1] / 255;
      const b = data[i + 2] / 255;
      lum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const sat = max === 0 ? 0 : (max - min) / max;
      // Vivid and not too dark or washed out makes a good accent.
      const score = sat * (1 - Math.abs(max - 0.75));
      if (score > bestScore) {
        bestScore = score;
        best = [data[i], data[i + 1], data[i + 2]];
      }
    }
    lum /= data.length / 4;
    const hex = (v) => v.toString(16).padStart(2, "0");
    return {
      tone: lum < 0.5 ? "dark" : "light",
      accent: best && bestScore > 0.15 ? `#${hex(best[0])}${hex(best[1])}${hex(best[2])}` : null,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}
