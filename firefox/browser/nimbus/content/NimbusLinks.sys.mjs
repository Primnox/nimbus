/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Links without tracking codes. Firefox takes the codes off as a page is
// opened (privacy.query_stripping.*, with Nimbus's list in the default prefs),
// and has a longer list for copied links behind a menu command of its own.
// Here one switch covers both, and every plain Copy gives the clean link.

import { BrowserUtils } from "resource://gre/modules/BrowserUtils.sys.mjs";
import { nsContextMenu } from "chrome://browser/content/nsContextMenu.sys.mjs";

const PREF = "nimbus.cleanLinks";
const STRICT = "browser.contentblocking.features.strict";
const ON_LOAD = ["privacy.query_stripping.enabled", "privacy.query_stripping.enabled.pbmode"];
const NEEDED_BY = "privacy.query_stripping.allow_list";

// On Firefox's list for copied links, but some sites need them: the version of
// an item on eBay (var) and Amazon (psc, th), a classified ad's number (adid),
// and what was searched for on TikTok (q, t).
const KEEP = new Set(["adid", "psc", "q", "t", "th", "var"]);

const lazy = {};
ChromeUtils.defineLazyGetter(lazy, "stripper", () => Cc["@mozilla.org/url-query-string-stripper;1"].getService(Ci.nsIURLQueryStringStripper));

const nameOf = (param) => param.split("=")[0].toLowerCase();

function needsItsCodes(uri) {
  try {
    return Services.prefs.getStringPref(NEEDED_BY, "").split(",").includes(Services.eTLD.getBaseDomain(uri));
  } catch {
    // An address without a domain, such as 127.0.0.1.
    return false;
  }
}

export const NimbusLinks = {
  started: false,

  enabled() {
    return Services.prefs.getBoolPref(PREF, true);
  },

  start() {
    if (this.started) {
      return;
    }
    this.started = true;
    Services.prefs.addObserver(PREF, () => this.apply());
    // Copy link in a page's menu, and everywhere else. Every window shares
    // both, so they're changed once.
    const { copyLink } = nsContextMenu.prototype;
    nsContextMenu.prototype.copyLink = function (url = this.linkURL) {
      return copyLink.call(this, NimbusLinks.clean(url));
    };
    const { copyLinks } = BrowserUtils;
    BrowserUtils.copyLinks = function (links) {
      return copyLinks.call(this, links.map((l) => ({ ...l, url: NimbusLinks.clean(l.url) })));
    };
  },

  // Tracking protection's levels write these prefs as well: Standard puts them
  // back to their defaults and Strict sets them from its recipe. So the choice
  // goes into the defaults and the recipe, and every level leads to it. Strict's
  // recipe comes first, or the change would look like a custom level.
  apply() {
    const on = this.enabled();
    const defaults = Services.prefs.getDefaultBranch("");
    const recipe = defaults.getStringPref(STRICT, "").split(",").filter((x) => !/^-?qps(PBM)?$/.test(x));
    defaults.setStringPref(STRICT, [...recipe, ...(on ? ["qps", "qpsPBM"] : ["-qps", "-qpsPBM"])].join(","));
    for (const pref of ON_LOAD) {
      defaults.setBoolPref(pref, on);
      Services.prefs.clearUserPref(pref);
    }
  },

  // Copying the page's address from the address bar. Part of it, or something
  // typed there, is copied as it stands.
  attach(win) {
    const bar = win.gURLBar;
    const copied = bar._getSelectedValueForClipboard;
    bar._getSelectedValueForClipboard = () => {
      const text = copied.call(bar);
      const whole = bar.selectionStart === 0 && bar.selectionEnd === bar.value.length;
      return whole && bar.getAttribute("pageproxystate") === "valid" ? this.clean(text) : text;
    };
  },

  // The link without its tracking codes, or the same text when there are none.
  clean(url) {
    if (!this.enabled() || !url) {
      return url;
    }
    try {
      const uri = Services.io.newURI(url);
      if (!/^https?$/.test(uri.scheme) || !uri.query || needsItsCodes(uri)) {
        return url;
      }
      const stripped = lazy.stripper.stripForCopyOrShare(uri);
      if (!stripped) {
        return url;
      }
      const left = stripped.query.split("&");
      const names = new Set(left.map(nameOf));
      const query = uri.query
        .split("&")
        .flatMap((p) => (names.has(nameOf(p)) ? left.splice(0, 1) : KEEP.has(nameOf(p)) ? [p] : []))
        .join("&");
      return stripped.mutate().setQuery(query).finalize().displaySpec;
    } catch {
      // Not an address.
      return url;
    }
  },
};
