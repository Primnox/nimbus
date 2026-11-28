/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// How a window gets to the Nimbus downloads page. Firefox opens its Library
// at Downloads (or about:downloads, in a private window) from Ctrl+J, Tools >
// Downloads, the toolbar menu and "Show all downloads" in the downloads panel;
// all of them end in BrowserCommands.downloadsUI() or
// PlacesCommandHook.showPlacesOrganizer("Downloads"). This module sends both,
// and the address about:downloads, to downloads.html instead. The Library
// itself stays for bookmarks and history.

export const DOWNLOADS_URL = "chrome://browser/content/nimbus/downloads.html";
const LIBRARY_URL = "chrome://browser/content/places/places.xhtml";

export const NimbusDownloads = {
  URL: DOWNLOADS_URL,

  // Shows the page in the window: in the tab that already has it, or a new
  // one. A private window finds only its own windows' tabs, so it keeps its own
  // page and its own list.
  open(win) {
    win.switchToTabHavingURI(DOWNLOADS_URL, true, {
      ignoreFragment: "whenComparingAndReplace",
      triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
    });
  },

  // The Library's own Downloads item, in its left list, is the one way into
  // Firefox's list that skips the commands hook() replaces. Choosing it shows
  // the Nimbus page in a browser window instead, and the Library goes back to
  // what it showed before (History, when it showed nothing else).
  watchLibrary() {
    if (this.watching) {
      return;
    }
    this.watching = true;
    Services.obs.addObserver((doc) => {
      if (doc.documentURI === LIBRARY_URL) {
        // PlacesOrganizer sets the list up on load, ahead of this listener.
        doc.defaultView.addEventListener("load", () => this.hookLibrary(doc.defaultView), { once: true });
      }
    }, "chrome-document-interactive");
  },

  hookLibrary(library) {
    const { PlacesOrganizer, PlacesUtils } = library;
    if (!PlacesOrganizer || !PlacesOrganizer._places) {
      return;
    }
    const DOWNLOADS = PlacesUtils.virtualDownloadsGuid;
    const onPlaceSelected = PlacesOrganizer.onPlaceSelected;
    let before = PlacesUtils.virtualHistoryGuid;
    const leave = () => {
      const { BrowserWindowTracker } = ChromeUtils.importESModule("resource:///modules/BrowserWindowTracker.sys.mjs");
      // The Library lists the normal windows' downloads, so a normal window.
      const win = BrowserWindowTracker.getTopWindow({ private: false });
      if (win) {
        this.open(win);
        win.focus();
      }
      PlacesOrganizer._places.selectItems([before]);
    };
    PlacesOrganizer.onPlaceSelected = function (resetSearchBox) {
      const node = this._places.hasSelection ? this._places.selectedNode : null;
      if (node && node.bookmarkGuid === DOWNLOADS) {
        leave();
        return;
      }
      if (node && node.bookmarkGuid) {
        before = node.bookmarkGuid;
      }
      onPlaceSelected.call(this, resetSearchBox);
    };
    const node = PlacesOrganizer._places.hasSelection ? PlacesOrganizer._places.selectedNode : null;
    if (node && node.bookmarkGuid === DOWNLOADS) {
      leave();
    }
  },

  hook(win) {
    this.watchLibrary();
    if (win.nimbusDownloadsHooked) {
      return;
    }
    win.nimbusDownloadsHooked = true;
    const { BrowserCommands, PlacesCommandHook, gBrowser } = win;

    BrowserCommands.downloadsUI = () => this.open(win);

    // Every other caller that asks for the Library at Downloads. The Library
    // opened for anything else is left as it is.
    const showOrganizer = PlacesCommandHook.showPlacesOrganizer.bind(PlacesCommandHook);
    PlacesCommandHook.showPlacesOrganizer = (item) => (item === "Downloads" ? this.open(win) : showOrganizer(item));

    // No Nimbus page shows its chrome:// address in the address field.
    if (!win.gInitialPages.includes(DOWNLOADS_URL)) {
      win.gInitialPages.push(DOWNLOADS_URL);
    }

    // The page is see-through, so the painting shows behind it. Firefox
    // resets the flag on each navigation; nimbus.js sets it for its own pages
    // in a listener added before this one, and this adds it for ours.
    const see = (browser, spec) => spec === DOWNLOADS_URL && browser.toggleAttribute("transparent", true);
    for (const tab of gBrowser.tabs) {
      see(tab.linkedBrowser, tab.linkedBrowser.currentURI.spec);
    }
    gBrowser.addTabsProgressListener({
      onLocationChange(browser, webProgress, request, location) {
        if (!webProgress.isTopLevel) {
          return;
        }
        // Firefox's own page loads from a jar without a visible start, so the
        // change of address is the first sign of it. The page takes its place
        // in the tab's history, so Back doesn't land on it again.
        if (location.schemeIs("about") && location.filePath.toLowerCase() === "downloads") {
          browser.fixupAndLoadURIString(DOWNLOADS_URL, {
            triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
            loadFlags: Ci.nsIWebNavigation.LOAD_FLAGS_REPLACE_HISTORY,
          });
          return;
        }
        see(browser, location.spec);
      },
    });
  },
};
