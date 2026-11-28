// The window's look without memory it doesn't need: the painting's blend
// layer exists only while there's a tint, the front canvas has pixels only
// for a theme with depth, and the painting kept for start-up is let go once
// the fresh one is up. Also prints the GPU process's WebRender textures.
const { launch } = require('./marionette');
const results = [];
const check = (name, ok, info = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`);
const MB = 1024 * 1024;

(async () => {
  const m = await launch({ prefs: { 'nimbus.media.systemSessions': false, 'nimbus.scene': 'meadow' } });
  try {
    await m.send('WebDriver:SetTimeouts', { script: 90000 });
    await m.send('WebDriver:SetWindowRect', { x: 40, y: 40, width: 1440, height: 900 });
    await m.wait(6000);
    const wrap = () => m.run(`const w = document.querySelector('#nimbus-atmo .atmo-tint-wrap'); const cs = getComputedStyle(w); return { display: cs.display, blend: cs.mixBlendMode, tints: w.children.length };`);
    const idle = await wrap();
    check('with nothing playing, the blend layer is gone', idle.display === 'none' && idle.tints === 0, JSON.stringify(idle));

    await m.run(`gNimbus.atmosphere.setTint({ colors: ['#d04040', '#4060d0', '#40a060'] }); return true;`);
    await m.wait(600);
    const tinted = await wrap();
    check('a tint from what is playing brings it back', tinted.display !== 'none' && tinted.blend === 'color' && tinted.tints === 1, JSON.stringify(tinted));
    await m.run(`gNimbus.atmosphere.setTint(null); return true;`);
    await m.wait(2400);
    const after = await wrap();
    check('and it goes again once the tint has faded', after.display === 'none' && after.tints === 0, JSON.stringify(after));

    const canvas = () => m.run(`const a = gNimbus.ambient; return { scene: gNimbus.sceneId(), depth: !!(a.effect && a.effect.depth), hidden: a.front.hidden, w: a.front.width, h: a.front.height, main: [a.canvas.width, a.canvas.height] };`);
    const flat = await canvas();
    check('a theme without depth leaves the front canvas without pixels', !flat.depth && flat.w === 0 && flat.h === 0, JSON.stringify(flat));
    await m.run(`Services.prefs.setStringPref('nimbus.scene', 'bloom'); return true;`);
    await m.wait(3500);
    const deep = await canvas();
    check('a theme with depth sizes it to the window', deep.depth && !deep.hidden && deep.w === deep.main[0] && deep.h === deep.main[1], JSON.stringify(deep));
    await m.run(`Services.prefs.setStringPref('nimbus.scene', 'meadow'); return true;`);
    await m.wait(3500);
    const back = await canvas();
    check('and lets them go again for a flat theme', back.w === 0 && back.h === 0, JSON.stringify(back));

    const kept = await m.run(`const a = gNimbus.atmosphere; return { held: !!a.placeholderLayer, sage: [...document.querySelectorAll('#nimbus-atmo img')].filter((i) => /cover-sage/.test(i.src)).length, layers: a.scenes.children.length };`);
    check('the start-up painting is let go once the fresh one is up', !kept.held && kept.sage === 0, JSON.stringify(kept));

    const tex = await m.runAsync(`const done = arguments[arguments.length - 1];
      (async () => {
        const mgr = Cc['@mozilla.org/memory-reporter-manager;1'].getService(Ci.nsIMemoryReporterManager);
        await new Promise((r) => mgr.minimizeMemoryUsage(r));
        await new Promise((r) => setTimeout(r, 3000));
        const out = {};
        await new Promise((resolve) => mgr.getReports((proc, p, kind, units, amount) => {
          if (/^GPU/i.test(proc) && (p.startsWith('gfx/webrender/textures/') || p === 'gpu-committed' || p === 'private')) out[p] = (out[p] || 0) + amount;
        }, null, resolve, null, false));
        return out;
      })().then(done, (e) => done({ error: String(e) }));`);
    console.log('GPU process: ' + Object.entries(tex).map(([k, v]) => `${k.replace('gfx/webrender/textures/', '')} ${(v / MB).toFixed(0)} MB`).join(', '));

    const errs = await m.run(`return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /nimbus/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage.slice(0, 160));`);
    check('no Nimbus errors', errs.length === 0, errs.join(' | '));
  } catch (e) {
    check('no exceptions', false, e.stack);
  } finally {
    console.log(results.join('\n'));
    await m.quit();
  }
})();
