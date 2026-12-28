// What a new Firefox can take away without a word. Nimbus leans on parts
// inside Firefox, and when one is renamed or removed the page or menu that used
// it goes quiet: an empty Downloads page, a menu with every entry ticked, "0
// passwords saved", tabs opening at the end of the strip. This looks at each of
// those, then goes through Nimbus's pages and listens for errors.
//   node tools/test-engine.js
// Runs the browser from NIMBUS_EXE (see tools/marionette.js) on a fresh
// profile. NIMBUS_PORT (default 2861) changes Marionette's port.
const http = require('node:http');
const { launch } = require('./marionette');

const PORT = Number(process.env.NIMBUS_PORT) || 2861;
const results = [];
const check = (name, ok, info = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`);
};
const server = http.createServer((req, res) => {
  if (req.url === '/icon.svg') {
    res.writeHead(200, { 'content-type': 'image/svg+xml' });
    return res.end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="8" fill="#c33"/></svg>');
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><meta charset=utf-8><title>Page ${req.url.slice(1)}</title><link rel=icon type="image/svg+xml" href="/icon.svg"><h1>${req.url}</h1>`);
});

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const at = (name) => `http://127.0.0.1:${server.address().port}/${name}`;
  const m = await launch({ port: PORT, prefs: { 'nimbus.media.systemSessions': false, 'network.proxy.type': 0, 'dom.security.https_first': false } });
  const go = (code, args = []) => m.runAsync(`const done = arguments[arguments.length - 1]; const args = arguments; const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const until = async (f) => { for (let i = 0; i < 60; i++) { const v = await f(); if (v) return v; await wait(100); } return null; };
    const system = { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() };
    (async () => { ${code} })().then(done, (e) => done('ERR ' + e + ' ' + e.stack));`, args);
  try {
    await m.wait(3000);
    await go(`window.engineTabs = ['one', 'two', 'three'].map((n) => gBrowser.addTab(args[0] + n, system)); await until(() => window.engineTabs.every((t) => !t.hasAttribute('busy') && t.linkedBrowser.currentURI.spec !== 'about:blank')); gBrowser.selectedTab = window.engineTabs[0]; await wait(1200);`, [at('')]);

    // Ticks in menus say what is so. Firefox only asks whether there's a tick.
    const ticks = await go(`
      const open = async (menu, before = () => {}) => { before(); menu.dispatchEvent(new Event('popupshowing', { bubbles: true })); await wait(50); };
      const out = {};
      const { NimbusAdblock } = ChromeUtils.importESModule('chrome://browser/content/nimbus/NimbusAdblock.sys.mjs');
      const area = document.getElementById('contentAreaContextMenu');
      await open(area); const item = document.getElementById('nimbus-context-allow-ads');
      out.ads = [item.hasAttribute('checked')];
      NimbusAdblock.setAllowed('127.0.0.1', true); await open(area); out.ads.push(item.hasAttribute('checked')); NimbusAdblock.setAllowed('127.0.0.1', false);
      const w = gNimbus.workspaces;
      const made = w.list.length < 2; if (made) w.create(); await wait(300);
      const first = w.list[0].id; gBrowser.selectedTab = window.engineTabs[0]; TabContextMenu.contextTab = window.engineTabs[0];
      await open(document.getElementById('tabContextMenu'), () => { TabContextMenu.contextTab = window.engineTabs[0]; });
      out.spaces = [...document.querySelectorAll('#nimbus-move-workspace menuitem')].map((i) => i.hasAttribute('checked'));
      return out;`);
    check('"Allow ads" is ticked only where ads are allowed', JSON.stringify(ticks.ads) === '[false,true]', JSON.stringify(ticks));
    check('"Move to workspace" ticks only the one the tab is in', ticks.spaces?.length >= 2 && ticks.spaces.filter(Boolean).length === 1, JSON.stringify(ticks.spaces));

    // A tab opened from another one lands beside it.
    const beside = await go(`
      const { NimbusNotebook } = ChromeUtils.importESModule('chrome://browser/content/nimbus/NimbusNotebook.sys.mjs');
      gBrowser.selectedTab = window.engineTabs[0]; await wait(200);
      const tab = window.engineTabs[0];
      await NimbusNotebook.addLater({ url: tab.linkedBrowser.currentURI.spec, title: tab.label, icon: gBrowser.getIcon(tab) });
      const before = [...gBrowser.tabs]; const x = { url: args[0] + 'later', title: 'Later', icon: null };
      gNimbus.notebook.openLater(x); await wait(600);
      const made = gBrowser.tabs.find((t) => !before.includes(t));
      return { icon: gBrowser.getIcon(tab), distance: gBrowser.tabs.indexOf(made) - gBrowser.tabs.indexOf(tab) };`, [at('')]);
    check('a page opened from Read later lands beside the tab you were on', beside.distance === 1, JSON.stringify(beside));

    // Passwords are counted.
    const passwords = await go(`
      const info = Cc['@mozilla.org/login-manager/loginInfo;1'].createInstance(Ci.nsILoginInfo);
      info.init('https://shop.example', 'https://shop.example', null, 'someone', 'something', '', ''); await Services.logins.addLoginAsync(info);
      gNimbus.openSettings('passwords');
      const row = await until(() => gBrowser.selectedBrowser.contentDocument.querySelector('[data-setting="passwords.open"] .row-hint'));
      await until(() => /^\\d/.test(row.textContent)); return row.textContent;`);
    check('Settings counts the saved passwords', passwords === '1 saved on this PC', String(passwords));

    // Buttons and fields take Nimbus's colors, not Firefox's.
    const colors = await go(`
      const cs = getComputedStyle(document.getElementById('nav-bar')); const v = (n) => cs.getPropertyValue(n).trim();
      return { hover: v('--toolbarbutton-background-color-hover') === v('--nimbus-hover'), press: v('--toolbarbutton-background-color-active') === v('--nimbus-press'), text: v('--toolbar-field-text-color') === v('--nimbus-fg'), bar: v('--toolbar-text-color') === v('--nimbus-fg') };`);
    check("the toolbar's buttons and address use the theme's colors", Object.values(colors).every((x) => x === true), JSON.stringify(colors));

    // Every importer loads: one that doesn't takes all the Chromium ones along.
    const importers = await go(`
      const { MigrationUtils } = ChromeUtils.importESModule('moz-src:///browser/components/migration/MigrationUtils.sys.mjs');
      const { ChromeProfileMigrator, ArcProfileMigrator, VivaldiProfileMigrator } = ChromeUtils.importESModule('moz-src:///browser/components/migration/ChromeProfileMigrator.sys.mjs');
      return { chrome: ChromeProfileMigrator.key, arc: ArcProfileMigrator.key, vivaldi: VivaldiProfileMigrator.key, known: MigrationUtils.availableMigratorKeys.length };`);
    check('the importers for other browsers load', importers.chrome === 'chrome' && importers.arc === 'arc' && importers.known > 3, JSON.stringify(importers));

    // Go everywhere, then see whether anything of Nimbus's complained.
    await go(`
      for (const s of ['search', 'tabs', 'downloads', 'languages', 'accessibility', 'media', 'appearance', 'privacy', 'permissions', 'passwords', 'updates', 'shortcuts', 'about']) { gNimbus.openSettings(s); await wait(350); }
      BrowserCommands.downloadsUI(); await wait(900);
      const { Downloads } = ChromeUtils.importESModule('resource://gre/modules/Downloads.sys.mjs');
      const list = await Downloads.getList(Downloads.PUBLIC); const file = PathUtils.join(PathUtils.profileDir, 'engine-test.txt');
      const dl = await Downloads.createDownload({ source: { url: args[0] + 'file' }, target: file }); await list.add(dl); await dl.start(); await wait(1200);
      window.engineRows = gBrowser.selectedBrowser.contentDocument.querySelectorAll('.dl-name').length;
      for (const layout of ['top', 'compact', 'hidden', 'sidebar']) { Services.prefs.setStringPref('nimbus.layout', layout); await wait(500); } Services.prefs.clearUserPref('nimbus.layout'); await wait(500);
      gBrowser.selectedTab = gBrowser.addTab('chrome://browser/content/nimbus/newtab.html', system); await wait(900);`, [at('')]);
    check('the Downloads page lists what was downloaded', (await m.run(`return window.engineRows;`)) === 1);
    const said = await go(`
      const log = Cc['@mozilla.org/consoleAPI-storage;1'].getService(Ci.nsIConsoleAPIStorage).getEvents().filter((e) => e.level === 'error').map((e) => e.arguments.map((x) => { try { return x && x.message ? x.message + ' ' + (x.stack || '') : String(x); } catch { return ''; } }).join(' '));
      const thrown = Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0).map((x) => x.errorMessage + ' @ ' + x.sourceName);
      // Without a network the lists can't be fetched, and only Windows has a registry.
      return [...log, ...thrown].filter((x) => /Nimbus: |content\\/nimbus\\//.test(x) && !/NetworkError|ad blocking engine failed|checking for (a newer|updates)|nsIWindowsRegKey is undefined/i.test(x)).map((x) => x.slice(0, 220));`);
    check('no part of Nimbus reports an error', Array.isArray(said) && said.length === 0, JSON.stringify(said).slice(0, 900));
  } catch (e) {
    check('no exceptions', false, e.stack);
  } finally {
    console.log(`${results.filter(Boolean).length} of ${results.length} passed`);
    process.exitCode = results.every(Boolean) ? 0 : 1;
    await m.quit();
    server.closeAllConnections();
    server.close();
  }
})();
