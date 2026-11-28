/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The main-process half of the stock-page look: tells a page which tone and
// accent its window has, and again when the window's theme changes.

import { NimbusLook } from "chrome://browser/content/nimbus/NimbusLook.sys.mjs";

export class NimbusLookParent extends JSWindowActorParent {
  actorCreated() {
    NimbusLook.actors.add(this);
  }

  didDestroy() {
    NimbusLook.actors.delete(this);
  }

  window() {
    const browser = this.browsingContext.top.embedderElement;
    return browser && browser.ownerDocument.defaultView;
  }

  receiveMessage(msg) {
    if (msg.name === "NimbusLook:Get") {
      return NimbusLook.of(this.window());
    }
    return undefined;
  }

  // Sends the new look when this page sits in the window that changed.
  push(win, look) {
    try {
      if (NimbusLook.sameWindow(this.window(), win)) {
        this.sendAsyncMessage("NimbusLook:Set", look);
      }
    } catch {
      // The page is going away.
    }
  }
}
