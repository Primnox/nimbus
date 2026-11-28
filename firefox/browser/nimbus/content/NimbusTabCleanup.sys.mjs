/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Closes tabs you haven't looked at for a while, when you ask it to. Pinned,
// grouped, split, playing and private tabs stay, and so does any tab that
// would ask before closing (a half-written form, say). Closed tabs can be
// brought back from History, Recently closed tabs.

import { setInterval, setTimeout } from "resource://gre/modules/Timer.sys.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  PrivateBrowsingUtils: "resource://gre/modules/PrivateBrowsingUtils.sys.mjs",
});

const HOURS_PREF = "nimbus.tabs.cleanupHours";
const COUNT_PREF = "nimbus.tabs.cleaned";

export const NimbusTabCleanup = {
  started: false,

  start() {
    if (this.started) {
      return;
    }
    this.started = true;
    setTimeout(() => this.sweep(), 120_000);
    setInterval(() => this.sweep(), 600_000);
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
