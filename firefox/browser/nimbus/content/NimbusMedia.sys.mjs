/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Everything that is playing, in any tab of any window, plus other apps that
// publish to Windows' media controls (Spotify desktop and friends). Windows
// subscribe with NimbusMedia.subscribe() and send commands back through it.

import { AppConstants } from "resource://gre/modules/AppConstants.sys.mjs";
import { setInterval, clearInterval, setTimeout, clearTimeout } from "resource://gre/modules/Timer.sys.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  BrowserWindowTracker: "resource:///modules/BrowserWindowTracker.sys.mjs",
  Subprocess: "resource://gre/modules/Subprocess.sys.mjs",
});

const SYSTEM_BASE = 1_000_000;

// Reads position, duration and volume from the playing element in a page.
try {
  ChromeUtils.registerWindowActor("NimbusMedia", {
    parent: { esModuleURI: "chrome://browser/content/nimbus/NimbusMediaParent.sys.mjs" },
    child: { esModuleURI: "chrome://browser/content/nimbus/NimbusMediaChild.sys.mjs" },
    matches: ["http://*/*", "https://*/*", "file:///*"],
    // Replies are only numbers, checked in applyPosition, so web processes may host it.
    safeForUntrustedWebProcess: true,
  });
} catch {
  // Already registered by an earlier load of this module.
}

function actorFor(browser) {
  try {
    const wg = browser.browsingContext && browser.browsingContext.currentWindowGlobal;
    return wg ? wg.getActor("NimbusMedia") : null;
  } catch {
    return null;
  }
}
const SITES = [
  [/(^|\.)music\.youtube\.com$/, "YouTube Music"],
  [/(^|\.)youtube\.com$/, "YouTube"],
  [/(^|\.)spotify\.com$/, "Spotify"],
  [/(^|\.)soundcloud\.com$/, "SoundCloud"],
  [/(^|\.)music\.apple\.com$/, "Apple Music"],
  [/(^|\.)music\.amazon\.[a-z.]+$/, "Amazon Music"],
  [/(^|\.)tidal\.com$/, "TIDAL"],
  [/(^|\.)deezer\.com$/, "Deezer"],
  [/(^|\.)bandcamp\.com$/, "Bandcamp"],
  [/(^|\.)jiosaavn\.com$/, "JioSaavn"],
  [/(^|\.)gaana\.com$/, "Gaana"],
  [/(^|\.)twitch\.tv$/, "Twitch"],
  [/(^|\.)vimeo\.com$/, "Vimeo"],
  [/(^|\.)netflix\.com$/, "Netflix"],
];

function siteName(host) {
  for (const [re, name] of SITES) {
    if (re.test(host)) {
      return name;
    }
  }
  return host.replace(/^www\./, "");
}

// YouTube music videos arrive as "Artist - Song (Official Video)" from a channel
// named after the artist; split that into a proper title and artist.
const NOISE =
  /\s*[([](?:official\s*)?(?:music\s*)?(?:video|audio|lyric(?:s)?(?:\s*video)?|visuali[sz]er)(?:\s*oficial)?[)\]]|\s*[([](?:hd|hq|4k|8k|lyrics?|audio|mv|m\/v|explicit|clean)(?:\s*remaster(?:ed)?)?[)\]]|\s*[([](?:\d{4}\s*)?remaster(?:ed)?(?:\s*\d{4})?[)\]]/gi;

export function tidy(title, artist, source) {
  if (source !== "YouTube" || !title) {
    return { title, artist };
  }
  const channel = (artist || "").replace(/\s*-\s*Topic$/i, "").replace(/VEVO$/i, "").trim();
  const clean = title.replace(NOISE, "").replace(/\s{2,}/g, " ").trim() || title;
  const m = /^(.+?)\s+[-\u2013\u2014]\s+(.+)$/.exec(clean);
  if (m && channel) {
    const lead = m[1].toLowerCase().replace(/\s+/g, "");
    const ch = channel.toLowerCase().replace(/\s+/g, "");
    if (lead.includes(ch) || ch.includes(lead)) {
      return { title: m[2], artist: m[1] };
    }
  }
  return { title: clean, artist: channel };
}

function hostOf(uri) {
  try {
    return uri.host || "";
  } catch {
    return "";
  }
}

