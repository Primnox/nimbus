// Site tweaks with real right-clicks on a page served from this machine:
// hiding a part, keeping it hidden after a reload, bringing it back, and a
// style of your own from Settings.
const http = require('node:http');
const { launch } = require('./marionette');

const results = [];
const check = (name, ok, info = '') => {
  const line = `${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`;
  results.push(line);
  console.error('  ' + line);
};
const PORT = 8767;
const BASE = `http://127.0.0.1:${PORT}`;
const PAGE = `<title>Tweak me</title><body style="font:18px sans-serif;margin:30px">
<header id="top" style="height:40px;background:#fd8">A banner</header>
<div class="box promo" style="height:40px;background:#8df;margin:8px 0">First box</div>
<div class="box promo" style="height:40px;background:#f8d;margin:8px 0">Second box (an ad)</div>
<p>Text stays.</p></body>`;
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(PAGE);
});
const ELEMENT = 'element-6066-11e4-a52e-4f735466cecf';

(async () => {
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  const m = await launch({ prefs: { 'nimbus.media.systemSessions': false } });
  // A real right-click, then the menu item, then the menu closes.
  const rightClick = async (selector) => {
    await m.context('content');
    const el = await m.send('WebDriver:FindElement', { using: 'css selector', value: selector });
    const ref = el.value || el;
    await m.send('WebDriver:PerformActions', {
      actions: [{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions: [{ type: 'pointerMove', origin: ref, x: 0, y: 0 }, { type: 'pointerDown', button: 2 }, { type: 'pointerUp', button: 2 }] }],
    });
    await m.send('WebDriver:ReleaseActions');
    await m.context('chrome');
    await m.wait(700);
  };
  const menuItem = (id) => m.run(`const menu = document.getElementById('contentAreaContextMenu'); const item = document.getElementById(arguments[0]); const out = { state: menu.state, shown: item && !item.hidden, label: item && item.getAttribute('label') }; return out;`, [id]);
  const choose = (id) => m.run(`const menu = document.getElementById('contentAreaContextMenu'); const item = document.getElementById(arguments[0]); item.doCommand(); menu.hidePopup();`, [id]);
  const shown = async (selector) => {
    await m.context('content');
    const r = await m.send('WebDriver:ExecuteScript', { script: `const el = document.querySelector(arguments[0]); return el ? getComputedStyle(el).display : 'missing';`, args: [selector] });
    await m.context('chrome');
    return r.value;
  };
  const load = async () => {
    await m.run(`gBrowser.selectedBrowser.fixupAndLoadURIString(arguments[0], { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });`, [`${BASE}/page.html`]);
    await m.wait(1800);
  };
  const IMPORT = `const { NimbusTweaks } = ChromeUtils.importESModule('chrome://browser/content/nimbus/NimbusTweaks.sys.mjs');`;
  try {
    await m.wait(4500);
    await load();

    await rightClick('.box:nth-of-type(2)');
    const item = await menuItem('nimbus-context-hide');
    check('right-clicking offers Hide this on the site', item.state === 'open' && item.shown && item.label === 'Hide this on 127.0.0.1', JSON.stringify(item));
    await m.screenshot('D:/nimbus-fx/shots/tweak-menu.png');
    await choose('nimbus-context-hide');
    await m.wait(800);
    check('it hides right away', (await shown('.box:nth-of-type(2)')) === 'none' && (await shown('.box:nth-of-type(1)')) === 'block');
    const saved = await m.runAsync(`const done = arguments[arguments.length - 1]; (async () => { ${IMPORT} await NimbusTweaks.init(); return NimbusTweaks.get('127.0.0.1').hide; })().then(done);`);
    check('a selector is saved for the site', saved.length === 1 && /nth-of-type\(2\)/.test(saved[0]), JSON.stringify(saved));

    await load();
    check('still hidden after a reload', (await shown('.box:nth-of-type(2)')) === 'none' && (await shown('#top')) === 'block');

    // The banner has an id, so that's its selector.
    await rightClick('#top');
    await choose('nimbus-context-hide');
    await m.wait(800);
    const two = await m.runAsync(`const done = arguments[arguments.length - 1]; (async () => { ${IMPORT} return NimbusTweaks.get('127.0.0.1').hide; })().then(done);`);
    check('an element with an id is saved by its id', two.includes('#top') && (await shown('#top')) === 'none', JSON.stringify(two));
    await m.screenshot('D:/nimbus-fx/shots/tweak-hidden.png');

    // Bring them back.
    await rightClick('p');
    const back = await menuItem('nimbus-context-unhide');
    check('the menu offers to show hidden parts', back.shown === true, JSON.stringify(back));
    await choose('nimbus-context-unhide');
    await m.wait(1000);
    check('showing them again works at once', (await shown('#top')) === 'block' && (await shown('.box:nth-of-type(2)')) === 'block');

    // A style of your own, from Settings.
    await m.run(`gNimbus.openSettings('tweaks');`);
    await m.wait(2500);
    await m.run(`const doc = gBrowser.selectedBrowser.contentDocument; const f = doc.querySelector('.tweak-add'); f.querySelector('input').value = '127.0.0.1'; f.querySelector('textarea').value = 'p { color: rgb(200, 10, 20) }'; f.requestSubmit();`);
    await m.wait(1000);
    const card = await m.run(`const doc = gBrowser.selectedBrowser.contentDocument; return [...doc.querySelectorAll('.tweak .row-label')].map((x) => x.textContent);`);
    check('Settings lists the site', card.includes('127.0.0.1'), card.join(', '));
    await m.screenshot('D:/nimbus-fx/shots/tweak-settings.png');
    await m.run(`gBrowser.removeTab(gBrowser.selectedTab, { animate: false });`);
    await m.wait(600);
    await load();
    await m.context('content');
    const color = (await m.send('WebDriver:ExecuteScript', { script: `return getComputedStyle(document.querySelector('p')).color;`, args: [] })).value;
    await m.context('chrome');
    check('your own style applies to the site', color === 'rgb(200, 10, 20)', color);

    const errs = await m.run(`return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /nimbus|tweak/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage + ' @ ' + x.sourceName.split('/').pop() + ':' + x.lineNumber);`);
    check('no errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  } catch (e) {
    check('no exceptions', false, e.stack);
  } finally {
    console.log(results.join('\n'));
    await m.quit();
    server.close();
  }
})();
