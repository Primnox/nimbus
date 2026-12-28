/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Says no to cookie pop-ups. Firefox once had a service for this and took it
// out, so Nimbus uses DuckDuckGo's open source rules (consent.bundle.js and
// consent-rules.json). A small actor looks for a pop-up in the first seconds
// of a page and only loads the rules when there is one, so pages without a
// pop-up cost next to nothing, and with the switch off there is no actor.

import { NimbusAdblock } from "chrome://browser/content/nimbus/NimbusAdblock.sys.mjs";

const PREF = "nimbus.cookiePopups";
const ACTOR = "NimbusConsent";

export const NimbusConsent = {
  started: false,
  registered: false,

  enabled() {
    return Services.prefs.getBoolPref(PREF, true);
  },

  init() {
    if (this.started) {
      return;
    }
    this.started = true;
    Services.prefs.addObserver(PREF, () => this.update());
    this.update();
  },

  update() {
    const on = this.enabled();
    if (on === this.registered) {
      return;
    }
    this.registered = on;
    if (!on) {
      ChromeUtils.unregisterWindowActor(ACTOR);
      return;
    }
    ChromeUtils.registerWindowActor(ACTOR, {
      parent: { esModuleURI: "chrome://browser/content/nimbus/NimbusConsentParent.sys.mjs" },
      child: {
        esModuleURI: "chrome://browser/content/nimbus/NimbusConsentChild.sys.mjs",
        // pageshow is for a page that was already in before the actor was.
        events: { DOMContentLoaded: {}, pageshow: {} },
      },
      matches: ["http://*/*", "https://*/*"],
      allFrames: true,
      // A page's process only gets a yes or no out of it.
      safeForUntrustedWebProcess: true,
    });
  },

  // A pop-up is answered unless blocking is off for the site in the tab. Many
  // pop-ups are frames from another site, so the tab's own site decides.
  mayAnswer(browsingContext) {
    const uri = browsingContext?.top?.currentURI;
    return this.enabled() && !!uri && /^https?$/.test(uri.scheme) && !NimbusAdblock.isAllowed(uri.host);
  },
};