function bestArtwork(list) {
  let best = null;
  let bestSize = -1;
  for (const a of list || []) {
    if (!a || !a.src || !/^(https?:|data:image\/)/.test(a.src)) {
      continue;
    }
    let size = 0;
    for (const m of String(a.sizes || "").matchAll(/(\d+)x(\d+)/g)) {
      size = Math.max(size, Number(m[1]) * Number(m[2]));
    }
    if (size > bestSize) {
      best = a.src;
      bestSize = size;
    }
  }
  return best;
}

class Media {
  constructor() {
    this.listeners = new Set();
    this.tabs = new Map(); // browserId -> session
    this.watched = new WeakSet();
    this.focusId = null;
    this.dismissed = new Set();
    this.sleepAt = 0;
    this.sleepTimer = null;
    this.system = new SystemMedia(() => this.onSystem());
    this.scanTimer = null;
    this.notifyPending = false;
    Services.prefs.addObserver("nimbus.media.systemSessions", this);
  }

  // The system media setting can change while Nimbus runs.
  observe() {
    if (this.system.enabled() && this.scanTimer) {
      this.system.start();
    } else {
      this.system.stop();
    }
    this.notify();
  }

  subscribe(fn) {
    this.listeners.add(fn);
    if (!this.scanTimer) {
      this.scanTimer = setInterval(() => this.scan(), 1000);
      this.system.start();
    }
    this.scan();
    fn(this.state());
    return () => {
      this.listeners.delete(fn);
      if (!this.listeners.size) {
        clearInterval(this.scanTimer);
        this.scanTimer = null;
        this.system.stop();
      }
    };
  }

  // Finds controllers in every tab, including ones that appeared since last time.
  scan() {
    const seen = new Set();
    for (const win of lazy.BrowserWindowTracker.orderedWindows) {
      if (!win.gBrowser) {
        continue;
      }
      for (const tab of win.gBrowser.tabs) {
        const browser = tab.linkedBrowser;
        const bc = browser && browser.browsingContext;
        const controller = bc && bc.mediaController;
        if (!controller) {
          continue;
        }
        seen.add(browser.browserId);
        if (!this.watched.has(controller)) {
          this.watch(controller, browser);
        }
        this.refresh(controller, browser, tab, win);
      }
    }
    this.pollPositions();
    for (const id of [...this.tabs.keys()]) {
      if (!seen.has(id)) {
        this.tabs.delete(id);
        if (this.focusId === id) {
          this.focusId = null;
        }
        this.notify();
      }
    }
  }

  watch(controller, browser) {
    this.watched.add(controller);
    const update = () => {
      const win = browser.documentGlobal;
      const tab = win?.gBrowser?.getTabForBrowser(browser);
      if (tab) {
        this.refresh(controller, browser, tab, win);
      }
    };
    for (const ev of ["activated", "deactivated", "metadatachange", "playbackstatechange", "supportedkeyschange", "audiblechange"]) {
      controller.addEventListener(ev, update);
    }
    controller.addEventListener("positionstatechange", (e) => {
      const s = this.tabs.get(browser.browserId);
      if (s) {
        s.position = e.position;
        s.duration = e.duration;
        s.rate = e.playbackRate || 1;
        s.at = Date.now();
        this.notify();
      }
    });
  }

  refresh(controller, browser, tab, win) {
    const id = browser.browserId;
    const prev = this.tabs.get(id);
    if (!controller.isActive) {
      if (prev) {
        this.tabs.delete(id);
        this.notify();
      }
      return;
    }
    let meta = null;
    try {
      meta = controller.getMetadata();
    } catch {
      meta = null;
    }
    const host = hostOf(browser.currentURI);
    const source = siteName(host);
    const names = tidy((meta && meta.title) || tab.label || source, (meta && meta.artist) || "", source);
    const playing = controller.isPlaying;
    const s = {
      id,
      kind: "tab",
      private: win.PrivateBrowsingUtils ? win.PrivateBrowsingUtils.isWindowPrivate(win) : false,
      title: names.title,
      artist: names.artist,
      album: (meta && meta.album) || "",
      artwork: bestArtwork(meta && meta.artwork) || null,
      favicon: tab.getAttribute("image") || null,
      playing,
      muted: controller.isMuted,
      keys: [...controller.supportedKeys],
      volume: prev ? prev.volume : null,
      position: prev ? prev.position : null,
      duration: prev ? prev.duration : null,
      rate: prev ? prev.rate : 1,
      at: prev ? prev.at : Date.now(),
      source: host.replace(/^www\./, ""),
      sourceName: source,
      tabTitle: tab.label,
    };
    if (prev && prev.playing && !playing && s.position != null) {
      s.position += ((Date.now() - s.at) / 1000) * s.rate;
      s.at = Date.now();
    }
    if (prev && !prev.playing && playing) {
      s.at = Date.now();
    }
    const changed = !prev || JSON.stringify({ ...prev, at: 0, position: 0 }) !== JSON.stringify({ ...s, at: 0, position: 0 });
    this.tabs.set(id, s);
    if (playing && (!prev || !prev.playing)) {
      this.focusId = id;
      this.dismissed.delete(id);
    }
    if (changed) {
      this.notify();
    }
  }

