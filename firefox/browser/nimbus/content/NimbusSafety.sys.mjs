/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Warns before a page known for scams or viruses opens, with Firefox's own red
// warning page. Firefox checks Google's list, which needs a key a build may not
// have; these lists are free and need none. Nimbus fetches the whole lists
// twice a day and looks sites up on this computer, so no address you visit is
// sent anywhere. Firefox's two Safe Browsing prefs turn it on and off.

import { setInterval, clearInterval, setTimeout, clearTimeout } from "resource://gre/modules/Timer.sys.mjs";

const HOUR = 60 * 60 * 1000;
const MAX_AGE = 12 * HOUR;
const RETRY = [60_000, 5 * 60_000, 15 * 60_000, HOUR];
const FILE = "nimbus-safety.json";
const ONLINE = "network:link-status-changed";
const TOPIC = "nimbus-safety-lists";

const HOME = "https://malware-filter.gitlab.io/malware-filter";
const MIRROR = "https://curbengh.github.io/malware-filter";
const LISTS = {
  phishing: { pref: "browser.safebrowsing.phishing.enabled", error: Cr.NS_ERROR_PHISHING_URI, file: "phishing-filter-domains.txt" },
  malware: { pref: "browser.safebrowsing.malware.enabled", error: Cr.NS_ERROR_MALWARE_URI, file: "urlhaus-filter-domains-online.txt" },
};
// A list with fewer sites than this is a mistake or an error page.
const LEAST = 300;

const CP = Ci.nsIContentPolicy;

// The sites in a list, one to a line. Anything else on a line is dropped, so
// a broken file can't block something by accident.
export function parse(text) {
  const sites = new Set();
  for (const line of text.split("\n")) {
    const host = line.trim().toLowerCase();
    if (/^(?=.{4,253}$)([a-z0-9_]([a-z0-9_-]*[a-z0-9_])?\.)+([a-z][a-z0-9-]*|\d{1,3})$/.test(host)) {
      sites.add(host);
    }
  }
  return sites;
}

// Whether a host is in the list, itself or by a site above it. It stops at the
// registrable domain: a listed "pages.dev" would block everyone's pages.
export function listed(host, sites, eTLD = Services.eTLD) {
  let base = host;
  try {
    base = eTLD.getBaseDomainFromHost(host);
  } catch {
    // An IP address, or a single name: only an exact match counts.
  }
  for (let name = host; name.length >= base.length; name = name.slice(name.indexOf(".") + 1)) {
    if (sites.has(name)) {
      return name;
    }
    if (!name.includes(".") || name === base) {
      break;
    }
  }
  return null;
}

export const NimbusSafety = {
  started: false,
  observing: false,
  sites: {},
  listsAt: 0,
  failures: 0,
  refreshing: null,
  retryTimer: null,
  ageTimer: null,

  on(kind) {
    return Services.prefs.getBoolPref(LISTS[kind].pref, true);
  },

  enabled() {
    return Object.keys(LISTS).some((kind) => this.on(kind));
  },

  init() {
    if (this.started) {
      return;
    }
    this.started = true;
    for (const { pref } of Object.values(LISTS)) {
      Services.prefs.addObserver(pref, this);
    }
    Services.obs.addObserver(this, ONLINE);
    this.update();
  },

  observe(subject, topic, data) {
    if (topic === "http-on-modify-request") {
      this.check(subject);
    } else if (topic === "nsPref:changed") {
      this.update();
    } else if (topic === ONLINE && data === "up" && this.failures && this.enabled()) {
      this.refresh();
    }
  },

  update() {
    if (this.enabled() === this.observing) {
      return;
    }
    if (this.enabled()) {
      Services.obs.addObserver(this, "http-on-modify-request");
      this.observing = true;
      this.ageTimer = setInterval(() => this.refreshIfOld(), HOUR);
      this.load();
      return;
    }
    Services.obs.removeObserver(this, "http-on-modify-request");
    this.observing = false;
    clearInterval(this.ageTimer);
    clearTimeout(this.retryTimer);
    this.sites = {};
    this.listsAt = this.failures = 0;
  },

  path() {
    return PathUtils.join(PathUtils.profileDir, FILE);
  },

  // Starts with the lists saved in the profile, then sees to newer ones.
  async load() {
    try {
      const saved = await IOUtils.readJSON(this.path());
      this.use(Object.fromEntries(Object.keys(LISTS).map((kind) => [kind, parse(saved[kind])])), saved.at);
    } catch {
      // None saved yet.
    }
    await this.refreshIfOld();
  },

  use(sites, at) {
    if (this.enabled()) {
      this.sites = sites;
      this.listsAt = at;
      Services.obs.notifyObservers(null, TOPIC);
    }
  },

  async refreshIfOld() {
    // Lists from the future come from a clock that was wrong then.
    if (this.enabled() && Math.abs(Date.now() - this.listsAt) > MAX_AGE) {
      await this.refresh();
    }
  },

  // Fetches the lists. Without a connection it tries again by itself, sooner
  // at first, and keeps using the ones it has. Returns whether it worked.
  refresh() {
    this.refreshing ??= this.fetchLists().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  },

  async fetchLists() {
    clearTimeout(this.retryTimer);
    try {
      const lists = {};
      for (const [kind, { file }] of Object.entries(LISTS)) {
        lists[kind] = await this.fetchOne(file);
      }
      const at = Date.now();
      this.failures = 0;
      this.use(lists, at);
      await IOUtils.writeJSON(this.path(), { at, ...Object.fromEntries(Object.entries(lists).map(([kind, sites]) => [kind, [...sites].join("\n")])) }, { tmpPath: this.path() + ".tmp" });
      return true;
    } catch {
      if (this.enabled()) {
        this.retryTimer = setTimeout(() => this.refresh(), RETRY[Math.min(this.failures, RETRY.length - 1)]);
        this.failures++;
      }
      return false;
    }
  },

  async fetchOne(file) {
    let last;
    for (const from of [HOME, MIRROR]) {
      try {
        const res = await fetch(`${from}/${file}`, { cache: "no-cache", credentials: "omit" });
        const sites = res.ok ? parse(await res.text()) : new Set();
        if (sites.size >= LEAST) {
          return sites;
        }
        last = new Error(`${from}/${file}: ${res.status}, ${sites.size} sites`);
      } catch (e) {
        last = e;
      }
    }
    throw last;
  },

  // Looks at every page and frame before anything is asked of its site.
  check(subject) {
    const channel = subject.QueryInterface(Ci.nsIHttpChannel);
    const kind = channel.loadInfo?.externalContentPolicyType;
    if (kind !== CP.TYPE_DOCUMENT && kind !== CP.TYPE_SUBDOCUMENT) {
      return;
    }
    for (const [name, { error }] of Object.entries(LISTS)) {
      const site = this.sites[name] && this.on(name) && listed(channel.URI.asciiHost, this.sites[name]);
      if (site && !this.ignored(channel)) {
        channel.cancel(error);
        return;
      }
    }
  },

  // "Ignore the risk" on the warning page loads it again past the check, and
  // Firefox remembers the site until it closes.
  ignored(channel) {
    if (channel.loadFlags & Ci.nsIChannel.LOAD_BYPASS_URL_CLASSIFIER) {
      return true;
    }
    const page = Services.scriptSecurityManager.getChannelURIPrincipal(channel);
    return Services.perms.testPermissionFromPrincipal(page, "safe-browsing") === Services.perms.ALLOW_ACTION;
  },
};
