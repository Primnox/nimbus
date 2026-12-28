/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Workspaces: separate sets of tabs in one window, like Home, Study and Work.
// Each tab remembers its workspace (saved with the session), switching shows
// that workspace's tabs and hides the rest, and pinned tabs stay in all of
// them. A workspace can have its own painting, so the window changes with it.

import { SCENES } from "chrome://browser/content/nimbus/scenes.mjs";
import { h } from "chrome://browser/content/nimbus/dom.mjs";

const { SessionStore } = ChromeUtils.importESModule("moz-src:///browser/components/sessionstore/SessionStore.sys.mjs");
const { PrivateBrowsingUtils } = ChromeUtils.importESModule("resource://gre/modules/PrivateBrowsingUtils.sys.mjs");

const PREF = "nimbus.workspaces";
const KEY = "nimbusWorkspace";
const XUL = "http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul";
// Chip colors for workspaces without a painting of their own.
const COLORS = ["#5b7a52", "#3c7085", "#a2566c", "#6f5a9c", "#a0623f", "#2f7a76", "#8a5a7a", "#b07d2a", "#56798a"];

export function readWorkspaces() {
  let list = null;
  try {
    list = JSON.parse(Services.prefs.getStringPref(PREF, ""));
  } catch {}
  list = Array.isArray(list) ? list.filter((w) => w && typeof w.id === "string" && typeof w.name === "string") : [];
  return list.length ? list : [{ id: "home", name: "Home", scene: null }];
}

export function saveWorkspaces(list) {
  Services.prefs.setStringPref(PREF, JSON.stringify(list.map(({ id, name, scene }) => ({ id, name, scene: scene || null }))));
}

export function colorOf(list, ws) {
  const scene = ws.scene && SCENES[ws.scene];
  return scene ? scene.accent : COLORS[Math.max(0, list.indexOf(ws)) % COLORS.length];
}

export class Workspaces {
  constructor(win, { onChange }) {
    this.win = win;
    this.doc = win.document;
    this.gBrowser = win.gBrowser;
    this.onChange = onChange;
    this.private = PrivateBrowsingUtils.isWindowPrivate(win);
    this.list = readWorkspaces();
    this.currentId = this.list[0].id;
    // The last tab you had open in each workspace.
    this.lastTab = new Map();
    this.root = h(this.doc, "div", { id: "nimbus-workspaces", role: "tablist", "aria-label": "Workspaces" });
    this.root.hidden = this.private;
  }

