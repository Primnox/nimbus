/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The notebook panel: slides in at the right edge of the page with two lists,
// Read later and Notes. Opened from its toolbar button or Ctrl+Shift+L; a
// page or link can also be saved from its right-click menu.

import { h, icon } from "chrome://browser/content/nimbus/dom.mjs";

const { NimbusNotebook, notebookButton } = ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusNotebook.sys.mjs");

const WIDGET = "nimbus-notebook-button";

function ago(ms) {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) {
    return "just now";
  }
  if (m < 60) {
    return `${m} min ago`;
  }
  const hrs = Math.round(m / 60);
  if (hrs < 24) {
    return `${hrs} h ago`;
  }
  const days = Math.round(hrs / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}

export class NotebookPanel {
  constructor(win) {
    this.win = win;
    this.doc = win.document;
    this.tab = "later";
  }

  mount(parent) {
    const d = this.doc;
    this.tabs = h(d, "div", { class: "nb-tabs", role: "tablist" });
    this.body = h(d, "div", { class: "nb-body" });
    this.root = h(
      d,
      "aside",
      { id: "nimbus-notebook", class: "nimbus-glass-panel", hidden: true, "aria-label": "Notebook" },
      h(d, "div", { class: "nb-head" }, this.tabs, h(d, "button", { class: "nb-icon", title: "Close (Ctrl+Shift+L)", "aria-label": "Close", onclick: () => this.hide() }, icon(d, "close", 14))),
      this.body
    );
    parent.append(this.root);
    // The second click of a double-click on ✓ would take the next page too.
    this.body.addEventListener("click", (e) => e.detail > 1 && e.target.closest(".nb-icon") && e.stopImmediatePropagation(), true);
    this.unsubscribe = NimbusNotebook.subscribe((_, quiet) => (quiet ? this.sync() : this.draw()));
    this.win.addEventListener("unload", () => this.unsubscribe(), { once: true });
    this.win.addEventListener("resize", () => this.place());
    // The button above the list says whether the page in view is saved.
    this.win.gBrowser.addProgressListener({ onLocationChange: (progress) => progress.isTopLevel && this.tab === "later" && this.draw() });
    notebookButton();
    this.menu();
  }

  get open() {
    return !this.root.hidden;
  }

  toggle(tab = null) {
    if (this.open && (!tab || tab === this.tab)) {
      this.hide();
    } else {
      this.show(tab);
    }
  }

  show(tab = null) {
    if (tab) {
      this.tab = tab;
    }
    this.root.hidden = false;
    this.place();
    this.draw();
    const btn = this.doc.getElementById(WIDGET);
    if (btn) {
      btn.setAttribute("checked", "true");
    }
  }

  hide() {
    this.root.hidden = true;
    const btn = this.doc.getElementById(WIDGET);
    if (btn) {
      btn.removeAttribute("checked");
    }
  }

  // Inside the page's corner, whatever the layout.
  place() {
    if (!this.open) {
      return;
    }
    const box = this.doc.getElementById("tabbrowser-tabbox").getBoundingClientRect();
    this.root.style.top = `${Math.round(box.top + 8)}px`;
    this.root.style.bottom = `${Math.round(this.win.innerHeight - box.bottom + 8)}px`;
    this.root.style.right = `${Math.round(this.win.innerWidth - box.right + 8)}px`;
  }

  draw() {
    if (!this.root || this.root.hidden) {
      return;
    }
    const d = this.doc;
    const tab = (id, label, count) =>
      h(d, "button", { class: "nb-tab", role: "tab", "aria-selected": String(this.tab === id), onclick: () => this.show(id) }, label, count ? h(d, "span", { class: "nb-count", text: String(count) }) : null);
    this.tabs.replaceChildren(tab("later", "Read later", NimbusNotebook.later.length), tab("notes", "Notes", NimbusNotebook.notes.length));
    this.body.replaceChildren(...(this.tab === "later" ? this.laterList() : this.notesList()));
  }

  // A note being typed in another window shows here too, or typing here next
  // would put the older text back.
  sync() {
    for (const area of this.root.querySelectorAll(".nb-note")) {
      const note = NimbusNotebook.notes.find((n) => n.id === area.dataset.id);
      if (note && area.value !== note.text) {
        area.value = note.text;
      }
    }
  }

  // The page in view. Nothing of a private window's goes in the notebook.
  current() {
    if (this.win.PrivateBrowsingUtils.isWindowPrivate(this.win)) {
      return null;
    }
    const b = this.win.gBrowser.selectedBrowser;
    const url = b.currentURI.spec;
    return /^https?:/.test(url) ? { url, title: b.contentTitle || url, icon: this.win.gBrowser.selectedTab.getAttribute("image") || null } : null;
  }

