/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Seven clock faces for the Nimbus new tab. Each manages its own update
// timer and cleans up when disconnected from the document.

export const CLOCK_STYLES = [
  { id: "thin", name: "Thin" },
  { id: "glass", name: "Glass" },
  { id: "daylight", name: "Daylight" },
  { id: "weight", name: "Weight" },
  { id: "ink", name: "Wet ink" },
  { id: "words", name: "Words" },
  { id: "regulator", name: "Regulator" },
];

const VALID_IDS = new Set(CLOCK_STYLES.map((s) => s.id));
const SVG_NS = "http://www.w3.org/2000/svg";
const FONT = '"Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif';

function timeString() {
  return new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function is24h() {
  const hc = new Intl.DateTimeFormat([], { hour: "numeric" }).resolvedOptions().hourCycle;
  return hc === "h23" || hc === "h24";
}

function hourMinute() {
  const now = new Date();
  let h = now.getHours();
  const m = now.getMinutes();
  const use24 = is24h();
  if (!use24) {
    h = h % 12 || 12;
  }
  const hStr = use24 ? String(h).padStart(2, "0") : String(h);
  const mStr = String(m).padStart(2, "0");
  return { h, m, hStr, mStr, display: `${hStr}:${mStr}` };
}

function isStill() {
  return document.documentElement.hasAttribute("data-still");
}

function isDark() {
  return document.documentElement.dataset.tone === "dark";
}

// Schedules a repeating update; returns a stop function.
// Uses setInterval but checks el.isConnected on every tick.
function scheduleUpdate(el, fn, ms) {
  const id = setInterval(() => {
    if (!el.isConnected) {
      clearInterval(id);
      return;
    }
    fn();
  }, ms);
  return () => clearInterval(id);
}

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, v);
  }
  return el;
}

// --- thin (1) ---
function makeThin(doc) {
  const el = doc.createElement("div");
  el.textContent = timeString();
  scheduleUpdate(el, () => {
    el.textContent = timeString();
  }, 1000);
  return el;
}

