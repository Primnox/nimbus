/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Runs in the page's process. While the right button is held, the pointer's
// path becomes a list of directions (L, R, U, D); letting go sends it to the
// window, and the right-click menu that would follow is skipped.

const STEP = 28;

export class NimbusGesturesChild extends JSWindowActorChild {
  handleEvent(e) {
    switch (e.type) {
      case "mousedown":
        if (e.button === 2 && Services.prefs.getBoolPref("nimbus.gestures", false)) {
          this.track = { x: e.screenX, y: e.screenY, path: "" };
        }
        break;
      case "mousemove":
        if (this.track && e.buttons & 2) {
          const dx = e.screenX - this.track.x;
          const dy = e.screenY - this.track.y;
          if (Math.max(Math.abs(dx), Math.abs(dy)) >= STEP) {
            const dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "R" : "L") : dy > 0 ? "D" : "U";
            if (!this.track.path.endsWith(dir)) {
              this.track.path += dir;
            }
            this.track.x = e.screenX;
            this.track.y = e.screenY;
          }
        }
        break;
      case "mouseup":
        if (e.button === 2 && this.track) {
          const path = this.track.path.slice(0, 4);
          this.track = null;
          if (path) {
            // Windows opens the menu just after the button comes up; only that
            // one is skipped, never a later right-click.
            this.skipUntil = Date.now() + 800;
            this.sendAsyncMessage("Gesture", { path });
          }
        }
        break;
      case "contextmenu":
        if (this.skipUntil && Date.now() < this.skipUntil) {
          this.skipUntil = 0;
          e.preventDefault();
          e.stopPropagation();
        }
        break;
    }
  }
}
