/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Runs in the page's process, and only when tab search is about to offer to
// close a copy of the page: says whether someone has written something in it.

const EDITABLE = '[contenteditable]:not([contenteditable="false"])';

// What's left in a search box isn't anyone's work.
function isSearch(field) {
  return field.type === "search" || /^q$|search|query/i.test(field.name) || !!field.closest('[role="search"], [role="searchbox"], search');
}

function writtenIn(field) {
  if (isSearch(field)) {
    return false;
  }
  if (field.localName === "textarea") {
    return !!field.value.trim() && field.value !== field.defaultValue;
  }
  if (field.type === "file") {
    return field.files.length > 0;
  }
  // Only what a person typed; pages fill in plenty of fields themselves.
  return !!field.lastInteractiveValue && !!field.value.trim() && field.value !== field.defaultValue;
}

export class NimbusTabSearchChild extends JSWindowActorChild {
  receiveMessage(msg) {
    return msg.name === "Written" ? this.written() : null;
  }

  written() {
    const doc = this.document;
    return [doc, ...doc.getConnectedShadowRoots()].some(
      (root) => [...root.querySelectorAll("input, textarea")].some(writtenIn) || [...root.querySelectorAll(EDITABLE)].some((el) => el.textContent.trim())
    );
  }
}
