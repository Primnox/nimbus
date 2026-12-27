// A backup holds everything and comes back whole: saves one without and one
// with a password, checks what's in the files, restores them into new profiles
// and starts Nimbus with each.
//   node tools/test-backup.js [--plain]
// Runs the browser from NIMBUS_EXE (see tools/marionette.js) on a fresh
// profile. NIMBUS_PORT (default 2854) changes Marionette's port. --plain skips
// the file with a password, for a Linux without a key store.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { launch } = require('./marionette');

const PORT = Number(process.env.NIMBUS_PORT) || 2854;
const LOCKED = !process.argv.includes('--plain');
const BACKUP = `const { NimbusBackup, nimbusPrefs, prefLine } = ChromeUtils.importESModule('chrome://browser/content/nimbus/NimbusBackup.sys.mjs');`;
const PASSWORD = 'a long password';
const results = [];
const check = (name, ok, info = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`);
};
// Runs an async function body in the browser; what it throws comes back as text.
const call = (m, body, args = []) => m.runAsync(`const done = arguments[arguments.length - 1]; const args = [...arguments].slice(0, -1); ${BACKUP} (async () => { ${body} })().then((v) => done({ ok: v }), (e) => done({ error: String(e), cause: e.cause }));`, args);

// What the test puts in and looks for afterwards.
const PUT = `
  Services.prefs.setStringPref('nimbus.scene', 'dusk');
  Services.prefs.setStringPref('nimbus.speedDial', JSON.stringify([{ title: 'Caf\\u00e9 "9\\\\5"\\tnow', url: 'https://dial.test/' }]));
  Services.prefs.setIntPref('nimbus.tabs.sleepMinutes', 180);
  Services.prefs.setBoolPref('nimbus.media.tint', false);
  Services.prefs.setStringPref('nimbus.update.pending', 'this PC only');
  Services.prefs.setIntPref('browser.tabs.closeTabByDblclick.test', 7);
  await IOUtils.writeJSON(PathUtils.join(PathUtils.profileDir, 'nimbus-notebook.json'), { later: [], notes: [{ id: 'n1', text: 'buy milk' }] });
  await IOUtils.makeDirectory(PathUtils.join(PathUtils.profileDir, 'nimbus-wallpapers'), { ignoreExisting: true });
  await IOUtils.write(PathUtils.join(PathUtils.profileDir, 'nimbus-wallpapers', 'dusk-1.png'), new Uint8Array([1, 2, 3]));
  await PlacesUtils.bookmarks.insert({ parentGuid: PlacesUtils.bookmarks.toolbarGuid, title: 'Kept', url: 'https://kept.test/' });
  const login = Cc['@mozilla.org/login-manager/loginInfo;1'].createInstance(Ci.nsILoginInfo);
  login.init('https://kept.test', 'https://kept.test', null, 'me', 'hunter22222', '', '');
  await Services.logins.addLoginAsync(login); return true;`;
const LOOK = `const file = async (...n) => { try { return await IOUtils.readUTF8(PathUtils.join(PathUtils.profileDir, ...n)); } catch { return ''; } };
  await gNimbus.notebook?.loaded;
  return { scene: Services.prefs.getStringPref('nimbus.scene', ''), shown: document.documentElement.getAttribute('nimbus-theme'), dial: Services.prefs.getStringPref('nimbus.speedDial', ''), sleep: Services.prefs.getIntPref('nimbus.tabs.sleepMinutes'), tint: Services.prefs.getBoolPref('nimbus.media.tint'),
    pending: Services.prefs.getStringPref('nimbus.update.pending', ''), other: Services.prefs.getIntPref('browser.tabs.closeTabByDblclick.test', 0), notes: await file('nimbus-notebook.json'),
    paper: await IOUtils.exists(PathUtils.join(PathUtils.profileDir, 'nimbus-wallpapers', 'dusk-1.png')), bookmark: !!(await PlacesUtils.bookmarks.fetch({ url: 'https://kept.test/' })), logins: (await Services.logins.getAllLogins()).map((l) => l.username + ':' + l.password).join() };`;
// Off this machine's list of profiles again; the files stay for the test to open.
const RESTORE = `const profile = await NimbusBackup.restore(args[0], args[1], { launch: false, root: args[2] }); const dir = profile.rootDir.path; profile.remove(false);
  Cc['@mozilla.org/toolkit/profile-service;1'].getService(Ci.nsIToolkitProfileService).flush(); return dir;`;

(async () => {
  const top = fs.mkdtempSync(path.join(os.tmpdir(), 'nimbus-backup-'));
  const win = (p) => (process.env.NIMBUS_WINE ? `Z:${p.replaceAll('/', '\\')}` : p);
  const unwin = (p) => (process.env.NIMBUS_WINE ? p.replace(/^Z:/i, '').replaceAll('\\', '/') : p);
  const folder = path.join(top, 'saved');
  const root = path.join(top, 'profiles');
  fs.mkdirSync(folder);
  // Firefox keeps one backup of a profile in a folder: the newest.
  const second = path.join(top, 'locked');
  fs.mkdirSync(second);
  for (const kind of ['plain', 'locked', 'wrong']) fs.mkdirSync(path.join(root, kind), { recursive: true });
  const prefs = { 'nimbus.media.systemSessions': false, 'nimbus.adblock': false };
  let m = await launch({ port: PORT, prefs });
  const back = {};
  try {
    await m.wait(5000);
    const put = await call(m, PUT);
    check('something to save', put.ok, put.error);
    const only = await call(m, `return Object.keys(nimbusPrefs()).filter((n) => /update|cover|migrations|profileId|crashReports|rollouts/.test(n));`);
    check("this PC's own settings and Mozilla's experiment settings stay out", only.ok && only.ok.length === 0, JSON.stringify(only));

    const plain = await call(m, `return NimbusBackup.save(args[0]);`, [win(folder)]);
    check('a backup saves without a password', plain.ok && plain.ok.missing.length === 0, plain.error || JSON.stringify(plain.ok));
    const plainFile = plain.ok && unwin(plain.ok.path);
    check('in a folder of its own in the one chosen', !!plainFile && path.dirname(plainFile) === path.join(folder, 'Nimbus backups') && fs.existsSync(plainFile), plainFile);
    const html = fs.readFileSync(plainFile, 'latin1');
    const words = html.slice(0, html.indexOf('<!-- Begin')  > 0 ? html.indexOf('<!-- Begin') : 200000).replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>|<!--[\s\S]*?-->|<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    check('the file explains itself as Nimbus', /Nimbus/.test(words.slice(0, 1500)) && !/Firefox|Mozilla/.test(words.slice(0, 1500)), words.slice(0, 330));
    check('and says where Nimbus restores it', /Search and startup/.test(words.slice(0, 2500)) && !/> Sync|&gt; Sync/.test(words.slice(0, 2500)));
    const info = await call(m, `return NimbusBackup.look(args[0]);`, [plain.ok.path]);
    check('it can be recognized', info.ok && info.ok.encrypted === false && Date.now() - new Date(info.ok.date) < 600000, JSON.stringify(info));
    fs.writeFileSync(path.join(folder, 'other.html'), '<!doctype html><p>not a backup</p>');
    const other = await call(m, `return NimbusBackup.look(args[0]);`, [win(path.join(folder, 'other.html'))]);
    check('another file is not taken for one', other.ok === null, JSON.stringify(other));

    const r1 = await call(m, RESTORE, [plain.ok.path, '', win(path.join(root, 'plain'))]);
    check('it restores into a new profile', !!r1.ok, r1.error || r1.ok);
    back.plain = r1.ok && unwin(r1.ok);

    if (LOCKED) {
      const short = await call(m, `return NimbusBackup.save(args[0], 'short');`, [win(folder)]);
      check('a short password is refused', /at least 8/.test(short.error || ''), short.error);
      const locked = await call(m, `return NimbusBackup.save(args[0], args[1]);`, [win(second), PASSWORD]);
      check('a backup saves with a password', locked.ok && locked.ok.missing.length === 0, locked.error || JSON.stringify(locked.ok));
      if (locked.ok) {
        const li = await call(m, `return NimbusBackup.look(args[0]);`, [locked.ok.path]);
        check('and says it needs one', li.ok && li.ok.encrypted === true, JSON.stringify(li));
        const wrong = await call(m, RESTORE, [locked.ok.path, 'not the password', win(path.join(root, 'wrong'))]);
        check('a wrong password opens nothing', wrong.cause === 1, JSON.stringify(wrong));
        const r2 = await call(m, RESTORE, [locked.ok.path, PASSWORD, win(path.join(root, 'locked'))]);
        check('the right one restores it', !!r2.ok, r2.error || r2.ok);
        back.locked = r2.ok && unwin(r2.ok);
      }
    }

    await m.run(`gBrowser.selectedTab = gBrowser.addTrustedTab('chrome://browser/content/nimbus/settings.html#search');`);
    await m.wait(2500);
    const shown = await call(m, `const doc = gBrowser.selectedBrowser.contentDocument; const c = doc.querySelector('[data-card="backup"]'); if (!c) return null; await (c.wrappedJSObject || c).backup.show(args[0]);
      const rows = [...c.querySelectorAll('.row')]; return [rows.length, rows[1].querySelector('.row-hint').textContent, [...rows[1].querySelectorAll('button')].filter((b) => !b.hidden).map((b) => b.textContent)];`, [plain.ok.path]);
    check('Settings shows the card, and what a chosen file is', shown.ok && shown.ok[0] === 2 && /^Saved /.test(shown.ok[1]) && shown.ok[2].includes('Restore and restart'), JSON.stringify(shown));
    const errs = await m.run(`return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /chrome:..browser.content.nimbus/i.test(x.sourceName)).map((x) => x.errorMessage);`);
    check('no errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  } catch (e) {
    check('no exceptions', false, e.stack);
  }
  await m.quit();
  await new Promise((r) => setTimeout(r, 3500));

  let n = 1;
  for (const [kind, dir] of Object.entries(back)) {
    if (!dir) continue;
    m = await launch({ port: PORT + n++, prefs, profile: dir, fresh: false });
    try {
      await m.wait(6000);
      const got = (await call(m, LOOK)).ok || {};
      const dial = got.dial && JSON.parse(got.dial)[0];
      check(`${kind}: Nimbus's settings are back, special characters and all`, got.scene === 'dusk' && got.shown === 'dusk' && got.sleep === 180 && got.tint === false && dial && dial.title === 'Caf\u00e9 "9\\5"\tnow', JSON.stringify(got).slice(0, 330));
      check(`${kind}: so are other settings, notes, wallpapers and bookmarks`, got.other === 7 && /buy milk/.test(got.notes) && got.paper && got.bookmark);
      check(`${kind}: what belonged to the other PC isn't`, got.pending === '');
      check(`${kind}: passwords ${kind === 'locked' ? 'came along' : 'stayed out'}`, got.logins === (kind === 'locked' ? 'me:hunter22222' : ''), kind === 'locked' ? '' : got.logins);
    } catch (e) {
      check(`${kind}: no exceptions`, false, e.stack);
    }
    await m.quit();
    await new Promise((r) => setTimeout(r, 3500));
  }
  fs.rmSync(top, { recursive: true, force: true });
  const good = results.filter(Boolean).length;
  console.log(`${good} of ${results.length} passed`);
  process.exit(good === results.length ? 0 : 1);
})();
