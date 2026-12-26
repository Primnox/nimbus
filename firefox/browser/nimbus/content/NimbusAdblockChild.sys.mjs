/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Runs in the page's process. As a page starts, it holds the page's parsing
// until the lists' scriptlets for the site have run in it, so they act before
// any of the page's own scripts: on YouTube they strip the ads out of the
// player's data and keep the site from noticing. The hiding rules that hold for
// the whole site go in at the same time, so ad boxes never flash up. Then it
// tells the parent which classes, ids and links the page uses, and goes on
// doing so for what the page adds later, and applies the rules it sends back.

// The most names the parent takes in one message.
const LIMIT = 4000;
// How long additions to the page gather before they're looked at.
const PAUSE = 250;
// Past this many waiting elements it's cheaper to look at the page again.
const MAX_WAITING = 1000;
// A page that makes up names without end is only asked about this many.
const MAX_SEEN = 30_000;
const NAMED = "[id], [class], a[href]";

// Compiled scriptlets, by their code, for this process. Pages of one site
// get the same code, so they share the compiled copy. YouTube's is a quarter of
// a megabyte and a process holds one site, so a few are enough.
const compiled = new Map();
const COMPILED_MAX = 6;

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
    const win = this.contentWindow;
    const doc = this.document;
    if (!win || !doc || !/^https?:/.test(doc.URL) || !blockingOn(win)) {
      return;
    }
    if (event.type === "DOMDocElementInserted" && event.target === doc) {
      this.start(win, doc);
    } else if (event.type === "DOMContentLoaded" && event.target === doc) {
      this.follow(win, doc);
    }
  }

  // The page is gone, and what belonged to it can't be reached any more.
  didDestroy() {
    this.observer = null;
    this.waiting = null;
  }

  start(win, doc) {
    const url = doc.URL;
    const run = (async () => {
      const found = await this.sendQuery("Nimbus:Start", { url });
      if (!found) {
        return;
      }
      const script = found.code && (await compile(found.code));
      // The page may have gone while the code was on its way.
      if (this.contentWindow !== win || this.document !== doc) {
        return;
      }
      if (script) {
        script.executeInGlobal(win, { reportExceptions: false });
      }
      this.hide(found.styles);
    })().catch((e) => {
      if (e && e.name !== "AbortError") {
        console.error("Nimbus: scriptlets failed", e);
      }
    });
    try {
      doc.blockParsing(run, { blockScriptCreated: false });
    } catch {}
  }

  // As the browser's own rules, not the page's, so nothing the page says about
  // its boxes wins over them.
  hide(styles) {
    if (!styles || !this.contentWindow) {
      return;
    }
    try {
      this.contentWindow.windowUtils.loadSheetUsingURIString(`data:text/css;charset=utf-8,${encodeURIComponent(styles)}`, Ci.nsIDOMWindowUtils.USER_SHEET);
    } catch {}
  }

  // Looks at the page as it is now, then at what's added or renamed in it.
  follow(win, doc) {
    if (this.observer) {
      return;
    }
    this.seen = { classes: new Set(), ids: new Set(), hrefs: new Set() };
    this.fresh = { classes: [], ids: [], hrefs: [] };
    this.waiting = new Set();
    this.look(doc.querySelectorAll(NAMED));
    this.ask(doc.URL);
    this.observer = new win.MutationObserver((records) => this.gather(win, doc, records));
    this.observer.observe(doc, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "id"] });
  }

  gather(win, doc, records) {
    if (!this.waiting) {
      return;
    }
    for (const r of records) {
      if (this.waiting.size > MAX_WAITING) {
        break;
      }
      if (r.type === "attributes") {
        this.waiting.add(r.target);
      } else {
        for (const node of r.addedNodes) {
          if (node.nodeType === 1) {
            this.waiting.add(node);
          }
        }
      }
    }
    if (this.waiting.size && !this.timer) {
      this.timer = win.setTimeout(() => {
        this.timer = 0;
        this.catchUp(doc);
      }, PAUSE);
    }
  }

  catchUp(doc) {
    if (!this.waiting || this.document !== doc) {
      return;
    }
    const waiting = this.waiting;
    this.waiting = new Set();
    if (waiting.size > MAX_WAITING) {
      this.look(doc.querySelectorAll(NAMED));
    } else {
      for (const el of waiting) {
        this.look([el]);
        this.look(el.querySelectorAll(NAMED));
      }
    }
    this.ask(doc.URL);
  }

  // Notes the names the parent hasn't been asked about yet.
  look(elements) {
    const { classes, ids, hrefs } = this.seen;
    const note = (kind, seen, name) => {
      if (name && seen.size < MAX_SEEN && !seen.has(name)) {
        seen.add(name);
        this.fresh[kind].push(name);
      }
    };
    for (const el of elements) {
      note("ids", ids, el.id);
      for (const c of el.classList) {
        note("classes", classes, c);
      }
      if (el.localName === "a" && hrefs.size < 2000) {
        note("hrefs", hrefs, el.href);
      }
    }
  }

  async ask(url) {
    const { classes, ids, hrefs } = this.fresh;
    while (classes.length || ids.length || hrefs.length) {
      const names = { url, classes: classes.splice(0, LIMIT), ids: ids.splice(0, LIMIT), hrefs: hrefs.splice(0, LIMIT) };
      try {
        this.hide(await this.sendQuery("Nimbus:Cosmetics", names));
      } catch {
        // The page has gone.
        return;
      }
    }
  }
}