  // Pages don't always publish position state, so ask the page itself.
  pollPositions() {
    for (const s of this.tabs.values()) {
      if (!s.playing && s.duration != null && s.id !== this.focusId) {
        continue;
      }
      const found = this.find(s.id);
      const actor = found && actorFor(found.tab.linkedBrowser);
      if (!actor) {
        continue;
      }
      actor
        .sendQuery("Nimbus:Query")
        .then((r) => this.applyPosition(s.id, r))
        .catch(() => {});
    }
  }

  applyPosition(id, reply) {
    const s = this.tabs.get(id);
    if (!s || !reply || typeof reply !== "object") {
      return;
    }
    const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
    const r = {
      position: Math.max(0, num(reply.position) ?? 0),
      duration: num(reply.duration) && reply.duration > 0 ? reply.duration : null,
      rate: Math.min(16, Math.max(0.0625, num(reply.rate) ?? 1)),
      volume: Math.min(1, Math.max(0, num(reply.volume) ?? 1)),
    };
    const now = Date.now();
    const expected = s.position == null ? null : s.position + (s.playing ? ((now - s.at) / 1000) * s.rate : 0);
    const drift = expected == null || Math.abs(expected - r.position) > 1.5;
    const changed = drift || s.duration !== r.duration || Math.abs((s.volume ?? -1) - r.volume) > 0.01;
    s.position = r.position;
    s.duration = r.duration;
    s.rate = r.rate || 1;
    s.volume = r.volume;
    s.at = now;
    if (changed) {
      this.notify();
    }
  }

  onSystem() {
    // Another app takes focus when it starts playing, unless something else in
    // focus is still playing: players like Spotify report a short pause between
    // tracks, and that shouldn't pull the player away from a playing tab.
    const current = this.tabs.get(this.focusId);
    const busy = !!(current && current.playing);
    for (const s of this.system.list()) {
      if (s.playing && !s.wasPlaying && !busy) {
        this.focusId = s.id;
        this.dismissed.delete(s.id);
      }
    }
    this.notify();
  }

  state() {
    const all = [...this.tabs.values(), ...this.system.list()].filter((s) => !this.dismissed.has(s.id) || s.playing);
    all.sort((a, b) => Number(b.playing) - Number(a.playing) || b.at - a.at);
    const focus = all.some((s) => s.id === this.focusId) ? this.focusId : all.length ? all[0].id : null;
    return { sessions: all, focusId: focus, sleepAt: this.sleepAt };
  }

  notify() {
    if (this.notifyPending) {
      return;
    }
    this.notifyPending = true;
    Promise.resolve().then(() => {
      this.notifyPending = false;
      const st = this.state();
      for (const fn of this.listeners) {
        try {
          fn(st);
        } catch (e) {
          console.error(e);
        }
      }
    });
  }

  find(id) {
    for (const win of lazy.BrowserWindowTracker.orderedWindows) {
      for (const tab of win.gBrowser ? win.gBrowser.tabs : []) {
        if (tab.linkedBrowser && tab.linkedBrowser.browserId === id) {
          return { win, tab, controller: tab.linkedBrowser.browsingContext && tab.linkedBrowser.browsingContext.mediaController };
        }
      }
    }
    return null;
  }

