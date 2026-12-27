/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Settings > Search and startup: a backup in one file, and moving to another
// PC with it. The work is in NimbusBackup.sys.mjs, loaded when it's needed.

import { h, text, button, card, lead, chromeWin } from "chrome://browser/content/nimbus/settings-ui.mjs";

const d = document;
const load = () => ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusBackup.sys.mjs");
const WRONG_PASSWORD = 1;

function pick(title, mode, prepare = () => {}) {
  const picker = Cc["@mozilla.org/filepicker;1"].createInstance(Ci.nsIFilePicker);
  picker.init(chromeWin.browsingContext, title, mode);
  prepare(picker);
  return new Promise((resolve) => picker.open((result) => resolve(result === Ci.nsIFilePicker.returnOK ? picker.file : null)));
}

function passwordField(label) {
  return h(d, "input", { class: "field", type: "password", autocomplete: "new-password", "aria-label": label, placeholder: label });
}

// A row whose line of explanation can change, and turn into an error.
function row(label, words, ...controls) {
  const rowText = text(label, words);
  const hint = rowText.querySelector(".row-hint");
  hint.setAttribute("role", "status");
  const say = (what, bad = false) => {
    hint.textContent = what;
    hint.toggleAttribute("data-bad", bad);
  };
  return { el: h(d, "div", { class: "row wraps" }, rowText, ...controls), say };
}

export function backupCard() {
  const SAVE = "Asks for a folder, and replaces the last backup in it. A password locks the file and lets your saved passwords go in too; without one they stay out. If you forget it, the file can't be opened.";
  const secret = passwordField("Password (optional)");
  const save = button("Save", async () => {
    const { NimbusBackup, SHORTEST } = load();
    if (secret.value && secret.value.length < SHORTEST) {
      saving.say(`The password needs at least ${SHORTEST} characters.`, true);
      secret.focus();
      return;
    }
    const folder = await pick("Choose where the backup goes", Ci.nsIFilePicker.modeGetFolder);
    if (!folder) {
      return;
    }
    save.disabled = true;
    saving.say("Saving…");
    try {
      const { path, missing } = await NimbusBackup.save(folder.path, secret.value);
      secret.value = "";
      saving.say(missing.length ? `Saved to ${path}, but without your ${missing.join(", ")}. Try again before you rely on it.` : `Saved to ${path}`, !!missing.length);
    } catch (e) {
      console.error("Nimbus: saving a backup failed", e);
      saving.say("The backup couldn't be saved. Check that the folder can be written to and has room.", true);
    }
    save.disabled = false;
  });
  const saving = row("Save a backup", SAVE, secret, save);

  const RESTORE = "Opens a backup file. It becomes the profile Nimbus uses; the one you have now stays on this PC.";
  let file = null;
  const code = passwordField("The backup's password");
  const go = button("Restore and restart", () => restore(), true);
  const choose = button("Choose a file", async () => {
    const chosen = await pick("Choose a Nimbus backup", Ci.nsIFilePicker.modeOpen, (p) => p.appendFilters(Ci.nsIFilePicker.filterHTML));
    if (chosen) {
      await show(chosen.path);
    }
  });
  const restoring = row("Restore a backup", RESTORE, code, choose, go);
  code.hidden = go.hidden = true;

  const show = async (path) => {
    const info = await load().NimbusBackup.look(path);
    file = info && path;
    code.value = "";
    code.hidden = !info?.encrypted;
    go.hidden = !info;
    if (!info) {
      restoring.say("That file isn't a Nimbus backup.", true);
      return;
    }
    const when = new Date(info.date).toLocaleString(undefined, { dateStyle: "long", timeStyle: "short" });
    restoring.say(`Saved ${when}${info.device ? ` on ${info.device}` : ""}.${info.encrypted ? " Type its password." : ""}`);
  };
  const restore = async () => {
    go.disabled = choose.disabled = true;
    restoring.say("Restoring…");
    try {
      await load().NimbusBackup.restore(file, code.value);
      // Nimbus has started again with the restored profile; this one closes.
      Services.startup.quit(Ci.nsIAppStartup.eAttemptQuit);
      return;
    } catch (e) {
      const wrong = e.cause === WRONG_PASSWORD;
      if (!wrong) {
        console.error("Nimbus: restoring a backup failed", e);
      }
      restoring.say(wrong ? "That isn't this backup's password." : "The backup couldn't be restored. Nothing here has changed. A backup from a newer Nimbus needs that version.", true);
      if (wrong) {
        code.focus();
      }
    }
    go.disabled = choose.disabled = false;
  };

  const el = card("Backup and another PC", lead("One file with your bookmarks, history, add-ons, settings, workspaces, notes and wallpapers. Keep it safe, or open it in Nimbus on another PC."), saving.el, restoring.el);
  el.dataset.card = "backup";
  // For tools/test-backup.js, which can't click through Windows' file window.
  el.backup = { show };
  return el;
}
