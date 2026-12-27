/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Puts tabs you haven't looked at for a while to sleep, which gives their
// memory back: the tab stays where it is and loads again when you select it.
// Tabs that are doing something for you stay awake (see mayDoze).
//
// While you're in another program, or away from the PC, Nimbus also gives back
// memory it only keeps to be quick: decoded images, caches and leftovers, its
// own and the pages'. Nothing closes or reloads (see tidy).
//
// With a memory limit set, it does both as soon as Nimbus goes over it (see
// keepUnder). On battery, unused tabs go to sleep sooner (see doze).
//
// It also closes tabs you haven't looked at for much longer, when you ask it
// to. Pinned, grouped, split, playing and private tabs stay, and so does any
// tab that would ask before closing (a half-written form, say). Closed tabs
// can be brought back from History, Recently closed tabs.

import { setInterval, setTimeout } from "resource://gre/modules/Timer.sys.mjs";
import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  PrivateBrowsingUtils: "resource://gre/modules/PrivateBrowsingUtils.sys.mjs",
  canSleep: "chrome://browser/content/nimbus/NimbusSites.sys.mjs",
  giveBack: "chrome://browser/content/nimbus/NimbusSites.sys.mjs",
  inUse: "chrome://browser/content/nimbus/NimbusSites.sys.mjs",
  lastUsed: "chrome://browser/content/nimbus/NimbusSites.sys.mjs",
  putToSleep: "chrome://browser/content/nimbus/NimbusSites.sys.mjs",
  totalMemory: "chrome://browser/content/nimbus/NimbusSites.sys.mjs",
  webrtcUI: "resource:///modules/webrtcUI.sys.mjs",
});
XPCOMUtils.defineLazyServiceGetters(lazy, {
  idle: ["@mozilla.org/widget/useridleservice;1", Ci.nsIUserIdleService],
  memory: ["@mozilla.org/memory-reporter-manager;1", Ci.nsIMemoryReporterManager],
});

const HOURS_PREF = "nimbus.tabs.cleanupHours";
const COUNT_PREF = "nimbus.tabs.cleaned";
const SLEEP_PREF = "nimbus.tabs.sleepMinutes";
const TIDY_PREF = "nimbus.memory.tidyWhenAway";
const LIMIT_PREF = "nimbus.memory.limitMB";
const MB = 1024 * 1024;
const MINUTE = 60_000;
// Away is two minutes in another program, or five without touching the PC.
const AWAY = 2 * MINUTE;
const IDLE = 5 * MINUTE;
// Pages that keep working in the background fill up again slowly.
const TIDY_AGAIN = 30 * MINUTE;
// The memory limit. Once over it, Nimbus goes a tenth below, so the next page
// that grows a little doesn't start it all over.
const MARGIN = 0.1;
// What was freed fills up again; more often than this isn't worth the pause.
const FREE_AGAIN = 10 * MINUTE;
// A tab used this recently is one you're going back and forth to. When only
// those and the ones that must stay awake are left, it rests as long.
const RECENT = 5 * MINUTE;
// About what an ordinary page gives back: this far over, one more tab goes at a
// time, up to four.
const PER_TAB = 256 * MB;
const AT_ONCE = 4;

// Whether a tab nobody has looked at for a while can sleep without being
// missed. On top of what canSleep keeps awake (pinned, playing, split and
// picture-in-picture tabs, half-written forms), that leaves out calls and
// screen sharing, pages still loading, and sites allowed to send
// notifications: a sleeping mail or chat tab couldn't tell you anything.
function mayDoze(tab) {
  if (!lazy.canSleep(tab) || tab.undiscardable || tab.hasAttribute("busy")) {
    return false;
  }
  const browser = tab.linkedBrowser;
  try {
    return !(
      lazy.webrtcUI.browserHasStreams(browser) ||
      browser.browsingContext?.currentWindowGlobal?.hasActivePeerConnections() ||
      Services.perms.testPermissionFromPrincipal(browser.contentPrincipal, "desktop-notification") === Services.perms.ALLOW_ACTION
    );
  } catch {
    return false;
  }
}

function* browserWindows() {
  for (const win of Services.wm.getEnumerator("navigator:browser")) {
    if (!win.closed && win.gBrowser) {
      yield win;
    }
  }
}

// Tabs that may go to sleep and haven't been used for that long, the longest
// unused first.
function unused(than, now) {
  return [...browserWindows()]
    .filter((win) => !lazy.PrivateBrowsingUtils.isWindowPrivate(win))
    .flatMap((win) => [...win.gBrowser.tabs])
    .filter((t) => now - lazy.lastUsed(t, now) > than && mayDoze(t))
    .sort((a, b) => lazy.lastUsed(a, now) - lazy.lastUsed(b, now));
}

// Lets go of what Nimbus and its pages only keep to be quick.
const freeEverything = () => new Promise((done) => lazy.memory.minimizeMemoryUsage(done));

const wait = (ms) => new Promise((done) => setTimeout(done, ms));

const limitNow = () => Services.prefs.getIntPref(LIMIT_PREF, 0) * MB;

