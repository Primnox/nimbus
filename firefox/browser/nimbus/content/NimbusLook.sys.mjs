/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Gives Firefox's own pages, prompts and dialogs the look of the window that
// opened them: one style sheet (look.css) plus the window's tone, accent and
// painted hills (or a glass theme's orbs), set on the page's root element.
//
// The sheet goes into each page on its own, never into every page: pages that
// run in a content process (error pages, Passwords, Add-ons, Protections) get
// it from the NimbusLook actor, which only exists for those about: addresses;
// pages in the main process (prompts, the preferences dialogs, Library, Page
// Info) get it from the observer below. Web pages never match either, so they
// carry no extra sheet, actor or rule.

const SHEET = "chrome://browser/content/nimbus/look.css";

// Pages in the main process that take the look. A prefix of the address.
const CHROME_PAGES = [
  "chrome://global/content/commonDialog.xhtml",
  "chrome://global/content/dialog.xhtml",
  "chrome://global/content/appPicker.xhtml",
  "chrome://global/content/alerts/alert.xhtml",
  "chrome://browser/content/preferences/dialogs/",
  "chrome://browser/content/preferences/fxaPairDevice.xhtml",
  "chrome://browser/content/sanitize.xhtml",
  "chrome://browser/content/sanitize_v2.xhtml",
  "chrome://browser/content/places/",
  "chrome://browser/content/pageinfo/",
  "chrome://browser/content/migration/",
  "chrome://browser/content/downloads/",
  "chrome://mozapps/content/downloads/unknownContentType.xhtml",
  "chrome://mozapps/content/handling/",
  "chrome://mozapps/content/preferences/",
  "chrome://formautofill/content/",
  "chrome://pippki/content/",
  "chrome://global/content/certviewer/",
];

// About pages in a content process, as actor match patterns.
export const CONTENT_PAGES = [
  "about:neterror?*",
  "about:certerror?*",
  "about:blocked?*",
  "about:httpsonlyerror?*",
  "about:logins",
  "about:logins?*",
  "about:loginsimportreport",
  "about:addons",
  "about:addons?*",
  "about:protections",
  "about:protections?*",
];

// What a scene's four washes look like laid over its paper, nearest last.
function flatten(wash, paper) {
  const n = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const w = n(wash.c);
  const p = n(paper);
  const out = w.map((v, i) => Math.round(v * wash.a + p[i] * (1 - wash.a)));
  return "#" + out.map((v) => v.toString(16).padStart(2, "0")).join("");
}

