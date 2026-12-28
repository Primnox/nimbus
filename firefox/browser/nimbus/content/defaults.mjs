/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Making Nimbus the default browser and importing from another one, shared by
// Settings and the intro.

import { h, icon } from "chrome://browser/content/nimbus/dom.mjs";

const SHELL = "moz-src:///browser/components/shell/ShellService.sys.mjs";
const MIGRATION = "moz-src:///browser/components/migration/MigrationUtils.sys.mjs";
const INSTALLER = "https://github.com/Primnox/nimbus/releases/latest";

// "default", "notInstalled" (a copy Windows has no record of, like one run
// from a build folder, which Windows can't pick) or "can".
function defaultState() {
  const { ShellService } = ChromeUtils.importESModule(SHELL);
  try {
    if (ShellService.isDefaultBrowser(false, false)) {
      return "default";
    }
  } catch {}
  try {
    if (ShellService._userChoiceImpossibleTelemetryResult() === "ErrProgID") {
      return "notInstalled";
    }
  } catch {}
  return "can";
}

function rowText(d, label, hint) {
  return h(d, "span", { class: "row-text" }, h(d, "span", { class: "row-label", text: label }), hint ? h(d, "span", { class: "row-hint", text: hint }) : null);
}

// The page's row looks again when you come back to it; one drawn anew takes over.
let again = null;

export function defaultBrowserRow(d, chromeWin) {
  const row = h(d, "div", { class: "row" });
  const draw = (note = null) => {
    const state = defaultState();
    if (state === "default") {
      row.replaceChildren(rowText(d, "Nimbus is your default browser", "Links from other apps open here."), h(d, "span", { class: "done-mark" }, icon(d, "check", 16)));
    } else if (state === "notInstalled") {
      row.replaceChildren(
        rowText(d, "Make Nimbus your default browser", "This copy of Nimbus isn't installed, so Windows can't choose it. Install Nimbus first."),
        h(d, "button", { class: "btn", text: "Get the installer", onclick: () => chromeWin.openTrustedLinkIn(INSTALLER, "tab") })
      );
    } else {
      row.replaceChildren(
        rowText(d, "Make Nimbus your default browser", note || "Links from other apps open here."),
        h(d, "button", {
          class: "btn",
          text: "Make default",
          onclick: async () => {
            const { ShellService } = ChromeUtils.importESModule(SHELL);
            try {
              await ShellService.setDefaultBrowser(false);
            } catch (e) {
              console.error("Nimbus: setting the default browser", e);
            }
            // Windows sometimes hands the choice to its own Settings instead.
            setTimeout(() => draw(defaultState() === "default" ? null : "If Windows Settings opened, choose Primnox's Nimbus as your web browser there."), 1500);
          },
        })
      );
    }
  };
  draw();
  // Coming back from Windows Settings, look again.
  d.defaultView.removeEventListener("focus", again);
  again = () => draw();
  d.defaultView.addEventListener("focus", again);
  return row;
}

// Firefox's import wizard, as a dialog over the page you're on.
export function openImport(chromeWin) {
  const { MigrationUtils } = ChromeUtils.importESModule(MIGRATION);
  MigrationUtils.showMigrationWizard(chromeWin, { entrypoint: MigrationUtils.MIGRATION_ENTRYPOINTS.PREFERENCES, tabModal: true });
}
