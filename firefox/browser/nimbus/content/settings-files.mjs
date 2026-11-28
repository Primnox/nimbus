/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Settings > Downloads: the folder files go to, and what Nimbus does with each
// kind of file. Firefox's page does the same through nsIHandlerService; this
// reads and stores the same handler records, so a choice made here is the
// one a download's "do this every time" box makes.

import { h, text, button, card, actionRow, watch, switchRow, chromeWin } from "chrome://browser/content/nimbus/settings-ui.mjs";

const d = document;
const HANDLERS = Cc["@mozilla.org/uriloader/handler-service;1"].getService(Ci.nsIHandlerService);
const MIME = Cc["@mozilla.org/mime;1"].getService(Ci.nsIMIMEService);

// ---- the folder ----

async function downloadsFolder() {
  const { Downloads } = ChromeUtils.importESModule("resource://gre/modules/Downloads.sys.mjs");
  const { FileUtils } = ChromeUtils.importESModule("resource://gre/modules/FileUtils.sys.mjs");
  const system = new FileUtils.File(await Downloads.getSystemDownloadsDirectory());
  return { system, desktop: Services.dirsvc.get("Desk", Ci.nsIFile) };
}

// The folder Firefox would save to, by its three-way pref: the desktop, the
// system Downloads folder, or the folder chosen.
async function currentFolder() {
  const { system, desktop } = await downloadsFolder();
  const list = Services.prefs.getIntPref("browser.download.folderList", 1);
  if (list === 0) {
    return desktop;
  }
  if (list === 1) {
    return system;
  }
  try {
    return Services.prefs.getComplexValue("browser.download.dir", Ci.nsIFile);
  } catch {
    return system;
  }
}

function folderRow() {
  const rowText = text("Save files to", "");
  const hint = rowText.querySelector(".row-hint") || rowText.appendChild(h(d, "span", { class: "row-hint" }));
  const show = async () => {
    try {
      hint.textContent = (await currentFolder()).path;
    } catch {
      hint.textContent = "";
    }
  };
  const change = async () => {
    const picker = Cc["@mozilla.org/filepicker;1"].createInstance(Ci.nsIFilePicker);
    picker.init(chromeWin.browsingContext, "Choose where files go", Ci.nsIFilePicker.modeGetFolder);
    try {
      picker.displayDirectory = await currentFolder();
    } catch {}
    const result = await new Promise((resolve) => picker.open(resolve));
    if (result !== Ci.nsIFilePicker.returnOK) {
      return;
    }
    const { system, desktop } = await downloadsFolder();
    const folder = picker.file;
    Services.prefs.setIntPref("browser.download.folderList", folder.equals(desktop) ? 0 : folder.equals(system) ? 1 : 2);
    Services.prefs.setComplexValue("browser.download.dir", Ci.nsIFile, folder);
    Services.prefs.setComplexValue("browser.download.lastDir", Ci.nsIFile, folder);
    show();
  };
  watch(["browser.download.folderList", "browser.download.dir"], show);
  show();
  const row = h(d, "div", { class: "row", "data-setting": "downloads.folder" }, rowText, button("Change", change));
  return row;
}

// ---- kinds of file ----

const SAVE = Ci.nsIHandlerInfo.saveToDisk;
const INTERNAL = Ci.nsIHandlerInfo.handleInternally;
const SYSTEM = Ci.nsIHandlerInfo.useSystemDefault;

// The kinds the page leads with. "inside" kinds can open in Nimbus itself.
const KINDS = [
  { badge: "PDF", name: "PDF documents", type: "application/pdf", ext: "pdf", inside: true, tone: "red" },
  { badge: "JPG", name: "Images", type: "image/jpeg", ext: "jpg", inside: true, tone: "blue" },
  { badge: "ZIP", name: "Zip archives", type: "application/zip", ext: "zip", inside: false, tone: "amber" },
  { badge: "MP4", name: "Videos", type: "video/mp4", ext: "mp4", inside: true, tone: "green" },
];

function infoFor(type, ext) {
  const info = MIME.getFromTypeAndExtension(type, ext || null);
  if (HANDLERS.exists(info)) {
    HANDLERS.fillHandlerInfo(info, "");
  }
  return info;
}

const CHOICES = {
  inside: ["Open in Nimbus", "Save it", "Ask each time", "Use the default app"],
  outside: ["Save it", "Ask each time", "Use the default app"],
};

// Which of the choices a handler record stands for.
export function actionOf(info, inside) {
  const names = inside ? CHOICES.inside : CHOICES.outside;
  if (info.alwaysAskBeforeHandling) {
    return names.indexOf("Ask each time");
  }
  switch (info.preferredAction) {
    case INTERNAL:
      return inside ? 0 : names.indexOf("Save it");
    case SYSTEM:
      return names.indexOf("Use the default app");
    case SAVE:
      return names.indexOf("Save it");
    default:
      return names.indexOf("Ask each time");
  }
}

