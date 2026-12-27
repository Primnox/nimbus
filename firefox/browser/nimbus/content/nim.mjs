/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Nim, the cloud from the logo, who lives on the new tab. Nim sits on the
// search field, blinks, looks at the pointer, naps when nothing happens and
// rains when the internet is gone. A click gets a hop and a few words.
//
// Every movement redraws the window, so Nim only moves while the page is in
// view and the window in front, and not at all with motion off.

const SVG = "http://www.w3.org/2000/svg";
const BLINK = [2600, 6500];
const NAP_AFTER = 60_000;
const NAP_AFTER_LATE = 25_000;
const TALK = 4200;

const CLOUD = "M138 372C96 372 76 342 80 314C84 282 112 262 144 266C150 214 194 182 246 186C268 146 330 136 366 172C392 198 396 228 388 250C428 256 446 290 440 320C434 352 408 372 376 372Z";
const MOUTHS = {
  awake: "M240 318Q258 334 276 318",
  happy: "M234 312Q258 316 282 312Q278 346 258 346Q238 346 234 312Z",
  asleep: "M250 324Q258 330 266 324",
  sad: "M240 330Q258 316 276 330",
};

function s(doc, tag, attrs = {}, ...kids) {
  const el = doc.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, v);
  }
  el.append(...kids);
  return el;
}

function drawing(doc) {
  const eye = (x) =>
    s(
      doc,
      "g",
      { class: "nim-eye" },
      s(doc, "ellipse", { class: "nim-open", cx: x, cy: 284, rx: 12, ry: 16 }),
      s(doc, "circle", { class: "nim-shine", cx: x + 4, cy: 278, r: 4.5 }),
      s(doc, "path", { class: "nim-shut", d: `M${x - 13} 286Q${x} 297 ${x + 13} 286` })
    );
  const stop = (offset, cls) => s(doc, "stop", { offset, class: cls });
  return s(
    doc,
    "svg",
    { viewBox: "56 104 408 300", "aria-hidden": "true" },
    s(doc, "defs", {}, s(doc, "linearGradient", { id: "nim-body", x1: 0, y1: 0, x2: 0, y2: 1 }, stop(0.35, "nim-top"), stop(1, "nim-low"))),
    s(doc, "ellipse", { class: "nim-shadow", cx: 258, cy: 380, rx: 158, ry: 12 }),
    s(
      doc,
      "g",
      { class: "nim-rain" },
      ...[150, 214, 292, 356].map((x, i) => s(doc, "path", { class: "nim-drop", d: `M${x} 360q-15 24 0 33q15-9 0-33Z`, style: `--n:${i}` }))
    ),
    s(
      doc,
      "g",
      { class: "nim-cloud" },
      s(doc, "path", { class: "nim-shape", d: CLOUD, fill: "url(#nim-body)" }),
      s(doc, "path", { class: "nim-light", d: "M118 290C128 278 142 272 156 272M214 214C228 198 248 192 266 194M300 168C318 160 338 162 352 172" }),
      s(
        doc,
        "g",
        { class: "nim-face" },
        s(doc, "ellipse", { class: "nim-cheek", cx: 184, cy: 316, rx: 20, ry: 11 }),
        s(doc, "ellipse", { class: "nim-cheek", cx: 332, cy: 316, rx: 20, ry: 11 }),
        eye(212),
        eye(304),
        s(doc, "path", { class: "nim-mouth", d: MOUTHS.awake })
      )
    ),
    s(doc, "g", { class: "nim-zs" }, ...[0, 1].map((i) => s(doc, "path", { class: "nim-z", d: "M0 0H30L0 35H30", style: `--n:${i}` })))
  );
}

// What Nim can say. `facts` are only true ones, looked up when asked.
function lines(facts) {
  const h = facts.hour;
  const hello = h < 5 ? "Up late? Me too." : h < 12 ? "Good morning!" : h < 18 ? "Good afternoon!" : h < 23 ? "Good evening!" : "Up late? Me too.";
  if (facts.offline) {
    return ["No internet. I'll wait here with you."];
  }
  if (facts.isPrivate) {
    return [hello, "I won't remember a thing.", "Hehe, that tickles!"];
  }
  return [
    hello,
    facts.ads > 0 && `I've kept ${facts.ads.toLocaleString()} ${facts.ads === 1 ? "ad or tracker" : "ads and trackers"} away so far.`,
    "Hehe, that tickles!",
    facts.asleep > 0 && `${facts.asleep} ${facts.asleep === 1 ? "tab is" : "tabs are"} napping, to save memory.`,
    "Drop a picture on this page to make it your wallpaper.",
    "Alt+click a link and I'll show you a peek of it.",
  ].filter(Boolean);
}

