/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Apps pinned to the sidebar, each opening in a panel beside the page. An app
// keeps running once opened, so messages keep arriving and the unread count
// shows on its icon.

import { h, icon } from "chrome://browser/content/nimbus/dom.mjs";

const { NimbusApps } = ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusApps.sys.mjs");

function hue(text) {
  let n = 0;
  for (const ch of text) {
    n = (n * 31 + ch.charCodeAt(0)) % 360;
  }
  return n;
}

// "(3) WhatsApp", "Telegram (12)", "Inbox (4) - Messenger"
function unreadFrom(title) {
  const m = /\((\d{1,4})\)/.exec(title || "");
  return m ? Number(m[1]) : 0;
}

export class AppDock {
  constructor(win) {
    this.win = win;
    this.doc = win.document;
    const doc = this.doc;
    this.list = [];
    this.browsers = new Map();
    this.unread = new Map();
    this.iconAsked = new Set();
    this.activeId = null;

    this.root = h(doc, "div", { id: "nimbus-apps", role: "toolbar", "aria-label": "Apps" });

    this.panel = doc.createXULElement("vbox");
    this.panel.id = "nimbus-app-panel";
    this.panel.hidden = true;
    this.headIcon = h(doc, "span", { class: "app-head-icon" });
    this.headName = h(doc, "span", { class: "app-head-name" });
    const headButton = (name, label, onclick) => h(doc, "button", { class: "app-head-btn", title: label, "aria-label": label, onclick }, icon(doc, name, 15));
    this.head = h(
      doc,
      "div",
      { class: "app-head" },
      this.headIcon,
      this.headName,
      h(doc, "span", { class: "app-head-space" }),
      headButton("reload", "Reload", () => this.reload(this.activeId)),
      headButton("external", "Open in a tab", () => this.openInTab(this.activeId)),
      headButton("close", "Close panel", () => this.close())
    );
    this.deck = doc.createXULElement("vbox");
    this.deck.id = "nimbus-app-deck";
    this.deck.setAttribute("flex", "1");
    this.grip = h(doc, "div", { class: "app-grip", title: "Drag to resize" });
    this.panel.append(this.head, this.deck, this.grip);
    this.grip.addEventListener("mousedown", (e) => this.startResize(e));

    this.menu = this.buildMenu();
    this.adder = this.buildAdder();

    this.unsubscribe = NimbusApps.subscribe((list) => this.render(list));
    this.timer = win.setInterval(() => this.poll(), 3000);
  }

  mount(container, panelBefore) {
    panelBefore.parentNode.insertBefore(this.panel, panelBefore);
    container.append(this.root);
    this.panel.style.width = `${NimbusApps.width}px`;
  }

  uninit() {
    this.unsubscribe();
    this.win.clearInterval(this.timer);
  }

  render(list) {
    const doc = this.doc;
    this.list = list.slice();
    for (const [id, b] of this.browsers) {
      if (!this.list.some((a) => a.id === id)) {
        b.remove();
        this.browsers.delete(id);
        this.unread.delete(id);
        this.iconAsked.delete(id);
        if (this.activeId === id) {
          this.close();
        }
      }
    }
    const buttons = this.list.map((app) => {
      const count = this.unread.get(app.id) || 0;
      const open = this.activeId === app.id && !this.panel.hidden;
      const b = h(
        doc,
        "button",
        {
          class: `app${open ? " open" : ""}${this.browsers.has(app.id) ? " running" : ""}`,
          title: count ? `${app.name}, ${count} unread` : app.name,
          "aria-label": app.name,
          "aria-pressed": open ? "true" : "false",
          "data-app": app.id,
          onclick: () => this.toggle(app.id),
          oncontextmenu: (e) => {
            e.preventDefault();
            this.menuFor = app.id;
            this.menu.openPopupAtScreen(e.screenX, e.screenY, true);
          },
        },
        this.iconFor(app),
        count ? h(doc, "span", { class: "app-badge", text: count > 99 ? "99+" : String(count) }) : null
      );
      return b;
    });
    const add = h(
      doc,
      "button",
      { class: "app app-add", title: "Add an app", "aria-label": "Add an app", onclick: (e) => this.openAdder(e.currentTarget) },
      icon(doc, "plus", 16)
    );
    this.root.replaceChildren(...buttons, add);
    if (this.activeId) {
      this.updateHead();
    }
  }

