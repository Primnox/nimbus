// Link peek with a real Alt+click on a page served from this machine: the
// card opens over the page, Esc closes it, it can become a tab or a split, a
// right-click offers it, and it ignores addresses that aren't web pages.
const http = require('node:http');
const { launch } = require('./marionette');

const results = [];
const check = (name, ok, info = '') => {
  const line = `${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`;
  results.push(line);
  console.error('  ' + line);
};
const PORT = 8766;
const BASE = `http://127.0.0.1:${PORT}`;
const PAGES = {
  '/a.html': '<title>Page A</title><body style="font:20px sans-serif;margin:40px"><p><a id="l" href="/b.html">Read page B</a></p></body>',
  '/b.html': '<title>Page B</title><body style="font:28px sans-serif;margin:40px;background:#eef5ff">This is page B</body>',
};
const server = http.createServer((req, res) => {
  const body = PAGES[req.url];
  res.writeHead(body ? 200 : 404, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(body || '');
});
const ELEMENT = 'element-6066-11e4-a52e-4f735466cecf';

(async () => {
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  const m = await launch({ prefs: { 'nimbus.media.systemSessions': false } });
  const altClick = async () => {
    await m.context('content');
    const el = await m.send('WebDriver:FindElement', { using: 'css selector', value: '#l' });
    const ref = el.value || el;
    await m.send('WebDriver:PerformActions', {
      actions: [
        { type: 'key', id: 'kb', actions: [{ type: 'keyDown', value: '\uE00A' }, { type: 'pause', duration: 0 }, { type: 'pause', duration: 0 }, { type: 'pause', duration: 0 }, { type: 'keyUp', value: '\uE00A' }] },
        { type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions: [{ type: 'pause', duration: 0 }, { type: 'pointerMove', origin: ref, x: 0, y: 0 }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }, { type: 'pause', duration: 0 }] },
      ],
    });
    await m.send('WebDriver:ReleaseActions');
    await m.context('chrome');
  };
  const state = () => m.run(`const p = gNimbus.peek; return { open: p.isOpen, url: p.browser && p.browser.currentURI.spec, title: p.title.textContent, host: p.host.textContent, tab: gBrowser.selectedBrowser.currentURI.spec, tabs: gBrowser.tabs.length };`);
  try {
    await m.wait(4500);
    await m.run(`gBrowser.selectedBrowser.fixupAndLoadURIString(arguments[0], { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });`, [`${BASE}/a.html`]);
    await m.wait(2000);

    await altClick();
    await m.wait(2500);
    let s = await state();
    check('Alt+click opens the link in a card', s.open && s.url === `${BASE}/b.html` && s.title === 'Page B' && s.host === '127.0.0.1', JSON.stringify(s));
    check('the page underneath stays put', s.tab === `${BASE}/a.html` && s.tabs === 1, s.tab);
    await m.screenshot('D:/nimbus-fx/shots/peek-open.png');

    await m.run(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));`);
    await m.wait(500);
    s = await state();
    check('Esc closes it', !s.open && !s.url, JSON.stringify(s));

    await altClick();
    await m.wait(2000);
    await m.run(`gNimbus.peek.openInTab();`);
    await m.wait(1500);
    s = await state();
    check('it can become a tab', !s.open && s.tab === `${BASE}/b.html` && s.tabs === 2, JSON.stringify(s));
    await m.run(`gBrowser.removeTab(gBrowser.selectedTab, { animate: false });`);
    await m.wait(800);

    await altClick();
    await m.wait(2000);
    await m.run(`gNimbus.peek.openBeside();`);
    await m.wait(1500);
    const split = await m.run(`const t = gBrowser.selectedTab; return [!!t.splitview, t.splitview ? t.splitview.tabs.map((x) => x.linkedBrowser.currentURI.spec.split('/').pop()).join(' + ') : ''];`);
    check('or sit beside the page in a split view', split[0] && split[1] === 'a.html + b.html', split[1]);
    await m.screenshot('D:/nimbus-fx/shots/peek-beside.png');
    await m.run(`const t = gBrowser.selectedTab; t.splitview.unsplitTabs(); gBrowser.removeTab(t, { animate: false });`);
    await m.wait(800);

    // A link's menu offers it.
    const item = await m.run(`const i = document.getElementById('nimbus-context-peek'); return i && i.parentNode.id === 'contentAreaContextMenu' && i.previousElementSibling && i.previousElementSibling.id;`);
    check("a link's menu has Peek at link", item === 'context-openlinkintab', String(item));

    // Only web pages.
    await m.run(`gNimbus.peek.open('chrome://browser/content/browser.xhtml', Services.scriptSecurityManager.getSystemPrincipal());`);
    await m.wait(500);
    s = await state();
    check('addresses that aren\'t web pages are ignored', !s.open, JSON.stringify(s));

    // Turned off, Alt+click is left to Firefox, which does nothing with it.
    await m.run(`Services.prefs.setBoolPref('nimbus.peek', false);`);
    await altClick();
    await m.wait(2000);
    s = await state();
    check('with peek off, Alt+click opens no card', !s.open, JSON.stringify(s));

    const errs = await m.run(`return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /nimbus|peek/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage + ' @ ' + x.sourceName.split('/').pop() + ':' + x.lineNumber);`);
    check('no errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  } catch (e) {
    check('no exceptions', false, e.stack);
  } finally {
    console.log(results.join('\n'));
    await m.quit();
    server.close();
  }
})();
