/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The mini player at the bottom of the sidebar and the full "now playing" sheet.

import { h, icon, formatTime, livePosition, paletteFrom } from "chrome://browser/content/nimbus/dom.mjs";

const SLEEP_STEPS = [0, 15, 30, 60, 90];

function focused(state) {
  return state.sessions.find((s) => s.id === state.focusId) || state.sessions[0] || null;
}

function artNode(doc, s, cls = "") {
  if (s && s.artwork) {
    const img = h(doc, "img", { class: `art ${cls}`, src: s.artwork, alt: "", draggable: "false" });
    img.addEventListener("error", () => img.replaceWith(artNode(doc, { ...s, artwork: null }, cls)));
    return img;
  }
  const box = h(doc, "div", { class: `art art-empty ${cls}` });
  if (s && s.favicon) {
    box.append(h(doc, "img", { src: s.favicon, alt: "" }));
  } else {
    box.append(icon(doc, "music", 20));
  }
  return box;
}

function bars(doc) {
  return h(doc, "span", { class: "bars" }, h(doc, "i"), h(doc, "i"), h(doc, "i"), h(doc, "i"));
}

export class MiniPlayer {
  constructor(doc, media, { onExpand }) {
    this.doc = doc;
    this.media = media;
    this.onExpand = onExpand;
    this.session = null;
    this.artKey = null;
    const cmd = (a) => () => this.session && media.command(this.session.id, a);
    this.artBtn = h(doc, "button", { class: "mini-art", title: "Open player (Ctrl+Shift+M)", onclick: () => onExpand() });
    this.title = h(doc, "div", { class: "mini-title", dir: "auto" });
    this.sub = h(doc, "div", { class: "mini-sub", dir: "auto" });
    this.toggleBtn = h(doc, "button", { class: "nbtn", title: "Play or pause", onclick: cmd("toggle") });
    this.nextBtn = h(doc, "button", { class: "nbtn", title: "Next", onclick: cmd("next") }, icon(doc, "next", 16));
    this.fill = h(doc, "span");
    this.count = h(doc, "span", { class: "mini-count", hidden: true });
    this.root = h(
      doc,
      "div",
      { id: "nimbus-mini", class: "nimbus-mini", hidden: true },
      this.artBtn,
      h(doc, "div", { class: "mini-meta", onclick: () => onExpand() }, this.title, this.sub),
      h(doc, "div", { class: "mini-ctrls" }, this.toggleBtn, this.nextBtn),
      h(doc, "div", { class: "mini-progress" }, this.fill),
      this.count,
    );
    this.timer = doc.defaultView.setInterval(() => this.tick(), 500);
  }

  update(state) {
    const s = focused(state);
    this.session = s;
    const show = !!s && Services.prefs.getBoolPref("nimbus.media.miniPlayer", true);
    if (show && this.root.hidden) {
      this.root.hidden = false;
      this.root.classList.add("arriving");
      this.doc.defaultView.requestAnimationFrame(() => this.doc.defaultView.requestAnimationFrame(() => this.root.classList.remove("arriving")));
    } else if (!show) {
      this.root.hidden = true;
    }
    if (!s) {
      return;
    }
    const key = `${s.id}|${s.artwork}`;
    if (key !== this.artKey) {
      this.artKey = key;
      this.artBtn.replaceChildren(artNode(this.doc, s));
    }
    this.title.textContent = s.title;
    this.sub.textContent = s.artist || s.sourceName;
    this.root.classList.toggle("playing", s.playing);
    this.toggleBtn.replaceChildren(icon(this.doc, s.playing ? "pause" : "play", 16));
    this.count.hidden = state.sessions.length < 2;
    this.count.textContent = state.sessions.length;
    this.tick();
  }

  tick() {
    const s = this.session;
    if (!s) {
      return;
    }
    const pos = livePosition(s);
    this.fill.style.width = s.duration && pos != null ? `${Math.min(100, (pos / s.duration) * 100)}%` : "0%";
  }
}

