// A page in full screen (as a video's full-screen button does) should cover the
// whole window in every layout: no painting around it, no rounded corners.
//   node tools/test-fullscreen.js [shots dir]
const path = require('node:path');
const { launch } = require('./marionette');
const shots = process.argv[2];

const PAGE = 'data:text/html,' + encodeURIComponent('<body style="margin:0;background:%23c00"><div id=v style="width:100vw;height:100vh;background:%230a0"></div></body>').replace(/%25/g, '%');

(async () => {
  const m = await launch({
    prefs: {
      'full-screen-api.allow-trusted-requests-only': false,
      'full-screen-api.transition-duration.enter': '0 0',
      'full-screen-api.transition-duration.leave': '0 0',
      'full-screen-api.warning.timeout': 0,
    },
  });
  let failed = 0;
  try {
    await m.wait(3000);
    await m.run(`gBrowser.selectedBrowser.fixupAndLoadURIString(arguments[0], { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });`, [PAGE]);
    await m.wait(1500);
    for (const layout of ['top', 'sidebar', 'compact', 'hidden']) {
      await m.run(`Services.prefs.setStringPref('nimbus.layout', arguments[0]);`, [layout]);
      await m.wait(800);
      const LOOK = `const b = gBrowser.selectedBrowser.getBoundingClientRect(), s = document.getElementById('sidebar-container').getBoundingClientRect();
        return JSON.stringify({ browser: [b.left, b.top, b.width, b.height].map(Math.round), sidebar: [s.width, s.height].map(Math.round), radius: getComputedStyle(document.getElementById('tabbrowser-tabbox')).borderTopLeftRadius });`;
      const before = await m.run(LOOK);
      await m.run(`document.getElementById('v').requestFullscreen();`, [], 'content');
      await m.wait(1500);
      const r = await m.run(`
        const b = gBrowser.selectedBrowser.getBoundingClientRect();
        const box = document.getElementById('tabbrowser-tabbox');
        const cs = getComputedStyle(box);
        const at = (x, y) => { const e = document.elementFromPoint(x, y); return e ? (e.id || e.localName) : null; };
        const W = innerWidth, H = innerHeight;
        return {
          dom: document.documentElement.hasAttribute('inDOMFullscreen'),
          win: [W, H],
          browser: [b.left, b.top, b.width, b.height].map(Math.round),
          radius: cs.borderTopLeftRadius,
          shadow: cs.boxShadow !== 'none',
          corners: [at(1, 1), at(W - 2, 1), at(1, H - 2), at(W - 2, H - 2)],
        };`);
      const ok = r.dom && r.browser[0] === 0 && r.browser[1] === 0 && r.browser[2] === r.win[0] && r.browser[3] === r.win[1] && parseFloat(r.radius) === 0;
      if (!ok) failed++;
      console.log(`${ok ? 'PASS' : 'FAIL'} ${layout}:`, JSON.stringify(r));
      if (shots) await m.screenshot(path.join(shots, `fullscreen-${layout}.png`));
      await m.run(`document.exitFullscreen();`, [], 'content');
      await m.wait(1200);
      const back = await m.run(LOOK);
      const same = back === before;
      if (!same) failed++;
      console.log(`     ${same ? 'PASS' : 'FAIL'} back to normal after leaving: before ${before} after ${back}`);
    }
  } finally {
    await m.quit();
  }
  console.log(failed ? `${failed} layout(s) failed` : 'all layouts fill the screen');
  process.exitCode = failed ? 1 : 0;
})();
