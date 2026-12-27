/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Sites, their tabs and the memory they use. Each tab's page is weighed in its
// own process (NimbusMemoryChild), and what a process holds besides its pages,
// like the site's code, styles and images, is split evenly between the tabs
// using it, so the tabs add up to what about:processes shows. Tabs of one site
// share a process when dom.ipc.processCount.webIsolated is 1, Nimbus's default.
// Private windows are left out: their sites never show in a normal window.

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  PrivateBrowsingUtils: "resource://gre/modules/PrivateBrowsingUtils.sys.mjs",
  setTimeout: "resource://gre/modules/Timer.sys.mjs",
  webrtcUI: "resource:///modules/webrtcUI.sys.mjs",
});
ChromeUtils.defineLazyGetter(lazy, "idle", () => Cc["@mozilla.org/widget/useridleservice;1"].getService(Ci.nsIUserIdleService));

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

// Whether something is playing or a call is on. A cleanup holds each process
// up for a moment, which could make those stutter.
export function inUse(tab) {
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

// Divides the processes' memory between the tabs and groups the tabs by site.
// A tab gets what its own pages weigh, plus an even share of the rest of each
// process it uses.
//   tabs:  [{ site, title, asleep, sleepable, pid, own }], own a Map from each
//          process the tab has pages in to what they weigh there, in bytes
//   procs: [{ pid, memory }]
export function group(tabs, procs) {
  const processes = new Map(procs.map((p) => [p.pid, { memory: p.memory, own: 0, tabs: 0 }]));
  for (const t of tabs) {
    for (const [pid, bytes] of t.own) {
      const p = processes.get(pid);
      if (p) {
        p.own += bytes;
        p.tabs++;
      }
    }
  }
  const sites = new Map();
  for (const t of tabs) {
    if (!t.site) {
      continue;
    }
    let memory = 0;
    for (const [pid, bytes] of t.own) {
      const p = processes.get(pid);
      if (p) {
        memory += p.own > p.memory ? (bytes / p.own) * p.memory : bytes + (p.memory - p.own) / p.tabs;
      }
    }
    if (!sites.has(t.site)) {
      sites.set(t.site, { site: t.site, tabs: 0, asleep: 0, sleepable: 0, pids: new Set(), memory: 0, list: [] });
    }
    const s = sites.get(t.site);
    s.tabs++;
    s.asleep += t.asleep ? 1 : 0;
    s.sleepable += t.sleepable ? 1 : 0;
    s.memory += memory;
    if (processes.has(t.pid)) {
      s.pids.add(t.pid);
    }
    s.list.push({ tab: t.tab, title: t.title, asleep: t.asleep, sleepable: t.sleepable, memory: Math.round(memory) });
  }
  return [...sites.values()]
    .map(({ pids, ...s }) => ({ ...s, processes: pids.size, memory: Math.round(s.memory), list: s.list.sort((a, b) => b.memory - a.memory) }))
    .sort((a, b) => b.memory - a.memory || b.tabs - a.tabs || a.site.localeCompare(b.site));
}

const MB = 1024 * 1024;

export function sizeText(bytes) {
  return bytes >= 1024 * MB ? `${(bytes / (1024 * MB)).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / MB))} MB`;
}

function* tabsToList() {
  for (const win of Services.wm.getEnumerator("navigator:browser")) {
    if (!win.closed && win.gBrowser && !lazy.PrivateBrowsingUtils.isWindowPrivate(win)) {
      yield* win.gBrowser.tabs;
    }
  }
}

// Weighing walks through everything a page holds, which on a big one takes a
// moment, so a weight is good for half a minute. A page too busy to answer
// counts as nothing of its own and still gets its share of the process.
const weights = new WeakMap();
const FRESH = 30_000;
const PATIENCE = 2000;

async function weigh(page) {
  const known = weights.get(page);
  if (known && Date.now() - known.at < FRESH) {
    return known.bytes;
  }
  let bytes = 0;
  try {
    bytes = (await Promise.race([page.getActor("NimbusMemory").sendQuery("Nimbus:Weigh"), new Promise((r) => lazy.setTimeout(r, PATIENCE, 0))])) || 0;
  } catch {
    // Not a web page, or gone in the meantime.
  }
  weights.set(page, { at: Date.now(), bytes });
  return bytes;
}

async function describe(tab) {
  const browser = tab.linkedBrowser;
  const asleep = !tab.linkedPanel;
  const own = new Map();
  let pid = 0;
  if (!asleep && browser && browser.isRemoteBrowser && browser.browsingContext) {
    pid = browser.browsingContext.currentWindowGlobal?.osPid || 0;
    // The page itself, and each frame that runs in another process than the
    // page around it, like an embedded video.
    const roots = browser.browsingContext
      .getAllBrowsingContextsInSubtree()
      .filter((c) => c.currentWindowGlobal?.osPid > 0 && c.currentWindowGlobal.osPid !== c.parent?.currentWindowGlobal?.osPid)
      .map((c) => c.currentWindowGlobal);
    await Promise.all(
      roots.map(async (page) => {
        const { osPid } = page;
        const bytes = await weigh(page);
        own.set(osPid, (own.get(osPid) || 0) + bytes);
      })
    );
  }
  return { tab, title: tab.label, site: siteOf(browser && browser.currentURI), asleep, sleepable: canSleep(tab), pid, own };
}

const sum = (info) => info.memory + info.children.reduce((n, c) => n + c.memory, 0);

// All the memory Nimbus uses. This only asks the system, without weighing any
// page, so it takes a few milliseconds.
export async function totalMemory() {
  return sum(await ChromeUtils.requestProcInfo());
}

let registered = false;

async function measure(tabs) {
  if (!registered) {
    registered = true;
    ChromeUtils.registerWindowActor("NimbusMemory", {
      child: { esModuleURI: "chrome://browser/content/nimbus/NimbusMemoryChild.sys.mjs" },
      matches: ["http://*/*", "https://*/*"],
      allFrames: true,
      safeForUntrustedWebProcess: true,
    });
  }
  const described = await Promise.all(tabs.map(describe));
  const info = await ChromeUtils.requestProcInfo();
  return { total: sum(info), sites: group(described, info.children.map((c) => ({ pid: c.pid, memory: c.memory }))) };
}

// Left alone, a process that still has other tabs clears out a page that's gone
// ten seconds or more later, and then only bit by bit. This has it done at once.
// Tabs that go to sleep together share one round, and the wait lets their pages
// finish closing first. It holds the process up for a moment, so one with
// something playing or a call, or with the page you're using right now, is left
// to do it in its own time.
const leftBehind = new Set();

const pidsOf = (tab) => (tab.linkedPanel && tab.linkedBrowser?.browsingContext?.getAllBrowsingContextsInSubtree().map((c) => c.currentWindowGlobal?.osPid).filter((pid) => pid > 0)) || [];

const pageProcesses = () => Array.from({ length: Services.ppmm.childCount }, (_, i) => Services.ppmm.getChildAt(i)).filter((p) => !p.isInProcess);

// Without a list, every page process does it, also those nothing left.
export function giveBack(pids = pageProcesses().map((p) => p.osPid)) {
  if (!leftBehind.size) {
    lazy.setTimeout(() => {
      for (const win of Services.wm.getEnumerator("navigator:browser")) {
        const busy = win.gBrowser?.tabs.filter((t) => inUse(t) || (t.selected && win === Services.focus.activeWindow && lazy.idle.idleTime < 3000)) ?? [];
        busy.flatMap(pidsOf).forEach((pid) => leftBehind.delete(pid));
      }
      for (const page of pageProcesses()) {
        if (leftBehind.has(page.osPid)) {
          page.loadProcessScript("chrome://browser/content/nimbus/free-memory.js", false);
        }
      }
      leftBehind.clear();
    }, 800);
  }
  pids.forEach((pid) => leftBehind.add(pid));
}

// When a tab was last used. One that slept and was loaded again without being
// selected, with Reload in its menu, counts as used when that's noticed.
const wentToSleep = new WeakSet();
const woken = new WeakMap();

export function lastUsed(tab, now = Date.now()) {
  if (tab.linkedPanel && wentToSleep.delete(tab)) {
    woken.set(tab, now);
  }
  return Math.max(tab.lastAccessed, woken.get(tab) || 0);
}

// Puts a tab to sleep: the page goes, the tab stays and loads again when
// selected. What's typed and how far the page is scrolled are saved first.
// Returns whether it went.
export async function putToSleep(tab) {
  const { gBrowser } = tab.ownerDocument.defaultView;
  try {
    await gBrowser.prepareDiscardBrowser(tab);
  } catch {}
  // It may have been selected or closed while that ran.
  const pids = pidsOf(tab);
  const slept = canSleep(tab) && gBrowser.discardBrowser(tab);
  if (slept) {
    wentToSleep.add(tab);
  }
  if (slept && pids.length) {
    giveBack(pids);
  }
  return slept;
}

export const NimbusSites = {
  // Every open site in normal windows, most memory first, each with its tabs.
  async snapshot() {
    return (await this.usage()).sites;
  },

  // The same, with all the memory Nimbus uses and how much of it is the tabs'.
  async usage() {
    const { total, sites } = await measure([...tabsToList()]);
    return {
      sites,
      total,
      tabs: sites.reduce((n, s) => n + s.memory, 0),
    };
  },

  // What one tab uses, or null when it isn't a web page. Only the tabs of its
  // site are weighed, the ones it shares a process with.
  async ofTab(tab) {
    const site = siteOf(tab.linkedBrowser?.currentURI);
    if (!site) {
      return null;
    }
    const { sites } = await measure([...new Set([tab, ...tabsToList()])].filter((t) => siteOf(t.linkedBrowser?.currentURI) === site));
    return sites[0]?.list.find((t) => t.tab === tab) || null;
  },

  // Puts the background tabs of a site to sleep, or of every site. Returns how
  // many went.
  async sleep(site = null) {
    const tabs = [...tabsToList()].filter((t) => canSleep(t) && (!site || siteOf(t.linkedBrowser.currentURI) === site));
    return (await Promise.all(tabs.map(putToSleep))).filter(Boolean).length;
  },
};
