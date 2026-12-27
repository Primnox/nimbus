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
  putToSleep: "chrome://browser/content/nimbus/NimbusSites.sys.mjs",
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
const MINUTE = 60_000;
// Away is two minutes in another program, or five without touching the PC.
const AWAY = 2 * MINUTE;
const IDLE = 5 * MINUTE;
// Pages that keep working in the background fill up again slowly.
const TIDY_AGAIN = 30 * MINUTE;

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

// Whether something is playing or a call is on. A cleanup holds each process
// up for a moment, which could make those stutter.
function inUse(tab) {
  const browser = tab.linkedBrowser;
  if (tab.soundPlaying || tab.pictureinpicture) {
    return true;
  }
  try {
    const bc = tab.linkedPanel && browser.browsingContext;
    return !!bc && !!(bc.mediaController?.isPlaying || lazy.webrtcUI.browserHasStreams(browser) || bc.currentWindowGlobal?.hasActivePeerConnections());
  } catch {
    return false;
  }
}

export const NimbusTabCleanup = {
  started: false,
  awaySince: 0,
  tidiedAt: 0,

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
    for (const win of Services.wm.getEnumerator("navigator:browser")) {
      if (!win.closed && win.gBrowser?.tabs.some(inUse)) {
        return false;
      }
    }
    this.tidiedAt = now;
    await new Promise((done) => lazy.memory.minimizeMemoryUsage(done));
    return true;
  },

  // Puts every tab that has gone unused for the time set to sleep. Returns how
  // many.
  async doze(now = Date.now()) {
    const minutes = Services.prefs.getIntPref(SLEEP_PREF, 60);
    if (minutes <= 0) {
      return 0;
    }
    const old = [];
    for (const win of Services.wm.getEnumerator("navigator:browser")) {
      if (!win.closed && win.gBrowser && !lazy.PrivateBrowsingUtils.isWindowPrivate(win)) {
        old.push(...win.gBrowser.tabs.filter((t) => now - t.lastAccessed > minutes * 60_000 && mayDoze(t)));
      }
    }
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