// --- glass (2) ---
// Digits of colored glass: the scene's own colors drift slowly inside them,
// under a white sheen, a bright rim and a soft shadow on the painting.
let glassCount = 0;
function makeGlass(doc, scene) {
  const n = ++glassCount;
  const id = (name) => `glass-${name}-${n}`;
  const dark = isDark();
  const W = 520;
  const H = 140;
  const font = {
    x: String(W / 2),
    y: "114",
    "text-anchor": "middle",
    "font-size": "116",
    "font-weight": "700",
    "letter-spacing": "-3",
    "font-family": FONT,
  };
  const texts = [];
  const text = (attrs = {}) => {
    const t = svgEl("text", { ...font, ...attrs });
    texts.push(t);
    return t;
  };

  const el = doc.createElement("div");
  const svg = svgEl("svg", { class: "clock-glass-svg", viewBox: `0 0 ${W} ${H}`, "aria-hidden": "true" });
  const defs = svgEl("defs");
  const clip = svgEl("clipPath", { id: id("clip") });
  clip.append(text());
  const sheen = svgEl("linearGradient", { id: id("sheen"), x1: "0", y1: "0", x2: "0", y2: "1" });
  sheen.append(
    svgEl("stop", { offset: "0", "stop-color": "#fff", "stop-opacity": dark ? "0.5" : "0.75" }),
    svgEl("stop", { offset: "0.48", "stop-color": "#fff", "stop-opacity": "0.08" }),
    svgEl("stop", { offset: "1", "stop-color": "#fff", "stop-opacity": "0" })
  );
  const rim = svgEl("linearGradient", { id: id("rim"), x1: "0", y1: "0", x2: "0", y2: "1" });
  rim.append(
    svgEl("stop", { offset: "0", "stop-color": "#fff", "stop-opacity": "0.95" }),
    svgEl("stop", { offset: "1", "stop-color": "#fff", "stop-opacity": dark ? "0.15" : "0.35" })
  );
  const soften = svgEl("filter", { id: id("soften"), x: "-50%", y: "-50%", width: "200%", height: "200%" });
  soften.append(svgEl("feGaussianBlur", { stdDeviation: "26" }), svgEl("feColorMatrix", { type: "saturate", values: "1.5" }));
  const drop = svgEl("filter", { id: id("drop"), x: "-10%", y: "-20%", width: "120%", height: "150%" });
  drop.append(svgEl("feGaussianBlur", { stdDeviation: "5" }));
  defs.append(clip, sheen, rim, soften, drop);
  svg.append(defs);

  // The shadow falls on the painting a little below the glass.
  svg.append(text({ fill: dark ? "rgba(0,0,0,0.45)" : "rgba(40,30,20,0.22)", filter: `url(#${id("drop")})`, transform: "translate(0 6)" }));

  // Inside the glass: a pale body, the drifting colors, then the sheen.
  const inside = svgEl("g", { "clip-path": `url(#${id("clip")})` });
  inside.append(svgEl("rect", { width: String(W), height: String(H), fill: "#fff", "fill-opacity": dark ? "0.10" : "0.30" }));
  const orbs = svgEl("g", { filter: `url(#${id("soften")})` });
  glassColors(scene, dark).forEach((c, i) => {
    const orb = svgEl("circle", { class: "clock-glass-orb", cx: String(110 + i * 150), cy: String(i % 2 ? 40 : 100), r: "105", fill: c, "fill-opacity": "0.9" });
    orb.style.animationDelay = `${-i * 6}s`;
    orbs.append(orb);
  });
  inside.append(orbs, svgEl("rect", { width: String(W), height: String(H), fill: `url(#${id("sheen")})` }));
  svg.append(inside);

  // The rim catches the light along the top edges.
  svg.append(text({ fill: "none", stroke: `url(#${id("rim")})`, "stroke-width": "1.4" }));
  el.append(svg);

  const update = () => {
    const s = hourMinute().display;
    for (const t of texts) {
      t.textContent = s;
    }
  };
  update();
  scheduleUpdate(el, update, 1000);
  return el;
}

// The deeper washes and the accent; lifted on dark scenes so the glass glows.
function glassColors(scene, dark) {
  const washes = (scene.washes || []).map((w) => w.c);
  if (dark) {
    // Dark scenes have dark washes; their accent is the light in them.
    const a = scene.accent || "#b9a6e8";
    return [mix(a, "#ffffff", 0.2), mix(a, "#ffffff", 0.65), mix(washes.at(-1) || a, "#ffffff", 0.5)];
  }
  return [washes.at(-1), scene.accent, washes.at(-3) || washes[0]].filter(Boolean);
}

function mix(a, b, t) {
  if (!/^#[0-9a-f]{6}$/i.test(a) || !/^#[0-9a-f]{6}$/i.test(b)) {
    return a;
  }
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const [x, y] = [rgb(a), rgb(b)];
  return "#" + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, "0")).join("");
}

