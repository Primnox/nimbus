/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The living part of a theme: pollen, fog, petals, stars, sparks and the like,
// drawn over the painting. It runs while the painting is in view (a new tab)
// and the window is in front, at a gentle frame rate, and rests otherwise.

import { depthFall, FRONT } from "chrome://browser/content/nimbus/depth.mjs";

const XHTML = "http://www.w3.org/1999/xhtml";
const FPS = 30;

function hexRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}
const rgba = (rgb, a) => `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${Math.max(0, Math.min(1, a)).toFixed(3)})`;

function glowDot(ctx, x, y, r, rgb, a) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r * 3);
  g.addColorStop(0, rgba(rgb, a));
  g.addColorStop(0.35, rgba(rgb, a * 0.45));
  g.addColorStop(1, rgba(rgb, 0));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r * 3, 0, Math.PI * 2);
  ctx.fill();
}

const TAU = Math.PI * 2;
const mix = (a, b, k) => a.map((v, i) => Math.round(v + (b[i] - v) * k));

// Pictures drawn once and stamped every frame, by a key naming what they are.
const sprites = new Map();
function spriteOf(ctx, key, size, draw) {
  let c = sprites.get(key);
  if (!c) {
    c = ctx.canvas.ownerDocument.createElementNS(XHTML, "canvas");
    c.width = size;
    c.height = size;
    draw(c.getContext("2d"), size);
    sprites.set(key, c);
  }
  return c;
}

// A four-pointed glint of light, as sunlight catches an edge of glass.
function glint(ctx, x, y, s, rgb, a) {
  if (a <= 0.01) {
    return;
  }
  ctx.fillStyle = rgba(rgb, a);
  ctx.beginPath();
  ctx.moveTo(x, y - s * 2.6);
  ctx.quadraticCurveTo(x, y, x + s * 2.6, y);
  ctx.quadraticCurveTo(x, y, x, y + s * 2.6);
  ctx.quadraticCurveTo(x, y, x - s * 2.6, y);
  ctx.quadraticCurveTo(x, y, x, y - s * 2.6);
  ctx.fill();
  glowDot(ctx, x, y, s * 0.7, rgb, a * 0.6);
}

// Big soft glows of the scene's colors drifting slowly over the painting, as
// light moves behind frosted glass. Drawn small and scaled up: they are all
// blur, so nothing is lost, and a frame costs one stretch of a tiny canvas.
function driftingGlows(ctx, t, W, H, colors, state, glows, alpha) {
  const w = Math.max(16, Math.round(W / 10));
  const h = Math.max(10, Math.round(H / 10));
  if (!state.buf || state.buf.width !== w || state.buf.height !== h) {
    state.buf = ctx.canvas.ownerDocument.createElementNS(XHTML, "canvas");
    state.buf.width = w;
    state.buf.height = h;
  }
  const b = state.buf.getContext("2d");
  b.clearRect(0, 0, w, h);
  b.globalCompositeOperation = "lighter";
  const size = Math.max(w, h);
  for (const o of glows) {
    const x = w * (o.x + o.ax * Math.sin(t * o.fx + o.ph));
    const y = h * (o.y + o.ay * Math.cos(t * o.fy + o.ph * 1.3));
    const r = size * o.r * (1 + 0.12 * Math.sin(t * o.fx * 1.7 + o.ph));
    const g = b.createRadialGradient(x, y, 0, x, y, r);
    const rgb = colors[o.c % colors.length];
    g.addColorStop(0, rgba(rgb, o.a));
    g.addColorStop(0.45, rgba(rgb, o.a * 0.55));
    g.addColorStop(1, rgba(rgb, 0));
    b.fillStyle = g;
    b.fillRect(x - r, y - r, r * 2, r * 2);
  }
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(state.buf, 0, 0, W, H);
  ctx.restore();
}

