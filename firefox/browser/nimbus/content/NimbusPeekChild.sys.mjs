/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Runs in the page's process. Alt+click on a link asks the window to peek at
// it instead of leaving the page.

export class NimbusPeekChild extends JSWindowActorChild {
  handleEvent(e) {
    if (e.type !== "click" || e.button !== 0 || !e.altKey || e.ctrlKey || e.shiftKey || e.metaKey || e.defaultPrevented) {
      return;
    }
    if (!Services.prefs.getBoolPref("nimbus.peek", true)) {
      return;
    }
    const start = e.composedTarget || e.target;
    const link = start && start.closest ? start.closest("a[href], area[href]") : null;
    if (!link || !/^https?:/i.test(link.href)) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    this.sendAsyncMessage("Peek", { url: link.href, x: e.screenX, y: e.screenY });
  }
}