// --- daylight (3) ---
function makeDaylight(doc) {
  const SUNRISE = 6;
  const SUNSET = 18;
  const ARC_W = 300;
  const ARC_H = 70;
  const NIGHT_H = 30;
  const PAD_X = 20;
  const TOTAL_W = ARC_W + PAD_X * 2;
  const TOTAL_H = ARC_H + NIGHT_H + 24;
  const CX = TOTAL_W / 2;
  const BASE_Y = ARC_H + 10;

  function dayFraction() {
    const now = new Date();
    return now.getHours() + now.getMinutes() / 60;
  }

  // Point on the day arc (sunrise left to sunset right)
  function dayArcPoint(t) {
    // t: 0 = sunrise, 1 = sunset
    const x = PAD_X + t * ARC_W;
    const y = BASE_Y - Math.sin(t * Math.PI) * ARC_H;
    return { x, y };
  }

  // Point on the night arc (sunset left to sunrise right, below horizon)
  function nightArcPoint(t) {
    // t: 0 = sunset, 1 = next sunrise
    const x = PAD_X + ARC_W - t * ARC_W;
    const y = BASE_Y + Math.sin(t * Math.PI) * NIGHT_H;
    return { x, y };
  }

  function arcPath(pointFn, steps = 48) {
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      pts.push(pointFn(i / steps));
    }
    return "M" + pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join("L");
  }

  function partialArcPath(pointFn, from, to, steps = 48) {
    const pts = [];
    const range = to - from;
    const n = Math.max(2, Math.round(steps * range));
    for (let i = 0; i <= n; i++) {
      pts.push(pointFn(from + (i / n) * range));
    }
    return "M" + pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join("L");
  }

  function statusText(hours) {
    const h = hours;
    const isDay = h >= SUNRISE && h < SUNSET;
    if (isDay) {
      const left = SUNSET - h;
      const hh = Math.floor(left);
      const mm = Math.round((left - hh) * 60);
      return `Sunset in ${hh} h ${mm} min`;
    }
    const toSunrise = h >= SUNSET ? (24 - h + SUNRISE) : (SUNRISE - h);
    const hh = Math.floor(toSunrise);
    const mm = Math.round((toSunrise - hh) * 60);
    return `Sunrise in ${hh} h ${mm} min`;
  }

  const el = doc.createElement("div");

  const svg = svgEl("svg", {
    viewBox: `0 0 ${TOTAL_W} ${TOTAL_H}`,
    class: "clock-daylight-svg",
    "aria-hidden": "true",
  });

  // Horizon line
  const horizon = svgEl("line", {
    x1: String(PAD_X), y1: String(BASE_Y),
    x2: String(PAD_X + ARC_W), y2: String(BASE_Y),
    stroke: "var(--fg-3)", "stroke-width": "1", opacity: "0.5",
  });
  svg.append(horizon);

  // Full day arc (faint)
  const dayArcFull = svgEl("path", {
    d: arcPath(dayArcPoint),
    fill: "none", stroke: "var(--fg-3)", "stroke-width": "1.5", opacity: "0.3",
  });
  svg.append(dayArcFull);

  // Travelled day arc (accent)
  const dayArcTravelled = svgEl("path", {
    fill: "none", stroke: "var(--accent)", "stroke-width": "1.5",
  });
  svg.append(dayArcTravelled);

  // Night arc (faint dotted)
  const nightArcFull = svgEl("path", {
    d: arcPath(nightArcPoint),
    fill: "none", stroke: "var(--fg-3)", "stroke-width": "1",
    "stroke-dasharray": "3,4", opacity: "0.25",
  });
  svg.append(nightArcFull);

  // Travelled night arc (accent, faint)
  const nightArcTravelled = svgEl("path", {
    fill: "none", stroke: "var(--accent)", "stroke-width": "1",
    "stroke-dasharray": "3,4", opacity: "0.5",
  });
  svg.append(nightArcTravelled);

  // Glow behind the dot
  const glow = svgEl("circle", {
    r: "12", fill: "var(--accent)", opacity: "0.2",
  });
  svg.append(glow);

  // The dot / ring
  const dot = svgEl("circle", { r: "5" });
  svg.append(dot);

  // Time text
  const timeText = svgEl("text", {
    x: String(CX), y: String(BASE_Y - 26),
    "text-anchor": "middle",
    fill: "var(--fg)",
    "font-size": "24", "font-weight": "400",
    "font-family": "\"Segoe UI Variable Display\", \"Segoe UI\", system-ui, sans-serif",
    "font-variant-numeric": "tabular-nums",
  });
  svg.append(timeText);

  // Status line
  const statusLine = svgEl("text", {
    x: String(CX), y: String(BASE_Y - 8),
    "text-anchor": "middle",
    fill: "var(--fg-2)",
    "font-size": "12", "font-weight": "400",
    "font-family": "\"Segoe UI Variable Display\", \"Segoe UI\", system-ui, sans-serif",
  });
  svg.append(statusLine);

  function update() {
    const h = dayFraction();
    const day = h >= SUNRISE && h < SUNSET;
    const still = isStill();

    timeText.textContent = timeString();
    statusLine.textContent = statusText(h);

    if (day) {
      const t = (h - SUNRISE) / (SUNSET - SUNRISE);
      const clamped = Math.max(0, Math.min(1, t));
      const pos = dayArcPoint(clamped);
      dayArcTravelled.setAttribute("d", partialArcPath(dayArcPoint, 0, clamped));
      nightArcTravelled.setAttribute("d", "");

      dot.setAttribute("cx", String(pos.x.toFixed(1)));
      dot.setAttribute("cy", String(pos.y.toFixed(1)));
      dot.setAttribute("fill", "var(--accent)");
      dot.setAttribute("stroke", "none");
      glow.setAttribute("cx", String(pos.x.toFixed(1)));
      glow.setAttribute("cy", String(pos.y.toFixed(1)));
      glow.setAttribute("opacity", "0.2");
    } else {
      // Night
      dayArcTravelled.setAttribute("d", arcPath(dayArcPoint));
      let t;
      if (h >= SUNSET) {
        t = (h - SUNSET) / (24 - SUNSET + SUNRISE);
      } else {
        t = (h + 24 - SUNSET) / (24 - SUNSET + SUNRISE);
      }
      const clamped = Math.max(0, Math.min(1, t));
      const pos = nightArcPoint(clamped);
      nightArcTravelled.setAttribute("d", partialArcPath(nightArcPoint, 0, clamped));

      dot.setAttribute("cx", String(pos.x.toFixed(1)));
      dot.setAttribute("cy", String(pos.y.toFixed(1)));
      dot.setAttribute("fill", "none");
      dot.setAttribute("stroke", "var(--accent)");
      dot.setAttribute("stroke-width", "1.5");
      glow.setAttribute("cx", String(pos.x.toFixed(1)));
      glow.setAttribute("cy", String(pos.y.toFixed(1)));
      glow.setAttribute("opacity", "0.12");
    }

    if (!still) {
      dot.style.transition = "cx 0.5s ease, cy 0.5s ease";
      glow.style.transition = "cx 0.5s ease, cy 0.5s ease";
    } else {
      dot.style.transition = "none";
      glow.style.transition = "none";
    }
  }

  update();
  el.append(svg);
  scheduleUpdate(el, update, 1000);

  return el;
}

