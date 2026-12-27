/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Runs in a page process just after a tab in it went to sleep, and clears out
// what the page left behind (see giveBack in NimbusSites.sys.mjs). Three rounds,
// like the button in about:memory: each one lets go of what the next can free.
{
  let rounds = 3;
  const round = () => {
    Services.obs.notifyObservers(null, "memory-pressure", "heap-minimize");
    if (--rounds) {
      Services.tm.dispatchToMainThread(round);
    }
  };
  round();
}