export class Nim {
  // `win` is the browser window around the page; `facts` returns
  // { hour, offline, isPrivate, ads, asleep }.
  constructor(doc, win, facts) {
    this.doc = doc;
    this.win = win;
    this.facts = facts;
    this.mood = "awake";
    this.said = 0;
    this.pokes = [];
    this.timers = new Map();
    this.words = doc.createElement("span");
    this.words.className = "nim-words glass";
    this.words.setAttribute("role", "status");
    this.button = doc.createElement("button");
    this.button.className = "nim";
    this.button.setAttribute("aria-label", "Nim, the Nimbus cloud. Say hello");
    this.button.append(drawing(doc));
    this.root = doc.createElement("div");
    this.root.className = "nim-spot";
    this.root.append(this.words, this.button);
    this.face = this.root.querySelector(".nim-face");
    this.mouth = this.root.querySelector(".nim-mouth");

    const on = (target, name, run) => {
      target.addEventListener(name, run);
      this.off.push(() => target.removeEventListener(name, run));
    };
    this.off = [];
    this.button.addEventListener("click", () => this.poke());
    this.button.addEventListener("animationend", (e) => e.target === this.button && this.button.classList.remove("hop"));
    const view = doc.defaultView;
    on(view, "mousemove", (e) => this.look(e.clientX, e.clientY));
    on(view, "keydown", () => this.stir());
    on(view, "online", () => this.settle());
    on(view, "offline", () => this.settle());
    on(doc, "visibilitychange", () => this.settle());
    on(win, "activate", () => this.settle());
    on(win, "deactivate", () => this.settle());
    on(view, "unload", () => this.leave());
    this.settle();
  }

  leave() {
    this.off.forEach((stop) => stop());
    this.timers.forEach((id) => this.doc.defaultView.clearTimeout(id));
    this.timers.clear();
  }

  after(name, ms, run) {
    this.doc.defaultView.clearTimeout(this.timers.get(name));
    this.timers.set(name, this.doc.defaultView.setTimeout(run, ms));
  }

  cancel(...names) {
    for (const name of names) {
      this.doc.defaultView.clearTimeout(this.timers.get(name));
      this.timers.delete(name);
    }
  }

  // Whether anyone can see Nim move.
  get lively() {
    return this.doc.visibilityState === "visible" && this.win.gNimbus?.active !== false && !this.doc.documentElement.hasAttribute("data-still");
  }

  // Works out what Nim should be doing, after anything has changed.
  settle() {
    const lively = this.lively;
    this.root.toggleAttribute("data-rest", !lively);
    this.feel(this.facts().offline ? "sad" : "awake");
    if (lively) {
      this.blinkSoon();
      this.napSoon();
    } else {
      this.cancel("blink", "nap");
    }
  }

  feel(mood) {
    this.mood = mood;
    this.root.dataset.mood = mood;
    this.mouth.setAttribute("d", MOUTHS[mood]);
  }

  blinkSoon() {
    this.after("blink", BLINK[0] + Math.random() * (BLINK[1] - BLINK[0]), () => {
      if (this.mood !== "asleep") {
        this.root.classList.add("blink");
        this.after("open", 130, () => this.root.classList.remove("blink"));
      }
      this.blinkSoon();
    });
  }

  napSoon() {
    const { hour } = this.facts();
    this.after("nap", hour >= 23 || hour < 6 ? NAP_AFTER_LATE : NAP_AFTER, () => {
      if (this.mood === "awake") {
        this.feel("asleep");
      }
    });
  }

  // Something moved or was typed: wake up, and start waiting again.
  stir() {
    if (!this.lively) {
      return;
    }
    if (this.mood === "asleep") {
      this.feel("awake");
    }
    this.napSoon();
  }

  look(x, y) {
    this.stir();
    if (!this.lively) {
      return;
    }
    const r = this.button.getBoundingClientRect();
    const dx = x - (r.left + r.width / 2);
    const dy = y - (r.top + r.height * 0.6);
    const far = Math.hypot(dx, dy) || 1;
    const reach = Math.min(1, far / 160);
    this.face.style.setProperty("--look-x", `${((dx / far) * reach * 15).toFixed(1)}px`);
    this.face.style.setProperty("--look-y", `${((dy / far) * reach * 11).toFixed(1)}px`);
  }

  poke() {
    const now = Date.now();
    this.pokes = [...this.pokes.filter((t) => now - t < 2500), now];
    const facts = this.facts();
    const sky = this.pokes.length >= 5 && !facts.offline;
    const all = lines(facts);
    if (sky) {
      this.say("Okay, okay! Here's a rainbow.");
    } else if (!this.root.classList.contains("rainbow")) {
      this.say(all[this.said++ % all.length]);
    }
    if (sky) {
      this.pokes = [];
      this.root.classList.add("rainbow");
      this.after("rainbow", TALK, () => this.root.classList.remove("rainbow"));
    }
    if (!facts.offline) {
      this.feel("happy");
      this.after("mood", 1600, () => this.feel(this.facts().offline ? "sad" : "awake"));
    }
    this.button.classList.remove("hop");
    void this.button.offsetWidth;
    this.button.classList.add("hop");
    this.napSoon();
  }

  say(words) {
    this.words.textContent = words;
    this.root.classList.add("talking");
    this.after("talk", TALK, () => this.root.classList.remove("talking"));
  }
}
