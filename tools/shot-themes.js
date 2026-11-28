// Paints each glass theme, a shuffled one and the day's surprise, then checks
// that shuffling really changes the painting.
const { launch } = require('./marionette');

const THEMES = ['nebula', 'cobalt', 'coral', 'opal', 'frost', 'iris', 'obsidian'];
const results = [];
const check = (name, ok, info = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`);

(async () => {
  const m = await launch({ prefs: { 'nimbus.media.systemSessions': false } });
  const painted = () => m.run(`const img = document.querySelector('#nimbus-atmo .atmo-scene:last-child .atmo-paint'); return img && img.complete ? img.src : null;`);
  const settle = async (before) => {
    for (let i = 0; i < 40; i++) {
      await m.wait(250);
      const src = await painted();
      if (src && src !== before) break;
    }
    await m.wait(1600);
    return painted();
  };
  try {
    await m.wait(5000);
    let last = await painted();
    for (const id of THEMES) {
      await m.run(`Services.prefs.setStringPref('nimbus.scene', arguments[0]);`, [id]);
      last = await settle(last);
      const tone = await m.run(`return document.documentElement.getAttribute('nimbus-tone');`);
      check(`${id} painted`, !!last, tone);
      await m.screenshot(`D:/nimbus-fx/shots/theme-${id}.png`);
    }
    const beforeShuffle = last;
    await m.run(`Services.prefs.setIntPref('nimbus.scene.shuffle', 424242);`);
    last = await settle(last);
    check('shuffle repaints the theme', last && last !== beforeShuffle);
    await m.screenshot('D:/nimbus-fx/shots/theme-iris-shuffled.png');
    await m.run(`Services.prefs.setStringPref('nimbus.scene', 'surprise');`);
    last = await settle(last);
    const picked = await m.run(`return gNimbus.sceneId();`);
    check('surprise picks a real theme', /^[a-z]+$/.test(picked) && picked !== 'surprise', picked);
    await m.screenshot('D:/nimbus-fx/shots/theme-surprise.png');
    const errs = await m.run(`return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /nimbus/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage);`);
    check('no Nimbus errors', errs.length === 0, errs.join(' | '));
  } catch (e) {
    check('no exceptions', false, e.stack);
  } finally {
    console.log(results.join('\n'));
    await m.quit();
  }
})();
