// Tab cleanup: old tabs close, the ones that should stay do, nothing closes
// when it's off, and closed tabs can be brought back.
const { launch } = require('./marionette');

const results = [];
const check = (name, ok, info = '') => {
  const line = `${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`;
  results.push(line);
  console.error('  ' + line);
};
const page = (text) => `data:text/html,<title>${text}</title>${text}`;

(async () => {
  const m = await launch({ prefs: { 'nimbus.media.systemSessions': false } });
  const IMPORT = `const { NimbusTabCleanup } = ChromeUtils.importESModule('chrome://browser/content/nimbus/NimbusTabCleanup.sys.mjs');`;
  try {
    await m.wait(4500);
    // Seven tabs: four old, one old but pinned, one old in a group, one fresh.
    await m.run(`const P = Services.scriptSecurityManager.getSystemPrincipal();
      const add = (t) => gBrowser.addTab(arguments[0].replace('X', t), { triggeringPrincipal: P });
      const names = ['Old1', 'Old2', 'Old3', 'Old4', 'Pinned', 'Grouped', 'Fresh'];
      const tabs = names.map(add);
      gBrowser.pinTab(tabs[4]);
      gBrowser.addTabGroup([tabs[5]], { label: 'Kept' });
      const long = Date.now() - 30 * 3600_000;
      for (const t of tabs.slice(0, 6)) t.updateLastAccessed(long);
      gBrowser.selectedTab = tabs[6];`, [page('X')]);
    await m.wait(1500);
    const before = await m.run(`return gBrowser.tabs.length;`);

    const off = await m.run(`${IMPORT} return NimbusTabCleanup.sweep();`);
    check('nothing closes while it is off', off === 0 && (await m.run(`return gBrowser.tabs.length;`)) === before, `${off} closed`);

    await m.run(`Services.prefs.setIntPref('nimbus.tabs.cleanupHours', 12);`);
    const n = await m.run(`${IMPORT} return NimbusTabCleanup.sweep();`);
    await m.wait(800);
    const left = await m.run(`return gBrowser.tabs.map((t) => t.label);`);
    check('tabs unused for longer than the limit close', n === 4 && !left.some((l) => /^Old/.test(l)), `${n} closed, left: ${left.join(', ')}`);
    check('pinned, grouped and current tabs stay', left.includes('Pinned') && left.includes('Grouped') && left.includes('Fresh'), left.join(', '));
    const counted = await m.run(`return Services.prefs.getIntPref('nimbus.tabs.cleaned', 0);`);
    check('Nimbus counts what it closed', counted === 4, String(counted));
    const undo = await m.run(`return SessionStore.getClosedTabCountForWindow(window);`);
    check('closed tabs can be brought back', undo >= 4, `${undo} in Recently closed`);

    await m.run(`Services.prefs.setIntPref('nimbus.tabs.cleanupHours', 168);`);
    await m.run(`const P = Services.scriptSecurityManager.getSystemPrincipal(); const t = gBrowser.addTab(arguments[0], { triggeringPrincipal: P }); t.updateLastAccessed(Date.now() - 30 * 3600_000);`, [page('Recent')]);
    await m.wait(800);
    const week = await m.run(`${IMPORT} return NimbusTabCleanup.sweep();`);
    check('a longer limit keeps a day-old tab', week === 0, `${week} closed`);

    await m.run(`gNimbus.openSettings('tabs');`);
    await m.wait(2500);
    const row = await m.run(`const doc = gBrowser.selectedBrowser.contentDocument; const sel = doc.querySelector('select[aria-label="Close tabs you haven\\'t used for"]'); return sel ? [sel.value, sel.closest('.row').textContent] : null;`);
    check('Settings shows the choice and the count', row && row[0] === '168' && /4 closed so far/.test(row[1]), row ? row.join(' | ') : 'no row');

    const errs = await m.run(`return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /nimbus/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage + ' @ ' + x.sourceName.split('/').pop() + ':' + x.lineNumber);`);
    check('no errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  } catch (e) {
    check('no exceptions', false, e.stack);
  } finally {
    console.log(results.join('\n'));
    await m.quit();
  }
})();