  iconFor(app, size = 20) {
    const doc = this.doc;
    if (app.icon) {
      return h(doc, "img", { class: "app-icon", src: app.icon, alt: "", width: size, height: size });
    }
    const letter = h(doc, "span", { class: "app-icon app-letter", text: app.name.charAt(0).toUpperCase() });
    letter.style.setProperty("--app-hue", hue(app.url));
    return letter;
  }

  find(id) {
    return this.list.find((a) => a.id === id);
  }

  toggle(id) {
    if (this.activeId === id && !this.panel.hidden) {
      this.close();
    } else {
      this.open(id);
    }
  }

  open(id) {
    const app = this.find(id);
    if (!app) {
      return;
    }
    let b = this.browsers.get(id);
    if (!b) {
      b = this.createBrowser(app);
    }
    for (const [key, other] of this.browsers) {
      other.hidden = key !== id;
    }
    this.activeId = id;
    // The saved width isn't read yet when the first window mounts the panel.
    this.panel.style.width = `${NimbusApps.width}px`;
    this.panel.hidden = false;
    this.doc.documentElement.setAttribute("nimbus-app-open", "true");
    this.updateHead();
    this.render(this.list);
  }

  close() {
    this.panel.hidden = true;
    this.activeId = null;
    this.doc.documentElement.removeAttribute("nimbus-app-open");
    this.render(this.list);
  }

  updateHead() {
    const app = this.find(this.activeId);
    if (!app) {
      return;
    }
    this.headIcon.replaceChildren(this.iconFor(app, 16));
    this.headName.textContent = app.name;
  }

  createBrowser(app) {
    const b = this.doc.createXULElement("browser");
    const attrs = {
      type: "content",
      remote: "true",
      maychangeremoteness: "true",
      flex: "1",
      disableglobalhistory: "true",
      messagemanagergroup: "nimbus-apps",
      context: "contentAreaContextMenu",
      tooltip: "aHTMLTooltip",
      autocompletepopup: "PopupAutoComplete",
      "nimbus-app": app.id,
    };
    for (const [k, v] of Object.entries(attrs)) {
      b.setAttribute(k, v);
    }
    this.deck.append(b);
    b.fixupAndLoadURIString(app.url, { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });
    this.browsers.set(app.id, b);
    return b;
  }

  // Unread counts from page titles, and a better icon once a page has loaded.
  poll() {
    let dirty = false;
    for (const [id, b] of this.browsers) {
      const count = unreadFrom(b.contentTitle);
      if ((this.unread.get(id) || 0) !== count) {
        this.unread.set(id, count);
        dirty = true;
      }
      const app = this.find(id);
      if (app && !this.iconAsked.has(id) && b.currentURI && /^https?:/.test(b.currentURI.spec)) {
        this.iconAsked.add(id);
        this.askIcon(app, b);
      }
    }
    if (dirty) {
      this.render(this.list);
    }
  }