// --- weight (4) ---
function makeWeight(doc) {
  const el = doc.createElement("div");

  const digits = doc.createElement("div");
  digits.className = "clock-weight-digits";

  const bar = doc.createElement("div");
  bar.className = "clock-weight-bar";
  const fill = doc.createElement("div");
  fill.className = "clock-weight-fill";
  bar.append(fill);

  // Heaviest at 13:00, lightest at midnight, along a cosine. Segoe UI Variable
  // goes from 300 to 700; lower weights all draw as 300.
  function weightForTime() {
    const now = new Date();
    const h = now.getHours() + now.getMinutes() / 60;
    const t = h <= 13 ? (13 - h) / 13 : (h - 13) / 11;
    return 300 + ((1 + Math.cos(t * Math.PI)) / 2) * 400;
  }

  function update() {
    const w = weightForTime();
    const wRound = Math.round(w);
    const still = isStill();
    digits.textContent = hourMinute().display;
    digits.style.fontVariationSettings = `"wght" ${wRound}, "opsz" 84`;
    digits.style.fontWeight = String(wRound);
    if (!still) {
      digits.style.transition = "font-variation-settings 2s ease, font-weight 2s ease";
    } else {
      digits.style.transition = "none";
    }
    // Bar fill: proportion of weight range 200-700
    const pct = ((wRound - 300) / 400) * 100;
    fill.style.width = `${pct}%`;
    if (!still) {
      fill.style.transition = "width 2s ease";
    } else {
      fill.style.transition = "none";
    }
  }

  update();
  el.append(digits, bar);
  scheduleUpdate(el, update, 1000);

  return el;
}