// Each effect: how many particles, how one is born, how it moves (returning
// false when it should be reborn), how it's drawn, and an optional backdrop
// drawn under the particles every frame.
const EFFECTS = {
  pollen: {
    count: 44,
    spawn: (r, W, H, first) => ({ x: r() * W, y: first ? r() * H : H + 12, s: 0.8 + r() * 2, vy: -(5 + r() * 9), sway: r() * 6.3, a: 0.25 + r() * 0.4, tint: r() < 0.3 }),
    step: (p, dt, t) => {
      p.y += p.vy * dt;
      p.x += Math.sin(t * 0.5 + p.sway) * 9 * dt;
      return p.y > -12;
    },
    draw: (ctx, p, t, c) => glowDot(ctx, p.x, p.y, p.s, p.tint ? c.accent : c.light, p.a),
  },

  fog: {
    count: 7,
    spawn: (r, W, H) => ({ x: r() * W * 1.4 - W * 0.2, y: H * (0.15 + r() * 0.8), rx: W * (0.22 + r() * 0.2), ry: H * (0.08 + r() * 0.08), vx: (r() < 0.5 ? -1 : 1) * (5 + r() * 9), a: 0.1 + r() * 0.1 }),
    step: (p, dt, t, W) => {
      p.x += p.vx * dt;
      if (p.x - p.rx > W) {
        p.x = -p.rx;
      } else if (p.x + p.rx < 0) {
        p.x = W + p.rx;
      }
      return true;
    },
    draw: (ctx, p, t, c) => {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.scale(1, p.ry / p.rx);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, p.rx);
      g.addColorStop(0, rgba(c.light, p.a * (0.85 + 0.15 * Math.sin(t * 0.3 + p.x))));
      g.addColorStop(1, rgba(c.light, 0));
      ctx.fillStyle = g;
      ctx.fillRect(-p.rx, -p.rx, p.rx * 2, p.rx * 2);
      ctx.restore();
    },
  },

  grains: {
    count: 70,
    spawn: (r, W, H, first) => ({ x: first ? r() * W : W + r() * 60, y: H * (0.25 + r() * 0.75), v: 50 + r() * 110, len: 4 + r() * 10, a: 0.18 + r() * 0.3, fall: 2 + r() * 6 }),
    step: (p, dt, t) => {
      const gust = 0.7 + 0.5 * Math.max(0, Math.sin(t * 0.35));
      p.x -= p.v * gust * dt;
      p.y += p.fall * dt;
      return p.x > -20;
    },
    draw: (ctx, p, t, c) => {
      ctx.strokeStyle = rgba(c.accent, p.a);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x + p.len, p.y - p.len * 0.08);
      ctx.stroke();
    },
  },

  stars: {
    count: 110,
    spawn: (r, W, H) => ({ x: r() * W, y: r() * H * 0.7, s: 0.5 + r() * 1.1, a: 0.3 + r() * 0.6, f: 0.6 + r() * 2.2, ph: r() * 6.3 }),
    step: () => true,
    draw: (ctx, p, t, c) => {
      ctx.fillStyle = rgba(c.light, p.a * (0.55 + 0.45 * Math.sin(t * p.f + p.ph)));
      ctx.fillRect(p.x, p.y, p.s, p.s);
    },
    backdrop: (ctx, t, W, H, c, state) => {
      // Now and then a star falls.
      if (!state.shot || t - state.shot.t0 > 1.4) {
        if (!state.next) {
          state.next = t + 6 + Math.random() * 8;
        }
        if (t >= state.next) {
          state.shot = { t0: t, x: W * (0.2 + Math.random() * 0.7), y: H * (0.05 + Math.random() * 0.25) };
          state.next = 0;
        }
      }
      if (state.shot && t - state.shot.t0 <= 1.4) {
        const k = (t - state.shot.t0) / 1.4;
        const x = state.shot.x - k * 260;
        const y = state.shot.y + k * 110;
        const g = ctx.createLinearGradient(x, y, x + 90, y - 38);
        g.addColorStop(0, rgba(c.light, 0.8 * (1 - k)));
        g.addColorStop(1, rgba(c.light, 0));
        ctx.strokeStyle = g;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + 90, y - 38);
        ctx.stroke();
      }
    },
  },

  fireflies: {
    count: 26,
    spawn: (r, W, H) => ({ x: r() * W, y: H * (0.3 + r() * 0.7), dir: r() * 6.3, v: 8 + r() * 14, f: 0.8 + r() * 1.6, ph: r() * 6.3, s: 1.2 + r() * 1.2 }),
    step: (p, dt, t, W, H) => {
      p.dir += (Math.sin(t * 0.7 + p.ph) * 0.9) * dt;
      p.x += Math.cos(p.dir) * p.v * dt;
      p.y += Math.sin(p.dir) * p.v * dt;
      if (p.x < -20 || p.x > W + 20 || p.y < H * 0.15 || p.y > H + 20) {
        p.dir += Math.PI;
      }
      return true;
    },
    draw: (ctx, p, t, c) => glowDot(ctx, p.x, p.y, p.s, c.accent, 0.15 + 0.75 * Math.max(0, Math.sin(t * p.f + p.ph))),
  },

  rays: {
    count: 18,
    spawn: (r, W, H, first) => ({ x: r() * W, y: first ? r() * H : H + 8, vy: -(3 + r() * 5), s: 0.6 + r() * 1.2, a: 0.2 + r() * 0.35, sway: r() * 6.3 }),
    step: (p, dt, t) => {
      p.y += p.vy * dt;
      p.x += Math.sin(t * 0.4 + p.sway) * 5 * dt;
      return p.y > -8;
    },
    draw: (ctx, p, t, c) => glowDot(ctx, p.x, p.y, p.s, c.light, p.a),
    backdrop: (ctx, t, W, H, c) => {
      // Soft beams of morning light from the upper left, swaying slowly.
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      for (let i = 0; i < 4; i++) {
        const a = -0.55 + i * 0.16 + Math.sin(t * 0.12 + i * 1.7) * 0.05;
        const w = 0.05 + (i % 2) * 0.03;
        const len = Math.hypot(W, H) * 1.2;
        const ox = -W * 0.05;
        const oy = -H * 0.1;
        const g = ctx.createLinearGradient(ox, oy, ox + Math.cos(-a) * len * 0.7, oy + Math.sin(-a) * len * 0.7);
        g.addColorStop(0, rgba(c.light, 0.16));
        g.addColorStop(1, rgba(c.light, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(ox, oy);
        ctx.lineTo(ox + Math.cos(-a - w) * len, oy + Math.sin(-a - w) * len);
        ctx.lineTo(ox + Math.cos(-a + w) * len, oy + Math.sin(-a + w) * len);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    },
  },

  ripples: {
    count: 7,
    spawn: (r, W, H, first) => ({ x: r() * W, y: H * (0.45 + r() * 0.5), age: first ? r() * 4 : 0, life: 3.5 + r() * 2, max: 50 + r() * 70 }),
    step: (p, dt) => {
      p.age += dt;
      return p.age < p.life;
    },
    draw: (ctx, p, t, c) => {
      const k = p.age / p.life;
      for (const off of [0, 0.22]) {
        const kk = k - off;
        if (kk <= 0) {
          continue;
        }
        ctx.strokeStyle = rgba(c.light, 0.45 * (1 - kk) * (1 - kk));
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, p.max * kk, p.max * kk * 0.32, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    },
  },

  bubbles: {
    count: 22,
    spawn: (r, W, H, first) => ({ x: r() * W, y: first ? r() * H : H + 14, vy: -(12 + r() * 20), sway: r() * 6.3, s: 3 + r() * 8, a: 0.35 + r() * 0.35 }),
    step: (p, dt, t) => {
      p.y += p.vy * dt;
      p.x += Math.sin(t * 1.1 + p.sway) * 10 * dt;
      return p.y > -16;
    },
    draw: (ctx, p, t, c) => {
      ctx.strokeStyle = rgba(c.light, p.a);
      ctx.fillStyle = rgba(c.wash, p.a * 0.25);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.s, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = rgba(c.light, p.a * 0.9);
      ctx.beginPath();
      ctx.arc(p.x - p.s * 0.35, p.y - p.s * 0.35, p.s * 0.22, 0, Math.PI * 2);
      ctx.fill();
    },
  },

  embers: {
    count: 54,
    additive: true,
    spawn: (r, W, H, first) => ({ x: W * (0.15 + r() * 0.85), y: first ? r() * H : H + 8, vy: -(18 + r() * 42), drift: (r() - 0.3) * 14, s: 0.8 + r() * 1.6, f: 4 + r() * 8, ph: r() * 6.3, life: 0 }),
    step: (p, dt) => {
      p.y += p.vy * dt;
      p.x += p.drift * dt;
      p.life += dt;
      return p.y > -10;
    },
    draw: (ctx, p, t, c) => glowDot(ctx, p.x, p.y, p.s, c.accent, (0.45 + 0.4 * Math.sin(t * p.f + p.ph)) * Math.min(1, p.life * 2)),
  },

  aurora: {
    count: 40,
    additive: true,
    spawn: (r, W, H) => ({ x: r() * W, y: r() * H * 0.55, s: 0.5 + r() * 0.9, a: 0.25 + r() * 0.5, f: 0.5 + r() * 1.5, ph: r() * 6.3 }),
    step: () => true,
    draw: (ctx, p, t, c) => {
      ctx.fillStyle = rgba(c.light, p.a * (0.6 + 0.4 * Math.sin(t * p.f + p.ph)));
      ctx.fillRect(p.x, p.y, p.s, p.s);
    },
    backdrop: (ctx, t, W, H, c, state) => {
      // Curtains of light: columns whose top edge waves along the sky. Each
      // curtain's glow is drawn once into a strip and stamped per column.
      const bands = [
        { base: 0.16, amp: 0.05, k: 2.2, w: 0.22, rgb: c.accent, a: 0.2 },
        { base: 0.26, amp: 0.07, k: 1.4, w: -0.15, rgb: c.wash, a: 0.16 },
        { base: 0.1, amp: 0.04, k: 3.1, w: 0.3, rgb: c.accent2, a: 0.12 },
      ];
      if (!state.strips) {
        state.strips = bands.map((b) => {
          const strip = ctx.canvas.ownerDocument.createElementNS(XHTML, "canvas");
          strip.width = 1;
          strip.height = 128;
          const sc = strip.getContext("2d");
          const g = sc.createLinearGradient(0, 0, 0, 128);
          g.addColorStop(0, rgba(b.rgb, 0));
          g.addColorStop(0.15, rgba(b.rgb, 1));
          g.addColorStop(1, rgba(b.rgb, 0));
          sc.fillStyle = g;
          sc.fillRect(0, 0, 1, 128);
          return strip;
        });
      }
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      const step = 14;
      bands.forEach((b, i) => {
        const strip = state.strips[i];
        for (let x = 0; x < W; x += step) {
          const u = x / W;
          const y = H * (b.base + b.amp * Math.sin(u * Math.PI * b.k + t * b.w) + 0.02 * Math.sin(u * 23 + t * 0.9));
          const len = H * (0.18 + 0.08 * Math.sin(u * 7 + t * 0.4));
          ctx.globalAlpha = b.a * (0.5 + 0.5 * Math.sin(u * 5 - t * 0.35));
          ctx.drawImage(strip, x, y, step + 1, len);
        }
      });
      ctx.restore();
    },
  },

  // ---- the glass themes ----

  // Nebula: glows of indigo, violet and cyan drifting through deep space, and
  // specks of light rising slowly through them.
  orbs: {
    count: 36,
    additive: true,
    spawn: (r, W, H, first) => ({ x: r() * W, y: first ? r() * H : H + 4, vy: -(1.5 + r() * 4), s: 0.5 + r() * 1, a: 0.25 + r() * 0.5, f: 0.4 + r() * 1.6, ph: r() * TAU }),
    step: (p, dt) => {
      p.y += p.vy * dt;
      return p.y > -4;
    },
    draw: (ctx, p, t, c) => glowDot(ctx, p.x, p.y, p.s, c.light, p.a * (0.5 + 0.5 * Math.sin(t * p.f + p.ph))),
    backdrop: (ctx, t, W, H, c, state) =>
      driftingGlows(
        ctx,
        t,
        W,
        H,
        c.all,
        state,
        [
          { c: 1, x: 0.26, y: 0.4, r: 0.4, ax: 0.14, ay: 0.12, fx: 0.07, fy: 0.05, ph: 0, a: 0.5 },
          { c: 2, x: 0.78, y: 0.72, r: 0.34, ax: 0.12, ay: 0.14, fx: 0.06, fy: 0.08, ph: 2.2, a: 0.42 },
          { c: 3, x: 0.6, y: 0.22, r: 0.24, ax: 0.18, ay: 0.08, fx: 0.09, fy: 0.06, ph: 4.1, a: 0.24 },
          { c: 0, x: 0.12, y: 0.82, r: 0.32, ax: 0.08, ay: 0.1, fx: 0.05, fy: 0.07, ph: 1.3, a: 0.4 },
        ],
        0.55
      ),
  },

  // Cobalt: light bending through moving water, as two sets of wavering
  // lines whose crossings glow, and specks rising like tiny bubbles.
  caustics: {
    count: 24,
    additive: true,
    spawn: (r, W, H, first) => ({ x: r() * W, y: first ? r() * H : H + 6, vy: -(6 + r() * 12), sway: r() * TAU, s: 0.6 + r() * 1.1, a: 0.2 + r() * 0.35 }),
    step: (p, dt, t) => {
      p.y += p.vy * dt;
      p.x += Math.sin(t * 0.9 + p.sway) * 6 * dt;
      return p.y > -6;
    },
    draw: (ctx, p, t, c) => glowDot(ctx, p.x, p.y, p.s, c.light, p.a),
    backdrop: (ctx, t, W, H, c) => {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      // Six lines nearly level, five tilted across them.
      for (let i = 0; i < 11; i++) {
        const level = i < 6;
        const j = level ? i : i - 6;
        const y0 = H * (level ? 0.1 + j * 0.17 : -0.42 + j * 0.3);
        const slope = level ? -0.08 : 0.36;
        const ph = i * 1.9;
        const path = new Path2D();
        for (let x = -40; x <= W + 40; x += 40) {
          const u = x / W;
          const y = y0 + slope * x + H * 0.035 * Math.sin(u * TAU * 1.3 + t * 0.45 + ph) + H * 0.018 * Math.sin(u * TAU * 3.1 - t * 0.7 + ph * 2);
          if (x === -40) {
            path.moveTo(x, y);
          } else {
            path.lineTo(x, y);
          }
        }
        const pulse = 0.55 + 0.45 * Math.sin(t * 0.6 + ph);
        ctx.lineWidth = 10;
        ctx.strokeStyle = rgba(c.accent2, 0.06 * pulse);
        ctx.stroke(path);
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = rgba(c.light, 0.15 * pulse);
        ctx.stroke(path);
      }
      ctx.restore();
    },
  },

  // Coral: now and then a band of sunlight sweeps across the glass, and
  // glints catch here and there.
  shimmer: {
    count: 22,
    spawn: (r, W, H, first) => ({ x: r() * W, y: r() * H, s: 1.2 + r() * 2.2, age: -r() * (first ? 6 : 3), life: 1.4 + r() * 1.6 }),
    step: (p, dt) => {
      p.age += dt;
      return p.age < p.life;
    },
    draw: (ctx, p, t, c) => p.age > 0 && glint(ctx, p.x, p.y, p.s, c.light, 0.85 * Math.sin((p.age / p.life) * Math.PI)),
    backdrop: (ctx, t, W, H, c, state) => {
      if (state.t0 === undefined || t - state.t0 > state.gap) {
        state.t0 = t - (state.t0 === undefined ? 1.2 : 0);
        state.gap = 8 + Math.random() * 5;
      }
      const k = (t - state.t0) / 3.6;
      if (k <= 0 || k >= 1) {
        return;
      }
      // The band runs from the top left to the bottom right, slanted.
      const e = k * k * (3 - 2 * k);
      const lean = H * 0.6;
      const x = -0.2 * W + e * (1.4 * W + lean);
      const w = W * 0.2;
      const n = [0.857, 0.514];
      const mx = x - lean / 2;
      const my = H / 2;
      const g = ctx.createLinearGradient(mx - (n[0] * w) / 2, my - (n[1] * w) / 2, mx + (n[0] * w) / 2, my + (n[1] * w) / 2);
      const a = Math.sin(k * Math.PI);
      g.addColorStop(0, rgba(c.light, 0));
      g.addColorStop(0.42, rgba(c.light, 0.16 * a));
      g.addColorStop(0.5, rgba(c.light, 0.3 * a));
      g.addColorStop(0.58, rgba(c.light, 0.16 * a));
      g.addColorStop(1, rgba(c.light, 0));
      const hw = w / 2 / n[0];
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(x - hw, 0);
      ctx.lineTo(x + hw, 0);
      ctx.lineTo(x - lean + hw, H);
      ctx.lineTo(x - lean - hw, H);
      ctx.closePath();
      ctx.fill();
    },
  },

  // Opal: soft out-of-focus lights drifting up behind the glass.
  bokeh: {
    count: 18,
    spawn: (r, W, H, first) => {
      const R = 10 + Math.pow(r(), 1.8) * 64;
      return { x: r() * W, y: first ? r() * H : H + R, R, vy: -(3 + r() * 7) * (1.2 - R / 100), sway: r() * TAU, ci: Math.floor(r() * 4), a: 0.24 + r() * 0.3, f: 0.3 + r() * 0.5 };
    },
    step: (p, dt, t) => {
      p.y += p.vy * dt;
      p.x += Math.sin(t * 0.25 + p.sway) * 5 * dt;
      return p.y > -p.R;
    },
    draw: (ctx, p, t, c) => {
      const white = [255, 255, 255];
      const rgb = [c.light, c.light, mix(c.all[2], white, 0.3), mix(c.all[0], white, 0.5)][p.ci];
      const img = spriteOf(ctx, `bokeh|${rgb}`, 128, (s, n) => {
        // A disc a lens draws out of focus: even inside, brighter at the rim.
        s.filter = "blur(1.5px)";
        const g = s.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2 - 4);
        g.addColorStop(0, rgba(rgb, 0.5));
        g.addColorStop(0.75, rgba(rgb, 0.62));
        g.addColorStop(0.92, rgba(rgb, 0.95));
        g.addColorStop(1, rgba(rgb, 0.4));
        s.fillStyle = g;
        s.beginPath();
        s.arc(n / 2, n / 2, n / 2 - 4, 0, TAU);
        s.fill();
      });
      ctx.globalAlpha = p.a * (0.75 + 0.25 * Math.sin(t * p.f + p.sway));
      ctx.drawImage(img, p.x - p.R, p.y - p.R, p.R * 2, p.R * 2);
      ctx.globalAlpha = 1;
    },
  },

  // Frost: condensation on the pane. Beads gather and grow; now and then a
  // heavy one runs down, taking the beads in its way, and leaves a clear
  // trail that mists over again. It all lives in the backdrop, because a
  // running drop has to know where the beads are.
  droplets: {
    count: 0,
    backdrop: (ctx, t, W, H, c, state) => {
      const bead = (first) => ({ x: Math.random() * W, y: Math.random() * H, s: first ? 0.8 + Math.random() * 5 : 0.4, max: 2.2 + Math.pow(Math.random(), 1.5) * 6, grow: 0.04 + Math.random() * 0.16 });
      if (state.W !== W || state.H !== H) {
        state.W = W;
        state.H = H;
        state.beads = Array.from({ length: Math.round(Math.min(300, (W * H) / 7000)) }, () => bead(true));
        state.runs = [];
        state.trails = [];
        state.t = t;
        state.next = t + 1.5 + Math.random() * 2.5;
      }
      const dt = Math.min(0.1, Math.max(0, t - state.t));
      state.t = t;
      for (const b of state.beads) {
        b.s = Math.min(b.max, b.s + b.grow * dt);
      }
      // The heaviest of a few beads starts to run.
      if (dt > 0 && t >= state.next && state.runs.length < 2 && state.beads.length) {
        state.next = t + 3 + Math.random() * 5;
        let best = null;
        for (let i = 0; i < 8; i++) {
          const b = state.beads[Math.floor(Math.random() * state.beads.length)];
          if (!best || b.s > best.s) {
            best = b;
          }
        }
        state.runs.push({ x: best.x, y: best.y, s: Math.max(3.4, best.s * 1.2), vy: 0, ph: Math.random() * TAU, trail: [[best.x, best.y]] });
        Object.assign(best, bead(false));
      }
      for (const r of state.runs) {
        // It starts slowly, then runs; it wanders a little as it goes.
        r.vy = Math.min(240, r.vy + (40 + r.s * 16) * dt);
        r.y += r.vy * dt;
        r.x += Math.sin(t * 2.3 + r.ph) * 9 * dt;
        const last = r.trail[r.trail.length - 1];
        if (r.y - last[1] > 6) {
          r.trail.push([r.x, r.y]);
        }
        for (const b of state.beads) {
          if (Math.abs(b.x - r.x) < r.s + b.s && b.y > r.y - r.s - b.s && b.y < r.y + r.s) {
            r.s = Math.min(7.5, r.s + b.s * 0.08);
            Object.assign(b, bead(false));
          }
        }
      }
      for (let i = state.runs.length - 1; i >= 0; i--) {
        const r = state.runs[i];
        if (r.y > H + 24) {
          state.trails.push({ pts: r.trail, s: r.s, t });
          state.runs.splice(i, 1);
        }
      }
      state.trails = state.trails.filter((tr) => t - tr.t < 7);

      // Trails: a clearer streak with a lit edge, fading as the glass mists.
      const streak = (pts, s, a) => {
        if (pts.length < 2 || a <= 0) {
          return;
        }
        const path = new Path2D();
        pts.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.lineWidth = s * 1.5;
        ctx.strokeStyle = `rgba(70, 55, 45, ${(0.07 * a).toFixed(3)})`;
        ctx.stroke(path);
        ctx.lineWidth = 1;
        ctx.strokeStyle = `rgba(255, 255, 255, ${(0.4 * a).toFixed(3)})`;
        ctx.save();
        ctx.translate(-s * 0.45, 0);
        ctx.stroke(path);
        ctx.restore();
      };
      for (const tr of state.trails) {
        streak(tr.pts, tr.s, 1 - (t - tr.t) / 7);
      }
      for (const r of state.runs) {
        streak(r.trail, r.s, 1);
      }

      // Beads: little lenses, dark along the bottom, lit at the top left.
      const img = spriteOf(ctx, "bead", 64, (s, n) => {
        const cx = n / 2;
        const rr = n * 0.3;
        s.filter = "blur(1.5px)";
        s.fillStyle = "rgba(60, 45, 35, 0.16)";
        s.beginPath();
        s.ellipse(cx + rr * 0.06, cx + rr * 0.24, rr, rr * 0.94, 0, 0, TAU);
        s.fill();
        s.filter = "none";
        const body = s.createLinearGradient(0, cx - rr, 0, cx + rr);
        body.addColorStop(0, "rgba(255, 255, 255, 0.16)");
        body.addColorStop(0.55, "rgba(255, 255, 255, 0.02)");
        body.addColorStop(1, "rgba(90, 70, 60, 0.26)");
        s.fillStyle = body;
        s.beginPath();
        s.arc(cx, cx, rr, 0, TAU);
        s.fill();
        const pool = s.createRadialGradient(cx, cx + rr * 0.5, 0, cx, cx + rr * 0.5, rr * 0.7);
        pool.addColorStop(0, "rgba(255, 255, 255, 0.5)");
        pool.addColorStop(1, "rgba(255, 255, 255, 0)");
        s.fillStyle = pool;
        s.fill();
        s.lineWidth = n * 0.022;
        s.strokeStyle = "rgba(90, 70, 60, 0.2)";
        s.stroke();
        s.fillStyle = "rgba(255, 255, 255, 0.92)";
        s.beginPath();
        s.ellipse(cx - rr * 0.36, cx - rr * 0.4, rr * 0.22, rr * 0.14, -0.6, 0, TAU);
        s.fill();
      });
      const scale = 1 / 0.3 / 64;
      const stamp = (x, y, s) => {
        const d = img.width * s * scale;
        ctx.drawImage(img, x - d / 2, y - d / 2, d, d);
      };
      for (const b of state.beads) {
        if (b.s > 0.6) {
          stamp(b.x, b.y, b.s);
        }
      }
      for (const r of state.runs) {
        stamp(r.x, r.y, r.s);
      }
    },
  },

  // Iris: glossy drops of color that slowly change shape, lit from the top
  // left, and a few glints.
  liquid: {
    count: 7,
    spawn: (r, W, H, first) => ({ x: W * (0.3 + r() * 0.65), y: H * r() * 0.7, s: 1.4 + r() * 2.4, age: -r() * (first ? 5 : 4), life: 1.8 + r() * 1.6 }),
    step: (p, dt) => {
      p.age += dt;
      return p.age < p.life;
    },
    draw: (ctx, p, t, c) => p.age > 0 && glint(ctx, p.x, p.y, p.s, c.light, 0.8 * Math.sin((p.age / p.life) * Math.PI)),
    backdrop: (ctx, t, W, H, c) => {
      const size = Math.min(W, H);
      liquidDrop(ctx, W * (0.2 + 0.025 * Math.sin(t * 0.05)), H * (0.9 + 0.02 * Math.cos(t * 0.04)), size * 0.38, t, 0, c);
      liquidDrop(ctx, W * (0.88 + 0.02 * Math.sin(t * 0.06 + 2)), H * (0.16 + 0.03 * Math.cos(t * 0.05 + 2)), size * 0.16, t, 2.1, c);
    },
  },

  // Obsidian: smoke rising slowly behind the glass and curling as it goes,
  // and a little ash catching the light.
  smoke: {
    count: 20,
    spawn: (r, W, H, first) => ({ x: r() * W, y: first ? r() * H : H + 4, vy: -(2 + r() * 5), sway: r() * TAU, s: 0.4 + r() * 0.8, a: 0.15 + r() * 0.35, f: 0.5 + r() * 1.5 }),
    step: (p, dt, t) => {
      p.y += p.vy * dt;
      p.x += Math.sin(t * 0.3 + p.sway) * 4 * dt;
      return p.y > -4;
    },
    draw: (ctx, p, t, c) => glowDot(ctx, p.x, p.y, p.s, c.light, p.a * (0.6 + 0.4 * Math.sin(t * p.f + p.sway))),
    backdrop: (ctx, t, W, H, c, state) => risingSmoke(ctx, t, W, H, c, state),
  },
};

// Smoke: a few columns rising from below the window, two strands each that
// wind around one another and curl more the higher they get. The curls
// travel upward, and each column thickens and thins over a minute or so.
// Drawn small and stretched, like the drifting glows, so it comes out soft.
// Smoke moves slowly, so its shape is redrawn 15 times a second and only
// stretched onto the frames between.
function risingSmoke(ctx, t, W, H, c, state) {
  const w = Math.max(16, Math.round(W / 8));
  const h = Math.max(10, Math.round(H / 8));
  if (!state.buf || state.buf.width !== w || state.buf.height !== h) {
    state.buf = ctx.canvas.ownerDocument.createElementNS(XHTML, "canvas");
    state.buf.width = w;
    state.buf.height = h;
    state.drawnAt = null;
  }
  if (state.drawnAt === null || state.drawnAt === undefined || t < state.drawnAt || t - state.drawnAt >= 1 / 15) {
    state.drawnAt = t;
    drawSmoke(state.buf.getContext("2d"), t, w, h, c);
  }
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(state.buf, 0, 0, W, H);
  ctx.restore();
}

function drawSmoke(b, t, w, h, c) {
  b.clearRect(0, 0, w, h);
  b.globalCompositeOperation = "lighter";
  b.lineCap = "round";
  b.lineJoin = "round";
  const tints = [c.light, mix(c.light, c.all[0], 0.5), mix(c.light, c.all[1], 0.5)];
  // Toward the sides, so the middle of the new tab stays clear.
  [0.07, 0.27, 0.74, 0.94].forEach((u, i) => {
    const ph = i * 2.3;
    const strength = 0.55 + 0.45 * Math.sin(t * 0.07 + ph);
    for (const strand of [0, Math.PI]) {
      const path = new Path2D();
      for (let s = 0; s <= 24; s++) {
        const v = s / 24;
        const x = w * (u + 0.04 * Math.sin(v * 2.6 + t * 0.12 + ph) + (0.012 + 0.06 * v * v) * Math.sin(v * 7 - t * 0.21 + ph * 1.7 + strand));
        const y = h * (1.06 - v * 1.12);
        if (s === 0) {
          path.moveTo(x, y);
        } else {
          path.lineTo(x, y);
        }
      }
      // Faint where it starts, fullest a quarter of the way up, gone by the top.
      const g = b.createLinearGradient(0, h * 1.06, 0, -h * 0.06);
      const rgb = tints[(i + (strand ? 1 : 0)) % tints.length];
      g.addColorStop(0, rgba(rgb, 0));
      g.addColorStop(0.25, rgba(rgb, strength));
      g.addColorStop(0.7, rgba(rgb, strength * 0.45));
      g.addColorStop(1, rgba(rgb, 0));
      b.strokeStyle = g;
      for (const [width, alpha] of [[8, 0.09], [2.2, 0.15]]) {
        b.lineWidth = width;
        b.globalAlpha = alpha;
        b.stroke(path);
      }
    }
  });
  b.globalAlpha = 1;
}

// A drop of liquid glass: its outline swells and gives as a few slow waves
// run around it; it is deep in the middle, lit at the top left, with a rim
// of light where it turns away.
function liquidDrop(ctx, x, y, R, t, ph, c) {
  const pts = [];
  for (let i = 0; i < 64; i++) {
    const a = (i / 64) * TAU;
    const k = 1 + 0.07 * Math.sin(3 * a + t * 0.3 + ph) + 0.045 * Math.sin(5 * a - t * 0.42 + ph * 1.7) + 0.03 * Math.sin(2 * a + t * 0.21);
    pts.push([x + Math.cos(a) * R * k, y + Math.sin(a) * R * k]);
  }
  const path = new Path2D();
  const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  const start = mid(pts[63], pts[0]);
  path.moveTo(start[0], start[1]);
  for (let i = 0; i < 64; i++) {
    const m = mid(pts[i], pts[(i + 1) % 64]);
    path.quadraticCurveTo(pts[i][0], pts[i][1], m[0], m[1]);
  }
  path.closePath();
  const white = [255, 255, 255];
  const deep = c.accent2;
  // Lit from the top left, deepening across to the bottom right, and a
  // little clear, so the painting shows faintly through.
  const body = ctx.createLinearGradient(x - R, y - R, x + R, y + R);
  body.addColorStop(0, rgba(mix(c.wash, white, 0.5), 0.9));
  body.addColorStop(0.38, rgba(c.wash, 0.9));
  body.addColorStop(0.72, rgba(deep, 0.92));
  body.addColorStop(1, rgba(mix(deep, [10, 14, 60], 0.35), 0.94));
  ctx.fillStyle = body;
  ctx.fill(path);
  // Light coming back through the far side.
  const back = ctx.createRadialGradient(x + R * 0.42, y + R * 0.46, 0, x + R * 0.42, y + R * 0.46, R * 0.55);
  back.addColorStop(0, rgba(mix(c.wash, white, 0.6), 0.4));
  back.addColorStop(1, rgba(c.wash, 0));
  ctx.fillStyle = back;
  ctx.fill(path);
  // Where the surface turns away it catches the light: a glowing band
  // inside the edge, brightest along the top.
  ctx.save();
  ctx.clip(path);
  const rim = ctx.createLinearGradient(x, y - R, x, y + R);
  rim.addColorStop(0, rgba(mix(c.wash, white, 0.75), 0.55));
  rim.addColorStop(0.5, rgba(mix(c.wash, white, 0.5), 0.22));
  rim.addColorStop(1, rgba(mix(c.wash, white, 0.6), 0.36));
  ctx.strokeStyle = rim;
  ctx.lineWidth = R * 0.16;
  ctx.globalAlpha = 0.5;
  ctx.stroke(path);
  ctx.lineWidth = R * 0.05;
  ctx.globalAlpha = 1;
  ctx.stroke(path);
  ctx.restore();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.45)";
  ctx.stroke(path);
  // The bright spot where the light hits.
  ctx.save();
  ctx.translate(x - R * 0.4, y - R * 0.44);
  ctx.rotate(-0.6);
  ctx.scale(1, 0.55);
  const spot = ctx.createRadialGradient(0, 0, 0, 0, 0, R * 0.3);
  spot.addColorStop(0, "rgba(255, 255, 255, 0.85)");
  spot.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = spot;
  ctx.fillRect(-R * 0.3, -R * 0.3, R * 0.6, R * 0.6);
  ctx.restore();
}

// Petals with depth: the closest drift in front of the page.
EFFECTS.petals = depthFall({
  colors: ["#e2b9bf", "#efd6d7", "#cd9aa5", "#f3dcdc"],
  count: 46,
  fall: [12, 50],
  wind: -12,
});

export const AMBIENTS = Object.keys(EFFECTS);

export class Ambient {
  constructor(doc) {
    this.doc = doc;
    this.win = doc.defaultView;
    this.canvas = doc.createElementNS(XHTML, "canvas");
    this.canvas.className = "atmo-ambient";
    this.ctx = this.canvas.getContext("2d");
    // The front layer: pieces close to you drift over the page itself.
    this.front = doc.createElementNS(XHTML, "canvas");
    this.front.id = "nimbus-front";
    this.front.hidden = true;
    this.frontCtx = this.front.getContext("2d");
    // Parallax: where the pointer is, from -1 to 1 each way, eased.
    this.look = [0, 0];
    this.off = [0, 0];
    this.onShift = null;
    this.effect = null;
    this.colors = null;
    this.particles = [];
    this.state = {};
    this.wanted = false;
    this.raf = 0;
    this.last = 0;
    this.time = 0;
    this.rand = Math.random;
    this.frame = (now) => this.tick(now);
    this.win.addEventListener("resize", () => this.resize());
  }

  // The effect, and colors from the scene: its accent, its lightest and a
  // middle wash, and a light tone that reads on its paper.
  set(name, scene) {
    const effect = EFFECTS[name] || null;
    const dark = scene.tone === "dark";
    this.colors = {
      accent: hexRgb(scene.accent),
      accent2: hexRgb(scene.washes[scene.washes.length - 1].c),
      wash: hexRgb(scene.washes[1].c),
      particle: hexRgb(scene.particle || scene.washes[1].c),
      all: scene.washes.map((w) => hexRgb(w.c)),
      light: dark ? [235, 240, 255] : [255, 255, 250],
    };
    if (effect !== this.effect) {
      this.effect = effect;
      this.state = {};
      this.resize();
      this.populate();
    }
    this.canvas.hidden = !effect;
    this.update();
  }

  resize() {
    const W = this.win.innerWidth;
    const H = this.win.innerHeight;
    if (this.canvas.width !== W || this.canvas.height !== H) {
      this.canvas.width = W;
      this.canvas.height = H;
      this.fitFront();
      this.populate();
    }
  }

  // The front layer is a second window-sized canvas, so it only has pixels
  // while a theme with depth is showing it; otherwise it holds none.
  fitFront() {
    const [w, h] = this.front.hidden ? [0, 0] : [this.canvas.width, this.canvas.height];
    if (this.front.width !== w || this.front.height !== h) {
      this.front.width = w;
      this.front.height = h;
    }
  }

  populate() {
    const e = this.effect;
    const W = this.canvas.width;
    const H = this.canvas.height;
    this.particles = e ? Array.from({ length: e.count }, () => ({ ...e.spawn(this.rand, W, H, true), H })) : [];
  }

  // Runs only when asked to and something is set.
  run(on) {
    this.wanted = !!on;
    this.update();
  }

  update() {
    const go = this.wanted && !!this.effect;
    if (go && !this.raf) {
      this.last = 0;
      this.raf = this.win.requestAnimationFrame(this.frame);
    } else if (!go && this.raf) {
      this.win.cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
  }

  tick(now) {
    this.raf = this.win.requestAnimationFrame(this.frame);
    const fps = (this.effect && this.effect.fps) || FPS;
    if (this.last && now - this.last < 1000 / fps - 2) {
      return;
    }
    const dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 1 / FPS;
    this.last = now;
    this.time += dt;
    // Ease toward where the pointer is.
    const k = 1 - Math.pow(0.02, dt);
    this.off[0] += (this.look[0] - this.off[0]) * k;
    this.off[1] += (this.look[1] - this.off[1]) * k;
    if (this.onShift) {
      this.onShift(this.off);
    }
    this.draw(dt);
  }

  // Where the pointer is, from -1 to 1 across the window each way.
  lookAt(x, y) {
    this.look[0] = Math.max(-1, Math.min(1, x));
    this.look[1] = Math.max(-1, Math.min(1, y));
  }

  showFront(on) {
    this.front.hidden = !on || !this.effect || !this.effect.depth;
    this.fitFront();
  }

  draw(dt) {
    const e = this.effect;
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    ctx.clearRect(0, 0, W, H);
    if (!e) {
      return;
    }
    if (e.backdrop) {
      e.backdrop(ctx, this.time, W, H, this.colors, this.state);
    }
    const front = this.frontCtx;
    if (e.depth) {
      front.clearRect(0, 0, W, H);
    }
    ctx.save();
    if (e.additive) {
      ctx.globalCompositeOperation = "lighter";
    }
    // Nearer pieces shift further with the pointer, which is what gives depth.
    const [ox, oy] = this.off;
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (!e.step(p, dt, this.time, W, H)) {
        this.particles[i] = { ...e.spawn(this.rand, W, H, false), H };
        continue;
      }
      const z = p.z ?? 0.5;
      const target = e.depth && z >= FRONT && !this.front.hidden ? front : ctx;
      target.save();
      target.translate(-ox * z * 46, -oy * z * 28);
      e.draw(target, p, this.time, this.colors);
      target.restore();
    }
    ctx.restore();
  }

  // One still frame, for when motion is off but the layer should show.
  still() {
    this.draw(0);
  }
}