function apply(info, name) {
  switch (name) {
    case "Open in Nimbus":
      info.preferredAction = INTERNAL;
      info.alwaysAskBeforeHandling = false;
      break;
    case "Save it":
      info.preferredAction = SAVE;
      info.alwaysAskBeforeHandling = false;
      break;
    case "Use the default app":
      info.preferredAction = SYSTEM;
      info.alwaysAskBeforeHandling = false;
      break;
    default:
      info.preferredAction = SAVE;
      info.alwaysAskBeforeHandling = true;
  }
  HANDLERS.store(info);
}

function kindRow(kind) {
  const names = kind.inside ? CHOICES.inside : CHOICES.outside;
  const select = h(d, "select", { class: "select", "aria-label": `${kind.name}: what Nimbus does` }, ...names.map((n, i) => h(d, "option", { value: String(i), text: n })));
  const show = () => {
    select.value = String(Math.max(0, actionOf(infoFor(kind.type, kind.ext), kind.inside)));
  };
  select.addEventListener("change", () => apply(infoFor(kind.type, kind.ext), names[Number(select.value)]));
  show();
  return h(d, "div", { class: "row kind", "data-kind": kind.type }, h(d, "span", { class: `badge ${kind.tone}`, "aria-hidden": "true", text: kind.badge }), h(d, "span", { class: "row-label", text: kind.name }), select);
}

// Every other kind Nimbus has a record for: the ones a download's "do this
// every time" box wrote, and the ones Windows or Nimbus came with.
function otherKinds() {
  const seen = new Set(KINDS.map((k) => k.type));
  const out = [];
  for (const info of HANDLERS.enumerate()) {
    if (!seen.has(info.type) && info.type.includes("/")) {
      out.push(info);
    }
  }
  return out.sort((a, b) => a.description.localeCompare(b.description) || a.type.localeCompare(b.type));
}

function moreRow(info) {
  const names = CHOICES.outside;
  const select = h(d, "select", { class: "select", "aria-label": `${info.description || info.type}: what Nimbus does` }, ...names.map((n, i) => h(d, "option", { value: String(i), text: n })));
  select.value = String(Math.max(0, actionOf(info, false)));
  select.addEventListener("change", () => apply(info, names[Number(select.value)]));
  return h(d, "div", { class: "row kind", "data-kind": info.type }, h(d, "span", { class: "badge gray", "aria-hidden": "true", text: (info.primaryExtension || info.type.split("/")[1] || "").slice(0, 4).toUpperCase() }), h(d, "span", { class: "row-label", text: info.description || info.type }), select);
}

function kindsCard() {
  const rest = h(d, "div", { class: "kinds-more", hidden: true });
  const others = otherKinds();
  const toggle = button("Show all", () => {
    rest.hidden = !rest.hidden;
    toggle.textContent = rest.hidden ? "Show all" : "Show fewer";
    if (!rest.hidden && !rest.children.length) {
      rest.replaceChildren(...others.map(moreRow));
    }
  });
  const count = h(d, "div", { class: "row slim" }, h(d, "span", { class: "row-label soft", text: others.length ? `${others.length} more kind${others.length === 1 ? "" : "s"} of file` : "No other kinds of file yet" }), others.length ? toggle : null);
  return card(
    "What Nimbus does with each kind of file",
    h(d, "p", { class: "lead", text: 'Set when you pick "do this every time", or here.' }),
    ...KINDS.map(kindRow),
    rest,
    count
  );
}

export function downloadsCards() {
  return [
    card(
      "Where files go",
      folderRow(),
      switchRow({ id: "downloads.ask", label: "Ask where to save each file", hint: "Instead of always using the folder above.", pref: "browser.download.useDownloadDir", default: true, invert: true }),
      switchRow({ id: "downloads.panel", label: "Show downloads as they start", pref: "browser.download.alwaysOpenPanel", default: true }),
      switchRow({
        id: "downloads.private",
        label: "Delete private-window downloads",
        hint: "When the last private window closes.",
        aria: "Delete private-window downloads when the last private window closes",
        pref: "browser.download.deletePrivate",
        // Firefox records that the choice was made, so it stops asking.
        after: () => Services.prefs.setBoolPref("browser.download.deletePrivate.chosen", true),
      })
    ),
    kindsCard(),
    card(
      "New kinds of file",
      switchRow({
        id: "downloads.askNew",
        label: "Ask before handling a new kind of file",
        hint: "Nimbus asks what to do the first time it meets one.",
        pref: "browser.download.always_ask_before_handling_new_types",
      })
    ),
  ];
}
