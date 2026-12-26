/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Runs in the page's process, only when NimbusSites asks. Weighs the page and
// the frames it keeps in the same process: its scripts' data, its elements and
// its styles, in bytes.
export class NimbusMemoryChild extends JSWindowActorChild {
  receiveMessage() {
    const manager = Cc["@mozilla.org/memory-reporter-manager;1"].getService(Ci.nsIMemoryReporterManager);
    // JS objects, JS strings, other JS, DOM, style, other, total, and two timings.
    const sizes = Array.from({ length: 9 }, () => ({}));
    manager.sizeOfTab(this.contentWindow, ...sizes);
    return sizes[6].value;
  }
}
