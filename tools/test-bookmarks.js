// The bookmarks bar with tabs on top: under the address bar (also after
// switching layouts and back), no band of its own, lined up with the address
// bar, and a glass pill on hover. Screenshots in NIMBUS_SHOTS.
const path = require('node:path');
const { launch } = require('./marionette');

const OUT = process.env.NIMBUS_SHOTS || 'D:/nimbus-fx/shots/bookmarks';
let failed = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!ok) failed++;
}

const MEASURE = `
  const bar = document.getElementById('PersonalToolbar');
  const nav = document.getElementById('nav-bar-customization-target');
  const r = (el) => el.getBoundingClientRect();
  const first = bar.querySelector('#PlacesToolbarItems > .bookmark-item');
  return {
    below: r(bar).top >= r(nav).bottom - 1,
    barBg: getComputedStyle(bar).backgroundColor,
    firstLeft: Math.round(r(first).left),
    navLeft: Math.round(r(nav).left),
    hoverBg: getComputedStyle(first).backgroundColor,
  };`;

(async () => {
  const m = await launch({ prefs: { 'nimbus.media.systemSessions': false, 'browser.toolbars.bookmarks.visibility': 'always', 'nimbus.layout': 'top', 'nimbus.scene': 'bloom' } });
  try {
    await m.wait(4000);
    await m.runAsync(`
      const done = arguments[arguments.length - 1];
      const { PlacesUtils } = ChromeUtils.importESModule('resource://gre/modules/PlacesUtils.sys.mjs');
      const bar = PlacesUtils.bookmarks.toolbarGuid;
      (async () => {
        await PlacesUtils.bookmarks.eraseEverything();
        for (const title of ['Other favourites', 'Imported from Microsoft Edge', 'Reading']) {
          const f = await PlacesUtils.bookmarks.insert({ parentGuid: bar, type: PlacesUtils.bookmarks.TYPE_FOLDER, title });
          await PlacesUtils.bookmarks.insert({ parentGuid: f.guid, url: 'https://example.com/', title: 'Example' });
        }
        for (const [url, title] of [['https://www.youtube.com/', 'YouTube'], ['https://github.com/', 'GitHub'], ['https://en.wikipedia.org/', 'Wikipedia']]) {
          await PlacesUtils.bookmarks.insert({ parentGuid: bar, url, title });
        }
        done(true);
      })().catch((e) => done(String(e)));`);
    await m.wait(1500);

    let s = await m.run(MEASURE);
    check('starts under the address bar', s.below, JSON.stringify(s));
    check('no band of its own', /rgba\(0, 0, 0, 0\)|transparent/.test(s.barBg), s.barBg);
    check('lines up with the address bar', Math.abs(s.firstLeft - s.navLeft) <= 2, `first bookmark ${s.firstLeft}, address bar ${s.navLeft}`);
    check('no pill until hovered', /rgba\(0, 0, 0, 0\)|transparent/.test(s.hoverBg), s.hoverBg);
    await m.screenshot(path.join(OUT, 'top-bloom.png'));

    // Hovering a bookmark shows its pill.
    await m.run(`
      const b = document.querySelector('#PlacesToolbarItems > .bookmark-item').getBoundingClientRect();
      window.synthesizeMouseEvent('mousemove', b.left + b.width / 2, b.top + b.height / 2, { button: 0, buttons: 0, inputSource: MouseEvent.MOZ_SOURCE_MOUSE }, {});`);
    await m.wait(400);
    s = await m.run(MEASURE);
    check('hover shows a pill', !/rgba\(0, 0, 0, 0\)|transparent/.test(s.hoverBg), s.hoverBg);
    await m.screenshot(path.join(OUT, 'top-bloom-hover.png'));
    await m.run(`window.synthesizeMouseEvent('mousemove', 600, 500, { button: 0, buttons: 0, inputSource: MouseEvent.MOZ_SOURCE_MOUSE }, {});`);

    // To the sidebar and back.
    for (const layout of ['sidebar', 'compact', 'top']) {
      await m.run(`Services.prefs.setStringPref('nimbus.layout', arguments[0]);`, [layout]);
      await m.wait(1800);
    }
    s = await m.run(MEASURE);
    check('still under the address bar after switching layouts', s.below, JSON.stringify(s));
    check('still lined up after switching layouts', Math.abs(s.firstLeft - s.navLeft) <= 2, `first bookmark ${s.firstLeft}, address bar ${s.navLeft}`);

    await m.run(`Services.prefs.setStringPref('nimbus.scene', 'dusk');`);
    await m.wait(2000);
    s = await m.run(MEASURE);
    check('dark theme: no band either', /rgba\(0, 0, 0, 0\)|transparent/.test(s.barBg), s.barBg);
    await m.screenshot(path.join(OUT, 'top-dusk.png'));

    const errs = await m.run(`return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /nimbus/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage);`);
    check('no Nimbus errors', errs.length === 0, errs.join(' | '));
  } catch (e) {
    console.log('ERROR', e.stack);
    failed++;
  } finally {
    await m.quit();
  }
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
