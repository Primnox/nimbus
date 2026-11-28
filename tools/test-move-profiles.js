// The installer's move of 1.0.11's profiles from Firefox's folder to Nimbus's
// own (NimbusUpdates.moveProfiles), on made-up folders in the temp folder: a
// Nimbus profile and its install move with their entries, a real Firefox's
// profile and install stay, and a second run, or a new folder that already
// has a profiles.ini, changes nothing.
//   node tools/test-move-profiles.js
const { launch } = require('./marionette');

let failed = 0;
const check = (name, ok, extra = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? `  (${extra})` : ''}`);
};

(async () => {
  const m = await launch();
  try {
    await m.wait(2000);
    const r = await m.runAsync(`
      const done = arguments[arguments.length - 1];
      (async () => {
        const { NimbusUpdates } = ChromeUtils.importESModule('chrome://browser/content/nimbus/NimbusUpdates.sys.mjs');
        const base = PathUtils.join(PathUtils.tempDir, 'nimbus-move-test-' + Date.now());
        const from = PathUtils.join(base, 'Mozilla', 'Firefox');
        const to = PathUtils.join(base, 'Primnox', 'Nimbus');
        const appDir = 'C:\\\\Program Files\\\\Primnox\\\\Nimbus\\\\browser';
        const ffDir = 'C:\\\\Program Files\\\\Mozilla Firefox\\\\browser';
        const profile = async (leaf, lastAppDir) => {
          const dir = PathUtils.join(from, 'Profiles', leaf);
          await IOUtils.makeDirectory(dir, { createAncestors: true });
          await IOUtils.writeUTF8(PathUtils.join(dir, 'compatibility.ini'), '[Compatibility]\\nLastVersion=161.0a1\\nLastAppDir=' + lastAppDir + '\\n');
          await IOUtils.writeUTF8(PathUtils.join(dir, 'prefs.js'), 'user_pref("nimbus.layout", "top");\\n');
          await IOUtils.writeUTF8(PathUtils.join(dir, 'places.sqlite'), 'history of ' + leaf);
        };
        await profile('aaaa.default-release', appDir);
        await profile('bbbb.default-release', ffDir);
        await IOUtils.writeUTF8(PathUtils.join(from, 'profiles.ini'), [
          '[Profile1]', 'Name=default-release', 'IsRelative=1', 'Path=Profiles/aaaa.default-release', '',
          '[Profile0]', 'Name=firefox', 'IsRelative=1', 'Path=Profiles/bbbb.default-release', '',
          '[General]', 'StartWithLastProfile=1', 'Version=2', '',
          '[InstallAAAA1111]', 'Default=Profiles/aaaa.default-release', 'Locked=1', '',
          '[InstallBBBB2222]', 'Default=Profiles/bbbb.default-release', 'Locked=1', '',
        ].join('\\r\\n'));
        await IOUtils.writeUTF8(PathUtils.join(from, 'installs.ini'), '[AAAA1111]\\r\\nDefault=Profiles/aaaa.default-release\\r\\nLocked=1\\r\\n\\r\\n[BBBB2222]\\r\\nDefault=Profiles/bbbb.default-release\\r\\nLocked=1\\r\\n');

        const moved = await NimbusUpdates.moveProfiles({ from, to, appDir });
        const read = async (p) => (await IOUtils.exists(p)) ? IOUtils.readUTF8(p) : null;
        const out = {
          moved,
          newHistory: await read(PathUtils.join(to, 'Profiles', 'aaaa.default-release', 'places.sqlite')),
          oldNimbusGone: !(await IOUtils.exists(PathUtils.join(from, 'Profiles', 'aaaa.default-release'))),
          firefoxStays: await read(PathUtils.join(from, 'Profiles', 'bbbb.default-release', 'places.sqlite')),
          newList: await read(PathUtils.join(to, 'profiles.ini')),
          newInstalls: await read(PathUtils.join(to, 'installs.ini')),
          oldList: await read(PathUtils.join(from, 'profiles.ini')),
          oldInstalls: await read(PathUtils.join(from, 'installs.ini')),
          log: await read(PathUtils.join(to, 'Profiles', 'aaaa.default-release', 'nimbus-updates.log')),
        };
        out.again = await NimbusUpdates.moveProfiles({ from, to, appDir });
        // Firefox reads the new list the way it reads any profiles.ini.
        const parser = Cc['@mozilla.org/xpcom/ini-parser-factory;1'].getService(Ci.nsIINIParserFactory)
          .createINIParser(new FileUtils.File(PathUtils.join(to, 'profiles.ini')));
        out.parsed = { path: parser.getString('Profile0', 'Path'), install: parser.getString('InstallAAAA1111', 'Default'), version: parser.getString('General', 'Version') };
        await IOUtils.remove(base, { recursive: true });
        return out;
      })().then(done, (e) => done({ error: String(e) + '\\n' + e.stack }));
    `);
    if (r.error) throw new Error(r.error);
    check('one profile moved', r.moved.length === 1, JSON.stringify(r.moved));
    check("its history is in Nimbus's folder", r.newHistory === 'history of aaaa.default-release');
    check("nothing of it is left in Firefox's folder", r.oldNimbusGone);
    check("Firefox's own profile stays", r.firefoxStays === 'history of bbbb.default-release');
    check('new profiles.ini lists it as Profile0 with its install', /\[Profile0\]\nName=default-release\nIsRelative=1\nPath=Profiles\/aaaa\.default-release/.test(r.newList) && /\[InstallAAAA1111\]\nDefault=Profiles\/aaaa\.default-release/.test(r.newList) && !/bbbb/.test(r.newList), JSON.stringify(r.newList));
    check('Firefox reads the new list', r.parsed.path === 'Profiles/aaaa.default-release' && r.parsed.install === 'Profiles/aaaa.default-release' && r.parsed.version === '2', JSON.stringify(r.parsed));
    check('new installs.ini has the install', /\[AAAA1111\]/.test(r.newInstalls || '') && !/BBBB/.test(r.newInstalls || ''), JSON.stringify(r.newInstalls));
    check("old profiles.ini keeps only Firefox's, renumbered", /\[Profile0\]\nName=firefox/.test(r.oldList) && !/aaaa/.test(r.oldList) && /\[InstallBBBB2222\]/.test(r.oldList) && !/AAAA1111/.test(r.oldList), JSON.stringify(r.oldList));
    check("old installs.ini keeps only Firefox's", /\[BBBB2222\]/.test(r.oldInstalls) && !/AAAA1111/.test(r.oldInstalls), JSON.stringify(r.oldInstalls));
    check('the profile’s update log says it moved', /profile-moved/.test(r.log || ''));
    check('a second run changes nothing', r.again.length === 0);
  } finally {
    await m.quit();
  }
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exitCode = failed ? 1 : 0;
})();