// --- ink (5) ---
// Digits painted in watercolor: wobbly wet edges, pigment pooled at the rim and
// a little grain. A changed digit bleeds away while the new one soaks in.
let inkCount = 0;
function makeInk(doc, scene) {
  const n = ++inkCount;
  const win = doc.defaultView;
  const SIZE = 104;
  const H = 132;
  const BASE = 108;
  const [c1, c2] = inkColors(scene, isDark());

  const el = doc.createElement("div");
  const svg = svgEl("svg", { class: "clock-ink-svg", "aria-hidden": "true" });
  const defs = svgEl("defs");
  const grad = svgEl("linearGradient", { id: `ink-grad-${n}`, x1: "0", y1: "0", x2: "0.4", y2: "1" });
  grad.append(svgEl("stop", { offset: "0", "stop-color": c1 }), svgEl("stop", { offset: "1", "stop-color": c2 }));
  defs.append(grad);
  svg.append(defs);
  el.append(svg);

  // Measured once, so the characters keep their natural spacing.
  const ctx = doc.createElement("canvas").getContext("2d");
  ctx.font = `600 ${SIZE}px ${FONT}`;
  const digitW = Math.max(...[..."0123456789"].map((d) => ctx.measureText(d).width));
  const advance = (ch) => (/\d/.test(ch) ? digitW : ctx.measureText(ch).width) - SIZE * 0.02;

  let seq = 0;
  // One filter per painted character, so only a changing one animates.
  function wetFilter() {
    const id = `ink-wet-${n}-${++seq}`;
    const f = svgEl("filter", { id, x: "-20%", y: "-20%", width: "140%", height: "140%" });
    const disp = svgEl("feDisplacementMap", { in: "SourceGraphic", in2: "noise", scale: "6", xChannelSelector: "R", yChannelSelector: "G", result: "wet" });
    const blur = svgEl("feGaussianBlur", { in: "wet", stdDeviation: "0.6", result: "soft" });
    const body = svgEl("feComponentTransfer", { in: "soft", result: "body" });
    body.append(svgEl("feFuncA", { type: "linear", slope: "0.92" }));
    const merge = svgEl("feMerge");
    merge.append(svgEl("feMergeNode", { in: "grained" }), svgEl("feMergeNode", { in: "rimSoft" }));
    f.append(
      svgEl("feTurbulence", { type: "fractalNoise", baseFrequency: "0.035", numOctaves: "2", seed: String(seq * 7), result: "noise" }),
      disp,
      blur,
      // Pigment pools where a wash dries: the rim is darker than the middle.
      svgEl("feMorphology", { in: "soft", operator: "erode", radius: "1.4", result: "inner" }),
      svgEl("feComposite", { in: "soft", in2: "inner", operator: "out", result: "ring" }),
      svgEl("feColorMatrix", { in: "ring", type: "matrix", values: "0.62 0 0 0 0  0 0.62 0 0 0  0 0 0.62 0 0  0 0 0 0.7 0", result: "rim" }),
      svgEl("feGaussianBlur", { in: "rim", stdDeviation: "1", result: "rimSoft" }),
      body,
      // Blooms where the pigment ran thicker or thinner, then a fine grain
      // where it settled into the paper.
      svgEl("feTurbulence", { type: "fractalNoise", baseFrequency: "0.012", numOctaves: "2", seed: String(seq * 3 + 1), result: "bloom" }),
      svgEl("feColorMatrix", { in: "bloom", type: "matrix", values: "0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -1.1 1.25", result: "bloomA" }),
      svgEl("feComposite", { in: "body", in2: "bloomA", operator: "in", result: "bloomed" }),
      svgEl("feTurbulence", { type: "fractalNoise", baseFrequency: "0.9", numOctaves: "1", seed: String(seq), result: "grain" }),
      svgEl("feColorMatrix", { in: "grain", type: "matrix", values: "0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -0.45 1.12", result: "grainA" }),
      svgEl("feComposite", { in: "bloomed", in2: "grainA", operator: "in", result: "grained" }),
      merge
    );
    defs.append(f);
    return { id, f, disp, blur };
  }

  function paint(ch, x) {
    const wet = wetFilter();
    const g = svgEl("g", { filter: `url(#${wet.id})` });
    const t = svgEl("text", { x: x.toFixed(1), y: String(BASE), fill: `url(#ink-grad-${n})`, "font-size": String(SIZE), "font-weight": "600", "font-family": FONT });
    t.textContent = ch;
    g.append(t);
    svg.append(g);
    return { ch, g, wet };
  }

  function erase(c) {
    c.g.remove();
    c.wet.f.remove();
  }

  // One wash change over 900 ms: displacement, blur and opacity together.
  function wash(c, from, to, done) {
    const start = win.performance.now();
    const step = (now) => {
      if (!el.isConnected) {
        return;
      }
      const k = Math.min(1, Math.max(0, (now - start) / 900));
      const e = 1 - Math.pow(1 - k, 3);
      const at = (key) => from[key] + (to[key] - from[key]) * e;
      c.wet.disp.setAttribute("scale", at("scale").toFixed(2));
      c.wet.blur.setAttribute("stdDeviation", at("blur").toFixed(2));
      c.g.setAttribute("opacity", at("opacity").toFixed(3));
      if (k < 1) {
        win.requestAnimationFrame(step);
      } else if (done) {
        done();
      }
    };
    step(start);
  }

  const SET = { scale: 6, blur: 0.6, opacity: 1 };
  const WASHED = { scale: 40, blur: 4, opacity: 0 };
  let chars = [];

  function update() {
    const str = [...hourMinute().display];
    const xs = [];
    let x = 0;
    for (const ch of str) {
      xs.push(x);
      x += advance(ch);
    }
    svg.setAttribute("viewBox", `${(-SIZE * 0.08).toFixed(1)} 0 ${(x + SIZE * 0.16).toFixed(1)} ${H}`);
    if (chars.length !== str.length) {
      // A different number of characters (9:59 to 10:00): paint afresh.
      chars.forEach(erase);
      chars = str.map((ch, i) => paint(ch, xs[i]));
      return;
    }
    // A hidden page gets no animation frames, so a wash there would never end.
    const still = isStill() || doc.hidden;
    str.forEach((ch, i) => {
      const old = chars[i];
      if (old.ch === ch) {
        return;
      }
      const fresh = paint(ch, xs[i]);
      chars[i] = fresh;
      if (still) {
        erase(old);
        return;
      }
      wash(fresh, WASHED, SET);
      wash(old, SET, WASHED, () => erase(old));
    });
  }

  update();
  scheduleUpdate(el, update, 1000);
  return el;
}

