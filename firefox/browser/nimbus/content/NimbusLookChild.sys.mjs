/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Runs in the process of an error page, Passwords, Add-ons or Protections.
// Adds the Nimbus look to the page as soon as it has a root element.

import { NimbusLook } from "chrome://browser/content/nimbus/NimbusLook.sys.mjs";

const SHEET = "chrome://browser/content/nimbus/look.css";

export class NimbusLookChild extends JSWindowActorChild {
  handleEvent(event) {
    if (event.type !== "DOMDocElementInserted" || this.added) {
      return;
    }
    this.added = true;
    const win = this.contentWindow;
    win.windowUtils.loadSheetUsingURIString(SHEET, Ci.nsIDOMWindowUtils.USER_SHEET);
    // The last look any window gave is already here, so the page paints right
    // the first time; its own window's look follows a moment later.
    NimbusLook.paint(this.document, Services.cpmm.sharedData.get("nimbus:look"));
    this.sendQuery("NimbusLook:Get").then(
      (look) => NimbusLook.paint(this.document, look),
      () => {}
    );
  }

  receiveMessage(msg) {
    if (msg.name === "NimbusLook:Set") {
      NimbusLook.paint(this.document, msg.data);
    }
  }
}
