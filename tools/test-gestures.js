// Mouse gestures with real right-button drags: each gesture's action, no
// right-click menu after a gesture, an ordinary right-click still gets its
// menu, and nothing happens while gestures are off.
const http = require('node:http');
const { launch } = require('./marionette');

const results = [];
const check = (name, ok, info = '') => {
  const line = `${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`;
  results.push(line);
  console.error('  ' + line);
};
const PORT = 8769;
const BASE = `http://127.0.0.1:${PORT}`;
const page = (name) => `<title>${name}</title><script>sessionStorage.n = (+sessionStorage.n || 0) + 1; document.title = '${name} ' + sessionStorage.n;</script><body style="height:2000px;font:20px sans-serif;margin:40px"><p id="mid" style="margin-top:200px">${name}</p></body>`;
const server = http.createServer((req, res) => {
  const name = req.url.replace(/\W/g, '') || 'home';
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(page(name));
});
// Direction letters to pointer moves, in steps so the page sees a path.
const MOVES = { L: [-1, 0], R: [1, 0], U: [0, -1], D: [0, 1] };

(async () => {
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  const m = await launch({ prefs: { 'nimbus.media.systemSessions': false, 'nimbus.gestures': true } });
  // Mouse events sent the way Windows sends them: down, moves with the right
  // button held, up, and no menu from the test itself. An empty path is a
  // real right-click from the test robot, which does open the menu.
  const draw = async (path) => {
    if (!path) {
      await m.context('content');
      const el = await m.send('WebDriver:FindElement', { using: 'css selector', value: '#mid' });
      const ref = el.value || el;
      await m.send('WebDriver:PerformActions', { actions: [{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions: [{ type: 'pointerMove', origin: ref, x: 0, y: 0 }, { type: 'pointerDown', button: 2 }, { type: 'pointerUp', button: 2 }] }] });
      await m.send('WebDriver:ReleaseActions');
      await m.context('chrome');
      await m.wait(900);
      return;
    }
    await m.runAsync(`const done = arguments[arguments.length - 1]; const path = arguments[0];
      const MOVES = { L: [-1, 0], R: [1, 0], U: [0, -1], D: [0, 1] };
      const r = gBrowser.selectedBrowser.getBoundingClientRect();
      let x = r.left + r.width / 2, y = r.top + r.height / 2;
      // Sent through the window like real mouse input, so it reaches the page.
      const send = (type, button, buttons) => window.synthesizeMouseEvent(type, x, y, { button, buttons, clickCount: 1, inputSource: 1 }, { isDOMEventSynthesized: false });
      send('mousemove', 0, 0);
      send('mousedown', 2, 2);
      const steps = [];
      for (const letter of path) for (let i = 0; i < 5; i++) steps.push(MOVES[letter]);
      let i = 0;
      const tick = () => {
        if (i < steps.length) {
          x += steps[i][0] * 18; y += steps[i][1] * 18; i++;
          send('mousemove', 0, 2);
          setTimeout(tick, 15);
        } else {
          send('mouseup', 2, 0);
          setTimeout(() => done(true), 50);
        }
      };
      setTimeout(tick, 30);`, [path]);
    await m.wait(1300);
  };
  const state = () => m.run(`return { url: gBrowser.selectedBrowser.currentURI.spec, title: gBrowser.selectedTab.label, tabs: gBrowser.tabs.length, menu: document.getElementById('contentAreaContextMenu').state, label: window.lastGesture || null };`);
  const closeMenu = () => m.run(`document.getElementById('contentAreaContextMenu').hidePopup();`);
  const go = async (path) => {
    await m.run(`gBrowser.selectedBrowser.fixupAndLoadURIString(arguments[0], { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });`, [`${BASE}/${path}`]);
    await m.wait(1500);
  };
  try {
    await m.wait(4500);
    // Remember which gesture was announced, since the label fades quickly.
    await m.run(`const show = gNimbus.gestureShown.bind(gNimbus); gNimbus.gestureShown = (n) => { window.lastGesture = n; show(n); };`);
    await go('one');
    await go('two');

    await draw('L');
    let s = await state();
    check('drawing left goes back', s.url === `${BASE}/one` && s.menu === 'closed', JSON.stringify(s));
    check('and says so', s.label === 'Back', String(s.label));

    await draw('R');
    s = await state();
    check('drawing right goes forward', s.url === `${BASE}/two` && s.menu === 'closed', JSON.stringify(s));

    const before = (await state()).title;
    await draw('UD');
    s = await state();
    check('up then down reloads', s.url === `${BASE}/two` && s.title !== before && /^two \d+$/.test(s.title), `${before} then ${s.title}`);

    await draw('D');
    s = await state();
    check('down opens a new tab', s.tabs === 2 && /newtab/.test(s.url), JSON.stringify(s));
    await m.run(`gBrowser.selectedTab = gBrowser.tabs[0];`);
    await m.wait(600);

    // A plain right-click still gets its menu.
    await draw('');
    s = await state();
    check('an ordinary right-click still opens the menu', s.menu === 'open' || s.menu === 'showing', s.menu);
    await closeMenu();
    await m.wait(400);

    await draw('DR');
    s = await state();
    check('down then right closes the tab', s.tabs === 1, JSON.stringify(s));

    await m.run(`Services.prefs.setBoolPref('nimbus.gestures', false);`);
    await go('three');
    await m.run(`window.lastGesture = null;`);
    await draw('L');
    s = await state();
    check('with gestures off, drawing does nothing', s.url === `${BASE}/three` && !s.label, JSON.stringify(s));

    const errs = await m.run(`return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /nimbus|gesture/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage + ' @ ' + x.sourceName.split('/').pop() + ':' + x.lineNumber);`);
    check('no errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  } catch (e) {
    check('no exceptions', false, e.stack);
  } finally {
    console.log(results.join('\n'));
    await m.quit();
    server.close();
  }
})();
