/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Importing from Firefox and the browsers built on it (Zen, Floorp,
// LibreWolf, Waterfox). Firefox's own importer only copies a whole profile
// into a new one, so this reads each profile's databases instead: bookmarks
// and history from places.sqlite, form entries from formhistory.sqlite.
// Saved passwords are locked with that profile's own key, which can't be
// read from here; the wizard's "Passwords from CSV file" takes an export.

import { MigrationUtils } from "moz-src:///browser/components/migration/MigrationUtils.sys.mjs";
import { MigratorBase } from "moz-src:///browser/components/migration/MigratorBase.sys.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  FormHistory: "resource://gre/modules/FormHistory.sys.mjs",
  PlacesUtils: "resource://gre/modules/PlacesUtils.sys.mjs",
});

const ROOTS = {
  toolbar_____: "toolbarGuid",
  menu________: "menuGuid",
  unfiled_____: "unfiledGuid",
  mobile______: "mobileGuid",
};
const MAX_DEPTH = 32;
const HISTORY_LIMIT = 20000;

// A profile Nimbus itself made, which sits beside Firefox's in the same folder.
async function isNimbusProfile(dir) {
  if (await IOUtils.exists(PathUtils.join(dir, "nimbus-smtc.ps1"))) {
    return true;
  }
  try {
    let prefs = await IOUtils.readUTF8(PathUtils.join(dir, "prefs.js"));
    return /user_pref\("nimbus\.(intro\.done|crashReports\.optedOut|scene|layout)/.test(prefs);
  } catch {
    return false;
  }
}

class FirefoxFamilyMigrator extends MigratorBase {
  // Where the browser keeps profiles.ini, under the roaming app data folder.
  static get folder() {
    throw new Error("not implemented");
  }

  static get brandImage() {
    return "chrome://global/skin/icons/defaultFavicon.svg";
  }

  get rootPath() {
    return PathUtils.join(Services.dirsvc.get("AppData", Ci.nsIFile).path, ...this.constructor.folder);
  }

  async getSourceProfiles() {
    if (this._profiles) {
      return this._profiles;
    }
    let ini;
    try {
      ini = await IOUtils.readUTF8(PathUtils.join(this.rootPath, "profiles.ini"));
    } catch {
      return (this._profiles = []);
    }
    let current = PathUtils.normalize(Services.dirsvc.get("ProfD", Ci.nsIFile).path).toLowerCase();
    let profiles = [];
    for (let section of ini.split(/^\[/m)) {
      if (!/^Profile\d+\]/.test(section)) {
        continue;
      }
      let value = key => (new RegExp(`^${key}=(.*)$`, "m").exec(section) || [])[1]?.trim();
      let path = value("Path");
      if (!path) {
        continue;
      }
      let dir = value("IsRelative") == "0" ? path : PathUtils.join(this.rootPath, ...path.split(/[\\/]/));
      if (PathUtils.normalize(dir).toLowerCase() == current) {
        continue;
      }
      if (!(await IOUtils.exists(PathUtils.join(dir, "places.sqlite"))) || (await isNimbusProfile(dir))) {
        continue;
      }
      profiles.push({ id: dir, name: value("Name") || PathUtils.filename(dir) });
    }
    return (this._profiles = profiles);
  }

  async getResources(profile) {
    if (!profile) {
      return [];
    }
    let found = await Promise.allSettled([
      this.bookmarksResource(profile.id),
      this.historyResource(profile.id),
      this.formdataResource(profile.id),
    ]);
    return found.filter(r => r.status == "fulfilled" && r.value).map(r => r.value);
  }

  async bookmarksResource(dir) {
    let places = PathUtils.join(dir, "places.sqlite");
    let rows = await MigrationUtils.getRowsFromDBWithoutLocks(
      places,
      "Firefox bookmarks",
      `SELECT b.id, b.type, b.parent, b.title, b.guid, h.url
         FROM moz_bookmarks b LEFT JOIN moz_places h ON h.id = b.fk
        ORDER BY b.parent, b.position`
    );
    let byParent = new Map();
    let roots = [];
    for (let row of rows) {
      let item = {
        id: row.getResultByName("id"),
        type: row.getResultByName("type"),
        parent: row.getResultByName("parent"),
        title: row.getResultByName("title") || "",
        guid: row.getResultByName("guid"),
        url: row.getResultByName("url"),
      };
      if (ROOTS[item.guid]) {
        roots.push(item);
      }
      if (!byParent.has(item.parent)) {
        byParent.set(item.parent, []);
      }
      byParent.get(item.parent).push(item);
    }
    const B = lazy.PlacesUtils.bookmarks;
    const convert = (parentId, depth) => {
      let out = [];
      for (let item of byParent.get(parentId) || []) {
        if (item.type == B.TYPE_BOOKMARK) {
          // Saved searches and other place: queries only mean something there.
          if (item.url && !item.url.startsWith("place:")) {
            out.push({ url: item.url, title: item.title });
          }
        } else if (item.type == B.TYPE_FOLDER && depth < MAX_DEPTH) {
          out.push({ type: B.TYPE_FOLDER, title: item.title, children: convert(item.id, depth + 1) });
        } else if (item.type == B.TYPE_SEPARATOR) {
          out.push({ type: B.TYPE_SEPARATOR });
        }
      }
      return out;
    };
    let trees = roots.map(root => ({ parentGuid: B[ROOTS[root.guid]], children: convert(root.id, 1) }));
    const count = list => list.reduce((n, b) => n + (b.url ? 1 : b.children ? count(b.children) : 0), 0);
    if (!trees.some(t => count(t.children))) {
      return null;
    }
    return {
      type: MigrationUtils.resourceTypes.BOOKMARKS,
      migrate(aCallback) {
        (async () => {
          for (let tree of trees) {
            if (tree.children.length) {
              await MigrationUtils.insertManyBookmarksWrapper(tree.children, tree.parentGuid);
            }
          }
        })().then(
          () => aCallback(true),
          ex => {
            console.error(ex);
            aCallback(false);
          }
        );
      },
    };
  }

  async historyResource(dir) {
    let places = PathUtils.join(dir, "places.sqlite");
    let since = (Date.now() - MigrationUtils.HISTORY_MAX_AGE_IN_MILLISECONDS) * 1000;
    let count = await MigrationUtils.getRowsFromDBWithoutLocks(
      places,
      "Firefox history",
      `SELECT COUNT(*) AS n FROM moz_historyvisits WHERE visit_date > ${since}`
    );
    if (!count[0].getResultByName("n")) {
      return null;
    }
    return {
      type: MigrationUtils.resourceTypes.HISTORY,
      migrate(aCallback) {
        (async () => {
          let rows = await MigrationUtils.getRowsFromDBWithoutLocks(
            places,
            "Firefox history",
            `SELECT h.url, h.title, v.visit_date, v.visit_type
               FROM moz_historyvisits v JOIN moz_places h ON h.id = v.place_id
              WHERE v.visit_date > ${since}
              ORDER BY v.visit_date DESC LIMIT ${HISTORY_LIMIT}`
          );
          const T = lazy.PlacesUtils.history.TRANSITIONS;
          let valid = new Set(Object.values(T));
          let pages = new Map();
          for (let row of rows) {
            let url = row.getResultByName("url");
            if (!url || !/^(https?|ftp|file):/.test(url)) {
              continue;
            }
            let page = pages.get(url);
            if (!page) {
              try {
                page = { url: new URL(url), title: row.getResultByName("title") || "", visits: [] };
              } catch {
                continue;
              }
              pages.set(url, page);
            }
            let transition = row.getResultByName("visit_type");
            page.visits.push({
              date: new Date(row.getResultByName("visit_date") / 1000),
              transition: valid.has(transition) ? transition : T.LINK,
            });
          }
          if (pages.size) {
            await MigrationUtils.insertVisitsWrapper([...pages.values()]);
          }
        })().then(
          () => aCallback(true),
          ex => {
            console.error(ex);
            aCallback(false);
          }
        );
      },
    };
  }

  async formdataResource(dir) {
    let path = PathUtils.join(dir, "formhistory.sqlite");
    if (!(await IOUtils.exists(path))) {
      return null;
    }
    let count = await MigrationUtils.getRowsFromDBWithoutLocks(path, "Firefox form history", "SELECT COUNT(*) AS n FROM moz_formhistory");
    if (!count[0].getResultByName("n")) {
      return null;
    }
    return {
      type: MigrationUtils.resourceTypes.FORMDATA,
      migrate(aCallback) {
        (async () => {
          let rows = await MigrationUtils.getRowsFromDBWithoutLocks(
            path,
            "Firefox form history",
            "SELECT fieldname, value, timesUsed, firstUsed, lastUsed FROM moz_formhistory"
          );
          let ops = [];
          for (let row of rows) {
            let fieldname = row.getResultByName("fieldname");
            let value = row.getResultByName("value");
            if (fieldname && value) {
              ops.push({
                op: "add",
                fieldname,
                value,
                timesUsed: row.getResultByName("timesUsed"),
                firstUsed: row.getResultByName("firstUsed"),
                lastUsed: row.getResultByName("lastUsed"),
              });
            }
          }
          if (ops.length) {
            await lazy.FormHistory.update(ops);
          }
        })().then(
          () => aCallback(true),
          ex => {
            console.error(ex);
            aCallback(false);
          }
        );
      },
    };
  }
}

function firefoxFamily(key, folder) {
  return class extends FirefoxFamilyMigrator {
    static get key() {
      return key;
    }

    static get displayNameL10nID() {
      return `migration-wizard-migrator-display-name-${key}`;
    }

    static get folder() {
      return folder;
    }
  };
}

export const MozillaFirefoxMigrator = firefoxFamily("mozilla-firefox", ["Mozilla", "Firefox"]);
export const ZenMigrator = firefoxFamily("zen", ["zen"]);
export const FloorpMigrator = firefoxFamily("floorp", ["Floorp"]);
export const LibreWolfMigrator = firefoxFamily("librewolf", ["librewolf"]);
export const WaterfoxMigrator = firefoxFamily("waterfox", ["Waterfox"]);
