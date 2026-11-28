/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Runs in the page's process. Reads the playing media element's position and
// volume for the Nimbus player, and sets the volume when asked.

function pick(doc) {
  let best = null;
  let bestScore = -1;
  for (const el of doc.querySelectorAll("video, audio")) {
    if (el.srcObject || (!el.currentSrc && !el.src)) {
      continue;
    }
    let score = 0;
    if (!el.paused && !el.ended) {
      score += 8;
    }
    if (!el.muted && el.volume > 0) {
      score += 4;
    }
    if (el.currentTime > 0) {
      score += 2;
    }
    if (el.duration > 30 || el.duration === Infinity) {
      score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      best = el;
    }
  }
  return best;
}

export class NimbusMediaChild extends JSWindowActorChild {
  receiveMessage(msg) {
    // The page's best icon, for apps pinned to the sidebar.
    if (msg.name === "Nimbus:Icon") {
      let best = null;
      let bestSize = -1;
      for (const link of this.document.querySelectorAll("link[rel~='icon'], link[rel='apple-touch-icon']")) {
        const size = parseInt((link.getAttribute("sizes") || "").split("x")[0], 10) || (link.rel.includes("apple") ? 180 : 16);
        if (link.href && size > bestSize && size <= 256) {
          best = link.href;
          bestSize = size;
        }
      }
      return best;
    }
    const el = pick(this.document);
    if (!el) {
      return null;
    }
    if (msg.name === "Nimbus:SetVolume") {
      const v = Math.min(1, Math.max(0, Number(msg.data && msg.data.volume) || 0));
      el.volume = v;
      if (v > 0 && el.muted) {
        el.muted = false;
      }
    }
    return {
      position: el.currentTime,
      duration: Number.isFinite(el.duration) && el.duration > 0 ? el.duration : null,
      rate: el.playbackRate || 1,
      paused: el.paused || el.ended,
      volume: el.volume,
    };
  }
}
