// New tabs and new windows leave the address field alone; Ctrl+L still focuses
// it, and a tab where you were typing an address gets it back when you return.
const { launch } = require('./marionette');

let failed = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!ok) failed++;
}

const FOCUS = `
  const a = document.activeElement;
  return { urlbar: gURLBar.focused, page: a === gBrowser.selectedBrowser, active: a ? (a.id || a.localName) : null, tabs: gBrowser.tabs.length };`;

(async () => {
  const m = await launch({ prefs: { 'nimbus.media.systemSessions': false } });
  const run = (s, a) => m.run(s, a);
  try {
    await m.wait(5000);
    let f = await run(FOCUS);
    check('first window: address field not focused', !f.urlbar, JSON.stringify(f));

    // Ctrl+T runs this command.
    await run(`document.getElementById('cmd_newNavigatorTab').doCommand();`);
    await m.wait(1200);
    f = await run(FOCUS);
    check('Ctrl+T opens a tab', f.tabs === 2, `tabs ${f.tabs}`);
    check('Ctrl+T leaves the address field alone', !f.urlbar, JSON.stringify(f));
    check('Ctrl+T focuses the page', f.page, JSON.stringify(f));

    // The new tab button, in whichever layout is showing.
    await run(`
      const b = [...document.querySelectorAll('#tabs-newtab-button, #vertical-tabs-newtab-button, #new-tab-button')].find((el) => el.getBoundingClientRect().width > 0);
      b.click();`);
    await m.wait(1200);
    f = await run(FOCUS);
    check('new tab button opens a tab', f.tabs === 3, `tabs ${f.tabs}`);
    check('new tab button leaves the address field alone', !f.urlbar, JSON.stringify(f));

    // Ctrl+L.
    await run(`document.getElementById('Browser:OpenLocation').doCommand();`);
    await m.wait(500);
    f = await run(FOCUS);
    check('Ctrl+L focuses the address field', f.urlbar, JSON.stringify(f));

    // Typing an address, then switching away and back, keeps that focus.
    await run(`gURLBar.value = 'exam'; gBrowser.selectedTab = gBrowser.tabs[0];`);
    await m.wait(600);
    await run(`gBrowser.selectedTab = gBrowser.tabs[2];`);
    await m.wait(800);
    f = await run(FOCUS);
    check('returning to a tab you were typing in refocuses the address field', f.urlbar, JSON.stringify(f));

    // Top tabs layout too.
    await run(`gURLBar.value = ''; gBrowser.selectedBrowser.focus(); Services.prefs.setStringPref('nimbus.layout', 'top');`);
    await m.wait(1000);
    await run(`document.getElementById('cmd_newNavigatorTab').doCommand();`);
    await m.wait(1200);
    f = await run(FOCUS);
    check('top tabs: Ctrl+T leaves the address field alone', !f.urlbar && f.page, JSON.stringify(f));
    await run(`Services.prefs.setStringPref('nimbus.layout', 'sidebar');`);

    // A new window (Ctrl+N).
    const before = await m.send('WebDriver:GetWindowHandles');
    await run(`OpenBrowserWindow();`);
    await m.wait(5000);
    const after = await m.send('WebDriver:GetWindowHandles');
    const prev = before.value || before;
    await m.send('WebDriver:SwitchToWindow', { handle: (after.value || after).find((h) => !prev.includes(h)) });
    await m.wait(500);
    f = await run(FOCUS);
    check('new window: address field not focused', !f.urlbar, JSON.stringify(f));

    const errs = await run(`return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /nimbus/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage);`);
    check('no Nimbus errors', errs.length === 0, errs.join(' | '));
  } catch (e) {
    console.log('ERROR', e.message);
    failed++;
  } finally {
    await m.quit();
  }
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