// Pigment that stands out on the theme: on light themes the deepest wash pulled
// toward the accent, then a deeper accent; on dark ones the accent, lifted.
// Some themes have pale washes, so the accent is what keeps the ink readable.
function inkColors(scene, dark) {
  const a = scene.accent || (dark ? "#b9a6e8" : "#5b7a52");
  if (dark) {
    return [mix(a, "#ffffff", 0.6), mix(a, "#ffffff", 0.25)];
  }
  const deepest = (scene.washes || []).map((w) => w.c).at(-1) || a;
  return [mix(deepest, a, 0.5), mix(a, "#000000", 0.12)];
}

// --- words (6) ---

const WORD_HOURS = [
  "", "one", "two", "three", "four", "five", "six",
  "seven", "eight", "nine", "ten", "eleven", "twelve",
];

function timeInWords() {
  const now = new Date();
  let h = now.getHours();
  const m = now.getMinutes();

  // Round to nearest 5 minutes
  const rounded = Math.round(m / 5) * 5;
  let hour = h;
  let mins = rounded;
  if (rounded === 60) {
    mins = 0;
    hour = (h + 1) % 24;
  }

  const h12 = hour % 12 || 12;
  const nextH12 = ((hour + 1) % 12) || 12;

  // Noon / midnight
  if (mins === 0 && hour === 0) {
    return { main: "midnight", period: "" };
  }
  if (mins === 0 && hour === 12) {
    return { main: "noon", period: "" };
  }

  let main;
  if (mins === 0) {
    main = `${WORD_HOURS[h12]} o'clock`;
  } else if (mins === 5) {
    main = `five past ${WORD_HOURS[h12]}`;
  } else if (mins === 10) {
    main = `ten past ${WORD_HOURS[h12]}`;
  } else if (mins === 15) {
    main = `quarter past ${WORD_HOURS[h12]}`;
  } else if (mins === 20) {
    main = `twenty past ${WORD_HOURS[h12]}`;
  } else if (mins === 25) {
    main = `twenty-five past ${WORD_HOURS[h12]}`;
  } else if (mins === 30) {
    main = `half past ${WORD_HOURS[h12]}`;
  } else if (mins === 35) {
    main = `twenty-five to ${WORD_HOURS[nextH12]}`;
  } else if (mins === 40) {
    main = `twenty to ${WORD_HOURS[nextH12]}`;
  } else if (mins === 45) {
    main = `quarter to ${WORD_HOURS[nextH12]}`;
  } else if (mins === 50) {
    main = `ten to ${WORD_HOURS[nextH12]}`;
  } else if (mins === 55) {
    main = `five to ${WORD_HOURS[nextH12]}`;
  }

  // Period of day (based on actual hour, not rounded)
  let period;
  if (hour >= 5 && hour <= 11) {
    period = "in the morning";
  } else if (hour >= 12 && hour <= 16) {
    period = "in the afternoon";
  } else if (hour >= 17 && hour <= 20) {
    period = "in the evening";
  } else {
    period = "at night";
  }

  return { main, period };
}

