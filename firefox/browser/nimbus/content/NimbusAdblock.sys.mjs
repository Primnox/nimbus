/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Ad and tracker blocking with Ghostery's open source engine and the EasyList,
// EasyPrivacy and uBlock Origin lists. Requests from pages are checked in the
// parent process; a small actor hides the boxes ads leave behind and runs the
// lists' scriptlets in pages before their own code. The engine is kept in the
// profile and rebuilt from the lists once a day: sites like YouTube change
// their ads often, and the lists follow within hours.

import { setInterval, clearInterval, setTimeout, clearTimeout } from "resource://gre/modules/Timer.sys.mjs";
import { FiltersEngine, Request } from "chrome://browser/content/nimbus/adblocker.bundle.mjs";

const PREF = "nimbus.adblock";
const ALLOW_PREF = "nimbus.adblock.allow";
const COUNT_PREF = "nimbus.adblock.count";
const CACHE = "nimbus-adblock.bin";
const HOUR = 60 * 60 * 1000;
const MAX_AGE = 24 * HOUR;
// Which set of lists the saved engine was built from. Raise it when
// adblock-worker.mjs changes what goes in, so an older engine is replaced
// right away instead of when it gets old.
const SET_PREF = "nimbus.adblock.set";
const SET = 2;
// Waits before trying again when the lists couldn't be fetched.
const RETRY = [60_000, 5 * 60_000, 15 * 60_000, HOUR];
// Windows says when a connection comes up; no need to wait for the timer then.
const ONLINE = "network:link-status-changed";
const TOPIC = "nimbus-adblock-lists";
const PRIVATE_OVER = "last-pb-context-exited";

const CP = Ci.nsIContentPolicy;
const TYPES = new Map([
  [CP.TYPE_SCRIPT, "script"],
  [CP.TYPE_IMAGE, "image"],
  [CP.TYPE_IMAGESET, "image"],
  [CP.TYPE_STYLESHEET, "stylesheet"],
  [CP.TYPE_OBJECT, "object"],
  [CP.TYPE_SUBDOCUMENT, "sub_frame"],
  [CP.TYPE_XMLHTTPREQUEST, "xmlhttprequest"],
  [CP.TYPE_FETCH, "xmlhttprequest"],
  [CP.TYPE_PING, "ping"],
  [CP.TYPE_BEACON, "ping"],
  [CP.TYPE_MEDIA, "media"],
  [CP.TYPE_FONT, "font"],
  [CP.TYPE_WEBSOCKET, "websocket"],
  [CP.TYPE_CSP_REPORT, "csp_report"],
]);
// What a stand-in from the lists can take the place of. A blocked frame or
// socket is only ever stopped.
const REPLACEABLE = new Set(["script", "image", "stylesheet", "xmlhttprequest", "media"]);

class Adblock {
  constructor() {
    this.engine = null;
    this.observing = false;
    this.loading = null;
    this.refreshing = null;
    // When the lists in use were fetched, and how many tries in a row failed.
    this.listsAt = 0;
    this.failures = 0;
    this.retryTimer = null;
    this.ageTimer = null;
    this.count = Services.prefs.getIntPref(COUNT_PREF, 0);
    this.dirty = false;
    this.flushTimer = null;
    // Sites allowed from a private window. Never saved, and forgotten with the
    // last private window: a saved list would tell where you had been.
    this.forNow = new Set();
  }

  enabled() {
    return Services.prefs.getBoolPref(PREF, true);
  }

  allowed() {
    return new Set([...this.saved(), ...this.forNow]);
  }