  laterList() {
    const d = this.doc;
    const here = this.current();
    const saved = here && NimbusNotebook.has(here.url);
    const save = h(d, "button", { class: "nb-action", disabled: !here || saved ? true : null, onclick: () => NimbusNotebook.addLater(this.current() || here) }, icon(d, "plus", 14), saved ? "This page is saved" : "Save this page");
    if (!NimbusNotebook.later.length) {
      return [save, h(d, "p", { class: "nb-empty", text: "Pages you save show up here. Right-click a link to save it without opening it." })];
    }
    const items = NimbusNotebook.later.map((x) => {
      let host = "";
      try {
        host = new URL(x.url).host.replace(/^www\./, "");
      } catch {}
      // Firefox wraps some icons in an address only its tabs can load; the one
      // it keeps for the page does here.
      const src = /^moz-remote-image:/.test(x.icon || "") ? `page-icon:${x.url}` : x.icon;
      const img = src && /^(data:|https:|page-icon:|chrome:)/.test(src) ? h(d, "img", { class: "nb-fav", src, alt: "" }) : h(d, "span", { class: "nb-fav nb-letter", text: (host || "?").charAt(0).toUpperCase() });
      return h(
        d,
        "div",
        { class: "nb-item" },
        h(
          d,
          "button",
          { class: "nb-open", title: x.url, onclick: (e) => this.openLater(x, e) },
          img,
          h(d, "span", { class: "nb-text" }, h(d, "span", { class: "nb-title", dir: "auto", text: x.title }), h(d, "span", { class: "nb-meta", text: `${host}, ${ago(x.at)}` }))
        ),
        h(d, "button", { class: "nb-icon", title: "Done, remove it", "aria-label": `Remove ${x.title}`, onclick: () => NimbusNotebook.removeLater(x.url) }, icon(d, "check", 14))
      );
    });
    return [save, h(d, "div", { class: "nb-list" }, ...items)];
  }

  openLater(x, e) {
    const gb = this.win.gBrowser;
    const tab = gb.addAdjacentTab(gb.selectedTab, x.url, { triggeringPrincipal: Services.scriptSecurityManager.createNullPrincipal({}) });
    if (!e || !(e.ctrlKey || e.metaKey || e.button === 1)) {
      gb.selectedTab = tab;
    }
  }

  notesList() {
    const d = this.doc;
    const add = h(d, "button", { class: "nb-action", onclick: () => this.newNote() }, icon(d, "plus", 14), "New note");
    if (!NimbusNotebook.notes.length) {
      return [add, h(d, "p", { class: "nb-empty", text: "Quick notes, saved as you type. A new note starts with the page you're on." })];
    }
    const cards = NimbusNotebook.notes.map((n) => {
      const area = h(d, "textarea", { class: "nb-note", rows: "4", "aria-label": "Note", spellcheck: "true", "data-id": n.id });
      area.value = n.text;
      area.addEventListener("input", () => NimbusNotebook.setNote(n.id, area.value));
      area.addEventListener("keydown", (e) => e.stopPropagation());
      return h(
        d,
        "div",
        { class: "nb-card" },
        area,
        h(d, "div", { class: "nb-card-foot" }, h(d, "span", { class: "nb-meta", text: ago(n.at) }), h(d, "button", { class: "nb-icon", title: "Delete note", "aria-label": "Delete note", onclick: () => NimbusNotebook.removeNote(n.id) }, icon(d, "close", 13)))
      );
    });
    return [add, h(d, "div", { class: "nb-list" }, ...cards)];
  }

  async newNote() {
    const here = this.current();
    const note = await NimbusNotebook.addNote(here ? `${here.title}\n${here.url}\n\n` : "");
    const area = this.root.querySelector(`.nb-note[data-id="${note.id}"]`);
    if (area) {
      area.focus();
      area.setSelectionRange(area.value.length, area.value.length);
    }
  }

  // "Read later" on a page or a link.
  menu() {
    const d = this.doc;
    const menu = d.getElementById("contentAreaContextMenu");
    const item = d.createXULElement("menuitem");
    item.id = "nimbus-context-later";
    item.setAttribute("accesskey", "L");
    const anchor = d.getElementById("context-savepage");
    menu.insertBefore(item, anchor ? anchor.nextSibling : null);
    const target = () => {
      const ctx = this.win.gContextMenu;
      if (!ctx) {
        return null;
      }
      if (ctx.onLink && /^https?:/i.test(ctx.linkURL || "")) {
        return { url: ctx.linkURL, title: ctx.linkTextStr || ctx.linkURL };
      }
      const url = ctx.browser && ctx.browser.currentURI.spec;
      return !ctx.onLink && url && /^https?:/.test(url) ? { url, title: ctx.browser.contentTitle || url, icon: this.win.gBrowser.getTabForBrowser(ctx.browser)?.getAttribute("image") || null } : null;
    };
    menu.addEventListener("popupshowing", (e) => {
      if (e.target !== menu) {
        return;
      }
      const t = target();
      const ctx = this.win.gContextMenu;
      item.hidden = !t || this.win.PrivateBrowsingUtils.isWindowPrivate(this.win) || (ctx && (ctx.isContentSelected || ctx.onTextInput || ctx.onImage));
      item.setAttribute("label", ctx && ctx.onLink ? "Read link later" : "Read later");
    });
    item.addEventListener("command", () => {
      const t = target();
      if (t) {
        NimbusNotebook.addLater(t);
      }
    });
  }
}
