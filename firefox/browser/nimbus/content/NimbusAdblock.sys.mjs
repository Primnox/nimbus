/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Ad and tracker blocking with Ghostery's open source engine and the EasyList,
// EasyPrivacy and uBlock Origin lists. Requests from pages are checked in the
// parent process; a small actor hides the boxes ads leave behind and runs the
// lists' scriptlets in pages before their own code. The engine is kept in the
// profile and rebuilt from the lists once a week.

import { setInterval, clearInterval } from "resource://gre/modules/Timer.sys.mjs";
import { FiltersEngine, Request } from "chrome://browser/content/nimbus/adblocker.bundle.mjs";

const PREF = "nimbus.adblock";
const ALLOW_PREF = "nimbus.adblock.allow";
const COUNT_PREF = "nimbus.adblock.count";
const CACHE = "nimbus-adblock.bin";
const MAX_AGE = 7 * 24 * 60 * 60 * 1000;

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

class Adblock {
  constructor() {
    this.engine = null;
    this.observing = false;
    this.loading = null;
    this.count = Services.prefs.getIntPref(COUNT_PREF, 0);
    this.dirty = false;
    this.flushTimer = null;
  }

  enabled() {
    return Services.prefs.getBoolPref(PREF, true);
  }

  allowed() {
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

  setAllowed(host, allow) {
    const h = host.replace(/^www\./, "");
    const set = this.allowed();
    if (allow) {
      set.add(h);
    } else {
      set.delete(h);
    }
    Services.prefs.setStringPref(ALLOW_PREF, [...set].join(","));
    this.share();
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
    Services.prefs.addObserver(PREF, this);
    this.update();
  }

  // Pref changes turn blocking on and off.
  observe(subject, topic) {
    if (topic === "nsPref:changed") {
      this.update();
      return;
    }
    if (topic === "http-on-modify-request") {
      this.check(subject);
    }
  }

  update() {
    this.share();
    if (this.enabled()) {
      this.load().then(() => {
        if (this.enabled() && this.engine && !this.observing) {
          Services.obs.addObserver(this, "http-on-modify-request");
          this.observing = true;
          this.flushTimer = setInterval(() => this.flush(), 30_000);
        }
      });
    } else if (this.observing) {
      Services.obs.removeObserver(this, "http-on-modify-request");
      this.observing = false;
      clearInterval(this.flushTimer);
      this.flush();
    }
  }

  path() {
    return PathUtils.join(PathUtils.profileDir, CACHE);
  }

  load() {
    if (this.engine) {
      return Promise.resolve(this.engine);
    }
    if (!this.loading) {
      this.loading = this.loadEngine().finally(() => {
        this.loading = null;
      });
    }
    return this.loading;
  }

  async loadEngine() {
    let stale = true;
    try {
      const info = await IOUtils.stat(this.path());
      stale = Date.now() - info.lastModified > MAX_AGE;
      this.engine = FiltersEngine.deserialize(await IOUtils.read(this.path()));
    } catch {
      this.engine = null;
    }
    if (!this.engine || stale) {
      const fresh = this.build().then(async (data) => {
        if (!data) {
          return;
        }
        try {
          this.engine = FiltersEngine.deserialize(data);
          await IOUtils.write(this.path(), data, { tmpPath: this.path() + ".tmp" });
        } catch (e) {
          console.error("Nimbus: saving the ad blocking engine failed", e);
        }
      });
      // An old engine keeps working while the new one builds.
      if (!this.engine) {
        await fresh;
      }
    }
    return this.engine;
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

  topHost(loadInfo) {
    try {
      const top = loadInfo.browsingContext && loadInfo.browsingContext.top;
      const uri = top && top.currentURI;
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
    // Navigations always go through; so does anything Nimbus or Firefox itself asks for.
    if (kind === CP.TYPE_DOCUMENT || !li.browsingContextID || (li.triggeringPrincipal && li.triggeringPrincipal.isSystemPrincipal)) {
      return;
    }
    const host = this.topHost(li);
    if (this.isAllowed(host)) {
      return;
    }
    let source = "";
    try {
      source = (li.loadingPrincipal && li.loadingPrincipal.spec) || "";
    } catch {}
    const request = Request.fromRawDetails({ url: channel.URI.spec, sourceUrl: source, type: TYPES.get(kind) || "other" });
    const { match, redirect, filter } = this.engine.match(request);
    if (this.debug) {
      this.debug.push({ url: channel.URI.spec, host, source, type: TYPES.get(kind) || `other(${kind})`, match, redirect: !!redirect, filter: filter ? filter.toString() : null });
    }
    if (match && !redirect) {
      channel.cancel(Cr.NS_ERROR_ABORT);
      this.count++;
      this.dirty = true;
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

  // Scriptlets for one page: small scripts from the lists (uBlock Origin's
  // resources) that run in the page before its own code, to strip ads out of
  // the data a site sends and to stop it from noticing they're gone. YouTube
  // is the main reason they exist. Each one runs on its own, so one that
  // fails or throws leaves the others working.
  scriptlets({ url }, browsingContext) {
    const page = this.pageFor(url, browsingContext);
    if (!page) {
      return "";
    }
    const { scripts } = this.engine.getCosmeticsFilters({
      url,
      hostname: page.hostname,
      domain: page.domain,
      getBaseRules: false,
      getInjectionRules: true,
      getExtendedRules: false,
      getRulesFromDOM: false,
      getRulesFromHostname: true,
    });
    if (!scripts || !scripts.length) {
      return "";
    }
    return scripts.map((s) => `(function () {\ntry {\n${s}\n} catch (e) {}\n})();`).join("\n");
  }

  // Element hiding for one page: rules for the site, and generic rules that
  // match the classes and ids the page actually uses.
  cosmetics({ url, classes, ids, hrefs }, browsingContext) {
    const page = this.pageFor(url, browsingContext);
    if (!page) {
      return "";
    }
    const { hostname, domain } = page;
    const { styles } = this.engine.getCosmeticsFilters({
      url,
      hostname,
      domain,
      classes,
      ids,
      hrefs,
      getBaseRules: false,
      getInjectionRules: false,
      getExtendedRules: false,
      getRulesFromDOM: true,
      getRulesFromHostname: true,
    });
    return styles || "";
  }
}

export const NimbusAdblock = new Adblock();
