// Which browsers Import finds. On this PC that should be every Chromium
// browser with data, Opera GX included (its data moved into a Default profile
// folder in newer versions). Arc isn't installed here, so a fake Arc package
// folder stands in for it. Only detection runs; nothing is imported.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch } = require('./marionette');

const results = [];
const check = (name, ok, info = '') => {
  const line = `${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`;
  results.push(line);
  console.error('  ' + line);
};

const DETECT = `const done = arguments[arguments.length - 1];
  (async () => {
    const { MigrationUtils } = ChromeUtils.importESModule("moz-src:///browser/components/migration/MigrationUtils.sys.mjs");
    const out = {};
    for (const key of MigrationUtils.availableMigratorKeys) {
      const mg = await MigrationUtils.getMigrator(key);
      if (!mg) continue;
      const profiles = await mg.getSourceProfiles();
      const list = profiles === null ? [null] : profiles;
      const types = [];
      for (const p of list) {
        for (const r of (await mg.getResources(p)) || []) types.push(r.type);
      }
      out[key] = { profiles: profiles === null ? null : profiles.map((p) => p.name), types: [...new Set(types)] };
    }
    done(out);
  })().catch((e) => done({ error: e.message }));`;

// A minimal Arc data folder: Local State naming one profile, and its bookmarks.
function fakeArc() {
  const root = path.join(os.tmpdir(), 'nimbus-fake-localappdata');
  fs.rmSync(root, { recursive: true, force: true });
  const userData = path.join(root, 'Packages', 'TheBrowserCompany.Arc_test0000000', 'LocalCache', 'Local', 'Arc', 'User Data');
  fs.mkdirSync(path.join(userData, 'Default'), { recursive: true });
  fs.writeFileSync(path.join(userData, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Personal' } } } }));
  const folder = (name, children = []) => ({ type: 'folder', name, children, date_added: '13300000000000000', id: '1' });
  fs.writeFileSync(path.join(userData, 'Default', 'Bookmarks'), JSON.stringify({ version: 1, roots: { bookmark_bar: folder('Bookmarks bar', [{ type: 'url', name: 'Example', url: 'https://example.com/', date_added: '13300000000000000', id: '2' }]), other: folder('Other'), synced: folder('Mobile') } }));
  return root;
}

(async () => {
  let m = await launch({ prefs: { 'nimbus.media.systemSessions': false } });
  try {
    await m.wait(3000);
    const found = await m.runAsync(DETECT);
    console.error('  found: ' + JSON.stringify(found));
    for (const key of ['brave', 'chrome', 'chromium-edge']) {
      check(`finds ${key}`, !!found[key], JSON.stringify(found[key]));
    }
    const gx = found['opera-gx'];
    check('finds Opera GX', !!gx, JSON.stringify(gx));
    check('Opera GX offers bookmarks, history and passwords', !!gx && ['BOOKMARKS', 'HISTORY', 'PASSWORDS'].every((t) => gx.types.includes(MIG_TYPES[t])), gx && gx.types.join(','));
    check('no Arc here, so none listed', !found.arc, JSON.stringify(found.arc));

    // The wizard lists the same browsers.
    await m.run(`gNimbus.openSettings('search');`);
    await m.wait(2500);
    await m.run(`const doc = gBrowser.selectedBrowser.contentDocument; [...doc.querySelectorAll('.row')].find((x) => /Import from another browser/.test(x.textContent)).querySelector('button').click();`);
    const items = await m.runAsync(`const done = arguments[arguments.length - 1]; let tries = 0;
      const look = () => {
        const f = [...document.querySelectorAll('.dialogFrame')].find((x) => x.contentWindow && /migration-dialog/.test(x.contentWindow.location.href));
        const w = f && f.contentDocument && f.contentDocument.getElementById('wizard'); const sr = w && w.shadowRoot;
        const keys = sr ? [...sr.querySelectorAll('panel-item')].map((x) => x.getAttribute('key')) : [];
        if (keys.length || tries++ > 30) done(keys); else setTimeout(look, 300);
      };
      look();`);
    check('the wizard lists Opera GX with the others', ['brave', 'chrome', 'chromium-edge', 'opera-gx'].every((k) => items.includes(k)), items.join(', '));
    const errs = await m.run(`return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /migrat/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage + ' @ ' + x.sourceName.split('/').pop() + ':' + x.lineNumber);`);
    check('no import errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  } catch (e) {
    check('no exceptions', false, e.stack);
  } finally {
    await m.quit();
  }

  // Arc, from a fake package folder standing in for this user's local app data.
  const fake = fakeArc();
  await new Promise((r) => setTimeout(r, 4000));
  m = await launch({ prefs: { 'nimbus.media.systemSessions': false } });
  try {
    await m.wait(3000);
    await m.run(`const f = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile); f.initWithPath(${JSON.stringify(fake)});
      const d = Services.dirsvc.QueryInterface(Ci.nsIProperties); try { d.undefine("LocalAppData"); } catch {} d.set("LocalAppData", f);`);
    const found = await m.runAsync(DETECT);
    const arc = found.arc;
    check('finds Arc in its app package folder', !!arc && arc.profiles && arc.profiles[0] === 'Personal', JSON.stringify(arc));
    check('Arc offers its bookmarks', !!arc && arc.types.includes(MIG_TYPES.BOOKMARKS), arc && arc.types.join(','));
    const name = await m.runAsync(`const done = arguments[arguments.length - 1];
      const l10n = new Localization(["browser/migrationWizard.ftl"]); l10n.formatValue("migration-wizard-migrator-display-name-arc").then(done, (e) => done('ERR ' + e.message));`);
    check('Arc has its name in the list', name === 'Arc', name);
  } catch (e) {
    check('no exceptions (Arc)', false, e.stack);
  } finally {
    console.log(results.join('\n'));
    await m.quit();
    setTimeout(() => fs.rmSync(fake, { recursive: true, force: true }), 4000);
  }
})();

// MigrationUtils.resourceTypes, as numbers.
const MIG_TYPES = { HISTORY: 0x04, FORMDATA: 0x08, PASSWORDS: 0x10, BOOKMARKS: 0x20 };
