/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Builds the ad blocking engine from the filter lists off the main thread and
// hands back its compact serialized form.

import { FiltersEngine } from "chrome://browser/content/nimbus/adblocker.bundle.mjs";

self.onmessage = async () => {
  try {
    const engine = await FiltersEngine.fromPrebuiltAdsAndTracking(fetch);
    const data = engine.serialize();
    self.postMessage({ data }, [data.buffer]);
  } catch (e) {
    self.postMessage({ error: String(e) });
  }
};
