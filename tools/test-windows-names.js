// The Windows entries the installer writes say Mozilla and Firefox (setup.exe
// can't be rebuilt), so Firefox's install background task corrects them with
// NimbusUpdates.fixWindowsEntries(). This builds a throwaway copy of those
// entries under HKCU\Software\NimbusTest, shaped like the real ones (see the
// uninstall entry, file types and default-app registration of an install),
// runs the function against it, and checks that it changed exactly the
// publisher, links, version, file-type names and description of this
// install's own keys and nothing else: not another install's keys, not the
// icon, command or registration values, not the key names. The function is
// only ever given a key prefix and HKCU here, so nothing under HKLM or the
// real HKCU entries is read for writing. The tree is deleted at the end.
//
// It also runs the start-up pass, NimbusUpdates.fixUserFileTypes(): Firefox's
// default-PDF code writes the HKCU copies of the file types with Firefox's
// names, after the installer's task has run, so every start renames the ones
// that still say Firefox. That pass must touch only the file-type names, only
// where they say Firefox, only where the value already exists, and never a
// key's name.
//
// NIMBUS_PORT (default 2962) and NIMBUS_PROFILES (a folder for the profile,
// default the system temp folder) change where it runs.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { launch } = require('./marionette');

const PORT = Number(process.env.NIMBUS_PORT) || 2962;
const results = [];
const check = (name, ok, info = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`);

const VERSION = /VERSION = "([0-9.]+)"/.exec(fs.readFileSync(path.join(__dirname, '../firefox/browser/nimbus/content/version.mjs'), 'utf8'))[1];
const ROOT = `Software\\NimbusTest\\names-${process.pid}`;
const FULL = `HKCU\\${ROOT}`;
// Not the real install's folder or hash, so a mistake in the prefix could not
// reach the real keys.
const HASH = 'ABCDEF0123456789';
const OTHER = 'FEDCBA9876543210';
const DIR = 'C:\\NimbusTest\\Install';
const UNINSTALL = 'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall';
const SZ = 'REG_SZ';
const DW = 'REG_DWORD';

// One key per entry: [path, [[value name or '' for the default, type, data], ...]].
const uninstall = (name, location, extra = []) => [`${UNINSTALL}\\${name}`, [
  ['Comments', SZ, name],
  ['DisplayIcon', SZ, `${location}\\firefox.exe,0`],
  ['DisplayName', SZ, 'Primnox Nimbus (x64 en-US)'],
  ['InstallLocation', SZ, location],
  ['UninstallString', SZ, `"${location}\\uninstall\\helper.exe"`],
  ['NoModify', DW, '1'],
  ['NoRepair', DW, '1'],
  ['EstimatedSize', DW, '376037'],
  ['VersionMajor', SZ, '161'],
  ['VersionMinor', SZ, '0'],
  ...extra,
]];
const progId = (id, name, extra = []) => [
  [`Software\\Classes\\${id}`, [['', SZ, name], ['FriendlyTypeName', SZ, name], ['EditFlags', DW, '2'], ...extra]],
  [`Software\\Classes\\${id}\\DefaultIcon`, [['', SZ, `${DIR}\\firefox.exe,1`]]],
  [`Software\\Classes\\${id}\\shell\\open\\command`, [['', SZ, `"${DIR}\\firefox.exe" -osint -url "%1"`]]],
];
const capabilities = (hash, description) => [
  [`Software\\Clients\\StartMenuInternet\\Firefox-${hash}`, [['', SZ, "Primnox's Nimbus"]]],
  [`Software\\Clients\\StartMenuInternet\\Firefox-${hash}\\Capabilities`, [
    ['ApplicationDescription', SZ, description],
    ['ApplicationIcon', SZ, `${DIR}\\firefox.exe,0`],
    ['ApplicationName', SZ, 'Nimbus'],
  ]],
];
const STOCK = 'Nimbus delivers safe, easy web browsing. A familiar user interface, enhanced security features including protection from online identity theft, and integrated search let you get the most out of the web.';
const MOZILLA = [['HelpLink', SZ, 'https://support.mozilla.org'], ['Publisher', SZ, 'Mozilla'], ['URLInfoAbout', SZ, 'https://www.mozilla.org'], ['DisplayVersion', SZ, '1.0.4']];

const TREE = [
  // This install's entry, and an older one that points at the same folder
  // (spelled differently, and missing two of the values).
  uninstall('Primnox Nimbus 161.0a1 (x64 en-US)', DIR, MOZILLA),
  uninstall('Primnox Nimbus 160.0a1 (x64 en-US)', `${DIR.toLowerCase()}\\`, [['Publisher', SZ, 'Mozilla'], ['DisplayVersion', SZ, '1.0.1']]),
  // Entries that are not this install's.
  uninstall('Mozilla Firefox 150.0 (x64 en-US)', 'C:\\Program Files\\Mozilla Firefox', MOZILLA),
  uninstall('Primnox Nimbus Portable', `${DIR}2`, MOZILLA),
  [`${UNINSTALL}\\Some Other App`, [['DisplayName', SZ, 'Some Other App'], ['Publisher', SZ, 'Mozilla']]],
  ...progId(`FirefoxHTML-${HASH}`, 'Firefox HTML Document'),
  ...progId(`FirefoxPDF-${HASH}`, 'Firefox PDF Document'),
  ...progId(`FirefoxURL-${HASH}`, 'Firefox URL', [['URL Protocol', SZ, '']]),
  ...capabilities(HASH, STOCK),
  [`Software\\RegisteredApplications`, [[`Firefox-${HASH}`, SZ, `Software\\Clients\\StartMenuInternet\\Firefox-${HASH}\\Capabilities`]]],
  // Another Firefox's registrations, and the bare names an older one used.
  ...progId(`FirefoxHTML-${OTHER}`, 'Firefox HTML Document'),
  ...progId(`FirefoxPDF-${OTHER}`, 'Firefox PDF Document'),
  ...progId('FirefoxURL', 'Firefox URL'),
  ...capabilities(OTHER, 'Firefox delivers safe, easy web browsing.'),
  ['Software\\Classes\\.html', [['', SZ, `FirefoxHTML-${HASH}`]]],
];

const reg = (...args) => execFileSync('reg.exe', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const regPath = (key) => `${FULL}\\${key}`;

function build() {
  for (const [key, values] of TREE) {
    reg('add', regPath(key), '/f');
    for (const [name, type, data] of values) {
      reg('add', regPath(key), ...(name ? ['/v', name] : ['/ve']), '/t', type, '/d', data, '/f');
    }
  }
}

// Every key and value under the throwaway root as sorted "key | name | type | data" lines.
function snapshot() {
  const lines = [];
  let key = null;
  for (const line of reg('query', FULL, '/s').split(/\r?\n/)) {
    if (line.startsWith('HKEY_CURRENT_USER\\')) {
      key = line.trim().slice(`HKEY_CURRENT_USER\\${ROOT}`.length).replace(/^\\/, '');
      lines.push(`${key} | | KEY | `);
      continue;
    }
    const found = /^ {4}(.*?) {4}(REG_\w+)(?: {4}(.*))?$/.exec(line);
    if (found && key !== null) {
      const [, name, type, data = ''] = found;
      if (name === '(Default)' && data === '(value not set)') {
        continue;
      }
      lines.push(`${key} | ${name === '(Default)' ? '' : name} | ${type} | ${data.trimEnd()}`);
    }
  }
  return lines.sort();
}

// What the function should do to a snapshot: the lines it changes, by "key | name".
function expected(before) {
  const edits = new Map();
  const set = (key, name, data, type = SZ) => edits.set(`${key} | ${name}`, `${key} | ${name} | ${type} | ${data}`);
  // The uninstall entries that point at the install folder get all four values, added if missing.
  for (const name of ['Primnox Nimbus 161.0a1 (x64 en-US)', 'Primnox Nimbus 160.0a1 (x64 en-US)']) {
    const key = `${UNINSTALL}\\${name}`;
    set(key, 'Publisher', 'Primnox');
    set(key, 'URLInfoAbout', 'https://primnox.github.io/nimbus/');
    set(key, 'HelpLink', 'https://github.com/Primnox/nimbus/issues');
    set(key, 'DisplayVersion', VERSION);
  }
  for (const [id, name] of [['FirefoxHTML', 'Nimbus HTML Document'], ['FirefoxPDF', 'Nimbus PDF Document'], ['FirefoxURL', 'Nimbus URL']]) {
    set(`Software\\Classes\\${id}-${HASH}`, '', name);
    set(`Software\\Classes\\${id}-${HASH}`, 'FriendlyTypeName', name);
  }
  set(`Software\\Clients\\StartMenuInternet\\Firefox-${HASH}\\Capabilities`, 'ApplicationDescription', 'Nimbus is a web browser from Primnox, built on Firefox.');
  const out = before.filter((line) => !edits.has(line.split(' | ').slice(0, 2).join(' | ')));
  return { lines: [...out, ...edits.values()].sort(), edits: edits.size };
}

const dropTree = () => {
  try {
    reg('delete', FULL, '/f');
  } catch {
    // Not there.
  }
  try {
    // The shared parent goes too, once nothing else is under it.
    if (!/HKEY_CURRENT_USER\\Software\\NimbusTest\\\S+/.test(reg('query', 'HKCU\\Software\\NimbusTest'))) {
      reg('delete', 'HKCU\\Software\\NimbusTest', '/f');
    }
  } catch {
    // Already gone.
  }
};
const powershell = (script) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' });
// Takes the right to set values away from this user on the FirefoxPDF key, or gives it back. Putting it back
// opens the key for changing permissions only, since setting a value is what is denied.
const PDF_KEY = `${ROOT}\\Software\\Classes\\FirefoxPDF-${HASH}`;
const RIGHTS = '[System.Security.AccessControl.RegistryRights]';
const denySetValue = () => powershell(`$p = 'HKCU:\\${PDF_KEY}'; $acl = Get-Acl -Path $p; $acl.AddAccessRule((New-Object System.Security.AccessControl.RegistryAccessRule([Security.Principal.WindowsIdentity]::GetCurrent().Name, 'SetValue', 'Deny'))); Set-Acl -Path $p -AclObject $acl`);
const allowSetValue = () => powershell(`$k = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('${PDF_KEY}',[Microsoft.Win32.RegistryKeyPermissionCheck]::ReadWriteSubTree, ${RIGHTS}::ChangePermissions -bor ${RIGHTS}::ReadPermissions); if ($k) { $acl = $k.GetAccessControl([System.Security.AccessControl.AccessControlSections]::Access); $acl.Access | Where-Object { $_.AccessControlType -eq 'Deny' } | ForEach-Object { [void]$acl.RemoveAccessRule($_) }; $k.SetAccessControl($acl); $k.Close() }`);

(async () => {
  dropTree();
  const profile = path.join(process.env.NIMBUS_PROFILES || os.tmpdir(), 'nimbus-names-profile');
  const m = await launch({ profile, prefs: { 'nimbus.media.systemSessions': false, 'nimbus.update.auto': false }, port: PORT });
  const IMPORT = `const { NimbusUpdates } = ChromeUtils.importESModule('chrome://browser/content/nimbus/NimbusUpdates.sys.mjs'); const REG = Ci.nsIWindowsRegKey;`;
  const run = (options) => m.run(`${IMPORT} const o = arguments[0]; try { return NimbusUpdates.fixWindowsEntries({ roots: [REG.ROOT_KEY_CURRENT_USER], prefix: ${JSON.stringify(ROOT)}, installDir: ${JSON.stringify(DIR)}, hash: ${JSON.stringify(HASH)}, ...o }); } catch (e) { return { thrown: String(e) }; }`, [options || {}]);
  try {
    await m.wait(4000);
    const hash = await m.run(`return Cc['@mozilla.org/xre/directory-provider;1'].getService(Ci.nsIXREDirProvider).getInstallHash();`);
    // Firefox leaves out leading zeros, so it is 16 digits or fewer, and the same everywhere the installer uses it.
    check("the install hash comes from Firefox's own directory provider", /^[0-9A-F]{1,16}$/.test(hash), hash);
    // This copy was never installed, so the pass that ran as it started found no entries of its own to rename.
    const own = await m.run(`${IMPORT} return NimbusUpdates.entries.filter((e) => e.event === 'names').length;`);
    check('in a copy that was never installed the start-up pass writes nothing', own === 0, String(own));

    // Nothing there yet: nothing to change, nothing to complain about.
    reg('add', FULL, '/f');
    const empty = await run();
    check('an install with no entries is left alone', empty.changed && empty.changed.length === 0 && empty.problems.length === 0, JSON.stringify(empty));
    dropTree();

    build();
    const before = snapshot();
    check('the throwaway tree is built', before.length > 60, `${before.length} lines`);
    const want = expected(before);

    const first = await run();
    check('it reports each change it made, and no problems', first.problems.length === 0 && first.changed.length === want.edits, `${first.changed.length} changed, expected ${want.edits}; problems: ${JSON.stringify(first.problems)}`);
    const after = snapshot();
    const extra = after.filter((x) => !want.lines.includes(x));
    const lost = want.lines.filter((x) => !after.includes(x));
    check("it changes exactly this install's names, links and version", extra.length === 0 && lost.length === 0 && after.length === want.lines.length, `unexpected: ${extra.slice(0, 3).join(' ; ')} missing: ${lost.slice(0, 3).join(' ; ')}`);
    const get = (key, name) => (after.find((x) => x.startsWith(`${key} | ${name} | `)) || '').split(' | ').slice(3).join(' | ');
    check('the publisher is Primnox, not Mozilla', get(`${UNINSTALL}\\Primnox Nimbus 161.0a1 (x64 en-US)`, 'Publisher') === 'Primnox');
    check('the links are Primnox\'s', get(`${UNINSTALL}\\Primnox Nimbus 161.0a1 (x64 en-US)`, 'URLInfoAbout') === 'https://primnox.github.io/nimbus/' && get(`${UNINSTALL}\\Primnox Nimbus 161.0a1 (x64 en-US)`, 'HelpLink') === 'https://github.com/Primnox/nimbus/issues');
    check(`the displayed version is Nimbus ${VERSION}, not an older one`, get(`${UNINSTALL}\\Primnox Nimbus 161.0a1 (x64 en-US)`, 'DisplayVersion') === VERSION);
    check('the older entry for the same folder is corrected too, with its missing links added', get(`${UNINSTALL}\\Primnox Nimbus 160.0a1 (x64 en-US)`, 'HelpLink') === 'https://github.com/Primnox/nimbus/issues' && get(`${UNINSTALL}\\Primnox Nimbus 160.0a1 (x64 en-US)`, 'Publisher') === 'Primnox');
    check('the file types are named Nimbus', get(`Software\\Classes\\FirefoxHTML-${HASH}`, '') === 'Nimbus HTML Document' && get(`Software\\Classes\\FirefoxPDF-${HASH}`, 'FriendlyTypeName') === 'Nimbus PDF Document' && get(`Software\\Classes\\FirefoxURL-${HASH}`, '') === 'Nimbus URL');
    check("another Firefox's entries, and other apps' entries, are untouched", [
      [`${UNINSTALL}\\Mozilla Firefox 150.0 (x64 en-US)`, 'Publisher', 'Mozilla'],
      [`${UNINSTALL}\\Primnox Nimbus Portable`, 'Publisher', 'Mozilla'],
      [`${UNINSTALL}\\Some Other App`, 'Publisher', 'Mozilla'],
      [`Software\\Classes\\FirefoxHTML-${OTHER}`, '', 'Firefox HTML Document'],
      [`Software\\Classes\\FirefoxPDF-${OTHER}`, 'FriendlyTypeName', 'Firefox PDF Document'],
      ['Software\\Classes\\FirefoxURL', '', 'Firefox URL'],
      [`Software\\Clients\\StartMenuInternet\\Firefox-${OTHER}\\Capabilities`, 'ApplicationDescription', 'Firefox delivers safe, easy web browsing.'],
    ].every(([k, n, v]) => get(k, n) === v));
    check('key names, icons, commands and registrations are untouched', get(`Software\\Classes\\FirefoxHTML-${HASH}\\shell\\open\\command`, '') === `"${DIR}\\firefox.exe" -osint -url "%1"` && get(`Software\\Clients\\StartMenuInternet\\Firefox-${HASH}\\Capabilities`, 'ApplicationName') === 'Nimbus' && get('Software\\RegisteredApplications', `Firefox-${HASH}`) !== '');

    // A second run finds nothing left to do.
    const second = await run();
    check('running it again changes nothing', second.changed.length === 0 && second.problems.length === 0 && JSON.stringify(snapshot()) === JSON.stringify(after), JSON.stringify(second));

    // A key it may not write is reported and the rest still gets done.
    dropTree();
    build();
    denySetValue();
    const denied = await run();
    check('a key it cannot write is reported, and the others are still fixed', denied.problems.length === 1 && /FirefoxPDF-/.test(denied.problems[0]) && /can't open it for writing/.test(denied.problems[0]) && denied.changed.some((x) => /Publisher/.test(x)) && denied.changed.some((x) => /FirefoxHTML-/.test(x)), JSON.stringify(denied.problems));
    allowSetValue();
    check('and that key keeps its old name', snapshot().some((x) => x === `Software\\Classes\\FirefoxPDF-${HASH} |  | REG_SZ | Firefox PDF Document`));

    // Without a hash it would match "FirefoxHTML-" and who knows what else.
    const noHash = await run({ hash: '' });
    check('it refuses to run without an install hash', /no install hash/.test(noHash.thrown || ''), JSON.stringify(noHash));

    // The start-up pass, on a fresh copy of the tree.
    dropTree();
    build();
    const fresh = snapshot();
    const startupWant = new Map();
    for (const id of ['FirefoxHTML', 'FirefoxPDF', 'FirefoxURL']) {
      const name = { FirefoxHTML: 'Nimbus HTML Document', FirefoxPDF: 'Nimbus PDF Document', FirefoxURL: 'Nimbus URL' }[id];
      startupWant.set(`Software\\Classes\\${id}-${HASH} | `, name);
      startupWant.set(`Software\\Classes\\${id}-${HASH} | FriendlyTypeName`, name);
    }
    const fixUser = () => m.run(`${IMPORT} try { return NimbusUpdates.fixUserFileTypes({ prefix: ${JSON.stringify(ROOT)}, installDir: ${JSON.stringify(DIR)}, hash: ${JSON.stringify(HASH)} }); } catch (e) { return { thrown: String(e) }; }`);
    const wantStartup = fresh.map((line) => {
      const [key, name, type] = line.split(' | ');
      const to = startupWant.get(`${key} | ${name}`);
      return to !== undefined && type === SZ ? `${key} | ${name} | ${type} | ${to}` : line;
    }).sort();
    const u1 = await fixUser();
    const afterUser = snapshot();
    check("the start-up pass renames the six file-type names that say Firefox, with no problems", u1.problems && u1.problems.length === 0 && u1.changed.length === 6, JSON.stringify(u1));
    check('and changes nothing else: not the uninstall entries, the description, another install, a key name or any icon or command', JSON.stringify(afterUser) === JSON.stringify(wantStartup), `unexpected: ${afterUser.filter((x) => !wantStartup.includes(x)).slice(0, 3).join(' ; ')} missing: ${wantStartup.filter((x) => !afterUser.includes(x)).slice(0, 3).join(' ; ')}`);
    check('the key names are the same as before', JSON.stringify(fresh.filter((x) => x.includes(' | KEY | '))) === JSON.stringify(afterUser.filter((x) => x.includes(' | KEY | '))));
    const u2 = await fixUser();
    check('running the start-up pass again changes nothing', u2.changed.length === 0 && JSON.stringify(snapshot()) === JSON.stringify(afterUser), JSON.stringify(u2));

    // A name someone set themselves, and a value that isn't there, are left alone.
    dropTree();
    build();
    reg('add', regPath(`Software\\Classes\\FirefoxPDF-${HASH}`), '/v', 'FriendlyTypeName', '/t', SZ, '/d', 'My PDFs', '/f');
    reg('delete', regPath(`Software\\Classes\\FirefoxURL-${HASH}`), '/v', 'FriendlyTypeName', '/f');
    const u3 = await fixUser();
    const custom = snapshot();
    const val = (key, name) => (custom.find((x) => x.startsWith(`${key} | ${name} | `)) || '').split(' | ').slice(3).join(' | ');
    check("a name that doesn't say Firefox is left as it is", val(`Software\\Classes\\FirefoxPDF-${HASH}`, 'FriendlyTypeName') === 'My PDFs' && val(`Software\\Classes\\FirefoxPDF-${HASH}`, '') === 'Nimbus PDF Document', JSON.stringify(u3));
    check("a value that isn't there is not added", val(`Software\\Classes\\FirefoxURL-${HASH}`, 'FriendlyTypeName') === '' && !custom.some((x) => x.startsWith(`Software\\Classes\\FirefoxURL-${HASH} | FriendlyTypeName |`)) && u3.changed.length === 4, `${u3.changed.length} changed`);

    // A key it may not write is reported, and the rest is still done.
    dropTree();
    build();
    denySetValue();
    const u4 = await fixUser();
    check('the start-up pass reports a key it cannot write and still fixes the others', u4.problems.length === 1 && /FirefoxPDF-/.test(u4.problems[0]) && u4.changed.length === 4, JSON.stringify(u4.problems));
    allowSetValue();

    // Without an install hash it refuses, quietly: start-up must go on.
    const u5 = await m.run(`${IMPORT} return NimbusUpdates.fixUserFileTypes({ hash: '' });`);
    check('with no install hash the start-up pass reports it instead of throwing', u5.changed.length === 0 && u5.problems.length === 1 && /no install hash/.test(u5.problems[0]), JSON.stringify(u5));

    // It runs at start-up, a minute later, and hourly.
    const wired = await m.run(`${IMPORT} return NimbusUpdates.startAutomatic.toString();`);
    check('start-up, a minute after it and the hourly timer all call it', (wired.match(/fixUserFileTypes/g) || []).length === 3 && /setTimeout\(\(\) => this\.fixUserFileTypes\(\), 60_000\)/.test(wired), wired.length + ' chars');
    const errs = await m.run(`return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /nimbus/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage + ' @ ' + x.sourceName.split('/').pop() + ':' + x.lineNumber);`);
    check('no errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  } catch (e) {
    check('no exceptions', false, e.stack);
  } finally {
    try {
      allowSetValue();
    } catch {
      // Nothing to undo.
    }
    dropTree();
    console.log(results.join('\n'));
    await m.quit();
  }
})();