  command(id, action, value) {
    if (action === "sleepTimer") {
      this.setSleep(Number(value) || 0);
      return;
    }
    if (id >= SYSTEM_BASE) {
      if (action === "dismiss") {
        this.system.command(id, "pause");
        this.dismissed.add(id);
        if (this.focusId === id) {
          this.focusId = null;
        }
        this.notify();
      } else {
        this.system.command(id, action, value);
      }
      return;
    }
    const found = this.find(id);
    if (!found || !found.controller) {
      return;
    }
    const c = found.controller;
    const s = this.tabs.get(id);
    const now = s && s.position != null ? s.position + (s.playing ? ((Date.now() - s.at) / 1000) * s.rate : 0) : 0;
    switch (action) {
      case "toggle":
        if (c.isPlaying) {
          c.pause("user");
        } else {
          c.play();
        }
        break;
      case "play":
        c.play();
        break;
      case "pause":
        c.pause("user");
        break;
      case "next":
        c.nextTrack();
        break;
      case "prev":
        c.prevTrack();
        break;
      case "seekto":
        c.seekTo(Math.max(0, Number(value) || 0));
        if (s) {
          s.position = Number(value) || 0;
          s.at = Date.now();
        }
        break;
      case "seekby":
        c.seekTo(Math.max(0, now + (Number(value) || 0)));
        break;
      case "mute":
        found.tab.toggleMuteAudio();
        break;
      case "volume": {
        const actor = actorFor(found.tab.linkedBrowser);
        if (actor) {
          actor
            .sendQuery("Nimbus:SetVolume", { volume: Number(value) })
            .then((r) => this.applyPosition(id, r))
            .catch(() => {});
        }
        break;
      }
      case "show":
        found.win.gBrowser.selectedTab = found.tab;
        found.win.focus();
        break;
      case "dismiss":
        c.pause("user");
        this.dismissed.add(id);
        if (this.focusId === id) {
          this.focusId = null;
        }
        break;
      default:
        break;
    }
    this.notify();
  }

  focus(id) {
    this.focusId = id;
    this.notify();
  }

  // Pauses everything when the timer runs out.
  setSleep(minutes) {
    clearTimeout(this.sleepTimer);
    this.sleepAt = minutes > 0 ? Date.now() + minutes * 60_000 : 0;
    if (this.sleepAt) {
      this.sleepTimer = setTimeout(() => {
        this.sleepAt = 0;
        for (const s of this.state().sessions) {
          if (s.playing) {
            this.command(s.id, "pause");
          }
        }
        this.notify();
      }, minutes * 60_000);
    }
    this.notify();
  }
}

// Windows' global media sessions through a PowerShell helper that speaks JSON lines.
class SystemMedia {
  constructor(onChange) {
    this.onChange = onChange;
    this.sessions = [];
    this.ids = new Map();
    this.art = new Map();
    this.proc = null;
    this.starting = false;
    this.buf = "";
    this.stopped = true;
  }

  enabled() {
    return AppConstants.platform === "win" && Services.prefs.getBoolPref("nimbus.media.systemSessions", true);
  }

  async start() {
    if (!this.enabled()) {
      return;
    }
    this.stopped = false;
    if (this.proc || this.starting) {
      return;
    }
    this.starting = true;
    try {
      const script = PathUtils.join(PathUtils.profileDir, "nimbus-smtc.ps1");
      const text = Cu.readUTF8URI(Services.io.newURI("chrome://browser/content/nimbus/smtc.ps1"));
      await IOUtils.writeUTF8(script, text);
      const taskbar = Cc["@mozilla.org/windows-taskbar;1"].getService(Ci.nsIWinTaskbar);
      const skip = [taskbar.defaultGroupId, taskbar.defaultPrivateGroupId].filter(Boolean).join(",");
      const windir = Services.env.get("SystemRoot") || "C:\\Windows";
      const proc = await lazy.Subprocess.call({
        command: PathUtils.join(windir, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
        arguments: ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script, skip],
        stdin: "pipe",
        stderr: "pipe",
      });
      // Turned off again while it was starting.
      if (this.stopped) {
        proc.kill();
        return;
      }
      this.proc = proc;
      this.read(proc);
      proc.wait().then(() => {
        // Another may have been started since.
        if (this.proc === proc) {
          this.proc = null;
          this.sessions = [];
          this.onChange();
        }
      });
    } catch (e) {
      console.error("Nimbus: system media helper failed", e);
      this.proc = null;
    } finally {
      this.starting = false;
    }
  }