function makeWords(doc) {
  const el = doc.createElement("div");

  const mainEl = doc.createElement("div");
  mainEl.className = "clock-words-main";

  const periodEl = doc.createElement("div");
  periodEl.className = "clock-words-period";

  let prevMain = "";
  let prevPeriod = "";

  function update() {
    const { main, period } = timeInWords();
    const still = isStill();

    if (main !== prevMain) {
      if (!still && prevMain) {
        // Cross-fade
        mainEl.style.transition = "none";
        mainEl.style.opacity = "0";
        mainEl.textContent = main;
        // Force reflow so the transition plays from 0
        void mainEl.offsetWidth;
        mainEl.style.transition = "opacity 0.6s ease";
        mainEl.style.opacity = "1";
      } else {
        mainEl.textContent = main;
      }
      prevMain = main;
    }

    if (period !== prevPeriod) {
      if (!still && prevPeriod) {
        periodEl.style.transition = "none";
        periodEl.style.opacity = "0";
        periodEl.textContent = period;
        void periodEl.offsetWidth;
        periodEl.style.transition = "opacity 0.6s ease";
        periodEl.style.opacity = "1";
      } else {
        periodEl.textContent = period;
      }
      prevPeriod = period;
    }
  }

  update();
  el.append(mainEl, periodEl);
  scheduleUpdate(el, update, 5000);

  return el;
}

