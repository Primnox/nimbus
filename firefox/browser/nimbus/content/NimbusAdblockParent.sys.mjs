/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { NimbusAdblock } from "chrome://browser/content/nimbus/NimbusAdblock.sys.mjs";

export class NimbusAdblockParent extends JSWindowActorParent {
  receiveMessage(msg) {
    if (!msg.data) {
      return "";
    }
    if (msg.name === "Nimbus:Scriptlets") {
      try {
        return NimbusAdblock.scriptlets({ url: String(msg.data.url || "") }, this.browsingContext);
      } catch (e) {
        console.error("Nimbus: scriptlets failed", e);
        return "";
      }
    }
    if (msg.name !== "Nimbus:Cosmetics") {
      return "";
    }
    const { url, classes, ids, hrefs } = msg.data;
    const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, 4000) : []);
    try {
      return NimbusAdblock.cosmetics({ url: String(url || ""), classes: list(classes), ids: list(ids), hrefs: list(hrefs) }, this.browsingContext);
    } catch (e) {
      console.error("Nimbus: cosmetic filters failed", e);
      return "";
    }
  }
}
