// Shows every new tab clock style on a light and a dark painting, saves a
// screenshot of each, and notes where the clock sits so it can be cropped.
const fs = require('node:fs');
const path = require('node:path');
const { launch } = require('./marionette');

const OUT = process.env.NIMBUS_SHOTS || 'D:/nimbus-fx/shots/clocks';
const STYLES = (process.env.CLOCKS || 'thin,glass,daylight,weight,ink,words,regulator').split(',');
const SCENES = (process.env.SCENES || 'meadow,dusk').split(',');

(async () => {
  const m = await launch({ prefs: { 'nimbus.media.systemSessions': false, 'nimbus.newtab.clock': true, 'nimbus.scene': SCENES[0] } });
  const boxes = {};
  try {
    await m.wait(5000);
    for (const scene of SCENES) {
      await m.run(`Services.prefs.setStringPref('nimbus.scene', arguments[0]);`, [scene]);
      await m.wait(3000);
      for (const style of STYLES) {
        await m.run(`Services.prefs.setStringPref('nimbus.newtab.clock.style', arguments[0]);`, [style]);
        await m.wait(2500);
        const box = await m.run(
          `const c = document.querySelector('.clock'); if (!c) return null; const r = c.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, style: c.dataset.style || '', dpr: devicePixelRatio };`,
          [],
          'content'
        );
        const page = await m.run(`const r = gBrowser.selectedBrowser.getBoundingClientRect(); return { x: r.x, y: r.y, dpr: devicePixelRatio };`);
        const file = path.join(OUT, `${style}-${scene}.png`);
        await m.screenshot(file);
        boxes[`${style}-${scene}`] = box && { ...box, px: page.x, py: page.y, cdpr: page.dpr };
        console.log(style, scene, box ? `${Math.round(box.w)}x${Math.round(box.h)} (${box.style})` : 'NO CLOCK');
      }
    }
    const errs = await m.run(
      `return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /nimbus|clock/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage + ' @ ' + x.sourceName + ':' + x.lineNumber);`
    );
    console.log(errs.length ? `ERRORS\n${errs.join('\n')}` : 'no errors');
  } catch (e) {
    console.log('ERROR', e.stack);
  } finally {
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, 'boxes.json'), JSON.stringify(boxes, null, 1));
    await m.quit();
  }
})();