  async askIcon(app, b) {
    try {
      const actor = b.browsingContext.currentWindowGlobal.getActor("NimbusMedia");
      const href = await actor.sendQuery("Nimbus:Icon");
      if (!href || !/^https:/.test(href)) {
        return;
      }
      const res = await this.win.fetch(href, { credentials: "omit" });
      const blob = await res.blob();
      if (!res.ok || !blob.type.startsWith("image/") || blob.size > 200_000) {
        return;
      }
      const data = await new Promise((resolve, reject) => {
        const reader = new this.win.FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      NimbusApps.setIcon(app.id, data);
    } catch {}
  }

  reload(id) {
    const b = this.browsers.get(id);
    if (b) {
      b.reload();
    }
  }

  openInTab(id) {
    const app = this.find(id);
    if (app) {
      const b = this.browsers.get(id);
      const url = b && b.currentURI && /^https?:/.test(b.currentURI.spec) ? b.currentURI.spec : app.url;
      this.win.openTrustedLinkIn(url, "tab");
    }
  }

  unload(id) {
    const b = this.browsers.get(id);
    if (b) {
      b.remove();
      this.browsers.delete(id);
      this.unread.delete(id);
      this.iconAsked.delete(id);
    }
    if (this.activeId === id) {
      this.close();
    } else {
      this.render(this.list);
    }
  }

  buildMenu() {
    const doc = this.doc;
    const menu = doc.createXULElement("menupopup");
    menu.id = "nimbus-app-menu";
    const item = (label, fn) => {
      const mi = doc.createXULElement("menuitem");
      mi.setAttribute("label", label);
      mi.addEventListener("command", () => fn(this.menuFor));
      return mi;
    };
    const running = item("Close app", (id) => this.unload(id));
    menu.append(
      item("Open", (id) => this.open(id)),
      item("Reload", (id) => this.reload(id)),
      item("Open in a tab", (id) => this.openInTab(id)),
      running,
      doc.createXULElement("menuseparator"),
      item("Move up", (id) => NimbusApps.move(id, this.list.findIndex((a) => a.id === id) - 1)),
      item("Move down", (id) => NimbusApps.move(id, this.list.findIndex((a) => a.id === id) + 1)),
      item("Remove from sidebar", (id) => {
        this.unload(id);
        NimbusApps.remove(id);
      })
    );
    menu.addEventListener("popupshowing", () => running.toggleAttribute("disabled", !this.browsers.has(this.menuFor)));
    doc.getElementById("mainPopupSet").append(menu);
    return menu;
  }

  buildAdder() {
    const doc = this.doc;
    const panel = doc.createXULElement("panel");
    panel.id = "nimbus-app-adder";
    panel.setAttribute("type", "arrow");
    panel.setAttribute("noautofocus", "true");
    const input = h(doc, "input", { type: "url", class: "adder-input", placeholder: "Site address, like web.whatsapp.com", "aria-label": "Site address" });
    const note = h(doc, "p", { class: "adder-note", text: "It opens in a panel beside the page and stays signed in." });
    const form = h(
      doc,
      "form",
      { class: "adder" },
      h(doc, "div", { class: "adder-title", text: "Add an app" }),
      input,
      note,
      h(
        doc,
        "div",
        { class: "adder-actions" },
        h(doc, "button", { type: "button", class: "adder-btn", text: "Cancel", onclick: () => panel.hidePopup() }),
        h(doc, "button", { type: "submit", class: "adder-btn primary", text: "Add" })
      )
    );
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const app = await NimbusApps.add(input.value);
      if (!app) {
        note.textContent = "That doesn't look like a web address.";
        input.select();
        return;
      }
      panel.hidePopup();
      this.open(app.id);
    });
    panel.addEventListener("popupshown", () => {
      input.value = "";
      note.textContent = "It opens in a panel beside the page and stays signed in.";
      input.focus();
    });
    panel.append(form);
    doc.getElementById("mainPopupSet").append(panel);
    return panel;
  }

  openAdder(anchor) {
    this.adder.openPopup(anchor, "after_start", 0, 6);
  }

  startResize(e) {
    e.preventDefault();
    const startX = e.screenX;
    const startW = this.panel.getBoundingClientRect().width;
    this.doc.documentElement.setAttribute("nimbus-resizing", "true");
    const move = (ev) => {
      const w = Math.min(900, Math.max(320, startW + ev.screenX - startX));
      this.panel.style.width = `${w}px`;
    };
    const up = () => {
      this.win.removeEventListener("mousemove", move, true);
      this.win.removeEventListener("mouseup", up, true);
      this.doc.documentElement.removeAttribute("nimbus-resizing");
      NimbusApps.setWidth(this.panel.getBoundingClientRect().width);
    };
    this.win.addEventListener("mousemove", move, true);
    this.win.addEventListener("mouseup", up, true);
  }

  browsersForMedia() {
    return [...this.browsers.values()];
  }
}
