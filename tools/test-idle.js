// Nimbus rests when there's nothing to see: the painting's slow drift plays on
// the new tab and stops behind a page, in a window that isn't in front, and
// with motion off. While it moves, the whole window is redrawn every frame.
const { launch } = require('./marionette');

let failed = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!ok) failed++;
}

const MOVING = `const el = document.querySelector('#nimbus-atmo .atmo-scene:last-child .atmo-paint'); return !!el && el.getAnimations().some((a) => a.animationName === 'nimbus-breathe' && a.playState === 'running');`;
// Processor time of the browser's own processes (window and graphics), in ms.
const CPU = `const done = arguments[arguments.length - 1];
  ChromeUtils.requestProcInfo().then((p) => done((p.cpuTime + p.children.filter((c) => c.type === 'gpu').reduce((n, c) => n + c.cpuTime, 0)) / 1e6));`;

(async () => {
  const m = await launch({ prefs: { 'nimbus.media.systemSessions': false, 'nimbus.scene': 'auto' } });
  const load = async (tab) => {
    const before = await m.runAsync(CPU);
    await m.wait(10000);
    const used = (await m.runAsync(CPU)) - before;
    console.log(`      ${tab}: ${(used / 100).toFixed(1)}% of a processor core over 10 s`);
    return used;
  };
  try {
    await m.wait(8000);
    await m.run(`window.focus(); if (!gNimbus.active) window.dispatchEvent(new Event('activate'));`);
    check('the painting drifts on the new tab', await m.run(MOVING));
    const moving = await load('new tab');

    await m.run(`gBrowser.selectedTab = gBrowser.addTrustedTab('data:text/html,<p>reading</p>');`);
    await m.wait(3000);
    check('it rests behind a page', !(await m.run(MOVING)));
    const resting = await load('a page');
    // Wine doesn't count processor time.
    if (moving) check('a page at rest costs less than the moving new tab', resting < moving / 2);

    // What the minute timer runs for the theme that follows the time of day.
    await m.run(`gNimbus.applyScene();`);
    check('the minute theme check leaves it resting', !(await m.run(MOVING)));

    await m.run(`gBrowser.selectedTab = gBrowser.tabs[0];`);
    await m.wait(500);
    check('it drifts again back on the new tab', await m.run(MOVING));

    await m.run(`window.dispatchEvent(new Event('deactivate'));`);
    check('it rests when another window is in front', !(await m.run(MOVING)));
    await m.run(`gNimbus.applyScene();`);
    check('and the minute theme check does not wake it', !(await m.run(MOVING)));
    await m.run(`window.dispatchEvent(new Event('activate'));`);
    check('it drifts again in front', await m.run(MOVING));

    await m.run(`Services.prefs.setBoolPref('nimbus.motion', false);`);
    await m.wait(300);
    check('motion off stops it', !(await m.run(MOVING)));
    await m.run(`Services.prefs.setBoolPref('nimbus.motion', true);`);
    await m.wait(300);
    check('motion on starts it', await m.run(MOVING));
  } catch (e) {
    console.log('ERROR', e.message);
    failed++;
  } finally {
    await m.quit();
  }
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