  async read(proc) {
    for (;;) {
      let chunk;
      try {
        chunk = await proc.stdout.readString();
      } catch {
        return;
      }
      if (!chunk) {
        return;
      }
      this.buf += chunk;
      let i;
      while ((i = this.buf.indexOf("\n")) >= 0) {
        const line = this.buf.slice(0, i).trim();
        this.buf = this.buf.slice(i + 1);
        if (line) {
          this.handle(line);
        }
      }
    }
  }

  stop() {
    this.stopped = true;
    if (this.proc) {
      this.proc.kill();
      this.proc = null;
    }
    this.sessions = [];
  }

  static nameOf(aumid) {
    const a = aumid.toLowerCase();
    if (a.includes("spotify")) {
      return "Spotify";
    }
    if (a.includes("zunemusic") || a.includes("zunevideo")) {
      return "Media Player";
    }
    for (const [k, v] of [["chrome", "Chrome"], ["msedge", "Edge"], ["vlc", "VLC"], ["kaleido", "Kaleido"]]) {
      if (a.includes(k)) {
        return v;
      }
    }
    // "C:\...\foobar2000.exe" or "com.squirrel.Discord.Discord": the last part reads best.
    const tail = aumid.split("!").pop().split(/[\\/]/).pop().replace(/\.exe$/i, "").split(".").pop();
    return tail ? tail.charAt(0).toUpperCase() + tail.slice(1) : "Another app";
  }

  handle(line) {
    let list;
    try {
      list = JSON.parse(line);
    } catch {
      return;
    }
    if (!Array.isArray(list)) {
      return;
    }
    const now = Date.now();
    const previous = this.sessions;
    const next = [];
    for (const s of list) {
      if (!s || typeof s.id !== "string" || typeof s.title !== "string") {
        continue;
      }
      if (!this.ids.has(s.id)) {
        this.ids.set(s.id, SYSTEM_BASE + this.ids.size);
      }
      const key = `${s.id}|${s.title}|${s.artist}`;
      if (typeof s.art === "string" && s.art.startsWith("data:image/")) {
        this.art.set(key, s.art);
      }
      const old = previous.find((p) => p.aumid === s.id);
      next.push({
        id: this.ids.get(s.id),
        kind: "app",
        aumid: s.id,
        title: s.title,
        artist: s.artist || "",
        album: s.album || "",
        artwork: this.art.get(key) || (old && old.title === s.title ? old.artwork : null),
        favicon: null,
        playing: !!s.playing,
        wasPlaying: old ? old.playing : false,
        muted: false,
        keys: ["play", "pause", ...(s.next ? ["nexttrack"] : []), ...(s.prev ? ["previoustrack"] : []), ...(s.seek ? ["seekto"] : [])],
        position: Number.isFinite(s.position) ? s.position : null,
        duration: s.duration > 0 ? s.duration : null,
        rate: 1,
        at: now,
        source: s.id,
        sourceName: SystemMedia.nameOf(s.id),
        tabTitle: "",
      });
    }
    // A player briefly drops out while it loads the next track; keep it a moment.
    for (const old of previous) {
      if (!next.some((s) => s.aumid === old.aumid) && now - (old.goneAt || now) < 2500) {
        next.push({ ...old, goneAt: old.goneAt || now });
      }
    }
    this.sessions = next;
    this.onChange();
  }

  list() {
    return this.sessions;
  }

  command(id, action, value) {
    const s = this.sessions.find((x) => x.id === id);
    if (!s || !this.proc) {
      return;
    }
    let act = action;
    let v = Number(value) || 0;
    if (act === "seekby") {
      act = "seekto";
      v = Math.max(0, (s.position || 0) + (s.playing ? (Date.now() - s.at) / 1000 : 0) + v);
    }
    if (!["toggle", "play", "pause", "next", "prev", "seekto"].includes(act)) {
      return;
    }
    this.proc.stdin.write(JSON.stringify({ id: s.aumid, action: act, value: v }) + "\n");
    if (act === "toggle" || act === "play" || act === "pause") {
      if (s.position != null && s.playing) {
        s.position += (Date.now() - s.at) / 1000;
      }
      s.playing = act === "toggle" ? !s.playing : act === "play";
      s.at = Date.now();
      this.onChange();
    }
  }
}

export const NimbusMedia = new Media();