  async init() {
    if (this.private) {
      return;
    }
    this.menus();
    const tabs = this.gBrowser.tabContainer;
    tabs.addEventListener("TabOpen", (e) => {
      // Restored tabs get their saved workspace back right after this.
      if (!SessionStore.getCustomTabValue(e.target, KEY)) {
        SessionStore.setCustomTabValue(e.target, KEY, this.currentId);
      }
    });
    tabs.addEventListener("SSTabRestoring", (e) => {
      if (this.ready && !e.target.pinned && this.of(e.target) !== this.currentId && !e.target.selected) {
        this.gBrowser.hideTab(e.target, "nimbus-workspaces");
      }
    });
    // A pinned tab is in every workspace; unpinned, it stays in the one in view.
    tabs.addEventListener("TabUnpinned", (e) => this.join(e.target));
    // Choosing a tab from another workspace (from the address bar's "switch
    // to tab", say) goes to that workspace.
    tabs.addEventListener("TabSelect", (e) => {
      const tab = e.target;
      if (this.ready && !this.switching && !tab.pinned && this.of(tab) !== this.currentId) {
        this.switchTo(this.of(tab), tab);
      } else if (!tab.pinned) {
        this.lastTab.set(this.currentId, tab);
      }
    });
    // Firefox closes the window with its last visible tab, even while other
    // workspaces still hold tabs. Closing a workspace's last tab leaves a new
    // tab in it instead, decided before Firefox looks.
    const gb = this.gBrowser;
    const removeTab = gb.removeTab.bind(gb);
    gb.removeTab = (tab, options) => {
      this.keepOpen([tab]);
      return removeTab(tab, options);
    };
    const removeTabs = gb.removeTabs.bind(gb);
    gb.removeTabs = (list, options) => {
      this.keepOpen(list);
      return removeTabs(list, options);
    };
    // Dragging a tab out ends in the other window's gBrowser, before Nimbus has
    // started there, so this goes on what every window's gBrowser shares, once.
    const shared = Object.getPrototypeOf(gb);
    if (!shared.nimbusKeepsOpen) {
      shared.nimbusKeepsOpen = true;
      const swap = shared.swapBrowsersAndCloseOther;
      shared.swapBrowsersAndCloseOther = function (ours, other) {
        other.ownerDocument.defaultView.gNimbus?.workspaces?.keepOpen([other]);
        const swapped = swap.call(this, ours, other);
        ours.ownerDocument.defaultView.gNimbus?.workspaces?.join(ours);
        return swapped;
      };
    }
    Services.prefs.addObserver(PREF, this);
    this.win.addEventListener("unload", () => Services.prefs.removeObserver(PREF, this), { once: true });

    await SessionStore.promiseAllWindowsRestored;
    const saved = SessionStore.getCustomWindowValue(this.win, KEY);
    // A tab dragged out into a window of its own is still in its workspace.
    this.currentId = this.list.some((w) => w.id === saved) ? saved : this.of(this.gBrowser.selectedTab);
    for (const tab of this.gBrowser.tabs) {
      if (!SessionStore.getCustomTabValue(tab, KEY)) {
        SessionStore.setCustomTabValue(tab, KEY, this.currentId);
      }
    }
    this.ready = true;
    this.switchTo(this.currentId);
  }

  // A tab from another window comes with its workspace's name on it, but joins
  // the one in view here, and so does a tab that was just unpinned.
  join(tab) {
    if (this.ready) {
      SessionStore.setCustomTabValue(tab, KEY, this.currentId);
    }
  }

  // Opens a new tab when the ones going are the last in view and other
  // workspaces still have some.
  keepOpen(closing) {
    if (!this.ready) {
      return;
    }
    const gb = this.gBrowser;
    const going = new Set(closing);
    const stays = gb.tabs.some((t) => !going.has(t) && !t.hidden && !t.closing);
    if (!stays && gb.tabs.some((t) => t.hidden && !going.has(t))) {
      gb.addTrustedTab(this.win.BROWSER_NEW_TAB_URL);
    }
  }

  observe() {
    const before = this.current();
    this.list = readWorkspaces();
    if (!this.list.some((w) => w.id === this.currentId)) {
      this.switchTo(this.list[0].id);
      return;
    }
    // The tabs of a workspace that was deleted may be in this one now.
    for (const tab of this.tabsOf(this.currentId)) {
      this.gBrowser.showTab(tab);
    }
    this.draw();
    const after = this.current();
    if ((before && before.scene) !== (after && after.scene)) {
      this.onChange();
    }
  }

  current() {
    return this.list.find((w) => w.id === this.currentId) || this.list[0];
  }

  // A tab's workspace; one that no longer exists counts as the first.
  of(tab) {
    const id = SessionStore.getCustomTabValue(tab, KEY);
    return this.list.some((w) => w.id === id) ? id : this.list[0].id;
  }

  tabsOf(id) {
    return this.gBrowser.tabs.filter((t) => !t.pinned && this.of(t) === id);
  }

