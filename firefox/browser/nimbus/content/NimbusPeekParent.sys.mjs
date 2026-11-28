/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Takes a peek request from a page and hands it to its window. Only web
// addresses, loaded as the page that asked, never with the browser's rights.

export class NimbusPeekParent extends JSWindowActorParent {
  receiveMessage(msg) {
    if (msg.name !== "Peek") {
      return;
    }
    const url = String((msg.data && msg.data.url) || "");
    if (!/^https?:\/\//i.test(url)) {
      return;
    }
    const win = this.browsingContext.topChromeWindow;
    if (win && win.gNimbus && win.gNimbus.peek) {
      win.gNimbus.peek.open(url, this.manager.documentPrincipal, { x: msg.data.x, y: msg.data.y });
    }
  }
}
