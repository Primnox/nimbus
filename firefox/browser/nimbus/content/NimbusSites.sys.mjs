/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Sites and the memory they use. Groups every open tab by site, finds the
// processes its pages run in and adds up their memory, the figure
// about:processes shows. Tabs of one site share a process when
// dom.ipc.processCount.webIsolated is 1, Nimbus's default, so a site's memory
// is mostly one process however many of its tabs are open. Private windows
// are left out: their sites never show in a normal window.

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  PrivateBrowsingUtils: "resource://gre/modules/PrivateBrowsingUtils.sys.mjs",
});

export const SHARE_PREF = "dom.ipc.processCount.webIsolated";

// The site a page belongs to, as Fission sees it: "chatgpt.com" for
// https://chat.chatgpt.com/c/1. Only web pages count.
export function siteOf(uri, eTLD = Services.eTLD) {
  if (!uri || !/^https?$/.test(uri.scheme)) {
    return null;
  }
  try {
    return eTLD.getBaseDomain(uri);
  } catch {
    // An IP address or a single name like "localhost" is its own site.
    return uri.host || null;
  }
}

// Whether a background tab can be put to sleep without losing anything: the
// same tabs NimbusTabCleanup leaves alone stay awake here, and so do pages
// Firefox can't unload (about: pages and anything not in a web process).
export function canSleep(tab) {
  return !!(
    tab.linkedPanel &&
    tab.linkedBrowser &&
    tab.linkedBrowser.isRemoteBrowser &&
    !tab.selected &&
    !tab.closing &&
    !tab.pinned &&
    !tab.splitview &&
    !tab.soundPlaying &&
    !tab.pictureinpicture &&
    !tab.linkedBrowser.hasBeforeUnload
  );
}

// Groups tabs by site and adds up the memory of the processes they use. A
// process that several sites' tabs use (the shared "web" process, for pages
// whose site couldn't be worked out) is split evenly between them, so no
// memory is counted twice.
//   tabs:  [{ site, asleep, pid, sleepable }]
//   procs: [{ pid, memory }]
export function group(tabs, procs) {
  const memory = new Map(procs.map((p) => [p.pid, p.memory]));
  const sitesOfPid = new Map();
  const sites = new Map();
  for (const t of tabs) {
    if (!t.site) {
      continue;
    }
    let s = sites.get(t.site);
    if (!s) {
      s = { site: t.site, tabs: 0, asleep: 0, sleepable: 0, pids: new Set() };
      sites.set(t.site, s);
    }
    s.tabs++;
    if (t.asleep) {
      s.asleep++;
    } else if (t.pid && memory.has(t.pid)) {
      s.pids.add(t.pid);
      if (!sitesOfPid.has(t.pid)) {
        sitesOfPid.set(t.pid, new Set());
      }
      sitesOfPid.get(t.pid).add(t.site);
    }
    if (t.sleepable) {
      s.sleepable++;
    }
  }
  return [...sites.values()]
    .map((s) => ({
      site: s.site,
      tabs: s.tabs,
      asleep: s.asleep,
      sleepable: s.sleepable,
      processes: s.pids.size,
      memory: Math.round([...s.pids].reduce((n, pid) => n + memory.get(pid) / sitesOfPid.get(pid).size, 0)),
    }))
    .sort((a, b) => b.memory - a.memory || b.tabs - a.tabs || a.site.localeCompare(b.site));
}

function* windows() {
  for (const win of Services.wm.getEnumerator("navigator:browser")) {
    if (!win.closed && win.gBrowser && !lazy.PrivateBrowsingUtils.isWindowPrivate(win)) {
      yield win;
    }
  }
}

function describe(tab) {
  const browser = tab.linkedBrowser;
  const asleep = !tab.linkedPanel;
  let pid = 0;
  if (!asleep && browser && browser.isRemoteBrowser) {
    pid = browser.browsingContext?.currentWindowGlobal?.osPid || 0;
  }
  return { site: siteOf(browser && browser.currentURI), asleep, pid, sleepable: canSleep(tab) };
}

export const NimbusSites = {
  // Every open site in normal windows, most memory first.
  async snapshot() {
    const tabs = [];
    for (const win of windows()) {
      for (const tab of win.gBrowser.tabs) {
        tabs.push(describe(tab));
      }
    }
    const info = await ChromeUtils.requestProcInfo();
    return group(tabs, info.children.map((c) => ({ pid: c.pid, memory: c.memory })));
  },

  // Puts the site's background tabs to sleep. They stay in the tab strip and
  // load again when selected. Returns how many went to sleep.
  sleep(site) {
    let n = 0;
    for (const win of windows()) {
      for (const tab of win.gBrowser.tabs) {
        if (canSleep(tab) && siteOf(tab.linkedBrowser.currentURI) === site && win.gBrowser.discardBrowser(tab)) {
          n++;
        }
      }
    }
    return n;
  },
};
