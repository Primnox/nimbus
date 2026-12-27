// Nimbus gives memory back while you're in another program: only then, without
// closing or reloading anything, and not while something is playing.
//   node tools/test-tidy.js
// Runs the browser from NIMBUS_EXE (see tools/marionette.js) on a fresh
// profile. NIMBUS_PORT changes Marionette's port.
const http = require('node:http');
const { launch } = require('./marionette');

const results = [];
const check = (name, ok, info = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`);
};

// A page with pictures of its own, so there is something decoded to let go.
const PAGE = `<!doctype html><meta charset=utf-8><title>Page</title><input id=field><p>Reading</p>
<script>document.body.dataset.born = Math.random(); for (let i = 0; i < 6; i++) { const c = document.createElement('canvas'); c.width = c.height = 1200; const x = c.getContext('2d');
for (let k = 0; k < 400; k++) { x.fillStyle = 'hsl(' + k * i + ' 60% 50%)'; x.fillRect(Math.random() * 1200, Math.random() * 1200, 90, 90); } const p = new Image(300, 300); p.src = c.toDataURL(); document.body.append(p); }</script>`;

const CLEAN = `const { NimbusTabCleanup } = ChromeUtils.importESModule('chrome://browser/content/nimbus/NimbusTabCleanup.sys.mjs');`;
const MIN = 60000;

(async () => {
  let loads = 0;
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/page')) loads++;
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(PAGE);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const m = await launch({ prefs: { 'nimbus.media.systemSessions': false } });
  // Runs the minute's check at a time of the test's choosing: minutes from
  // the start, with Nimbus in front or not, and minutes since anyone touched the PC.
  const tidy = (minute, front = false, idle = 0) =>
    m.runAsync(`const [at, front, idle, done] = arguments; ${CLEAN} NimbusTabCleanup.tidy(at, front ? window : null, idle).then(done, (e) => done(String(e)));`, [1e12 + minute * MIN, front, idle * MIN]);
  const memory = () => m.runAsync(`const done = arguments[arguments.length - 1]; ChromeUtils.requestProcInfo().then((i) => done(Math.round((i.memory + i.children.reduce((n, c) => n + c.memory, 0)) / 1048576)));`);
  try {
    await m.wait(4000);
    // The first tab is the one content scripts run in; it ends up in the background.
    await m.context('content');
    await m.send('WebDriver:Navigate', { url: `${base}/page1` });
    await m.run(`const p = Services.scriptSecurityManager.getSystemPrincipal(); window.T = [gBrowser.selectedTab, ...[2, 3].map((n) => gBrowser.addTab(arguments[0] + '/page' + n, { triggeringPrincipal: p }))];`, [base]);
    for (let i = 0; i < 3; i++) {
      await m.run(`gBrowser.selectedTab = window.T[arguments[0]];`, [i]);
      await m.wait(2500);
    }
    const look = `return [document.body.dataset.born, document.getElementById('field').value];`;
    await m.run(`document.getElementById('field').value = 'half a thought';`, [], 'content');
    const before = await m.run(look, [], 'content');
    const loadsBefore = loads;

    check('it is on by default', await m.run(`return Services.prefs.getBoolPref('nimbus.memory.tidyWhenAway');`));
    check('nothing happens while Nimbus is in front', (await tidy(0, true)) === false && (await tidy(9, true)) === false);
    check('nor in the first two minutes in another program', (await tidy(10)) === false && (await tidy(11)) === false);
    await m.run(`window.T[1].toggleAttribute('soundplaying', true);`);
    check('it waits while a tab is playing', (await tidy(13)) === false);
    await m.run(`window.T[1].toggleAttribute('soundplaying', false);`);
    const full = await memory();
    check('then it gives memory back', (await tidy(14)) === true);
    await m.wait(4000);
    const lean = await memory();
    check('and Nimbus is smaller for it', lean < full - 20, `${full} MB before, ${lean} MB after`);
    const after = await m.run(look, [], 'content');
    check('the page is the same one, with what was typed in it', !!before[0] && after[0] === before[0] && after[1] === 'half a thought', after.join(' '));
    check('no tab closed, slept or loaded again', loads === loadsBefore && (await m.run(`return window.T.every((t) => t.linkedPanel && !t.closing);`)), `${loads} loads`);
    check('it does it once, then again after half an hour', (await tidy(20)) === false && (await tidy(45)) === true);
    check('coming back starts over', (await tidy(46, true)) === false && (await tidy(47)) === false && (await tidy(49)) === true);
    check('leaving the PC with Nimbus in front counts as away', (await tidy(50, true)) === false && (await tidy(55, true, 5)) === true);
    await m.run(`Services.prefs.setBoolPref('nimbus.memory.tidyWhenAway', false);`);
    check('off means off', (await tidy(60)) === false && (await tidy(99)) === false);
    // The minute timer calls it with nothing: the real clock, window and idle time.
    const real = await m.runAsync(`const done = arguments[arguments.length - 1]; ${CLEAN} NimbusTabCleanup.tidy().then(done, (e) => done(String(e)));`);
    check('the minute timer can run it', real === false, String(real));

    await m.run(`gBrowser.selectedTab = gBrowser.addTrustedTab('chrome://browser/content/nimbus/settings.html#tabs');`);
    await m.wait(3000);
    const row = `const sw = [...gBrowser.selectedBrowser.contentDocument.querySelectorAll('.switch')].find((s) => /another app/.test(s.getAttribute('aria-label')));`;
    const shown = await m.run(`${row} if (!sw) return null; const was = sw.getAttribute('aria-checked'); sw.click(); return [was, sw.getAttribute('aria-checked'), Services.prefs.getBoolPref('nimbus.memory.tidyWhenAway')];`);
    check('Settings shows the switch and changes it', JSON.stringify(shown) === '["false","true",true]', JSON.stringify(shown));
    const errs = await m.run(`return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /nimbus/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage);`);
    check('no errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  } catch (e) {
    check('no exceptions', false, e.stack);
  } finally {
    await m.quit();
    server.close();
  }
  const good = results.filter(Boolean).length;
  console.log(`${good} of ${results.length} passed`);
  process.exit(good === results.length ? 0 : 1);
})();
