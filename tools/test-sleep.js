// Tabs nobody has looked at for a while go to sleep by themselves and give their
// memory back; the ones doing something for you stay awake; a sleeping tab
// comes back when selected, with what was typed in it; and Settings has the
// choice. The pages are small ones this script serves on 127.0.0.1.
//   node tools/test-sleep.js
// Runs the browser from NIMBUS_EXE (see tools/marionette.js) on a fresh
// profile. NIMBUS_PORT (default 2847) changes Marionette's port.
const http = require('node:http');
const { launch } = require('./marionette');

const PORT = Number(process.env.NIMBUS_PORT) || 2847;
const CLEANUP = `const { NimbusTabCleanup } = ChromeUtils.importESModule('chrome://browser/content/nimbus/NimbusTabCleanup.sys.mjs');`;
const results = [];
const check = (name, ok, info = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`);
};

const server = http.createServer((req, res) => {
  const name = new URL(req.url, 'http://x').pathname.slice(1);
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  // Each page holds about 40 MB, as a busy web app does.
  res.end(`<!doctype html><meta charset=utf-8><title>${name}</title><input id=field><script>
    window.junk = new Uint8Array(40e6).fill(7);
    ${name === 'Form' ? "addEventListener('beforeunload', (e) => e.preventDefault());" : ''}</script>`);
});

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  // A site of its own for the tab that may send notifications.
  const at = (name) => `http://${name === 'Mail' ? 'localhost' : '127.0.0.1'}:${server.address().port}/${name}`;
  const m = await launch({ port: PORT, prefs: { 'nimbus.media.systemSessions': false, 'network.proxy.type': 0, 'dom.require_user_interaction_for_beforeunload': false, 'dom.security.https_first': false } });
  const asleep = () => m.run(`return gBrowser.tabs.filter((t) => !t.linkedPanel).map((t) => t.label);`);
  const memory = () => m.runAsync(`const done = arguments[arguments.length - 1]; ChromeUtils.requestProcInfo().then((p) => done(Math.round(p.children.filter((c) => c.type.startsWith('web')).reduce((n, c) => n + c.memory, 0) / 1048576)));`);
  try {
    await m.wait(2500);
    const names = ['Old1', 'Old2', 'Old3', 'Old4', 'Pinned', 'Form', 'Mail', 'Fresh', 'Current'];
    await m.runAsync(`const done = arguments[arguments.length - 1]; (async () => {
      const P = Services.scriptSecurityManager.getSystemPrincipal();
      const tabs = arguments[0].map((u) => gBrowser.addTab(u, { triggeringPrincipal: P }));
      for (let i = 0; i < 100 && tabs.some((t) => t.hasAttribute('busy') || t.linkedBrowser.currentURI.spec === 'about:blank'); i++) await new Promise((r) => setTimeout(r, 100));
      window.sleepers = tabs;
      gBrowser.pinTab(tabs[4]);
      Services.perms.addFromPrincipal(tabs[6].linkedBrowser.contentPrincipal, 'desktop-notification', Services.perms.ALLOW_ACTION);
      gBrowser.selectedTab = tabs[8];
      for (const t of tabs.slice(0, 7)) t.updateLastAccessed(Date.now() - 2 * 3600_000);
      await SpecialPowers_type(tabs[0]);
    })().then(done, (e) => done(String(e)));
    async function SpecialPowers_type(tab) {
      const actor = tab.linkedBrowser.browsingContext;
      tab.linkedBrowser.messageManager.loadFrameScript('data:,' + encodeURIComponent("const f = content.document.getElementById('field'); f.value = 'half a thought'; f.dispatchEvent(new content.Event('input', { bubbles: true }));"), false);
      await new Promise((r) => setTimeout(r, 1500));
    }`, [names.map(at)]);
    const before = await memory();

    await m.run(`Services.prefs.setIntPref('nimbus.tabs.sleepMinutes', 0);`);
    check('nothing sleeps when it is off', (await m.run(`${CLEANUP} return NimbusTabCleanup.doze();`)) === 0);
    await m.run(`Services.prefs.clearUserPref('nimbus.tabs.sleepMinutes');`);
    check('an hour is the default', (await m.run(`return Services.prefs.getIntPref('nimbus.tabs.sleepMinutes');`)) === 60);

    const n = await m.run(`${CLEANUP} return NimbusTabCleanup.doze();`);
    const slept = await asleep();
    check('tabs unused for over an hour sleep', n === 4 && ['Old1', 'Old2', 'Old3', 'Old4'].every((l) => slept.includes(l)), `${n}: ${slept.join(', ')}`);
    check('the pinned tab stays awake', !slept.includes('Pinned'));
    check('a page with something unsaved stays awake', !slept.includes('Form'));
    check('a site that may send notifications stays awake', !slept.includes('Mail'));
    check('tabs in use stay awake', !slept.includes('Fresh') && !slept.includes('Current'));
    check('every tab is still in the strip', (await m.run(`return window.sleepers.every((t) => t.isConnected);`)));
    let after = before;
    for (let i = 0; i < 20 && before - after < 120; i++) {
      await m.wait(500);
      after = await memory();
    }
    check('their memory comes back', before - after >= 120, `${before} MB before, ${after} MB after`);

    await m.run(`gBrowser.selectedTab = window.sleepers[0];`);
    let typed = '';
    for (let i = 0; i < 30 && typed !== 'half a thought'; i++) {
      await m.wait(300);
      typed = await m.runAsync(`const done = arguments[arguments.length - 1]; const mm = gBrowser.selectedBrowser.messageManager; mm.addMessageListener('t', function f(e) { mm.removeMessageListener('t', f); done(e.data); }); mm.loadFrameScript('data:,' + encodeURIComponent("sendAsyncMessage('t', content.document.getElementById('field')?.value || '')"), false);`);
    }
    check('a tab wakes when selected, with what was typed in it', typed === 'half a thought', typed);

    await m.run(`gNimbus.openSettings('tabs');`);
    await m.wait(1800);
    const pick = await m.run(`const doc = gBrowser.selectedBrowser.contentDocument; const sel = doc.querySelector('select[aria-label^="Put tabs to sleep when you haven"]'); if (!sel) return null; const was = sel.selectedOptions[0].textContent; sel.value = [...sel.options].find((o) => o.textContent === '15 minutes').value; sel.dispatchEvent(new doc.defaultView.Event('change')); return was;`);
    await m.wait(300);
    check('Settings shows the time and changes it', pick === 'An hour' && (await m.run(`return Services.prefs.getIntPref('nimbus.tabs.sleepMinutes');`)) === 15, String(pick));

    const errs = await m.run(`return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /nimbus/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage + ' @ ' + x.sourceName.split('/').pop() + ':' + x.lineNumber);`);
    check('no errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  } catch (e) {
    check('no exceptions', false, e.stack);
  } finally {
    console.log(`${results.filter(Boolean).length} of ${results.length} passed`);
    process.exitCode = results.every(Boolean) ? 0 : 1;
    // The page that asks before it closes would hold up quitting.
    await m.run(`gBrowser.removeTab(window.sleepers[5], { animate: false, skipPermitUnload: true });`).catch(() => {});
    await m.quit();
    server.closeAllConnections();
    server.close();
  }
})();