export class FullPlayer {
  constructor(doc, media, { onClose }) {
    this.doc = doc;
    this.media = media;
    this.onClose = onClose;
    this.session = null;
    this.state = null;
    this.open = false;
    this.dragging = null;
    this.pending = null;
    this.artKey = null;
    this.sleepPick = null;
    const cmd = (a, v) => () => this.session && media.command(this.session.id, a, v);

    this.backdropImg = h(doc, "img", { class: "pb-img", alt: "" });
    this.backdrop = h(doc, "div", { class: "player-backdrop" }, this.backdropImg);
    this.art = h(doc, "div", { class: "player-art" });
    this.source = h(doc, "span");
    this.titleEl = h(doc, "h1", { class: "player-title", dir: "auto" });
    this.artistEl = h(doc, "div", { class: "player-artist", dir: "auto" });
    this.albumEl = h(doc, "div", { class: "player-album", dir: "auto" });
    this.fillEl = h(doc, "div", { class: "slider-fill" });
    this.thumbEl = h(doc, "div", { class: "slider-thumb" });
    this.seek = h(doc, "div", { class: "slider seek-slider", role: "slider", "aria-label": "Seek", tabindex: "0" }, h(doc, "div", { class: "slider-track" }, this.fillEl), this.thumbEl);
    this.timeNow = h(doc, "span");
    this.timeEnd = h(doc, "span");
    this.playBtn = h(doc, "button", { class: "pc-play", title: "Play or pause (Space)", onclick: cmd("toggle") });
    this.muteBtn = h(doc, "button", { class: "nbtn", title: "Mute tab (M)", onclick: cmd("mute") });
    this.sleepBtn = h(doc, "button", { class: "dock-btn", title: "Sleep timer: pause everything after a while", onclick: () => this.cycleSleep() });
    this.goBtn = h(doc, "button", { class: "nbtn", title: "Go to tab", onclick: () => { this.onClose(); cmd("show")(); } }, icon(doc, "tab", 17));
    this.dockNote = h(doc, "span", { class: "dock-note" });
    this.volFill = h(doc, "div", { class: "slider-fill" });
    this.volThumb = h(doc, "div", { class: "slider-thumb" });
    this.vol = h(doc, "div", { class: "slider vol", role: "slider", "aria-label": "Volume", tabindex: "0" }, h(doc, "div", { class: "slider-track" }, this.volFill), this.volThumb);
    this.volDrag = null;
    this.volSent = 0;
    this.others = h(doc, "div", { class: "player-others" });
    this.card = h(
      doc,
      "div",
      { class: "player-card" },
      this.art,
      h(
        doc,
        "div",
        { class: "player-body" },
        h(doc, "div", { class: "player-top" }, h(doc, "div", { class: "player-source" }, bars(doc), this.source), h(doc, "button", { class: "nbtn player-close", title: "Close player (Esc)", onclick: () => this.onClose() }, icon(doc, "close", 16))),
        h(doc, "div", { class: "player-titles" }, this.titleEl, this.artistEl, this.albumEl),
        h(doc, "div", { class: "seek" }, this.seek, h(doc, "div", { class: "seek-times" }, this.timeNow, this.timeEnd)),
        h(
          doc,
          "div",
          { class: "player-ctrls" },
          h(doc, "button", { class: "nbtn pc-sm", title: "Back 10 seconds (J)", onclick: cmd("seekby", -10) }, icon(doc, "back10", 19)),
          h(doc, "button", { class: "nbtn pc-md", title: "Previous (P)", onclick: cmd("prev") }, icon(doc, "prev", 24)),
          this.playBtn,
          h(doc, "button", { class: "nbtn pc-md", title: "Next (N)", onclick: cmd("next") }, icon(doc, "next", 24)),
          h(doc, "button", { class: "nbtn pc-sm", title: "Forward 10 seconds (L)", onclick: cmd("seekby", 10) }, icon(doc, "fwd10", 19)),
        ),
        h(doc, "div", { class: "player-dock" }, this.muteBtn, this.vol, this.dockNote, h(doc, "div", { class: "dock-gap" }), this.sleepBtn, this.goBtn),
      ),
    );
    this.root = h(doc, "div", { id: "nimbus-player", class: "player-scene", hidden: true, tabindex: "-1" }, this.backdrop, this.card, this.others);
    this.root.addEventListener("mousedown", (e) => {
      if (e.target === this.root) {
        this.onClose();
      }
    });
    this.wireSeek();
    this.wireVolume();
    this.onKey = (e) => this.key(e);
    this.timer = doc.defaultView.setInterval(() => this.tick(), 250);
  }