  switchTo(id, select = null) {
    if (!this.list.some((w) => w.id === id)) {
      return;
    }
    const changed = id !== this.currentId;
    const sceneBefore = this.current() && this.current().scene;
    this.switching = true;
    try {
      this.currentId = id;
      SessionStore.setCustomWindowValue(this.win, KEY, id);
      // Every workspace keeps at least one tab of its own.
      let mine = this.tabsOf(id);
      if (!mine.length) {
        mine = [this.gBrowser.addTrustedTab(this.win.BROWSER_NEW_TAB_URL)];
      }
      for (const tab of mine) {
        this.gBrowser.showTab(tab);
      }
      const remembered = this.lastTab.get(id);
      const target = select || (remembered && !remembered.closing && mine.includes(remembered) ? remembered : mine[mine.length - 1]);
      if (this.gBrowser.selectedTab !== target) {
        this.gBrowser.selectedTab = target;
      }
      for (const tab of this.gBrowser.tabs) {
        if (!tab.pinned && !tab.selected && this.of(tab) !== id && !tab.hidden) {
          this.gBrowser.hideTab(tab, "nimbus-workspaces");
        }
      }
    } finally {
      this.switching = false;
    }
    this.draw();
    if (changed && (this.current().scene || sceneBefore)) {
      this.onChange();
    }
  }

  step(by) {
    const i = this.list.findIndex((w) => w.id === this.currentId);
    this.switchTo(this.list[(i + by + this.list.length) % this.list.length].id);
  }

  create() {
    const list = readWorkspaces();
    let n = list.length + 1;
    while (list.some((w) => w.name === `Workspace ${n}`)) {
      n++;
    }
    const ws = { id: `ws-${Date.now().toString(36)}`, name: `Workspace ${n}`, scene: null };
    list.push(ws);
    this.list = list;
    saveWorkspaces(list);
    this.switchTo(ws.id);
    this.rename(ws.id);
    return ws;
  }

