/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Turns a drawn path into an action on the tab it was drawn in.

export const GESTURES = {
  L: "Back",
  R: "Forward",
  D: "New tab",
  DR: "Close tab",
  UD: "Reload",
};

export class NimbusGesturesParent extends JSWindowActorParent {
  receiveMessage(msg) {
    if (msg.name !== "Gesture") {
      return;
    }
    const path = String((msg.data && msg.data.path) || "");
    const name = GESTURES[path];
    const browser = this.browsingContext.top.embedderElement;
    const win = this.browsingContext.topChromeWindow;
    if (!name || !win || !win.gBrowser) {
      return;
    }
    const tab = win.gBrowser.getTabForBrowser(browser);
    if (path === "L" && browser.canGoBack) {
      browser.goBack();
    } else if (path === "R" && browser.canGoForward) {
      browser.goForward();
    } else if (path === "D") {
      win.BrowserCommands.openTab();
    } else if (path === "DR" && tab) {
      win.gBrowser.removeTab(tab, { animate: true });
    } else if (path === "UD") {
      browser.reload();
    } else {
      return;
    }
    if (win.gNimbus && win.gNimbus.gestureShown) {
      win.gNimbus.gestureShown(name);
    }
  }
}