  wireSeek() {
    const at = (e) => {
      const r = this.seek.getBoundingClientRect();
      const d = this.session && this.session.duration;
      return d ? Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * d : 0;
    };
    this.seek.addEventListener("pointerdown", (e) => {
      if (!this.session || !this.session.duration || e.button !== 0) {
        return;
      }
      this.seek.setPointerCapture(e.pointerId);
      this.seek.classList.add("dragging");
      this.dragging = at(e);
      this.tick();
    });
    this.seek.addEventListener("pointermove", (e) => {
      if (this.dragging != null) {
        this.dragging = at(e);
        this.tick();
      }
    });
    this.seek.addEventListener("pointerup", (e) => {
      if (this.dragging == null) {
        return;
      }
      const v = at(e);
      this.dragging = null;
      this.seek.classList.remove("dragging");
      this.pending = { value: v, at: Date.now() };
      this.media.command(this.session.id, "seekto", v);
    });
  }

  wireVolume() {
    const at = (e) => {
      const r = this.vol.getBoundingClientRect();
      return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    };
    const send = (v, force) => {
      const now = Date.now();
      if (force || now - this.volSent > 60) {
        this.volSent = now;
        this.media.command(this.session.id, "volume", v);
      }
    };
    this.vol.addEventListener("pointerdown", (e) => {
      if (!this.session || e.button !== 0) {
        return;
      }
      clearTimeout(this.volTimer);
      this.vol.setPointerCapture(e.pointerId);
      this.vol.classList.add("dragging");
      this.volDrag = at(e);
      send(this.volDrag);
      this.paintVolume();
    });
    this.vol.addEventListener("pointermove", (e) => {
      if (this.volDrag != null) {
        this.volDrag = at(e);
        send(this.volDrag);
        this.paintVolume();
      }
    });
    this.vol.addEventListener("pointerup", (e) => {
      if (this.volDrag == null) {
        return;
      }
      send(at(e), true);
      this.vol.classList.remove("dragging");
      this.volTimer = setTimeout(() => {
        this.volDrag = null;
      }, 600);
    });
  }

  paintVolume() {
    const v = this.volDrag != null ? this.volDrag : this.session && this.session.volume;
    const pct = v == null ? 0 : Math.round(v * 100);
    this.volFill.style.width = `${pct}%`;
    this.volThumb.style.left = `${pct}%`;
  }

