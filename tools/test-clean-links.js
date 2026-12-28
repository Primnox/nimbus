// Do links lose their tracking codes, and only those? A small server writes
// down the address of every page asked for, so what it got is what counts.
// Checks links to another site, typed addresses, redirects and private windows;
// that a site's own links and the parts of an address it needs stay as they
// were; copying from the address bar and a page's menu; and that Standard,
// Strict and Custom protection don't undo the choice made in Settings, now or
// after a restart.
//   node tools/test-clean-links.js
// Runs the browser from NIMBUS_EXE (see tools/marionette.js) on a fresh
// profile. NIMBUS_PORT (default 2849) changes Marionette's port.
const http = require('node:http');
const { launch } = require('./marionette');

const PORT = Number(process.env.NIMBUS_PORT) || 2849;
const SITE = Number(process.env.NIMBUS_SITE_PORT) || 0;

const results = [];
const check = (name, ok, info = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`);
};

const CODES = 'fbclid=IwAR1&gclid=Cj0&utm_source=news&utm_medium=mail&utm_campaign=x&msclkid=5';
// Ids, search words with odd spelling, an empty part, and names that only look
// like codes.
const NEEDED = 'id=42&q=a%20b+c&utm=keep&page=&source=menu&ref=home';

const seen = [];
let port = 0;
const server = http.createServer((req, res) => {
  if (req.url !== '/favicon.ico') seen.push(`${req.headers.host.split(':')[0]}${req.url}`);
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/hop') {
    res.writeHead(302, { location: `http://localhost:${port}/after-hop?${NEEDED}&${CODES}` });
    res.end();
    return;
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(`<!doctype html><title>page</title>
    <a id=other href="http://localhost:${port}/other?${NEEDED}&${CODES}">Another site</a>
    <a id=own href="/own?${NEEDED}&${CODES}">This site</a>
    <a id=hop href="/hop">A redirect</a>`);
});

const got = (path) => seen.filter((x) => x.includes(path + '?') || x.endsWith(path));

