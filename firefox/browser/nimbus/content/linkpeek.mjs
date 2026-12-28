/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Link peek: a page in a floating card over the one you're on, grown out of
// the link you clicked. Alt+click a link, or choose "Peek at link" from its
// menu. Esc or a click outside closes it; it can also become a tab, or sit
// beside this page in a split view.

import { h, icon } from "chrome://browser/content/nimbus/dom.mjs";

try {
  ChromeUtils.registerWindowActor("NimbusPeek", {
    parent: { esModuleURI: "chrome://browser/content/nimbus/NimbusPeekParent.sys.mjs" },
    child: {
      esModuleURI: "chrome://browser/content/nimbus/NimbusPeekChild.sys.mjs",
      events: { click: { capture: true } },
    },
    matches: ["http://*/*", "https://*/*"],
    allFrames: true,
    // It only ever sends a link's address, checked by the parent.
    safeForUntrustedWebProcess: true,
  });
} catch {
  // Already registered by an earlier window.
}

export class LinkPeek {
  constructor(win) {
    this.win = win;
    this.doc = win.document;
    this.private = win.PrivateBrowsingUtils.isWindowPrivate(win);
    this.browser = null;
    this.principal = null;
  }

  mount(parent) {
    const d = this.doc;
    this.title = h(d, "span", { class: "peek-title" });
    this.host = h(d, "span", { class: "peek-host" });
    const btn = (label, name, onclick) => h(d, "button", { class: "peek-btn", title: label, "aria-label": label, onclick }, icon(d, name, 15));
    this.head = h(
      d,
      "div",
      { class: "peek-head" },
      h(d, "span", { class: "peek-where" }, this.title, this.host),
      btn("Open beside this page", "sidebar", () => this.openBeside()),
      btn("Open in a tab", "external", () => this.openInTab()),
      btn("Close (Esc)", "close", () => this.close())
    );
    this.frame = d.createXULElement("vbox");
    this.frame.className = "peek-frame";
    this.frame.setAttribute("flex", "1");
    this.card = h(d, "div", { class: "peek-card" }, this.head, this.frame);
    this.root = h(d, "div", { id: "nimbus-peek", hidden: true, role: "dialog", "aria-label": "Link peek" }, this.card);
    this.root.addEventListener("click", (e) => {
      if (e.target === this.root) {
        this.close();
      }
    });
    parent.append(this.root);
    this.win.addEventListener("keydown", (e) => {
      // Tab search opens over the card, and Esc is for the one on top.
      if (e.key === "Escape" && this.isOpen && !e.target.closest?.("#nimbus-tabsearch")) {
        e.preventDefault();
        this.close();
      }
    }, true);
  }

  get isOpen() {
    return !this.root.hidden;
  }

  // `at` is where the link was, in screen pixels, so the card can grow from it.
  open(url, principal, at = null) {
    if (this.private || !/^https?:\/\//i.test(url)) {
      return;
    }
    this.close();
    this.principal = principal;
    this.url = url;
    const b = this.doc.createXULElement("browser");
    const attrs = {
      type: "content",
      remote: "true",
      maychangeremoteness: "true",
      flex: "1",
      messagemanagergroup: "nimbus-peek",
      context: "contentAreaContextMenu",
      tooltip: "aHTMLTooltip",
      autocompletepopup: "PopupAutoComplete",
    };
    for (const [k, v] of Object.entries(attrs)) {
      b.setAttribute(k, v);
    }
    this.frame.append(b);
    this.browser = b;
    b.fixupAndLoadURIString(url, { triggeringPrincipal: principal });
    if (at && Number.isFinite(at.x)) {
      this.card.style.transformOrigin = `${Math.round(at.x - this.win.mozInnerScreenX)}px ${Math.round(at.y - this.win.mozInnerScreenY)}px`;
    } else {
      this.card.style.removeProperty("transform-origin");
    }
    this.show(url);
    this.root.hidden = false;
    this.root.removeAttribute("closing");
    // Restart the opening motion.
    void this.root.offsetWidth;
    this.root.setAttribute("opening", "true");
    this.timer = this.win.setInterval(() => this.show(), 500);
  }

  // The page's title and site, kept up to date while you browse inside.
  show(fallback = null) {
    const b = this.browser;
    if (!b) {
      return;
    }
    let host = "";
    try {
      host = b.currentURI && b.currentURI.spec !== "about:blank" ? b.currentURI.host.replace(/^www\./, "") : new URL(fallback).host.replace(/^www\./, "");
    } catch {}
    this.host.textContent = host;
    this.title.textContent = b.contentTitle || "";
  }

  // Until the page has answered, the address it was opened with.
  currentUrl() {
    const b = this.browser;
    const spec = b && b.currentURI ? b.currentURI.spec : "";
    return /^https?:/.test(spec) ? spec : this.url;
  }

  openInTab() {
    const url = this.currentUrl();
    const principal = this.principal;
    this.close();
    if (url) {
      const gb = this.win.gBrowser;
      gb.selectedTab = gb.addAdjacentTab(gb.selectedTab, url, { triggeringPrincipal: principal });
    }
  }

  openBeside() {
    const url = this.currentUrl();
    const principal = this.principal;
    this.close();
    const gb = this.win.gBrowser;
    const here = gb.selectedTab;
    if (!url || here.pinned || here.splitview) {
      if (url) {
        gb.selectedTab = gb.addAdjacentTab(here, url, { triggeringPrincipal: principal });
      }
      return;
    }
    const tab = gb.addAdjacentTab(here, url, { triggeringPrincipal: principal });
    gb.addTabSplitView([here, tab], { insertBefore: here, trigger: "menu_add" });
    gb.selectedTab = tab;
  }

  close() {
    this.win.clearInterval(this.timer);
    if (this.browser) {
      this.browser.remove();
      this.browser = null;
    }
    this.principal = null;
    if (this.root) {
      this.root.hidden = true;
      this.root.removeAttribute("opening");
    }
  }

  // "Peek at link" in a link's right-click menu.
  menu() {
    const d = this.doc;
    const menu = d.getElementById("contentAreaContextMenu");
    const item = d.createXULElement("menuitem");
    item.id = "nimbus-context-peek";
    item.setAttribute("label", "Peek at link");
    item.setAttribute("accesskey", "k");
    const after = d.getElementById("context-openlinkintab");
    menu.insertBefore(item, after ? after.nextSibling : menu.firstChild);
    item.addEventListener("command", () => {
      const ctx = this.win.gContextMenu;
      if (ctx && ctx.linkURL) {
        this.open(ctx.linkURL, ctx.principal);
      }
    });
    menu.addEventListener("popupshowing", (e) => {
      if (e.target !== menu) {
        return;
      }
      const ctx = this.win.gContextMenu;
      item.hidden = this.private || !ctx || !ctx.onLink || !/^https?:/i.test(ctx.linkURL || "");
    });
  }
}
