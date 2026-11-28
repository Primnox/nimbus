// The new tab stays put when nothing changes: the window's once a minute theme
// check must not redraw it. A real change of theme still does.
const { launch } = require('./marionette');

let failed = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!ok) failed++;
}

// Tags the first thing on the page; a redraw replaces it with an untagged copy.
const TAG = `const el = document.querySelector('#ntp > *'); el.dataset.probe = 'same'; return !!el;`;
const SAME = `const el = document.querySelector('#ntp > *'); return !!el && el.dataset.probe === 'same';`;

(async () => {
  const m = await launch({ prefs: { 'nimbus.media.systemSessions': false, 'nimbus.newtab.clock': true, 'nimbus.scene': 'auto' } });
  try {
    await m.wait(5000);
    check('new tab is drawn', await m.run(TAG, [], 'content'));

    // What the minute timer runs.
    await m.run(`gNimbus.applyScene(); gNimbus.applyScene();`);
    await m.wait(1500);
    check('the minute theme check leaves the page alone', await m.run(SAME, [], 'content'));

    // Changing the clock style redraws, as it should.
    await m.run(`Services.prefs.setStringPref('nimbus.newtab.clock.style', 'words');`);
    await m.wait(1500);
    check('a setting change still redraws', !(await m.run(SAME, [], 'content')));

    await m.run(TAG, [], 'content');
    await m.run(`Services.prefs.setStringPref('nimbus.scene', 'dusk');`);
    await m.wait(2000);
    check('a theme change still redraws', !(await m.run(SAME, [], 'content')));
    check('and the page took the new tone', (await m.run(`return document.documentElement.dataset.tone;`, [], 'content')) === 'dark');

    const errs = await m.run(`return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /nimbus/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage);`);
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