// --- regulator (7) ---
function makeRegulator(doc) {
  const el = doc.createElement("div");

  const BIG = 150;
  const SMALL = 84;
  const GAP = 16;
  const TOTAL_W = SMALL + GAP + BIG + GAP + SMALL;
  const TOTAL_H = BIG + 10;

  const svg = svgEl("svg", {
    viewBox: `0 0 ${TOTAL_W} ${TOTAL_H}`,
    class: "clock-regulator-svg",
    "aria-hidden": "true",
  });

  function makeDial(cx, cy, r, tickCount) {
    const g = svgEl("g");

    // Translucent fill
    g.append(svgEl("circle", {
      cx: String(cx), cy: String(cy), r: String(r),
      fill: "var(--fg)", opacity: "0.04",
    }));

    // Circle outline
    g.append(svgEl("circle", {
      cx: String(cx), cy: String(cy), r: String(r),
      fill: "none", stroke: "var(--fg-3)", "stroke-width": "1",
    }));

    // Tick marks
    for (let i = 0; i < tickCount; i++) {
      const angle = (i / tickCount) * 360 - 90;
      const rad = (angle * Math.PI) / 180;
      const major = i % (tickCount / 4) === 0;
      const innerR = r - (major ? r * 0.15 : r * 0.08);
      const outerR = r - 2;
      g.append(svgEl("line", {
        x1: String(cx + Math.cos(rad) * innerR),
        y1: String(cy + Math.sin(rad) * innerR),
        x2: String(cx + Math.cos(rad) * outerR),
        y2: String(cy + Math.sin(rad) * outerR),
        stroke: "var(--fg-2)", "stroke-width": major ? "1.5" : "0.75",
        "stroke-linecap": "round",
      }));
    }

    // Center dot
    g.append(svgEl("circle", {
      cx: String(cx), cy: String(cy), r: "2.5",
      fill: "var(--fg)",
    }));

    return g;
  }

  function makeHand(cx, cy, length, width, color) {
    const hand = svgEl("line", {
      x1: String(cx), y1: String(cy),
      x2: String(cx), y2: String(cy - length),
      stroke: color, "stroke-width": width,
      "stroke-linecap": "round",
    });
    return hand;
  }

  // Dial centers
  const hourCx = SMALL / 2;
  const hourCy = TOTAL_H / 2;
  const minCx = SMALL + GAP + BIG / 2;
  const minCy = TOTAL_H / 2;
  const secCx = SMALL + GAP + BIG + GAP + SMALL / 2;
  const secCy = TOTAL_H / 2;

  svg.append(makeDial(hourCx, hourCy, SMALL / 2 - 2, 12));
  svg.append(makeDial(minCx, minCy, BIG / 2 - 2, 12));
  svg.append(makeDial(secCx, secCy, SMALL / 2 - 2, 12));

  const hourHand = makeHand(hourCx, hourCy, SMALL / 2 * 0.55, "2", "var(--fg)");
  const minHand = makeHand(minCx, minCy, BIG / 2 * 0.7, "2", "var(--fg)");
  const secHand = makeHand(secCx, secCy, SMALL / 2 * 0.65, "1.2", "var(--accent)");

  svg.append(hourHand, minHand, secHand);

  function setHandAngle(hand, cx, cy, angle, still) {
    const transition = still ? "" : "transform 0.3s cubic-bezier(0.4, 2.2, 0.5, 1)";
    hand.style.transition = transition;
    hand.setAttribute("transform", `rotate(${angle} ${cx} ${cy})`);
  }

  function update() {
    const now = new Date();
    const h = now.getHours() % 12;
    const m = now.getMinutes();
    const s = now.getSeconds();
    const still = isStill();

    const hourAngle = (h + m / 60) * 30;
    const minAngle = (m + s / 60) * 6;
    const secAngle = s * 6;

    setHandAngle(hourHand, hourCx, hourCy, hourAngle, still);
    setHandAngle(minHand, minCx, minCy, minAngle, still);
    setHandAngle(secHand, secCx, secCy, secAngle, still);
  }

  update();
  el.append(svg);
  scheduleUpdate(el, update, 1000);

  return el;
}

// --- main entry point ---
export function makeClock(doc, styleId, scene) {
  const id = VALID_IDS.has(styleId) ? styleId : "thin";
  const makers = {
    thin: makeThin,
    glass: makeGlass,
    daylight: makeDaylight,
    weight: makeWeight,
    ink: makeInk,
    words: makeWords,
    regulator: makeRegulator,
  };
  // The element a style builds is the one that goes on the page: its timer
  // stops once that element leaves the document.
  const el = makers[id](doc, scene);
  el.classList.add("clock", `clock-${id}`);
  el.dataset.style = id;
  return el;
}
