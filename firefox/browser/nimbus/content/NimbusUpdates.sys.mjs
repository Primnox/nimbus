/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Nimbus updates. Firefox's own updater only takes packages signed with keys
// built into updater.exe, so Nimbus checks its release feed instead: when a
// newer version is out, it downloads the installer, checks its size and
// SHA-256 (a release that leaves either out is refused, not trusted), and when
// you say so, closes, installs it, and opens again with your tabs.
//
// Every Nimbus release runs on the same Firefox build, and Firefox only throws
// away its compiled copy of the browser's code when its own version or build
// changes. So after an update the new files are in place but the old code
// keeps running, old version number and all. Nimbus reopens with
// -purgecaches after it installs, and at every start compares the version it
// is running with the one in its files, restarting once when they differ.
//
// The installer helps too, for updates run by an older Nimbus's updater:
// Firefox's install background task, which starts from the new files, has
// every profile this copy last ran drop that saved copy at its next start. The
// same task puts Nimbus's names on the Windows entries setup.exe wrote.
//
// Every step goes into nimbus-updates.log in the profile, including what the
// installer script did after Nimbus closed, and Settings > Updates shows it.

import { setTimeout, setInterval } from "resource://gre/modules/Timer.sys.mjs";
import { VERSION } from "chrome://browser/content/nimbus/version.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  Downloads: "resource://gre/modules/Downloads.sys.mjs",
  FileUtils: "resource://gre/modules/FileUtils.sys.mjs",
  SessionStore: "moz-src:///browser/components/sessionstore/SessionStore.sys.mjs",
});

const FEED_PREF = "nimbus.update.feed";
// Where the newest release is described, in the order they're asked. The first is
// a file in the release itself (.github/workflows/publish.yml puts it there). The
// second is GitHub's API, which knows any release but answers only 60 questions
// an hour from one address. Many homes can share an address, and then it says
// 403 as often as not.
const DEFAULT_FEEDS = ["https://github.com/Primnox/nimbus/releases/latest/download/update.json", "https://api.github.com/repos/Primnox/nimbus/releases/latest"];
const AUTO_PREF = "nimbus.update.auto";
const LAST_PREF = "nimbus.update.lastCheck";
// The version an update was installing, until Nimbus opens again.
const PENDING_PREF = "nimbus.update.pending";
// The installed version Nimbus last restarted to load, so it restarts once.
const REFRESHED_PREF = "nimbus.update.refreshedFor";
// Makes the next start bring back the tabs that were open.
const RESUME_PREF = "browser.sessionstore.resume_session_once";
// How long the installer script waits for Nimbus to finish closing, counted
// from the moment the quit was granted. Closing takes seconds; one still open
// after this is stuck, and an installer can't replace files in a running copy.
const QUIT_WAIT_SECONDS = 120;
const DAY = 86400;
// After a check that got no answer: how long until the next tries, in seconds.
const RETRY = [15 * 60, 3600, 4 * 3600];
const ONLINE = "network:link-status-changed";
const LOG_NAME = "nimbus-updates.log";
// Lines the log keeps; older ones are dropped when Nimbus starts.
const LOG_KEEP = 300;
// Read from the files themselves: fetching it skips Firefox's compiled copy.
const VERSION_URL = "chrome://browser/content/nimbus/version.mjs";

// What setup.exe writes for the Windows entries says Mozilla and Firefox (the
// strings are fixed in its NSIS scripts, and setup.exe can't be rebuilt
// without a full build), so the install task puts these over them.
const PUBLISHER = "Primnox";
const ABOUT_URL = "https://primnox.github.io/nimbus/";
const HELP_URL = "https://github.com/Primnox/nimbus/issues";
const APP_DESCRIPTION = "Nimbus is a web browser from Primnox.";
// The file-type registrations are named FirefoxHTML-<install hash> and so on.
// Their keys stay as they are, since Windows ties default-app choices to
// them; only the names people see change.
const PROGIDS = [
  ["FirefoxHTML", "Nimbus HTML Document"],
  ["FirefoxPDF", "Nimbus PDF Document"],
  ["FirefoxURL", "Nimbus URL"],
];
const UNINSTALL_KEY = "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall";

// True when version a is newer than b. Numbers compare as numbers, so 1.10
// is newer than 1.9.
export function isNewer(a, b) {
  const pa = String(a).split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x !== y) {
      return x > y;
    }
  }
  return false;
}

// A folder as the registry and the file system each spell it, to compare.
function normalizeDir(p) {
  return String(p).replace(/^"|"$/g, "").replace(/\\+$/, "").toLowerCase();
}

// True when this copy is the one the installer put on the PC: an uninstall
// entry in the registry points at its folder. A copy run from a build folder
// or the portable zip has none, and running the installer wouldn't update it.
export function isInstalledCopy() {
  const here = normalizeDir(Services.dirsvc.get("XREExeF", Ci.nsIFile).parent.path);
  const READ = Ci.nsIWindowsRegKey.ACCESS_READ | Ci.nsIWindowsRegKey.WOW64_64;
  for (const root of [Ci.nsIWindowsRegKey.ROOT_KEY_LOCAL_MACHINE, Ci.nsIWindowsRegKey.ROOT_KEY_CURRENT_USER]) {
    const key = Cc["@mozilla.org/windows-registry-key;1"].createInstance(Ci.nsIWindowsRegKey);
    try {
      key.open(root, UNINSTALL_KEY, READ);
    } catch {
      continue;
    }
    try {
      for (let i = 0; i < key.childCount; i++) {
        let child = null;
        try {
          child = key.openChild(key.getChildName(i), READ);
          if (child.hasValue("InstallLocation") && normalizeDir(child.readStringValue("InstallLocation")) === here) {
            return true;
          }
        } catch {
          // An entry we can't read isn't ours.
        } finally {
          if (child) {
            child.close();
          }
        }
      }
    } finally {
      key.close();
    }
  }
  return false;
}