  key(e) {
    // Shortcuts like Ctrl+N, and what's typed in a field, aren't the player's.
    if (!this.open || !this.session || e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.("input, textarea")) {
      return;
    }
    const c = (a, v) => this.media.command(this.session.id, a, v);
    const k = e.key;
    if (k === "Escape") {
      this.onClose();
    } else if (k === " " || k === "k") {
      c("toggle");
    } else if (k === "ArrowRight" || k === "l") {
      c("seekby", k === "l" ? 10 : 5);
    } else if (k === "ArrowLeft" || k === "j") {
      c("seekby", k === "j" ? -10 : -5);
    } else if (k === "n" || k === "N") {
      c("next");
    } else if (k === "p" || k === "P") {
      c("prev");
    } else if (k === "m") {
      c("mute");
    } else {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  }

  show() {
    // The last song stays in `session` after its tab has closed.
    if (this.open || !this.state || !focused(this.state)) {
      return;
    }
    this.open = true;
    this.root.hidden = false;
    this.root.classList.add("entering");
    this.doc.defaultView.requestAnimationFrame(() => this.doc.defaultView.requestAnimationFrame(() => this.root.classList.remove("entering")));
    this.doc.defaultView.addEventListener("keydown", this.onKey, true);
    // Focus the sheet itself so keys reach it without drawing a ring on a button.
    this.root.focus();
  }

  hide() {
    if (!this.open) {
      return;
    }
    this.open = false;
    this.root.classList.add("leaving");
    this.doc.defaultView.removeEventListener("keydown", this.onKey, true);
    setTimeout(() => {
      this.root.classList.remove("leaving");
      if (!this.open) {
        this.root.hidden = true;
      }
    }, 260);
  }

  cycleSleep() {
    const left = this.state && this.state.sleepAt ? Math.max(1, Math.round((this.state.sleepAt - Date.now()) / 60000)) : 0;
    const from = this.sleepPick != null ? this.sleepPick : left;
    const cur = SLEEP_STEPS.findIndex((m) => m >= from);
    const next = SLEEP_STEPS[(Math.max(0, cur) + 1) % SLEEP_STEPS.length];
    this.sleepPick = next;
    this.media.command(null, "sleepTimer", next);
  }

  update(state) {
    this.state = state;
    const s = focused(state);
    // Sites briefly drop their session while loading the next track, so only
    // close once it has really gone.
    clearTimeout(this.closeTimer);
    if (!s) {
      if (this.open) {
        this.closeTimer = setTimeout(() => {
          if (!focused(this.state)) {
            this.onClose();
          }
        }, 2000);
      }
      return;
    }
    this.session = s;
    const doc = this.doc;
    const key = `${s.id}|${s.artwork}`;
    if (key !== this.artKey) {
      this.artKey = key;
      const node = artNode(doc, s);
      node.addEventListener("load", () => this.card.classList.toggle("is-wide", node.naturalWidth / Math.max(1, node.naturalHeight) > 1.2));
      this.art.replaceChildren(node);
      this.backdropImg.src = s.artwork || "";
      this.backdropImg.hidden = !s.artwork;
      paletteFrom(doc, s.artwork)
        .then((p) => {
          // The song may have changed while its cover was loading.
          if (this.artKey !== key) {
            return;
          }
          const c = (p && p.colors) || ["rgb(120, 190, 160)", "rgb(110, 150, 210)", "rgb(200, 160, 220)"];
          this.root.style.setProperty("--pa", c[0]);
          this.root.style.setProperty("--pb", c[1]);
        })
        .catch(() => {});
    }
    this.root.classList.toggle("playing", s.playing);
    this.source.textContent = `${s.kind === "app" ? "Playing in" : "Playing on"} ${s.sourceName}`;
    this.titleEl.textContent = s.title;
    this.titleEl.title = s.title;
    this.artistEl.textContent = s.artist;
    this.artistEl.hidden = !s.artist;
    this.albumEl.textContent = s.album;
    this.albumEl.hidden = !s.album;
    this.playBtn.replaceChildren(icon(doc, s.playing ? "pause" : "play", 30));
    this.muteBtn.hidden = s.kind === "app";
    this.muteBtn.replaceChildren(icon(doc, s.muted ? "mute" : "volume", 17));
    const hasVolume = s.kind !== "app" && s.volume != null;
    this.vol.hidden = !hasVolume;
    this.dockNote.textContent = s.kind === "app" ? `Volume is set in ${s.sourceName}` : !hasVolume && s.muted ? "Muted" : "";
    this.paintVolume();
    this.goBtn.hidden = s.kind === "app";
    if (state.sleepAt) {
      const left = Math.max(1, Math.round((state.sleepAt - Date.now()) / 60000));
      this.sleepBtn.replaceChildren(icon(doc, "moon", 15), h(doc, "span", { text: `${left} min` }));
      this.sleepBtn.classList.add("on");
    } else {
      this.sleepBtn.replaceChildren(icon(doc, "moon", 15), h(doc, "span", { text: "Sleep" }));
      this.sleepBtn.classList.remove("on");
      this.sleepPick = null;
    }
    this.others.replaceChildren(
      ...state.sessions
        .filter((o) => o.id !== s.id)
        .map((o) =>
          h(
            doc,
            "button",
            { class: "other", onclick: () => this.media.focus(o.id) },
            artNode(doc, o),
            h(doc, "span", { class: "other-text" }, h(doc, "span", { class: "other-title", dir: "auto", text: o.title }), h(doc, "span", { class: "other-sub", text: o.sourceName })),
          ),
        ),
    );
    this.tick();
  }

  tick() {
    const s = this.session;
    if (!s || !this.open) {
      return;
    }
    const live = !s.duration || !Number.isFinite(s.duration);
    const pos = this.dragging != null ? this.dragging : this.pending && Date.now() - this.pending.at < 1500 ? this.pending.value : livePosition(s);
    const pct = !live && pos != null ? Math.min(100, (pos / s.duration) * 100) : 0;
    this.fillEl.style.width = `${pct}%`;
    this.thumbEl.style.left = `${pct}%`;
    this.seek.classList.toggle("disabled", live);
    this.timeNow.textContent = formatTime(pos);
    this.timeEnd.textContent = live ? (s.playing ? "Live" : "") : formatTime(s.duration);
  }
}