export const NimbusTabCleanup = {
  started: false,
  awaySince: 0,
  tidiedAt: 0,
  freedAt: 0,
  lowering: false,
  stuck: null,

  start() {
    if (this.started) {
      return;
    }
    this.started = true;
    setTimeout(() => this.sweep(), 120_000);
    setInterval(() => this.sweep(), 600_000);
    setInterval(() => {
      this.doze();
      this.tidy();
      this.keepUnder();
    }, MINUTE);
  },

  // Once a minute: gives memory back if you've been away long enough. Returns
  // whether it did.
  async tidy(now = Date.now(), front = Services.focus.activeWindow, idle = lazy.idle.idleTime) {
    if (front && idle < IDLE) {
      this.awaySince = this.tidiedAt = 0;
      return false;
    }
    this.awaySince ||= front ? now - AWAY : now;
    if (!Services.prefs.getBoolPref(TIDY_PREF, true) || now - this.awaySince < AWAY || (this.tidiedAt && now - this.tidiedAt < TIDY_AGAIN)) {
      return false;
    }
    if (this.anyInUse()) {
      return false;
    }
    this.tidiedAt = this.freedAt = now;
    await freeEverything();
    return true;
  },

  anyInUse: () => [...browserWindows()].some((win) => win.gBrowser.tabs.some(lazy.inUse)),

  // Once a minute, when there's a limit: if Nimbus is over it, it frees what it
  // can without you noticing, then puts the tabs unused for longest to sleep, a
  // few at a time, until it's under. When the tabs left must all stay awake it
  // says so (see cannotGoLower) and rests. Returns how many tabs went to sleep.
  // Without a limit nothing is measured.
  async keepUnder(now = Date.now(), measure = lazy.totalMemory) {
    const limit = limitNow();
    if (limit <= 0 || this.lowering || (this.cannotGoLower() && now < this.stuck.until)) {
      return 0;
    }
    this.lowering = true;
    let slept = 0;
    try {
      this.stuck = null;
      let used = await measure();
      if (used <= limit) {
        return 0;
      }
      const enough = limit * (1 - MARGIN);
      if (now - this.freedAt > FREE_AGAIN) {
        this.freedAt = now;
        // While you're typing, or something is playing, only the pages you
        // aren't using do it: it holds their processes up for a moment.
        if ((Services.focus.activeWindow && lazy.idle.idleTime < 3000) || this.anyInUse()) {
          lazy.giveBack();
        } else {
          await freeEverything();
        }
      }
      // A page that only needed much for a moment is past it by then, too.
      used = await this.settled(enough, measure);
      const tried = new Set();
      while (used > enough && limitNow() === limit) {
        const few = Math.min(AT_ONCE, Math.max(1, Math.floor((used - enough) / PER_TAB)));
        const tabs = unused(RECENT, now)
          .filter((t) => !tried.has(t))
          .slice(0, few);
        if (!tabs.length) {
          if (used > limit) {
            this.stuck = { limit, until: now + RECENT };
          }
          break;
        }
        tabs.forEach((t) => tried.add(t));
        slept += (await Promise.all(tabs.map(lazy.putToSleep))).filter(Boolean).length;
        used = await this.settled(enough, measure);
      }
    } finally {
      this.lowering = false;
    }
    return slept;
  },

  // Processes give memory back over a few seconds. Deciding too early would put
  // tabs to sleep that didn't need to, so this waits until it stops going down.
  async settled(enough, measure) {
    let used = Infinity;
    for (let i = 0; i < 6; i++) {
      await wait(2000);
      const last = used;
      used = await measure();
      if (used <= enough || used > last - 5 * MB) {
        break;
      }
    }
    return used;
  },

  // Whether the last try at the limit that's set now ran out of tabs that may
  // sleep. Settings says so.
  cannotGoLower() {
    return !!this.stuck && this.stuck.limit === limitNow();
  },

  // Puts every tab that has gone unused for the time set to sleep, on battery
  // for a quarter of it. Returns how many.
  async doze(now = Date.now()) {
    const minutes = Services.prefs.getIntPref(SLEEP_PREF, 60);
    if (minutes <= 0) {
      return 0;
    }
    const saving = [...browserWindows()].some((win) => win.gNimbus?.saving());
    const old = unused((saving ? minutes / 4 : minutes) * MINUTE, now);
    return (await Promise.all(old.map(lazy.putToSleep))).filter(Boolean).length;
  },

  // Which tabs in a window are old enough to go.
  stale(win, now = Date.now()) {
    const hours = Services.prefs.getIntPref(HOURS_PREF, 0);
    if (hours <= 0 || !win.gBrowser || lazy.PrivateBrowsingUtils.isWindowPrivate(win)) {
      return [];
    }
    const limit = hours * 3600_000;
    return win.gBrowser.tabs.filter(
      (t) =>
        !t.pinned &&
        !t.selected &&
        !t.closing &&
        !t.group &&
        !t.splitview &&
        !t.soundPlaying &&
        !(t.linkedBrowser && t.linkedBrowser.hasBeforeUnload) &&
        Number.isFinite(t.lastAccessed) &&
        now - t.lastAccessed > limit
    );
  },

  sweep(now = Date.now()) {
    let closed = 0;
    for (const win of Services.wm.getEnumerator("navigator:browser")) {
      if (win.closed) {
        continue;
      }
      const old = this.stale(win, now);
      if (old.length) {
        win.gBrowser.removeTabs(old, { animate: false, suppressWarnAboutClosingWindow: true });
        closed += old.length;
      }
    }
    if (closed) {
      Services.prefs.setIntPref(COUNT_PREF, Services.prefs.getIntPref(COUNT_PREF, 0) + closed);
    }
    return closed;
  },
};
