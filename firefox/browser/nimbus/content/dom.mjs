/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Small helpers for building HTML inside the browser window, which doesn't
// allow innerHTML with handlers.

export function h(doc, tag, props = {}, ...children) {
  const el = doc.createElementNS("http://www.w3.org/1999/xhtml", tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) {
      continue;
    }
    if (k === "class") {
      el.className = v;
    } else if (k === "style" && typeof v === "object") {
      for (const [p, val] of Object.entries(v)) {
        el.style.setProperty(p, val);
      }
    } else if (k.startsWith("on") && typeof v === "function") {
      el.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (k === "text") {
      el.textContent = v;
    } else {
      el.setAttribute(k, v === true ? "" : v);
    }
  }
  for (const c of children.flat()) {
    if (c == null || c === false) {
      continue;
    }
    el.append(typeof c === "string" ? doc.createTextNode(c) : c);
  }
  return el;
}

// Inline icons, drawn in the same thin stroke style as the rest of Nimbus.
const PATHS = {
  play: '<path d="M7 4.5v15l12.5-7.5z" fill="currentColor" stroke="none"/>',
  pause: '<rect x="6" y="4.5" width="4.2" height="15" rx="1.2" fill="currentColor" stroke="none"/><rect x="13.8" y="4.5" width="4.2" height="15" rx="1.2" fill="currentColor" stroke="none"/>',
  next: '<path d="M5 5l10 7-10 7z"/><path d="M19 5v14"/>',
  prev: '<path d="M19 5L9 12l10 7z"/><path d="M5 5v14"/>',
  back10: '<path d="M11 19l-7-7 7-7"/><path d="M20 19l-7-7 7-7"/>',
  fwd10: '<path d="M13 19l7-7-7-7"/><path d="M4 19l7-7-7-7"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  volume: '<path d="M11 5L6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/>',
  mute: '<path d="M11 5L6 9H3v6h3l5 4z"/><path d="M22 9l-6 6M16 9l6 6"/>',
  moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
  tab: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M3 9h18"/>',
  music: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  sidebar: '<rect x="3.5" y="4.5" width="17" height="15" rx="3"/><path d="M9.5 4.5v15"/>',
  sliders: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
  reload: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
  external: '<path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>',
};

export function icon(doc, name, size = 18) {
  const span = doc.createElementNS("http://www.w3.org/1999/xhtml", "span");
  span.className = "nimbus-icon";
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", size);
  svg.setAttribute("height", size);
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  // The markup is our own constant, parsed as SVG.
  const parsed = new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg">${PATHS[name] || ""}</svg>`, "image/svg+xml");
  for (const child of [...parsed.documentElement.childNodes]) {
    svg.append(doc.importNode(child, true));
  }
  span.append(svg);
  return span;
}

export function formatTime(sec) {
  if (sec == null || !Number.isFinite(sec) || sec < 0) {
    return "0:00";
  }
  const s = Math.floor(sec % 60);
  const m = Math.floor(sec / 60) % 60;
  const hrs = Math.floor(sec / 3600);
  const ss = String(s).padStart(2, "0");
  return hrs ? `${hrs}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

export function livePosition(s, now = Date.now()) {
  if (!s || s.position == null) {
    return null;
  }
  let p = s.position + (s.playing ? ((now - s.at) / 1000) * (s.rate || 1) : 0);
  if (s.duration) {
    p = Math.min(p, s.duration);
  }
  return Math.max(0, p);
}

function rgbToHsl(r, g, b) {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) {
    return [0, 0, l];
  }
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let hue;
  if (max === r) {
    hue = (g - b) / d + (g < b ? 6 : 0);
  } else if (max === g) {
    hue = (b - r) / d + 2;
  } else {
    hue = (r - g) / d + 4;
  }
  return [hue / 6, s, l];
}

const paletteCache = new Map();

// The strongest few colors in a piece of artwork.
export async function paletteFrom(doc, src) {
  if (!src) {
    return null;
  }
  if (paletteCache.has(src)) {
    return paletteCache.get(src);
  }
  const img = new doc.defaultView.Image();
  img.src = src;
  await img.decode();
  const size = 36;
  const c = doc.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, size, size);
  const { data } = ctx.getImageData(0, 0, size, size);
  const buckets = new Map();
  for (let i = 0; i < data.length; i += 4) {
    const [hh, ss, ll] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
    if (ll < 0.07 || ll > 0.95 || ss < 0.16) {
      continue;
    }
    const key = Math.round(hh * 16) % 16;
    const bk = buckets.get(key) || { r: 0, g: 0, b: 0, w: 0, n: 0 };
    const w = ss * (1 - Math.abs(ll - 0.5));
    bk.r += data[i] * w;
    bk.g += data[i + 1] * w;
    bk.b += data[i + 2] * w;
    bk.w += w;
    bk.n++;
    buckets.set(key, bk);
  }
  const ranked = [...buckets.entries()]
    .filter(([, b]) => b.n > 6)
    .sort((a, b) => b[1].w - a[1].w)
    .map(([key, b]) => ({ key, r: b.r / b.w, g: b.g / b.w, b: b.b / b.w }));
  const picked = [];
  for (const c2 of ranked) {
    if (picked.every((p) => Math.min(Math.abs(p.key - c2.key), 16 - Math.abs(p.key - c2.key)) >= 2)) {
      picked.push(c2);
    }
    if (picked.length === 3) {
      break;
    }
  }
  if (!picked.length) {
    paletteCache.set(src, null);
    return null;
  }
  while (picked.length < 3) {
    picked.push(picked[picked.length - 1]);
  }
  const [, sat] = rgbToHsl(picked[0].r, picked[0].g, picked[0].b);
  const out = {
    colors: picked.map((p) => `rgb(${Math.round(p.r)}, ${Math.round(p.g)}, ${Math.round(p.b)})`),
    vivid: sat >= 0.28,
  };
  paletteCache.set(src, out);
  return out;
}
