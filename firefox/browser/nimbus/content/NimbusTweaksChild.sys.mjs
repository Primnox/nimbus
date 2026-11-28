/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Runs in the page's process. Applies the site's tweaks as a style sheet the
// page can't see or remove (an author sheet, so your styles can override the
// site's own), remembers what was right-clicked, and turns it
// into a selector when asked to hide it.

function siteOf(host) {
  return String(host || "").toLowerCase().replace(/^www\./, "");
}

function tweaksFor(site) {
  try {
    const all = Services.cpmm.sharedData.get("nimbus:tweaks") || {};
    return all[site] || null;
  } catch {
    return null;
  }
}

const STABLE = /^[a-z][a-z-_]*[a-z]$/i;

// A selector for an element: its id if it has a sensible one, otherwise a
// short path of tags with their plainer class names, numbered among siblings
// where needed.
function selectorFor(el) {
  const doc = el.ownerDocument;
  const esc = (s) => doc.defaultView.CSS.escape(s);
  const parts = [];
  let node = el;
  while (node && node.nodeType === 1 && node !== doc.documentElement && parts.length < 6) {
    if (node.id && STABLE.test(node.id) && doc.querySelectorAll(`#${esc(node.id)}`).length === 1) {
      parts.unshift(`#${esc(node.id)}`);
      break;
    }
    let part = node.localName;
    const classes = [...node.classList].filter((c) => STABLE.test(c) && c.length < 30).slice(0, 2);
    if (classes.length) {
      part += classes.map((c) => `.${esc(c)}`).join("");
    }
    const parent = node.parentElement;
    if (parent) {
      const same = [...parent.children].filter((c) => c.localName === node.localName);
      if (same.length > 1) {
        part += `:nth-of-type(${same.indexOf(node) + 1})`;
      }
    }
    parts.unshift(part);
    node = parent;
  }
  return parts.join(" > ");
}

export class NimbusTweaksChild extends JSWindowActorChild {
  handleEvent(e) {
    if (e.type === "DOMDocElementInserted") {
      this.apply();
    } else if (e.type === "contextmenu") {
      this.target = e.composedTarget || e.target;
    }
  }

  site() {
    try {
      return siteOf(this.document.location.hostname);
    } catch {
      return "";
    }
  }

  css(t) {
    if (!t) {
      return "";
    }
    const hide = (t.hide || []).length ? `${t.hide.join(",\n")} { display: none !important; }\n` : "";
    return hide + (t.css || "");
  }

  setSheet(text) {
    const utils = this.contentWindow && this.contentWindow.windowUtils;
    if (!utils) {
      return;
    }
    if (this.sheet) {
      try {
        utils.removeSheetUsingURIString(this.sheet, utils.AUTHOR_SHEET);
      } catch {}
      this.sheet = null;
    }
    if (text.trim()) {
      this.sheet = `data:text/css;charset=utf-8,${encodeURIComponent(text)}`;
      try {
        utils.loadSheetUsingURIString(this.sheet, utils.AUTHOR_SHEET);
      } catch (e) {
        this.sheet = null;
      }
    }
  }

  apply(extra = null) {
    const t = tweaksFor(this.site());
    const merged = { hide: [...((t && t.hide) || []), ...(extra || [])], css: (t && t.css) || "" };
    this.setSheet(this.css(merged));
  }

  receiveMessage(msg) {
    if (msg.name === "Hide") {
      const el = this.target;
      if (!el || !el.isConnected || el === this.document.documentElement || el === this.document.body) {
        return null;
      }
      const selector = selectorFor(el);
      // Hide it now; the saved copy reaches other pages on their next load.
      this.apply([selector]);
      return { site: this.site(), selector, matches: this.document.querySelectorAll(selector).length };
    }
    if (msg.name === "Reapply") {
      this.apply();
      return true;
    }
    return null;
  }
}