function sha256(path) {
  const file = new lazy.FileUtils.File(path);
  const stream = Cc["@mozilla.org/network/file-input-stream;1"].createInstance(Ci.nsIFileInputStream);
  stream.init(file, 0x01, 0, 0);
  try {
    const hash = Cc["@mozilla.org/security/hash;1"].createInstance(Ci.nsICryptoHash);
    hash.init(Ci.nsICryptoHash.SHA256);
    hash.updateFromStream(stream, 0xffffffff);
    return Array.from(hash.finish(false), (c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join("");
  } finally {
    stream.close();
  }
}

function samePath(a, b) {
  const norm = (p) => String(p).replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();
  return norm(a) === norm(b);
}

function megabytes(bytes) {
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

// profiles.ini and installs.ini as sections in order, each with its lines,
// so they can be split and written back as Firefox wrote them.
function parseIni(text) {
  const sections = [];
  let current = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const head = /^\[(.+)\]$/.exec(line);
    if (head) {
      current = { name: head[1], lines: [] };
      sections.push(current);
    } else if (current && line && !line.startsWith(";") && !line.startsWith("#")) {
      current.lines.push(line);
    }
  }
  return sections;
}

function writeIni(sections) {
  return sections.map((s) => `[${s.name}]\n${s.lines.join("\n")}\n`).join("\n");
}

// Why an installer can't be checked against its release, or null when it can.
// The installer runs elevated, so a release that leaves out the size or the
// SHA-256, or gives another kind of fingerprint, is refused, never waved
// through unchecked.
function whyUnchecked(asset) {
  if (!(asset.size > 0)) {
    return "the release doesn't give the installer's size, so it can't be checked";
  }
  const digest = String(asset.digest || "");
  if (!digest) {
    return "the release doesn't give the installer's SHA-256, so it can't be checked";
  }
  const kind = digest.split(":")[0];
  if (kind.toLowerCase() !== "sha256") {
    return `the release's fingerprint is ${kind.slice(0, 20)}, not SHA-256, so it can't be checked`;
  }
  if (!/^sha256:[0-9a-f]{64}$/i.test(digest)) {
    return "the release's SHA-256 isn't valid, so it can't be checked";
  }
  return null;
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

class Updates {
  constructor() {
    // status: idle, checking, none, available, downloading, ready or error.
    // files: the version in Nimbus's files, once read.
    // notice: why the last "Restart and update" did nothing, if it didn't.
    this.state = { status: "idle", current: VERSION, files: null, log: [] };
    this.entries = [];
    this.writing = Promise.resolve();
    this.listeners = new Set();
    this.started = false;
    // True from "Restart and update" until a refused quit gives it back.
    this.installing = false;
    // Checks in a row that got no answer, and when the next may be.
    this.failures = 0;
    this.notBefore = 0;
  }

  logPath() {
    return PathUtils.join(PathUtils.profileDir, LOG_NAME);
  }

  // level: info, ok or problem.
  log(event, text, level = "info") {
    const entry = { t: new Date().toISOString(), event, text, level };
    this.entries = [...this.entries, entry].slice(-LOG_KEEP);
    this.writing = this.writing
      .then(() => IOUtils.writeUTF8(this.logPath(), JSON.stringify(entry) + "\n", { mode: "appendOrCreate" }))
      .catch((e) => console.error("Nimbus: writing the update log", e));
    this.set({ log: this.entries });
    return entry;
  }

  async readLog() {
    let raw;
    try {
      raw = await IOUtils.readUTF8(this.logPath());
    } catch (e) {
      if (e.name !== "NotFoundError") {
        console.error("Nimbus: reading the update log", e);
      }
      return [];
    }
    const entries = [];
    for (const line of raw.replace(/^﻿/, "").split(/\r?\n/)) {
      if (!line.trim()) {
        continue;
      }
      try {
        const entry = JSON.parse(line);
        if (entry && entry.t && entry.text) {
          entries.push(entry);
        }
      } catch {
        // A line cut short when Windows shut down mid-write.
      }
    }
    return entries;
  }

  logText() {
    return this.entries.map((e) => `${e.t}  ${e.level === "problem" ? "!" : " "} ${e.text}`).join("\n");
  }

  revealLog() {
    const file = new lazy.FileUtils.File(this.logPath());
    if (file.exists()) {
      file.reveal();
    }
  }

  // Called by the installer through Firefox's install background task, with
  // the new files in place: each profile whose last run was from this copy
  // gets Firefox's own InvalidateCaches flag, so its next start loads the new
  // code whichever updater, old or new, opens it. root and appDir are for
  // tests. Returns the profile folders it marked.
  async refreshProfiles({
    root = Services.dirsvc.get("UAppData", Ci.nsIFile).path,
    appDir = PathUtils.join(Services.dirsvc.get("XREExeF", Ci.nsIFile).parent.path, "browser"),
  } = {}) {
    const factory = Cc["@mozilla.org/xpcom/ini-parser-factory;1"].getService(Ci.nsIINIParserFactory);
    const read = (parser, section, key, fallback) => {
      try {
        return parser.getString(section, key);
      } catch {
        return fallback;
      }
    };
    const listPath = PathUtils.join(root, "profiles.ini");
    if (!(await IOUtils.exists(listPath))) {
      return [];
    }
    const list = factory.createINIParser(new lazy.FileUtils.File(listPath));
    const marked = [];
    const sections = list.getSections();
    while (sections.hasMore()) {
      const section = sections.getNext();
      const path = section.startsWith("Profile") ? read(list, section, "Path", "") : "";
      if (!path) {
        continue;
      }
      try {
        const dir = read(list, section, "IsRelative", "0") === "1" ? PathUtils.join(root, ...path.split("/")) : path;
        const compatPath = PathUtils.join(dir, "compatibility.ini");
        if (!(await IOUtils.exists(compatPath))) {
          continue;
        }
        const compatFile = new lazy.FileUtils.File(compatPath);
        const compat = factory.createINIParser(compatFile);
        if (!samePath(read(compat, "Compatibility", "LastAppDir", ""), appDir)) {
          continue;
        }
        compat.QueryInterface(Ci.nsIINIParserWriter).setString("Compatibility", "InvalidateCaches", "1");
        compat.writeFile(compatFile);
        marked.push(dir);
        const entry = { t: new Date().toISOString(), event: "refresh-set", text: `The installer put Nimbus ${VERSION} in place and set this profile to load it at its next start.`, level: "info", by: "installer" };
        await IOUtils.writeUTF8(PathUtils.join(dir, LOG_NAME), JSON.stringify(entry) + "\n", { mode: "appendOrCreate" });
      } catch (e) {
        console.error(`Nimbus: refreshing profile ${path}`, e);
      }
    }
    return marked;
  }

  // Called by the installer through the install background task, before
  // refreshProfiles. Nimbus 1.0.11 and older kept their profiles where Firefox
  // does, %APPDATA%\Mozilla\Firefox; Nimbus now has its own folder,
  // %APPDATA%\Primnox\Nimbus. The first time this copy is installed, each of
  // the old folder's profiles that this copy ran (by compatibility.ini's
  // LastAppDir, as in refreshProfiles) moves over with its entries in
  // profiles.ini and installs.ini, so Nimbus opens on the same tabs,
  // passwords and history. A real Firefox's profiles in that folder stay where
  // they are. Moving within one drive is a rename, so it takes no time. It does
  // nothing once the new folder has a profiles.ini. from, to and appDir are
  // for tests. Returns the profile folders it moved.
  async moveProfiles({
    from = PathUtils.join(Services.dirsvc.get("AppData", Ci.nsIFile).path, "Mozilla", "Firefox"),
    to = Services.dirsvc.get("UAppData", Ci.nsIFile).path,
    appDir = PathUtils.join(Services.dirsvc.get("XREExeF", Ci.nsIFile).parent.path, "browser"),
  } = {}) {
    const fromList = PathUtils.join(from, "profiles.ini");
    if (samePath(from, to) || (await IOUtils.exists(PathUtils.join(to, "profiles.ini"))) || !(await IOUtils.exists(fromList))) {
      return [];
    }
    const old = parseIni(await IOUtils.readUTF8(fromList));
    const value = (section, key) => {
      const line = section.lines.find((l) => l.startsWith(`${key}=`));
      return line === undefined ? undefined : line.slice(key.length + 1);
    };
    const factory = Cc["@mozilla.org/xpcom/ini-parser-factory;1"].getService(Ci.nsIINIParserFactory);
    const ranHere = async (dir) => {
      const compatPath = PathUtils.join(dir, "compatibility.ini");
      if (!(await IOUtils.exists(compatPath))) {
        return false;
      }
      try {
        const compat = factory.createINIParser(new lazy.FileUtils.File(compatPath));
        return samePath(compat.getString("Compatibility", "LastAppDir"), appDir);
      } catch {
        return false;
      }
    };

    // Profiles to move, by the Path value profiles.ini gives them.
    const moving = new Map();
    for (const section of old) {
      const path = /^Profile\d+$/.test(section.name) ? value(section, "Path") : undefined;
      if (!path) {
        continue;
      }
      const relative = value(section, "IsRelative") !== "0";
      const dir = relative ? PathUtils.join(from, ...path.split("/")) : path;
      if (relative && (await IOUtils.exists(dir)) && (await ranHere(dir))) {
        moving.set(path, { section, dir, dest: PathUtils.join(to, ...path.split("/")) });
      }
    }
    if (!moving.size) {
      return [];
    }

    const moved = [];
    for (const [path, m] of moving) {
      try {
        await IOUtils.makeDirectory(PathUtils.parent(m.dest), { createAncestors: true });
        await IOUtils.move(m.dir, m.dest);
        moved.push(m.dest);
      } catch (e) {
        console.error(`Nimbus: moving profile ${path}`, e);
        moving.delete(path);
      }
    }
    // An install whose default profile moved, by its section name.
    const installs = old.filter((s) => /^Install[0-9A-F]+$/.test(s.name) && moving.has(value(s, "Default")));
    const installNames = new Set(installs.map((s) => s.name));

    // The new folder's list: the moved profiles, renumbered, and their installs.
    const fresh = [{ name: "General", lines: ["StartWithLastProfile=1", "Version=2"] }];
    let n = 0;
    for (const { section } of moving.values()) {
      fresh.push({ name: `Profile${n++}`, lines: section.lines });
    }
    fresh.push(...installs);
    await IOUtils.writeUTF8(PathUtils.join(to, "profiles.ini"), writeIni(fresh), { tmpPath: PathUtils.join(to, "profiles.ini.tmp") });
    const oldInstallsPath = PathUtils.join(from, "installs.ini");
    if (installNames.size && (await IOUtils.exists(oldInstallsPath))) {
      const oldInstalls = parseIni(await IOUtils.readUTF8(oldInstallsPath));
      const ours = oldInstalls.filter((s) => installNames.has(`Install${s.name}`));
      if (ours.length) {
        await IOUtils.writeUTF8(PathUtils.join(to, "installs.ini"), writeIni(ours));
        await IOUtils.writeUTF8(oldInstallsPath, writeIni(oldInstalls.filter((s) => !installNames.has(`Install${s.name}`))));
      }
    }

    // What stays in the old folder: its other profiles, renumbered, and the
    // rest of its sections.
    const left = [];
    let k = 0;
    for (const section of old) {
      if (/^Profile\d+$/.test(section.name)) {
        if (moving.has(value(section, "Path"))) {
          continue;
        }
        left.push({ name: `Profile${k++}`, lines: section.lines });
      } else if (!installNames.has(section.name)) {
        left.push(section);
      }
    }
    await IOUtils.writeUTF8(fromList, writeIni(left), { tmpPath: `${fromList}.tmp` });

    for (const dest of moved) {
      const entry = { t: new Date().toISOString(), event: "profile-moved", text: `The installer moved this profile from ${from} to Nimbus's own folder, ${to}.`, level: "info", by: "installer" };
      await IOUtils.writeUTF8(PathUtils.join(dest, LOG_NAME), JSON.stringify(entry) + "\n", { mode: "appendOrCreate" });
    }
    return moved;
  }

  // Called by the install background task after moveProfiles. Up to 1.0.11
  // Nimbus ran as firefox.exe; setup.exe removes it (it is in the old
  // precomplete list) and makes new shortcuts to nimbus.exe, but shortcuts it
  // didn't make, such as taskbar pins and copies the user made, would point
  // at nothing. Each .lnk on the desktops, in the Start menus and among the
  // taskbar pins that points at this folder's firefox.exe now points at
  // nimbus.exe, with its icon. folders and installDir are for tests. Returns
  // the shortcuts it changed and anything that went wrong.
  async retargetShortcuts({ folders = null, installDir = Services.dirsvc.get("XREExeF", Ci.nsIFile).parent.path } = {}) {
    const { Subprocess } = ChromeUtils.importESModule("resource://gre/modules/Subprocess.sys.mjs");
    const quote = (s) => `'${String(s).replace(/'/g, "''")}'`;
    const oldExe = PathUtils.join(installDir, "firefox.exe");
    const newExe = Services.dirsvc.get("XREExeF", Ci.nsIFile).leafName === "firefox.exe" ? null : PathUtils.join(installDir, Services.dirsvc.get("XREExeF", Ci.nsIFile).leafName);
    if (!newExe) {
      return { changed: [], problems: [] };
    }
    const where = folders
      ? folders.map(quote).join(", ")
      : "[Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('CommonDesktopDirectory'), [Environment]::GetFolderPath('StartMenu'), [Environment]::GetFolderPath('CommonStartMenu'), (Join-Path $env:APPDATA 'Microsoft\\Internet Explorer\\Quick Launch')";
    const script = [
      "$ErrorActionPreference = 'Stop'",
      `$old = ${quote(oldExe)}`,
      `$new = ${quote(newExe)}`,
      "$sh = New-Object -ComObject WScript.Shell",
      `foreach ($d in @(${where})) {`,
      "  if (-not $d -or -not (Test-Path -LiteralPath $d)) { continue }",
      "  foreach ($f in Get-ChildItem -LiteralPath $d -Filter *.lnk -Recurse -ErrorAction SilentlyContinue) {",
      "    try {",
      "      $l = $sh.CreateShortcut($f.FullName)",
      "      if ($l.TargetPath -ieq $old) {",
      "        $l.TargetPath = $new",
      "        if ($l.IconLocation -like ($old + '*')) { $l.IconLocation = $new + $l.IconLocation.Substring($old.Length) }",
      "        $l.Save()",
      "        'changed|' + $f.FullName",
      "      }",
      "    } catch { 'problem|' + $f.FullName + ': ' + $_.Exception.Message }",
      "  }",
      "}",
    ].join("\n");
    const ps = Services.dirsvc.get("SysD", Ci.nsIFile);
    ps.append("WindowsPowerShell");
    ps.append("v1.0");
    ps.append("powershell.exe");
    const proc = await Subprocess.call({ command: ps.path, arguments: ["-NoProfile", "-NonInteractive", "-Command", script], stderr: "stdout" });
    let out = "";
    let chunk;
    while ((chunk = await proc.stdout.readString())) {
      out += chunk;
    }
    await proc.wait();
    const changed = [];
    const problems = [];
    for (const line of out.split(/\r?\n/)) {
      if (line.startsWith("changed|")) {
        changed.push(line.slice(8));
      } else if (line.trim()) {
        problems.push(line.replace(/^problem\|/, ""));
      }
    }
    return { changed, problems };
  }

  // Called by the same install background task, once setup.exe has written
  // its registry entries. Puts Nimbus's names over the Mozilla and Firefox
  // ones, and only in this install's own keys: the uninstall entries whose
  // InstallLocation is this folder, the file-type registrations named with
  // this install's hash, and its default-app description. A value setup.exe
  // didn't write is left out, except the four on the uninstall entry. It needs
  // write access where setup.exe wrote (HKLM for a per-machine install), which
  // the task has when the installer runs elevated, and in a copy that was
  // never installed it finds nothing. roots, prefix, installDir and hash are
  // for tests: a prefix puts the whole tree under another key, such as
  // HKCU\Software\NimbusTest\x. Returns what it changed and what it couldn't.
  // With startup set it only renames the file types' names, and only the ones
  // that still say Firefox (see fixUserFileTypes).
  fixWindowsEntries({
    roots = [Ci.nsIWindowsRegKey.ROOT_KEY_LOCAL_MACHINE, Ci.nsIWindowsRegKey.ROOT_KEY_CURRENT_USER],
    prefix = "",
    installDir = Services.dirsvc.get("XREExeF", Ci.nsIFile).parent.path,
    hash = Cc["@mozilla.org/xre/directory-provider;1"].getService(Ci.nsIXREDirProvider).getInstallHash(),
    startup = false,
  } = {}) {
    // Without a hash, "FirefoxHTML-" would name some other key.
    if (!/^[0-9A-F]+$/i.test(hash)) {
      throw new Error(`no install hash to find this install's entries by (got "${hash}")`);
    }
    const REG = Ci.nsIWindowsRegKey;
    const READ = REG.ACCESS_READ | REG.WOW64_64;
    const WRITE = READ | REG.ACCESS_WRITE;
    const rootNames = { [REG.ROOT_KEY_LOCAL_MACHINE]: "HKLM", [REG.ROOT_KEY_CURRENT_USER]: "HKCU" };
    const base = prefix ? `${String(prefix).replace(/\\+$/, "")}\\` : "";
    const here = normalizeDir(installDir);
    const changed = [];
    const problems = [];
    const newKey = () => Cc["@mozilla.org/windows-registry-key;1"].createInstance(REG);

    // Writes a value that differs. A value that isn't there is only added when
    // asked: the others are setup.exe's to write, and absent means it didn't.
    const put = (key, label, name, value, add = false) => {
      const had = key.hasValue(name);
      if (!had && !add) {
        return;
      }
      const before = had ? key.readStringValue(name) : null;
      // At start-up only a name that still says Firefox is ours to replace.
      if (before === value || (startup && !/firefox/i.test(before))) {
        return;
      }
      key.writeStringValue(name, value);
      changed.push(`${label}: ${name || "(Default)"} ${before === null ? "added" : `was "${before}"`}, now "${value}"`);
    };
    const fix = (key, label, edit) => {
      try {
        edit(key, label);
      } catch (e) {
        problems.push(`${label}: ${e.message || e}`);
      } finally {
        key.close();
      }
    };

    for (const root of roots) {
      const rootName = rootNames[root] || String(root);
      // A key of this install, if setup.exe wrote it under this root.
      const edit = (path, change) => {
        const label = `${rootName}\\${base}${path}`;
        const probe = newKey();
        try {
          probe.open(root, base + path, READ);
          probe.close();
        } catch {
          return;
        }
        const key = newKey();
        try {
          key.open(root, base + path, WRITE);
        } catch (e) {
          problems.push(`${label}: can't open it for writing (${e.message || e})`);
          return;
        }
        fix(key, label, change);
      };

      // The start-up pass leaves the uninstall entries alone, so it doesn't open
      // them either (an opened key stays open until closed).
      const uninstall = newKey();
      let listed = false;
      try {
        if (!startup) {
          uninstall.open(root, base + UNINSTALL_KEY, READ);
          listed = true;
        }
      } catch {
        // No uninstall entries under this root.
      }
      if (listed) {
        try {
          for (let i = 0; i < uninstall.childCount; i++) {
            const name = uninstall.getChildName(i);
            let ours = false;
            let child = null;
            try {
              child = uninstall.openChild(name, READ);
              ours = child.hasValue("InstallLocation") && normalizeDir(child.readStringValue("InstallLocation")) === here;
            } catch {
              // An entry we can't read isn't ours.
            } finally {
              if (child) {
                child.close();
              }
            }
            if (!ours) {
              continue;
            }
            const label = `${rootName}\\${base}${UNINSTALL_KEY}\\${name}`;
            let key = null;
            try {
              key = uninstall.openChild(name, WRITE);
            } catch (e) {
              problems.push(`${label}: can't open it for writing (${e.message || e})`);
              continue;
            }
            fix(key, label, (k, l) => {
              put(k, l, "Publisher", PUBLISHER, true);
              put(k, l, "URLInfoAbout", ABOUT_URL, true);
              put(k, l, "HelpLink", HELP_URL, true);
              put(k, l, "DisplayVersion", VERSION, true);
            });
          }
        } finally {
          uninstall.close();
        }
      }

      for (const [id, name] of PROGIDS) {
        edit(`Software\\Classes\\${id}-${hash}`, (key, label) => {
          put(key, label, "", name);
          put(key, label, "FriendlyTypeName", name);
        });
      }
      if (!startup) {
        edit(`Software\\Clients\\StartMenuInternet\\Firefox-${hash}\\Capabilities`, (key, label) => {
          put(key, label, "ApplicationDescription", APP_DESCRIPTION);
        });
      }
    }
    return { changed, problems };
  }

  // Firefox's own default-PDF code writes this install's FirefoxPDF-<hash> (and
  // its siblings) under HKCU with Firefox's names, after the installer's task
  // has fixed the HKLM ones, and the installer can't fix a key that appears
  // later. So at every start, a minute after it and hourly, the file-type
  // names under HKCU that still say Firefox become Nimbus's. It needs no
  // admin, writes only values that already exist, and leaves the key names
  // alone, since Windows ties default-app choices to them. What it changes and
  // what stops it go in the update log: after 1.0.7's first start the user's
  // PDF type still said Firefox and nothing showed why. options are for tests.
  fixUserFileTypes(options = {}) {
    if (!("@mozilla.org/windows-registry-key;1" in Cc)) {
      return { changed: [], problems: [] };
    }
    try {
      const result = this.fixWindowsEntries({ roots: [Ci.nsIWindowsRegKey.ROOT_KEY_CURRENT_USER], startup: true, ...options });
      if (result.changed.length) {
        this.log("names", `Put Nimbus's names on ${result.changed.length} file-type entries Firefox had written for this user.`);
      }
      for (const problem of result.problems) {
        console.error(`Nimbus: file types: ${problem}`);
        this.log("names-failed", `Couldn't rename a file type: ${problem}`, "problem");
      }
      return result;
    } catch (e) {
      console.error("Nimbus: renaming the user's file types", e);
      this.log("names-failed", `Couldn't rename this user's file types: ${e.message || e}`, "problem");
      return { changed: [], problems: [String(e)] };
    }
  }

  async filesVersion() {
    try {
      const res = await fetch(VERSION_URL, { cache: "no-store" });
      const found = /VERSION = "([^"]+)"/.exec(await res.text());
      return found ? found[1] : null;
    } catch (e) {
      console.error("Nimbus: reading the installed version", e);
      return null;
    }
  }

  subscribe(fn) {
    this.listeners.add(fn);
    fn(this.state);
    return () => this.listeners.delete(fn);
  }

  set(patch) {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) {
      try {
        fn(this.state);
      } catch (e) {
        console.error(e);
      }
    }
  }

  // The setting holds addresses of your own, with spaces between them.
  feeds() {
    const own = Services.prefs.getStringPref(FEED_PREF, "").split(" ").filter(Boolean);
    return own.length ? own : DEFAULT_FEEDS;
  }

  // Once a day while Nimbus runs, the first check a little after it starts.
  startAutomatic() {
    if (this.started) {
      return;
    }
    this.started = true;
    this.fixUserFileTypes();
    this.afterStart().catch((e) => console.error("Nimbus: update start-up", e));
    setTimeout(() => this.maybeCheck(), 30_000);
    // Again once the start is over, in case anything wrote Firefox's names
    // while Nimbus was opening.
    setTimeout(() => this.fixUserFileTypes(), 60_000);
    setInterval(() => {
      this.fixUserFileTypes();
      this.maybeCheck();
    }, 3600_000);
    // A PC that was offline may just have come back.
    Services.obs.addObserver((subject, topic, data) => {
      if (data === "up" && this.failures) {
        this.notBefore = 0;
        setTimeout(() => this.maybeCheck(), 5000);
      }
    }, ONLINE);
  }

  async afterStart() {
    // Queued ahead of any line logged meanwhile, so none is read twice.
    const read = this.writing.then(() => this.readLog());
    this.writing = read.then(() => {});
    const loaded = await read;
    this.entries = [...loaded, ...this.entries].slice(-LOG_KEEP);
    if (loaded.length > LOG_KEEP) {
      const kept = loaded.slice(-LOG_KEEP);
      this.writing = this.writing
        .then(() => IOUtils.writeUTF8(this.logPath(), kept.map((e) => JSON.stringify(e) + "\n").join("")))
        .catch((e) => console.error("Nimbus: trimming the update log", e));
    }
    this.set({ log: this.entries });
    await this.checkFiles();
  }

  async checkFiles() {
    const files = await this.filesVersion();
    this.set({ files });
    const pending = Services.prefs.getStringPref(PENDING_PREF, "");
    const refreshed = Services.prefs.getStringPref(REFRESHED_PREF, "");
    if (files && files !== VERSION) {
      if (refreshed !== files) {
        Services.prefs.setStringPref(REFRESHED_PREF, files);
        this.log("refresh", `Nimbus ${files} is installed, but ${VERSION} was still running from Firefox's saved copy of the code. Restarting once to load ${files}.`);
        // Quitting before the last session is back would save over it.
        await lazy.SessionStore.promiseAllWindowsRestored;
        await this.writing;
        Services.appinfo.invalidateCachesOnRestart();
        Services.prefs.setBoolPref(RESUME_PREF, true);
        Services.startup.quit(Ci.nsIAppStartup.eAttemptQuit | Ci.nsIAppStartup.eRestart);
        return;
      }
      this.log("stale", `Nimbus ${files} is installed, but ${VERSION} is still running after a restart.`, "problem");
      this.set({ status: "error", error: `Nimbus ${files} is installed but ${VERSION} is still running. Close Nimbus and open it again` });
      return;
    }
    if (refreshed) {
      Services.prefs.clearUserPref(REFRESHED_PREF);
    }
    if (pending) {
      Services.prefs.clearUserPref(PENDING_PREF);
    }
    if (pending && isNewer(pending, VERSION)) {
      // The installer script logged why, if it got that far this time.
      const since = this.entries.map((e) => e.event).lastIndexOf("install");
      const last = this.entries
        .slice(since + 1)
        .reverse()
        .find((e) => ["install-failed", "busy", "timeout"].includes(e.event));
      this.log("not-installed", `Nimbus ${pending} didn't install, so this is still ${VERSION}.`, "problem");
      this.set({ status: "error", error: `Nimbus ${pending} didn't install${last ? `. ${last.text.replace(/\.$/, "")}` : ". Try again, and allow it when Windows asks"}` });
    } else if (pending || refreshed) {
      this.log("updated", `Now running Nimbus ${VERSION}.`, "ok");
    }
  }

  maybeCheck() {
    const now = Math.floor(Date.now() / 1000);
    // A last check in the future comes from a clock that was wrong then.
    if (!Services.prefs.getBoolPref(AUTO_PREF, true) || Math.abs(now - Services.prefs.getIntPref(LAST_PREF, 0)) < DAY || Date.now() < this.notBefore) {
      return;
    }
    if (["idle", "none", "error"].includes(this.state.status)) {
      this.check().catch(() => {});
    }
  }

  // What the first of the feeds to answer says about the newest release.
  async newest() {
    let why = null;
    for (const feed of this.feeds()) {
      try {
        const res = await fetch(feed, { credentials: "omit", cache: "no-store", headers: { Accept: "application/vnd.github+json" } });
        if (!res.ok) {
          const busy = res.status === 403 || res.status === 429;
          throw new Error(res.status === 404 ? "no releases yet" : `the update server answered ${res.status}${busy ? ": too many questions from your network" : ""}`);
        }
        return { feed, data: await res.json() };
      } catch (e) {
        why = { feed, error: e };
      }
    }
    throw Object.assign(new Error(why.error.message || String(why.error)), { feed: why.feed });
  }

  async check() {
    this.set({ status: "checking", error: null });
    try {
      const { feed, data } = await this.newest();
      // Only an answer counts as a check. Without one, the next try is soon.
      this.failures = 0;
      this.notBefore = 0;
      Services.prefs.setIntPref(LAST_PREF, Math.floor(Date.now() / 1000));
      const version = String(data.tag_name || "").replace(/^v/i, "");
      const exes = (data.assets || []).filter((a) => /\.exe$/i.test(a.name || ""));
      const asset = exes.find((a) => /setup|install/i.test(a.name)) || exes[0];
      if (!version || !isNewer(version, VERSION) || !asset) {
        this.log("check", version ? `Checked ${hostOf(feed)}: the newest release is ${version}, and this is ${VERSION}.` : `Checked ${hostOf(feed)}: no version in its answer.`);
        this.set({ status: "none", checkedAt: Date.now() });
        return this.state;
      }
      this.log("check", `Nimbus ${version} is out; this is ${VERSION}. Installer: ${asset.name}${asset.size ? `, ${megabytes(asset.size)}` : ""}.`);
      this.set({
        status: "available",
        installable: this.installable(),
        version,
        page: data.html_url || null,
        notes: String(data.body || "").slice(0, 2000),
        asset: { url: asset.browser_download_url, name: asset.name, size: asset.size || 0, digest: asset.digest || null },
      });
    } catch (e) {
      const wait = RETRY[Math.min(this.failures++, RETRY.length - 1)];
      this.notBefore = Date.now() + wait * 1000;
      if (this.started) {
        setTimeout(() => this.maybeCheck(), wait * 1000 + 1000);
      }
      this.log("check-failed", `Couldn't check ${hostOf(e.feed || "")}: ${String(e.message || e).replace(/\.$/, "")}. Trying again in ${wait < 3600 ? `${wait / 60} minutes` : wait === 3600 ? "an hour" : `${wait / 3600} hours`}.`, "problem");
      this.set({ status: "error", error: e.message || String(e) });
    }
    return this.state;
  }

  installable() {
    if (this._installable === undefined) {
      try {
        this._installable = isInstalledCopy();
      } catch (e) {
        console.error("Nimbus: looking for the installed copy", e);
        this._installable = false;
      }
    }
    return this._installable;
  }

  async download() {
    const { asset } = this.state;
    if (!this.installable()) {
      this.log("not-installable", "This copy wasn't put here by the installer, so it can't update itself. Get the installer instead.");
      return this.state;
    }
    const secure = asset && (/^https:\/\//.test(asset.url) || Services.prefs.getBoolPref("nimbus.update.allowInsecure", false));
    if (!secure) {
      this.log("download-failed", `Refused to download from ${asset ? asset.url : "nowhere"}: the address isn't secure.`, "problem");
      this.set({ status: "error", error: "the installer's address isn't secure" });
      return this.state;
    }
    // Before anything is fetched, so nothing unchecked is even on the disk.
    const unchecked = whyUnchecked(asset);
    if (unchecked) {
      this.log("download-failed", `Refused to download ${asset.name}: ${unchecked}.`, "problem");
      this.set({ status: "error", error: unchecked });
      return this.state;
    }
    this.set({ status: "downloading", progress: 0 });
    this.log("download", `Downloading ${asset.name} from ${hostOf(asset.url)}.`);
    try {
      const dir = PathUtils.join(PathUtils.tempDir, "nimbus-update");
      await IOUtils.makeDirectory(dir, { ignoreExisting: true });
      const target = PathUtils.join(dir, asset.name.replace(/[^\w.-]/g, "_"));
      await IOUtils.remove(target, { ignoreAbsent: true });
      const dl = await lazy.Downloads.createDownload({ source: asset.url, target });
      dl.onchange = () => this.set({ progress: dl.progress || 0 });
      await dl.start();
      const { size } = await IOUtils.stat(target);
      if (size !== asset.size) {
        await IOUtils.remove(target, { ignoreAbsent: true });
        throw new Error(`the download came out the wrong size (${size} bytes, expected ${asset.size})`);
      }
      const got = sha256(target);
      if (got !== asset.digest.slice(7).toLowerCase()) {
        await IOUtils.remove(target, { ignoreAbsent: true });
        throw new Error(`the download didn't match its fingerprint (SHA-256 ${got.slice(0, 12)}..., expected ${asset.digest.slice(7, 19)}...)`);
      }
      this.log("downloaded", `Downloaded ${megabytes(size)} to ${target}; size and SHA-256 match the release.`, "ok");
      this.set({ status: "ready", file: target, progress: 100 });
    } catch (e) {
      this.log("download-failed", `Download failed: ${e.message || e}.`, "problem");
      this.set({ status: "error", error: e.message || String(e) });
    }
    return this.state;
  }

  // What runs once Nimbus has closed. Every Nimbus process has to be gone, or
  // the installer can only swap the files in at the next Windows restart. The
  // download was checked against its SHA-256, so Windows needn't warn about it
  // coming from the internet. The installer goes into this copy's own folder,
  // and Nimbus opens again on this profile, since a copy started on its own
  // would pick the default one, with -purgecaches so it runs the new code.
  // The wait for Nimbus ends after waitSeconds: a Nimbus still open then isn't
  // closing, and the script gives up without installing or reopening anything.
  // Each step adds a line to the update log for Settings to show.
  installScript(file, waitSeconds = QUIT_WAIT_SECONDS) {
    const exe = Services.dirsvc.get("XREExeF", Ci.nsIFile);
    const dir = exe.parent.path;
    const profile = Services.dirsvc.get("ProfD", Ci.nsIFile).path;
    const quote = (s) => `'${String(s).replace(/'/g, "''")}'`;
    const say = (kind, text, level = "info") => `Say ${quote(kind)} ${text} ${quote(level)}`;
    const running = `Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith(${quote(dir + "\\")}, [StringComparison]::OrdinalIgnoreCase) }`;
    return [
      `function Say($kind, $text, $level) { $line = @{ t = (Get-Date).ToUniversalTime().ToString('o'); event = $kind; text = $text; level = $level; by = 'script' } | ConvertTo-Json -Compress; [IO.File]::AppendAllText(${quote(this.logPath())}, $line + [char]10, (New-Object Text.UTF8Encoding $false)) }`,
      say("waiting", quote("Waiting for Nimbus to close.")),
      `$main = Get-Process -Id ${Services.appinfo.processID} -ErrorAction SilentlyContinue`,
      `if ($main -and -not $main.WaitForExit(${waitSeconds * 1000})) { ${say("timeout", quote(`Nimbus was still open ${waitSeconds} seconds after it started to close, so the update was not installed and Nimbus was left alone.`), "problem")}; exit }`,
      `$until = (Get-Date).AddSeconds(30)`,
      `while ((${running}) -and (Get-Date) -lt $until) { Start-Sleep -Milliseconds 250 }`,
      `$left = @(${running})`,
      `if ($left.Count) { ${say("busy", "('Still running after 30 seconds, so the installer may not be able to replace them: ' + (($left | ForEach-Object { $_.Name + ' (' + $_.Id + ')' }) -join ', ') + '.')", "problem")} }`,
      `Unblock-File -LiteralPath ${quote(file)} -ErrorAction SilentlyContinue`,
      say("installing", quote(`Running the installer: ${file} /S /D=${dir}`)),
      `try { $p = Start-Process -FilePath ${quote(file)} -ArgumentList '/S', ${quote(`/D=${dir}`)} -Verb RunAs -Wait -PassThru -ErrorAction Stop; $code = $p.ExitCode; if ($code -eq 0) { ${say("installed", quote("The installer finished (exit code 0)."), "ok")} } elseif ($null -eq $code) { ${say("installed", quote("The installer finished; Windows didn't say how."))} } else { ${say("install-failed", "('The installer stopped with exit code ' + $code + '.')", "problem")} } } catch { ${say("install-failed", "('The installer did not run: ' + $_.Exception.Message)", "problem")} }`,
      say("reopening", quote("Opening Nimbus again.")),
      `Start-Process -FilePath ${quote(exe.path)} -ArgumentList '-profile', ${quote(`"${profile}"`)}, '-purgecaches'`,
    ].join("; ");
  }

  startScript(script) {
    const ps = Services.dirsvc.get("SysD", Ci.nsIFile);
    ps.append("WindowsPowerShell");
    ps.append("v1.0");
    ps.append("powershell.exe");
    const proc = Cc["@mozilla.org/process/util;1"].createInstance(Ci.nsIProcess);
    proc.init(ps);
    proc.startHidden = true;
    const args = ["-NoProfile", "-WindowStyle", "Hidden", "-Command", script];
    proc.runw(false, args, args.length);
  }

  // Nimbus closes, the installer runs once it's gone, and Nimbus opens again
  // on the same profile with the same tabs, even if Windows' permission
  // prompt was turned down. Quitting can be called off (a page asking you to
  // stay, say), and a script already waiting would then install whenever
  // Nimbus finally closed, hours later. So the script starts only when the
  // quit is granted, which Firefox announces after every window has agreed to
  // close, and the update counts as pending only then. If nothing grants the
  // quit, nothing was started and Settings keeps offering "Restart and update".
  async install() {
    const { file, version } = this.state;
    if (this.state.status !== "ready" || !file || !this.installable() || this.installing) {
      return false;
    }
    this.installing = true;
    this.set({ notice: null });
    this.log("install", `Closing Nimbus to install ${version}.`);
    await this.writing;
    const script = this.installScript(file);
    // Set before quitting: the session is saved while the windows close.
    const resumeWas = Services.prefs.prefHasUserValue(RESUME_PREF) ? Services.prefs.getBoolPref(RESUME_PREF) : null;
    Services.prefs.setBoolPref(RESUME_PREF, true);
    let granted = false;
    const observer = {
      observe: () => {
        granted = true;
        Services.obs.removeObserver(observer, "quit-application-granted");
        Services.prefs.setStringPref(PENDING_PREF, version);
        try {
          this.startScript(script);
        } catch (e) {
          console.error("Nimbus: starting the installer script", e);
          this.log("install-failed", `The installer script didn't start: ${e.message || e}.`, "problem");
        }
      },
    };
    Services.obs.addObserver(observer, "quit-application-granted");
    let quitError = null;
    try {
      // A refused quit comes back quietly, without a notification.
      Services.startup.quit(Ci.nsIAppStartup.eAttemptQuit);
    } catch (e) {
      quitError = e;
    }
    if (granted) {
      return true;
    }
    // Not shutting down, so no later quit may start the script.
    Services.obs.removeObserver(observer, "quit-application-granted");
    if (resumeWas === null) {
      Services.prefs.clearUserPref(RESUME_PREF);
    } else {
      Services.prefs.setBoolPref(RESUME_PREF, resumeWas);
    }
    this.installing = false;
    const why = quitError ? `closing failed (${quitError.message || quitError})` : "something called off the quit";
    this.log("install-cancelled", `Nimbus didn't close (${why}), so the update was not started. Restart and update tries again.`, "problem");
    this.set({ notice: "Nimbus didn't close, so the update was not started." });
    return false;
  }
}

export const NimbusUpdates = new Updates();
export { VERSION };
