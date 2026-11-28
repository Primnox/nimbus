/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Runs in the page's process. As a page starts, it holds the page's parsing
// until the lists' scriptlets for the site have run in it, so they act before
// any of the page's own scripts: on YouTube they strip the ads out of the
// player's data and keep the site from noticing. Once the page has loaded, it
// tells the parent which classes and ids the page uses and applies the hiding
// rules it sends back.

const LIMIT = 4000;

// Compiled scriptlets, by their code, for this process. Pages of one site
// get the same code, so they share the compiled copy.
const compiled = new Map();
const COMPILED_MAX = 32;

function state() {
  try {
    return Services.cpmm.sharedData.get("nimbus:adblock") || null;
  } catch {
    return null;
  }
}

function blockingOn(win) {
  const s = state();
  if (!s || !s.enabled) {
    return false;
  }
  let top = "";
  try {
    top = win.top.location.hostname.replace(/^www\./, "");
  } catch {}
  return !s.allow.includes(top);
}

// Compiling outside the page keeps the page's Content Security Policy from
// refusing the code, the way Firefox runs extensions' main-world scripts.
function compile(code) {
  let script = compiled.get(code);
  if (!script) {
    script = ChromeUtils.compileScript(`data:text/javascript;charset=utf-8,${encodeURIComponent(code)}`, {
      filename: "<anonymous code>",
    });
    if (compiled.size >= COMPILED_MAX) {
      compiled.delete(compiled.keys().next().value);
    }
    compiled.set(code, script);
    script.catch(() => compiled.delete(code));
  }
  return script;
}

export class NimbusAdblockChild extends JSWindowActorChild {
  handleEvent(event) {
    if (event.type === "DOMDocElementInserted") {
      this.scriptlets(event.target);
      return;
    }
    if (event.type === "DOMContentLoaded") {
      this.cosmetics();
    }
  }

  scriptlets(doc) {
    const win = this.contentWindow;
    if (!win || doc !== this.document || !/^https?:/.test(doc.URL) || !blockingOn(win)) {
      return;
    }
    const url = doc.URL;
    const run = (async () => {
      const code = await this.sendQuery("Nimbus:Scriptlets", { url });
      if (!code) {
        return;
      }
      const script = await compile(code);
      // The page may have gone while the code was on its way.
      if (this.contentWindow !== win || this.document !== doc) {
        return;
      }
      script.executeInGlobal(win, { reportExceptions: false });
    })().catch((e) => {
      if (e && e.name !== "AbortError") {
        console.error("Nimbus: scriptlets failed", e);
      }
    });
    try {
      doc.blockParsing(run, { blockScriptCreated: false });
    } catch {}
  }

  async cosmetics() {
    const doc = this.document;
    if (!doc || !doc.documentElement || !/^https?:/.test(doc.URL)) {
      return;
    }
    const classes = new Set();
    const ids = new Set();
    const hrefs = new Set();
    let seen = 0;
    for (const el of doc.querySelectorAll("[id], [class], a[href]")) {
      if (++seen > LIMIT) {
        break;
      }
      if (el.id) {
        ids.add(el.id);
      }
      for (const c of el.classList) {
        classes.add(c);
      }
      if (el.localName === "a" && hrefs.size < 600) {
        hrefs.add(el.href);
      }
    }
    let styles = "";
    try {
      styles = await this.sendQuery("Nimbus:Cosmetics", { url: doc.URL, classes: [...classes], ids: [...ids], hrefs: [...hrefs] });
    } catch {
      return;
    }
    if (styles && this.contentWindow) {
      try {
        this.contentWindow.windowUtils.loadSheetUsingURIString(`data:text/css;charset=utf-8,${encodeURIComponent(styles)}`, Ci.nsIDOMWindowUtils.AUTHOR_SHEET);
      } catch {}
    }
  }
}
