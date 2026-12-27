// Every theme: painted, its personality applied, its moving layer playing on
// the new tab and resting elsewhere, and what a frame of it costs.
const { launch } = require('./marionette');

const results = [];
const check = (name, ok, info = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`);

(async () => {
  // Themes that are gone, still chosen in a profile from before.
  const GONE = { 'nimbus.scene': 'pine', 'nimbus.wallpaper.pine': '{"name":"mine.png","tone":"dark"}', 'nimbus.workspaces': '[{"id":"home","name":"Home","scene":null},{"id":"ws-1","name":"Work","scene":"iris"}]' };
  const m = await launch({ prefs: { 'nimbus.media.systemSessions': false, ...GONE } });
  try {
    await m.wait(5000);
    await m.context('chrome');
    const themes = await m.runAsync(`const done = arguments[arguments.length - 1]; import('chrome://browser/content/nimbus/scenes.mjs').then((mod) => done(Object.entries(mod.SCENES).map(([id, s]) => ({ id, feel: s.feel, shape: s.shape, type: s.type || 'default', ambient: s.ambient }))));`);
    check('all themes load', themes.length === 15, String(themes.length));
    const now = await m.run(`return ['nimbus.scene', 'nimbus.wallpaper.dusk', 'nimbus.wallpaper.pine', 'nimbus.workspaces'].map((p) => Services.prefs.getStringPref(p, '')).concat(document.documentElement.getAttribute('nimbus-theme'));`);
    check('a theme that is gone becomes its look-alike, with your wallpaper, in workspaces too', now[0] === 'dusk' && /mine\.png/.test(now[1]) && !now[2] && /"scene":"lavender"/.test(now[3]) && now[4] === 'dusk', JSON.stringify(now));
    await m.run(`Services.prefs.clearUserPref('nimbus.wallpaper.dusk'); Services.prefs.clearUserPref('nimbus.workspaces');`);
    const painted = () => m.run(`const img = document.querySelector('#nimbus-atmo .atmo-scene:last-child .atmo-paint'); return img && img.complete && img.naturalWidth > 0 ? img.src : null;`);
    let last = await painted();
    const costs = [];
    for (const t of themes) {
      await m.run(`Services.prefs.setStringPref('nimbus.scene', arguments[0]);`, [t.id]);
      let src = null;
      for (let i = 0; i < 60; i++) {
        await m.wait(200);
        src = await painted();
        if (src && src !== last) break;
      }
      // The first theme may already be on screen; any other must repaint.
      const fresh = !!src && (src !== last || t === themes[0]);
      last = src;
      await m.wait(1800);
      const r = await m.run(`const root = document.documentElement; const a = gNimbus.ambient;
        const ctx = a.canvas.getContext('2d'); const W = a.canvas.width, H = a.canvas.height;
        const data = ctx.getImageData(0, 0, W, H).data; let ink = 0; for (let i = 3; i < data.length; i += 4 * 97) ink += data[i] > 0 ? 1 : 0;
        const t0 = performance.now(); for (let i = 0; i < 30; i++) a.draw(1 / 30); const ms = (performance.now() - t0) / 30;
        return { feel: root.getAttribute('nimbus-feel'), shape: root.getAttribute('nimbus-shape'), type: root.getAttribute('nimbus-type'), running: !!a.raf, ink, ms: Math.round(ms * 100) / 100 };`);
      check(`${t.id}: painted`, fresh);
      check(`${t.id}: personality applied`, r.feel === t.feel && r.shape === t.shape && r.type === t.type, `${r.feel} ${r.shape} ${r.type}`);
      check(`${t.id}: ${t.ambient} playing on the new tab`, r.running && r.ink > 0, `ink=${r.ink}`);
      costs.push(`${t.id} ${r.ms}ms`);
      check(`${t.id}: a frame costs under 6ms`, r.ms < 6, `${r.ms}ms`);
      await m.screenshot(`D:/nimbus-fx/shots/theme-${t.id}.png`);
    }
    console.log('frame cost: ' + costs.join(', '));

    // Trying themes one after another, quicker than they fade in, leaves the
    // last one on screen: each painting used to clear away the newer ones too.
    const [first, second] = themes.slice(-2).map((t) => t.id);
    const left = await m.runAsync(`const done = arguments[arguments.length - 1]; (async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const out = [];
      for (const gap of [0, 400, 900]) {
        Services.prefs.setStringPref('nimbus.scene', '${first}');
        await wait(gap);
        Services.prefs.setStringPref('nimbus.scene', '${second}');
        await wait(4500);
        out.push(document.querySelectorAll('#nimbus-atmo .atmo-scene').length);
        Services.prefs.setStringPref('nimbus.scene', '${first}');
        await wait(4000);
      }
      return out;
    })().then(done, (e) => done(String(e)));`);
    check('quick theme changes leave one painting on screen', String(left) === '1,1,1', String(left));

    // On an ordinary page the layer rests.
    await m.run(`gBrowser.selectedBrowser.fixupAndLoadURIString('https://example.com/', { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });`);
    await m.wait(3000);
    check('ambient rests behind a page', await m.run(`return !gNimbus.ambient.raf;`));
    // Switching tabs plays the theme's switch motion on the page.
    await m.run(`gBrowser.selectedTab = gBrowser.addTrustedTab('about:blank'); gBrowser.selectedTab = gBrowser.tabs[0];`);
    await m.wait(80);
    check('tab switch motion plays', await m.run(`const p = document.getElementById('tabbrowser-tabpanels'); const sel = p.querySelector(':scope > .deck-selected'); return p.hasAttribute('nimbus-switch') && !!sel && getComputedStyle(sel).animationName !== 'none';`));
    // Motion off stops it all.
    await m.run(`Services.prefs.setBoolPref('nimbus.motion', false);`);
    await m.wait(500);
    check('motion off stills the window', await m.run(`return document.documentElement.hasAttribute('nimbus-still') && !gNimbus.ambient.raf;`));
    const errs = await m.run(`return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /nimbus/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage + ' @ ' + x.sourceName.split('/').pop() + ':' + x.lineNumber);`);
    check('no Nimbus errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  } catch (e) {
    check('no exceptions', false, e.stack);
  } finally {
    console.log(results.filter((r) => r.startsWith('FAIL')).join('\n') || 'no failures');
    console.log(`${results.filter((r) => r.startsWith('PASS')).length} of ${results.length} passed`);
    process.exitCode = results.every((r) => r.startsWith('PASS')) ? 0 : 1;
    await m.quit();
  }
})();