  // Edits the name in place, in the switcher.
  rename(id) {
    const chip = this.root.querySelector(`[data-id="${id}"]`);
    const ws = this.list.find((w) => w.id === id);
    if (!chip || !ws) {
      return;
    }
    const field = h(this.doc, "input", { class: "ws-field", value: ws.name, "aria-label": "Workspace name", maxlength: "24" });
    const done = (keep) => {
      if (field.done) {
        return;
      }
      field.done = true;
      const name = field.value.trim();
      if (keep && name && name !== ws.name) {
        const list = readWorkspaces();
        const target = list.find((w) => w.id === id);
        if (target) {
          target.name = name;
          saveWorkspaces(list);
          return;
        }
      }
      this.draw();
    };
    field.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        done(true);
      } else if (e.key === "Escape") {
        done(false);
      }
      e.stopPropagation();
    });
    field.addEventListener("blur", () => done(true));
    chip.replaceWith(field);
    field.focus();
    field.select();
  }

  setScene(id, scene) {
    const list = readWorkspaces();
    const ws = list.find((w) => w.id === id);
    if (ws) {
      ws.scene = scene && SCENES[scene] ? scene : null;
      saveWorkspaces(list);
    }
  }

  // The tabs move to the first workspace; nothing is closed.
  remove(id) {
    const list = readWorkspaces();
    if (list.length < 2) {
      return;
    }
    const rest = list.filter((w) => w.id !== id);
    for (const win of Services.wm.getEnumerator("navigator:browser")) {
      for (const tab of win.gBrowser.tabs) {
        if (SessionStore.getCustomTabValue(tab, KEY) === id) {
          SessionStore.setCustomTabValue(tab, KEY, rest[0].id);
        }
      }
    }
    saveWorkspaces(rest);
  }

  moveTab(tab, id) {
    if (tab.pinned || this.of(tab) === id) {
      return;
    }
    if (tab.selected) {
      const next = this.tabsOf(this.currentId).find((t) => t !== tab);
      if (next) {
        this.gBrowser.selectedTab = next;
      } else {
        this.gBrowser.selectedTab = this.gBrowser.addTrustedTab(this.win.BROWSER_NEW_TAB_URL);
      }
    }
    SessionStore.setCustomTabValue(tab, KEY, id);
    if (id !== this.currentId) {
      this.gBrowser.hideTab(tab, "nimbus-workspaces");
    }
  }

  // ---- the switcher ----

  draw() {
    if (this.private) {
      return;
    }
    const d = this.doc;
    const chips = this.list.map((ws, i) =>
      h(
        d,
        "button",
        {
          class: "ws",
          role: "tab",
          "data-id": ws.id,
          "aria-selected": String(ws.id === this.currentId),
          title: i < 9 ? `${ws.name} (Alt+${i + 1})` : ws.name,
          style: { "--ws": colorOf(this.list, ws) },
          onclick: () => this.switchTo(ws.id),
          oncontextmenu: (e) => {
            e.preventDefault();
            this.menuFor = ws.id;
            this.doc.getElementById("nimbus-workspace-menu").openPopupAtScreen(e.screenX, e.screenY, true);
          },
          ondblclick: () => this.rename(ws.id),
        },
        h(d, "span", { class: "ws-dot", text: ([...ws.name][0] || "").toUpperCase() }),
        h(d, "span", { class: "ws-name", text: ws.name })
      )
    );
    const add = h(d, "button", { class: "ws-add", title: "New workspace", "aria-label": "New workspace", text: "+", onclick: () => this.create() });
    this.root.replaceChildren(...chips, add);
  }

  menus() {
    const d = this.doc;
    const xul = (tag, attrs = {}) => {
      const el = d.createXULElement(tag);
      for (const [k, v] of Object.entries(attrs)) {
        el.setAttribute(k, v);
      }
      return el;
    };
    // Right-click a workspace.
    const popup = xul("menupopup", { id: "nimbus-workspace-menu" });
    const rename = xul("menuitem", { label: "Rename", accesskey: "R" });
    rename.addEventListener("command", () => this.rename(this.menuFor));
    const painting = xul("menu", { label: "Painting", accesskey: "P" });
    const paintings = xul("menupopup");
    painting.append(paintings);
    const remove = xul("menuitem", { label: "Delete workspace", accesskey: "D" });
    remove.addEventListener("command", () => this.remove(this.menuFor));
    popup.append(rename, painting, xul("menuseparator"), remove);
    popup.addEventListener("popupshowing", (e) => {
      if (e.target !== popup) {
        return;
      }
      const ws = this.list.find((w) => w.id === this.menuFor);
      remove.disabled = this.list.length < 2;
      paintings.replaceChildren();
      const option = (id, label) => {
        const item = xul("menuitem", { type: "radio", label });
        item.toggleAttribute("checked", (ws && ws.scene) === id);
        item.addEventListener("command", () => this.setScene(this.menuFor, id));
        return item;
      };
      paintings.append(option(null, "Same as Nimbus"), xul("menuseparator"), ...Object.entries(SCENES).map(([id, sc]) => option(id, sc.name)));
    });
    d.getElementById("mainPopupSet").append(popup);

    // Right-click a tab: move it to another workspace.
    const tabMenu = d.getElementById("tabContextMenu");
    if (tabMenu) {
      const move = xul("menu", { id: "nimbus-move-workspace", label: "Move to workspace", accesskey: "W" });
      const movePopup = xul("menupopup");
      move.append(movePopup);
      const anchor = d.getElementById("context_moveTabOptions");
      tabMenu.insertBefore(move, anchor ? anchor.nextSibling : null);
      tabMenu.addEventListener("popupshowing", (e) => {
        if (e.target !== tabMenu) {
          return;
        }
        const tab = this.win.TabContextMenu.contextTab;
        move.hidden = !tab || tab.pinned || this.list.length < 2;
        if (move.hidden) {
          return;
        }
        movePopup.replaceChildren(
          ...this.list.map((ws) => {
            const item = xul("menuitem", { label: ws.name, type: "radio" });
            item.toggleAttribute("checked", this.of(tab) === ws.id);
            item.addEventListener("command", () => {
              const tabs = this.win.TabContextMenu.contextTab.multiselected ? this.gBrowser.selectedTabs : [tab];
              for (const t of tabs) {
                this.moveTab(t, ws.id);
              }
            });
            return item;
          })
        );
      });
    }
  }
}
