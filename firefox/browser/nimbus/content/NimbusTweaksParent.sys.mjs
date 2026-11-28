/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The window's side of site tweaks. The window asks the page to hide what was
// right-clicked; nothing is taken from the page but a selector and its site.

export class NimbusTweaksParent extends JSWindowActorParent {}