export const NimbusLook = {
  started: false,
  actors: new Set(),
  painted: new Set(),
  looks: new WeakMap(),

  // Two window objects can differ as JavaScript values and still be one window.
  sameWindow(a, b) {
    return !!a && !!b && a.browsingContext.id === b.browsingContext.id;
  },

  start() {
    if (this.started) {
      return;
    }
    this.started = true;
    try {
      ChromeUtils.registerWindowActor("NimbusLook", {
        parent: { esModuleURI: "chrome://browser/content/nimbus/NimbusLookParent.sys.mjs" },
        child: {
          esModuleURI: "chrome://browser/content/nimbus/NimbusLookChild.sys.mjs",
          events: { DOMDocElementInserted: {} },
        },
        matches: CONTENT_PAGES,
        // An error page for a web address loads in a web process, like Firefox's
        // own NetError actor. The parent only ever answers with colours.
        allFrames: true,
        safeForUntrustedWebProcess: true,
      });
    } catch {
      // Already registered.
    }
    Services.obs.addObserver(this, "chrome-document-interactive");
    Services.obs.addObserver(this, "nimbus-scene-changed");
  },

  // The look a browser window gives its stock pages, or the last one given
  // when no window is left to ask.
  of(win) {
    if (!win || !win.gNimbus || !win.gNimbus.sceneId) {
      return this.last || null;
    }
    const root = win.document.documentElement;
    const scene = win.gNimbus.sceneOf(win.gNimbus.sceneId());
    const tone = root.getAttribute("nimbus-tone") === "dark" ? "dark" : "light";
    const accent = root.style.getPropertyValue("--nimbus-accent").trim() || scene.accent;
    const n = parseInt(accent.slice(1), 16);
    const lin = (v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : Math.pow((v / 255 + 0.055) / 1.055, 2.4));
    const lum = 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
    const look = {
      tone,
      accent,
      ink: lum > 0.3 ? "#1d1a24" : "#ffffff",
      paper: scene.paper,
      hills: scene.washes.map((w) => flatten(w, scene.paper)),
      // A glass theme draws its orbs instead of hills, as CSS.
      backdrop: scene.paint === "glass" && win.gNimbus.scenePreview ? win.gNimbus.scenePreview(scene) : "",
    };
    this.last = look;
    try {
      Services.ppmm.sharedData.set("nimbus:look", look);
      Services.ppmm.sharedData.flush();
    } catch {
      // A page then starts from the light look until the window answers.
    }
    return look;
  },

  // The browser window a page belongs to: the one a prompt or dialog sits in,
  // the one that opened a window of its own, or the one in front.
  ownerOf(win) {
    const top = win.browsingContext && win.browsingContext.topChromeWindow;
    for (const candidate of [top, top && top.opener, win.opener]) {
      if (candidate && candidate.gNimbus) {
        return candidate;
      }
    }
    return Services.wm.getMostRecentWindow("navigator:browser");
  },

  // Sets what look.css reads: the tone, the accent and the hills.
  paint(doc, look) {
    const root = doc.documentElement;
    if (!root || !look) {
      return;
    }
    this.set(root, look);
    const first = !this.looks.has(doc);
    this.looks.set(doc, look);
    const win = doc.defaultView;
    if (first && win) {
      // Some dialogs write their root's whole style attribute when they open,
      // which would wipe these; put them back.
      new win.MutationObserver(() => {
        const now = this.looks.get(doc);
        if (now && root.style.getPropertyValue("--nimbus-accent") !== now.accent) {
          this.set(root, now);
        }
      }).observe(root, { attributes: true, attributeFilter: ["style"] });
    }
  },

  set(root, look) {
    root.setAttribute("nimbus-tone", look.tone);
    const style = root.style;
    style.setProperty("--nimbus-accent", look.accent);
    style.setProperty("--nimbus-on-accent", look.ink);
    style.setProperty("--nimbus-scene-paper", look.paper);
    look.hills.forEach((c, i) => style.setProperty(`--nimbus-hill-${i + 1}`, c));
    if (look.backdrop) {
      root.setAttribute("nimbus-paint", "glass");
      style.setProperty("--nimbus-backdrop", look.backdrop);
    } else {
      root.removeAttribute("nimbus-paint");
      style.removeProperty("--nimbus-backdrop");
    }
  },

  observe(subject, topic) {
    if (topic === "chrome-document-interactive") {
      const doc = subject;
      const spec = doc.documentURI || "";
      if (!doc.defaultView || !CHROME_PAGES.some((p) => spec.startsWith(p))) {
        return;
      }
      try {
        const win = doc.defaultView;
        win.windowUtils.loadSheetUsingURIString(SHEET, Ci.nsIDOMWindowUtils.USER_SHEET);
        this.paint(doc, this.of(this.ownerOf(win)));
        this.painted.add(new WeakRef(doc));
      } catch (ex) {
        console.error("Nimbus look:", ex);
      }
    } else if (topic === "nimbus-scene-changed") {
      const look = this.of(subject);
      for (const ref of this.painted) {
        const doc = ref.deref();
        if (!doc || !doc.defaultView || doc.defaultView.closed) {
          this.painted.delete(ref);
        } else if (this.sameWindow(this.ownerOf(doc.defaultView), subject)) {
          this.paint(doc, look);
        }
      }
      for (const actor of this.actors) {
        actor.push(subject, look);
      }
    }
  },
};