(async () => {
  await new Promise((r) => server.listen(SITE, '0.0.0.0', r));
  port = server.address().port;
  const here = `http://127.0.0.1:${port}`;
  const profile = require('node:path').join(require('node:os').tmpdir(), 'nimbus-clean-links');
  const prefs = { 'nimbus.adblock': false, 'nimbus.media.systemSessions': false, 'browser.safebrowsing.phishing.enabled': false, 'browser.safebrowsing.malware.enabled': false };
  let m = await launch({ port: PORT, profile, prefs });
  const HELP = `
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const system = Services.scriptSecurityManager.getSystemPrincipal();
    const loaded = async (win, url) => { for (let i = 0; i < 60; i++) { const b = win.gBrowser.selectedBrowser; if (b.currentURI.spec.startsWith(url) && !b.webProgress.isLoadingDocument) return b.currentURI.spec; await wait(100); } return 'not loaded: ' + win.gBrowser.selectedBrowser.currentURI.spec; };
    const go = (win, url) => { win.gBrowser.selectedBrowser.fixupAndLoadURIString(url, { triggeringPrincipal: system }); return loaded(win, url.split('?')[0]); };`;
  const chrome = (body) => m.runAsync(`const done = arguments[arguments.length - 1]; (async () => { ${HELP} ${body} })().then(done, (e) => done('ERR ' + e));`);
  // Presses a link of the page the way a person does, from the page itself.
  const click = async (id, to) => {
    await m.run(`document.getElementById(arguments[0]).click();`, [id], 'content');
    return chrome(`return loaded(window, ${JSON.stringify(to)});`);
  };
  const other = `http://localhost:${port}`;
  try {
    await m.wait(2500);
    await chrome(`return go(window, '${here}/');`);
    await click('other', `${other}/other`);
    check('a link to another site arrives without its codes, and with everything else', got('/other')[0] === `localhost/other?${NEEDED}`, got('/other')[0]);

    await chrome(`return go(window, '${here}/');`);
    await click('own', `${here}/own`);
    check("a site's own links stay as they are", got('/own')[0] === `127.0.0.1/own?${NEEDED}&${CODES}`, got('/own')[0]);

    // This page still has its codes, so it's the one to copy from.
    const copy = (body) => chrome(`${body} await wait(150);
      const t = Cc['@mozilla.org/widget/transferable;1'].createInstance(Ci.nsITransferable); t.init(null); t.addDataFlavor('text/plain');
      Services.clipboard.getData(t, Services.clipboard.kGlobalClipboard); const o = {}; t.getTransferData('text/plain', o); return o.value.QueryInterface(Ci.nsISupportsString).data;`);
    let text = await copy(`gURLBar.focus(); gURLBar.select(); goDoCommand('cmd_copy');`);
    check('copying the address gives it without the codes', text === `${here}/own?${NEEDED}`, text);
    text = await copy(`gURLBar.focus(); gURLBar.setSelectionRange(0, gURLBar.value.length - 3); goDoCommand('cmd_copy');`);
    check('copying part of the address gives that part', text.endsWith('&msclki') && text.includes('fbclid'), text);
    await m.context('content');
    const link = await m.send('WebDriver:FindElement', { using: 'css selector', value: '#other' });
    await m.send('WebDriver:PerformActions', { actions: [{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions: [{ type: 'pointerMove', origin: link.value || link, x: 0, y: 0 }, { type: 'pointerDown', button: 2 }, { type: 'pointerUp', button: 2 }] }] });
    await m.wait(600);
    text = await copy(`const menu = document.getElementById('contentAreaContextMenu');
      window.nimbusSecond = getComputedStyle(document.getElementById('context-stripOnShareLink')).display;
      menu.activateItem(document.getElementById('context-copylink'));`);
    check("Copy link in a page's menu gives the clean link", text === `${other}/other?${NEEDED}`, text);
    check("Firefox's second copy command is put away", (await m.run('return window.nimbusSecond;')) === 'none');

    await chrome(`return go(window, '${here}/');`);
    await click('hop', `${other}/after-hop`);
    check('a redirect to another site loses the codes too', got('/after-hop')[0] === `localhost/after-hop?${NEEDED}`, got('/after-hop')[0]);

    await chrome(`return go(window, '${here}/typed?${NEEDED}&${CODES}');`);
    check('so does an address from elsewhere', got('/typed')[0] === `127.0.0.1/typed?${NEEDED}`, got('/typed')[0]);

    await chrome(`const win = OpenBrowserWindow({ private: true }); await new Promise((r) => win.addEventListener('load', r, { once: true })); await wait(1500);
      const url = await go(win, '${here}/private?${NEEDED}&${CODES}'); win.close(); return url;`);
    check('and one in a private window', got('/private')[0] === `127.0.0.1/private?${NEEDED}`, got('/private')[0]);

    // Copied links go through Firefox's longer list. These are parts of it that
    // sites need, and the other way round.
    const CLEAN = [
      ['https://www.ebay.com/itm/123?var=456&mkcid=1&campid=9', 'https://www.ebay.com/itm/123?var=456'],
      ['https://www.amazon.de/dp/B0?th=1&psc=1&tag=me&pd_rd_w=x&sr=8-1', 'https://www.amazon.de/dp/B0?th=1&psc=1&tag=me'],
      ['https://www.tiktok.com/search?q=cats&t=17&is_from_webapp=1', 'https://www.tiktok.com/search?q=cats&t=17'],
      ['https://www.youtube.com/watch?v=abc&t=42s&list=PL1&si=track&feature=shared', 'https://www.youtube.com/watch?v=abc&t=42s&list=PL1'],
      ['https://www.google.com/search?q=a+b&ved=2ah&sca_esv=1&tbm=isch', 'https://www.google.com/search?q=a+b&tbm=isch'],
      ['https://web.archive.org/web/2020/https://a.example/?utm_source=x', 'https://web.archive.org/web/2020/https://a.example/?utm_source=x'],
      ['https://a.example/?utm_source=x#part', 'https://a.example/#part'],
      ['https://a.example/x?&a=1&&utm_source=x', 'https://a.example/x?a=1'],
      ['mailto:a@b.example?subject=utm_source=x', 'mailto:a@b.example?subject=utm_source=x'],
      ['not an address', 'not an address'],
    ];
    const cleaned = await m.run(`const { NimbusLinks } = ChromeUtils.importESModule('chrome://browser/content/nimbus/NimbusLinks.sys.mjs'); return arguments[0].map((u) => NimbusLinks.clean(u));`, [CLEAN.map((x) => x[0])]);
    const wrong = CLEAN.map(([from, to], i) => (cleaned[i] === to ? null : `${from} -> ${cleaned[i]}`)).filter(Boolean);
    check('copied links from well-known sites keep what those sites need', wrong.length === 0, wrong.join(' | '));

    // The levels of Tracking protection, with the switch on, then off.
    const LEVELS = ['strict', 'standard', 'custom', 'standard', 'strict', 'custom'];
    const levels = (on) => chrome(`const P = Services.prefs; const CAT = 'browser.contentblocking.category'; const out = [];
      P.setBoolPref('nimbus.cleanLinks', ${on}); out.push(P.getStringPref(CAT));
      for (const level of ${JSON.stringify(LEVELS)}) { P.setStringPref(CAT, level); await wait(50);
        out.push([P.getStringPref(CAT) === level, P.getBoolPref('privacy.query_stripping.enabled'), P.getBoolPref('privacy.query_stripping.enabled.pbmode')].join()); }
      // Turned round and back while on a level, which must stay that level.
      for (const level of ['standard', 'strict', 'custom']) { P.setStringPref(CAT, level); P.setBoolPref('nimbus.cleanLinks', ${!on}); P.setBoolPref('nimbus.cleanLinks', ${on}); await wait(50); out.push(P.getStringPref(CAT) === level); }
      P.setStringPref(CAT, 'standard');
      return out;`);
    for (const on of [true, false]) {
      const out = await levels(on);
      const want = [`true,${on},${on}`];
      check(`with the switch ${on ? 'on' : 'off'}, Standard, Strict and Custom leave it alone and stay chosen`, out[0] !== 'custom' && out.slice(1, 1 + LEVELS.length).every((x) => x === want[0]) && out.slice(-3).every((x) => x === true), JSON.stringify(out));
    }

    const intact = async (name, path) => {
      await chrome(`return go(window, '${here}${path}?${CODES}');`);
      check(name, got(path)[0] === `127.0.0.1${path}?${CODES}`, got(path)[0]);
    };
    await intact('with the switch off, links open as they are', '/off');
    text = await copy(`gURLBar.focus(); gURLBar.select(); goDoCommand('cmd_copy');`);
    check('and are copied as they are', text === `${here}/off?${CODES}`, text);

    await m.quit();
    await new Promise((r) => m.proc.once('exit', r));
    m = await launch({ port: PORT, profile, prefs, fresh: false });
    await m.wait(2500);
    const after = await m.run(`return [Services.prefs.getBoolPref('nimbus.cleanLinks'), Services.prefs.getStringPref('browser.contentblocking.category')];`);
    await intact(`and still do after a restart (${after})`, '/restarted');
    const errors = await m.run(`return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && !x.flags && /NimbusLinks/.test(x.sourceName + x.errorMessage)).map((x) => x.errorMessage);`);
    check('no errors from it', errors.length === 0, errors.join(' | '));
  } catch (e) {
    check('no exceptions', false, e.stack);
  } finally {
    console.log(`${results.filter(Boolean).length} of ${results.length} passed`);
    process.exitCode = results.every(Boolean) ? 0 : 1;
    await m.quit();
    server.closeAllConnections();
    server.close();
  }
})();