  saved() {
    return new Set(
      Services.prefs
        .getStringPref(ALLOW_PREF, "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    );
  }

  isAllowed(host) {
    return !!host && this.allowed().has(host.replace(/^www\./, ""));
  }

  setAllowed(host, allow, priv = false) {
    const h = host.replace(/^www\./, "");
    if (allow && priv) {
      this.forNow.add(h);
      this.share();
      return;
    }
    if (this.forNow.delete(h)) {
      this.share();
    }
    const set = this.saved();
    if (allow) {
      set.add(h);
    } else {
      set.delete(h);
    }
    // The pref's observer tells the pages.
    Services.prefs.setStringPref(ALLOW_PREF, [...set].join(","));
  }

  // Page processes read this at document start, before anything async can run.
  share() {
    Services.ppmm.sharedData.set("nimbus:adblock", { enabled: this.enabled(), allow: [...this.allowed()] });
    Services.ppmm.sharedData.flush();
  }

  init() {
    if (this.started) {
      return;
    }
    this.started = true;
    ChromeUtils.registerWindowActor("NimbusAdblock", {
      parent: { esModuleURI: "chrome://browser/content/nimbus/NimbusAdblockParent.sys.mjs" },
      child: {
        esModuleURI: "chrome://browser/content/nimbus/NimbusAdblockChild.sys.mjs",
        events: { DOMContentLoaded: {}, DOMDocElementInserted: { capture: true } },
      },
      matches: ["http://*/*", "https://*/*"],
      allFrames: true,
      safeForUntrustedWebProcess: true,
    });
    // Hears about every pref under this name, the allow list and the count too.
    Services.prefs.addObserver(PREF, this);
    Services.obs.addObserver(this, ONLINE);
    Services.obs.addObserver(this, PRIVATE_OVER);
    this.update();
  }

  observe(subject, topic, data) {
    if (topic === "http-on-modify-request") {
      this.check(subject);
    } else if (topic === "nsPref:changed") {
      if (data === PREF) {
        this.update();
      } else if (data === ALLOW_PREF) {
        this.share();
      }
    } else if (topic === ONLINE && data === "up" && this.failures && this.enabled()) {
      this.refresh();
    } else if (topic === PRIVATE_OVER) {
      this.forNow.clear();
      this.share();
    }
  }

  // Turns blocking on or off, whichever the pref says.
  update() {
    this.share();
    if (this.enabled()) {
      this.ageTimer ??= setInterval(() => this.refreshIfOld(), HOUR);
      this.load();
      return;
    }
    clearInterval(this.ageTimer);
    clearTimeout(this.retryTimer);
    this.ageTimer = this.retryTimer = null;
    this.failures = 0;
    if (this.observing) {
      Services.obs.removeObserver(this, "http-on-modify-request");
      this.observing = false;
      clearInterval(this.flushTimer);
      this.flush();
    }
    // The engine is about 15 MB; it's read back from the profile when needed.
    this.engine = null;
  }

  path() {
    return PathUtils.join(PathUtils.profileDir, CACHE);
  }

  // Puts an engine to work. One that arrives after blocking was turned off is dropped.
  use(data, listsAt) {
    const engine = FiltersEngine.deserialize(data);
    if (!this.enabled()) {
      return;
    }
    this.engine = engine;
    this.listsAt = listsAt;
    if (!this.observing) {
      Services.obs.addObserver(this, "http-on-modify-request");
      this.observing = true;
      this.flushTimer = setInterval(() => this.flush(), 30_000);
    }
    Services.obs.notifyObservers(null, TOPIC);
  }

  // Starts with the engine saved in the profile, then sees to newer lists. An
  // old engine keeps working while the new one builds.
  load() {
    this.loading ??= (async () => {
      if (!this.engine) {
        try {
          const { lastModified } = await IOUtils.stat(this.path());
          this.use(await IOUtils.read(this.path()), lastModified);
        } catch {
          // None saved yet, or one from another version of the library.
        }
      }
      await this.refreshIfOld();
    })().finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  async refreshIfOld() {
    // Lists from the future come from a clock that was wrong then.
    const old = Math.abs(Date.now() - this.listsAt) > MAX_AGE || Services.prefs.getIntPref(SET_PREF, 0) !== SET;
    if (this.enabled() && (!this.engine || old)) {
      await this.refresh();
    }
  }

  // Fetches the lists and builds a new engine from them. Without a connection
  // it tries again by itself, sooner at first. Returns whether it worked.
  refresh() {
    this.refreshing ??= this.fetchLists().finally(() => {
      this.refreshing = null;
      Services.obs.notifyObservers(null, TOPIC);
    });
    Services.obs.notifyObservers(null, TOPIC);
    return this.refreshing;
  }

  async fetchLists() {
    clearTimeout(this.retryTimer);
    const data = await this.build();
    if (!data) {
      if (this.enabled()) {
        this.retryTimer = setTimeout(() => this.refresh(), RETRY[Math.min(this.failures, RETRY.length - 1)]);
        this.failures++;
      }
      return false;
    }
    this.failures = 0;
    try {
      this.use(data, Date.now());
      await IOUtils.write(this.path(), data, { tmpPath: this.path() + ".tmp" });
      Services.prefs.setIntPref(SET_PREF, SET);
    } catch (e) {
      console.error("Nimbus: saving the ad blocking engine failed", e);
    }
    return true;
  }

  // Lists are fetched and parsed in a worker so the browser never stalls.
  build() {
    return new Promise((resolve) => {
      let worker;
      try {
        worker = new ChromeWorker("chrome://browser/content/nimbus/adblock-worker.mjs", { type: "module" });
      } catch (e) {
        console.error("Nimbus: ad blocking worker failed to start", e);
        resolve(null);
        return;
      }
      worker.onmessage = (e) => {
        worker.terminate();
        if (e.data && e.data.data) {
          resolve(e.data.data);
        } else {
          console.error("Nimbus: building the ad blocking engine failed", e.data && e.data.error);
          resolve(null);
        }
      };
      worker.onerror = (e) => {
        console.error("Nimbus: ad blocking worker error", e.message);
        worker.terminate();
        resolve(null);
      };
      worker.postMessage("build");
    });
  }

  // The site in the address bar of the tab a request comes from. A request
  // from a worker belongs to the page that started it; a service worker has no
  // page, only its own site.
  topHost(loadInfo) {
    try {
      const context = loadInfo.browsingContext || BrowsingContext.get(loadInfo.associatedBrowsingContextID);
      const uri = context ? context.top.currentURI : loadInfo.loadingPrincipal.URI;
      return uri && /^https?$/.test(uri.scheme) ? uri.host : "";
    } catch {
      return "";
    }
  }

  check(subject) {
    const channel = subject.QueryInterface(Ci.nsIHttpChannel);
    const li = channel.loadInfo;
    if (!li || !this.engine) {
      return;
    }
    const kind = li.externalContentPolicyType;
    // Navigations always go through; so does anything Nimbus or Firefox itself
    // asks for, and what doesn't come from a tab or a site's worker.
    if (kind === CP.TYPE_DOCUMENT || (li.triggeringPrincipal && li.triggeringPrincipal.isSystemPrincipal)) {
      return;
    }
    const host = this.topHost(li);
    if (!host && !li.browsingContextID) {
      return;
    }
    if (this.isAllowed(host)) {
      return;
    }
    let source = "";
    try {
      source = (li.loadingPrincipal && li.loadingPrincipal.spec) || "";
    } catch {}
    const type = TYPES.get(kind) || "other";
    const request = Request.fromRawDetails({ url: channel.URI.spec, sourceUrl: source, type });
    const { match, redirect, filter } = this.engine.match(request);
    if (this.debug) {
      this.debug.push({ url: channel.URI.spec, host, source, type: TYPES.get(kind) || `other(${kind})`, match, redirect: !!redirect, filter: filter ? filter.toString() : null });
    }
    if (!match) {
      return;
    }
    if (!redirect || !REPLACEABLE.has(type) || !this.replace(channel, redirect.dataUrl)) {
      channel.cancel(Cr.NS_ERROR_ABORT);
    }
    this.count++;
    this.dirty = true;
  }

  // For the ad scripts sites lean on most, like Google's ad tag, the lists name
  // a harmless stand-in with the same functions, so the page doesn't break or
  // notice. The page gets that, and the ad server never hears of it.
  replace(channel, dataUrl) {
    try {
      channel.redirectTo(Services.io.newURI(dataUrl));
      // Pages may not be sent to data: addresses unless the browser says so.
      channel.loadInfo.allowInsecureRedirectToDataURI = true;
      return true;
    } catch {
      return false;
    }
  }

  flush() {
    if (this.dirty) {
      this.dirty = false;
      Services.prefs.setIntPref(COUNT_PREF, Math.min(this.count, 2_000_000_000));
    }
  }

  // The page's hostname and site, or null when blocking is off for it: off
  // everywhere, or the site the user is on is on the allow list.
  pageFor(url, browsingContext) {
    if (!this.engine || !this.enabled()) {
      return null;
    }
    let hostname;
    try {
      hostname = new URL(url).hostname;
    } catch {
      return null;
    }
    // A top-level page asks while it is still loading, before the browsing
    // context's currentURI moves to it; only frames go by the page above them.
    const isTop = !browsingContext || !browsingContext.parent;
    const top = !isTop && browsingContext.top && browsingContext.top.currentURI;
    if (this.isAllowed(top && /^https?$/.test(top.scheme) ? top.host : hostname)) {
      return null;
    }
    let domain = hostname;
    try {
      domain = Services.eTLD.getBaseDomainFromHost(hostname);
    } catch {}
    return { hostname, domain };
  }

  // What a page needs before any of its own code runs:
  //   code: the lists' scriptlets for the site, small scripts (uBlock Origin's
  //     resources) that strip ads out of the data a site sends and stop it from
  //     noticing they're gone. YouTube is the main reason they exist. Each one
  //     runs on its own, so one that fails or throws leaves the others working.
  //   styles: hiding rules for the site, and the ones that hold on every page.
  start({ url }, browsingContext) {
    const page = this.pageFor(url, browsingContext);
    if (!page) {
      return { code: "", styles: "" };
    }
    const { scripts, styles } = this.engine.getCosmeticsFilters({
      url,
      hostname: page.hostname,
      domain: page.domain,
      getBaseRules: true,
      getInjectionRules: true,
      getExtendedRules: false,
      getRulesFromDOM: false,
      getRulesFromHostname: true,
    });
    return {
      code: (scripts || []).map((s) => `(function () {\ntry {\n${s}\n} catch (e) {}\n})();`).join("\n"),
      styles: styles || "",
    };
  }

  // The hiding rules that depend on the classes, ids and links a page uses.
  cosmetics({ url, classes, ids, hrefs }, browsingContext) {
    const page = this.pageFor(url, browsingContext);
    if (!page) {
      return "";
    }
    const { styles } = this.engine.getCosmeticsFilters({
      url,
      hostname: page.hostname,
      domain: page.domain,
      classes,
      ids,
      hrefs,
      getBaseRules: false,
      getInjectionRules: false,
      getExtendedRules: false,
      getRulesFromDOM: true,
      getRulesFromHostname: false,
    });
    return styles || "";
  }
}

export const NimbusAdblock = new Adblock();
