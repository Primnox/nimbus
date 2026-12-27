/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// A backup of everything in one file, to keep or to open on another PC.
// Firefox has the machinery (BackupService) and packs its own data; this adds
// what's Nimbus's: its settings, and the files with notes, apps, site tweaks
// and wallpapers. With a password the file is encrypted and saved passwords go
// in too. Restoring makes a new profile, so what's on the PC stays.

import { BackupService } from "moz-src:///browser/components/backup/BackupService.sys.mjs";
import { BackupResource } from "moz-src:///browser/components/backup/resources/BackupResource.sys.mjs";
import { ArchiveEncryptionState } from "moz-src:///browser/components/backup/ArchiveEncryptionState.sys.mjs";
import * as FirefoxResources from "moz-src:///browser/components/backup/BackupResources.sys.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  SelectableProfileService: "resource:///modules/profiles/SelectableProfileService.sys.mjs",
});

const FILES = ["nimbus-apps.json", "nimbus-notebook.json", "nimbus-tweaks.json", "nimbus-wallpapers"];
const PREFS_FILE = "nimbus-prefs.json";
const FOLDER = "Nimbus backups";
export const SHORTEST = 8;

// What belongs to this PC or this moment, not to you.
const LOCAL = /^nimbus\.(update\.|cover$|layout\.shown$|adblock\.(count|set)$|tabs\.cleaned$)/;
// Mozilla's experiments system is called Nimbus too and has prefs under the
// same name, which is why Firefox's backup leaves all of them out.
const MOZILLAS = /^nimbus\.(appId$|debug$|profileId$|firstUpdateComplete$|crashReports\.|migrations\.|rollouts\.|validation\.|telemetry\.|testing\.|enrollments|syncdata|syncdefaults)/;
const stays = (name) => LOCAL.test(name) || MOZILLAS.test(name);

export function nimbusPrefs(prefs = Services.prefs) {
  const out = {};
  for (const name of prefs.getChildList("nimbus.")) {
    if (!prefs.prefHasUserValue(name) || stays(name)) {
      continue;
    }
    const type = prefs.getPrefType(name);
    out[name] = type === prefs.PREF_BOOL ? prefs.getBoolPref(name) : type === prefs.PREF_INT ? prefs.getIntPref(name) : prefs.getStringPref(name);
  }
  return out;
}

// The line prefs.js has for a pref. Its strings know \n, \r, \" and \\, and
// \uXXXX for the rest.
export function prefLine(name, value) {
  const text = typeof value === "string" ? JSON.stringify(value).replace(/\\[bft]/g, (c) => ({ "\\b": "\\u0008", "\\f": "\\u000c", "\\t": "\\u0009" })[c]) : String(value);
  return `user_pref(${JSON.stringify(name)}, ${text});`;
}

class NimbusBackupResource extends BackupResource {
  static get key() {
    return "nimbus";
  }

  static get requiresEncryption() {
    return false;
  }

  // Last, so that when it's restored prefs.js is there to add to.
  static get priority() {
    return -1;
  }

  async backup(stagingPath, profilePath = PathUtils.profileDir) {
    await BackupResource.copyFiles(profilePath, stagingPath, FILES);
    await IOUtils.writeJSON(PathUtils.join(stagingPath, PREFS_FILE), nimbusPrefs());
    return null;
  }

  async recover(_entry, recoveryPath, destProfilePath) {
    await BackupResource.copyFiles(recoveryPath, destProfilePath, FILES);
    const saved = await IOUtils.readJSON(PathUtils.join(recoveryPath, PREFS_FILE));
    const lines = Object.entries(saved)
      .filter(([name, value]) => /^nimbus\.[\w.-]+$/.test(name) && !stays(name) && ["string", "number", "boolean"].includes(typeof value))
      .map(([name, value]) => prefLine(name, value));
    await IOUtils.writeUTF8(PathUtils.join(destProfilePath, "prefs.js"), `\n${lines.join("\n")}\n`, { mode: "appendOrCreate" });
    return null;
  }

  async measure() {}
}

let service = null;
function backups() {
  // Firefox's own service keeps to Firefox's resources; this one has both.
  service ??= new BackupService({ ...FirefoxResources, NimbusBackupResource });
  return service;
}

// Firefox writes a line to the console when a part fails and carries on, so
// look at what's in the file. History may be off, and then bookmarks are
// saved on their own.
function missing(resources, encrypted) {
  const lost = [];
  if (!("places" in resources || "bookmarks" in resources)) {
    lost.push("bookmarks and history");
  }
  if (!("preferences" in resources)) {
    lost.push("settings");
  }
  if (!("nimbus" in resources)) {
    lost.push("workspaces, notes and themes");
  }
  if (!("addons" in resources)) {
    lost.push("add-ons");
  }
  if (encrypted && !("credentials_and_security" in resources)) {
    lost.push("passwords");
  }
  return lost;
}

export const NimbusBackup = {
  // Saves everything to a file in a folder of its own inside `parent` (Firefox
  // gives the folder a name and an icon on Windows, so it shouldn't be yours).
  // Returns { path, missing }, with the parts that couldn't be saved.
  async save(parent, password = "") {
    let encState = null;
    if (password) {
      if (password.length < SHORTEST) {
        throw new Error(`A password needs at least ${SHORTEST} characters.`);
      }
      ({ instance: encState } = await ArchiveEncryptionState.initialize(password));
    }
    Services.prefs.setStringPref(BackupService.BACKUP_DIR_PREF_NAME, PathUtils.join(parent, FOLDER));
    const result = await backups().createBackup({ reason: "manual", encState });
    if (!result) {
      throw new Error("Nimbus is already saving a backup.");
    }
    return { path: result.archivePath, missing: missing(result.manifest.resources, !!encState) };
  },

  // What a file is, or null when it isn't a backup: { encrypted, date, device }.
  async look(path) {
    await backups().loadBackupFileInfo(path);
    const info = backups().state.backupFileInfo;
    return info ? { encrypted: !!info.isEncrypted, date: info.date, device: info.deviceName || "" } : null;
  },

  // Unpacks a file into a new profile, which becomes the one Nimbus opens. The
  // one in use is kept under the name "old-…". Starts Nimbus with the new one
  // unless told not to. Throws with cause 1 when the password is wrong.
  async restore(path, password = "", { launch = true, root = null } = {}) {
    if (!(await this.look(path))) {
      throw new Error("This isn't a Nimbus backup.");
    }
    // Without profiles from Firefox's profile menu there's no need to start
    // using them just to restore.
    const PROFILES = "browser.profiles.enabled";
    const plain = Services.prefs.getBoolPref(PROFILES, false) && !lazy.SelectableProfileService.hasCreatedSelectableProfiles();
    const was = Services.prefs.prefHasUserValue(PROFILES);
    if (plain) {
      Services.prefs.setBoolPref(PROFILES, false);
    }
    try {
      const profile = await backups().recoverFromBackupArchive(path, password || null, launch, PathUtils.profileDir, root);
      if (!profile) {
        throw new Error("Nimbus is already restoring a backup.");
      }
      return profile;
    } finally {
      if (plain) {
        if (was) {
          Services.prefs.setBoolPref(PROFILES, true);
        } else {
          Services.prefs.clearUserPref(PROFILES);
        }
      }
    }
  },
};
