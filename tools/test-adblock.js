// Does ad blocking really stop ads? A small server stands in for a news page
// and for the ad networks it calls, and writes down every request that gets
// out, so a request counts as blocked only when the ad server never saw it.
// Checks requests of every kind, stand-ins for ad scripts, ad boxes there from
// the start and added later, allowing ads on a site, turning blocking off, and
// starting while the lists can't be reached. The filter lists are the real
// ones, so this needs the internet.
//   node tools/test-adblock.js
// Runs the browser from NIMBUS_EXE (see tools/marionette.js) on a fresh
// profile. NIMBUS_PORT (default 2846) changes Marionette's port.
const http = require('node:http');
const net = require('node:net');
const { launch } = require('./marionette');

const PORT = Number(process.env.NIMBUS_PORT) || 2846;
const ADBLOCK = `const { NimbusAdblock } = ChromeUtils.importESModule('chrome://browser/content/nimbus/NimbusAdblock.sys.mjs');`;

const results = [];
const check = (name, ok, info = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`);
};

// Scripts pages load ads and trackers with. The lists swap the ones marked
// true for a harmless stand-in, so pages that call them keep working.
const AD_SCRIPTS = [
  ['http://securepubads.g.doubleclick.net/tag/js/gpt.js', true],
  ['http://www.googletagservices.com/tag/js/gpt.js', true],
  ['http://www.google-analytics.com/analytics.js', true],
  ['http://www.googletagmanager.com/gtm.js?id=GTM-TEST', true],
  ['http://c.amazon-adsystem.com/aax2/apstag.js', true],
  ['http://sb.scorecardresearch.com/beacon.js', true],
  ['http://widgets.outbrain.com/outbrain.js', true],
  ['http://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js', false],
  ['http://cdn.taboola.com/libtrc/test/loader.js', false],
  ['http://static.criteo.net/js/ld/publishertag.js', false],
];

const PAGE = `<!doctype html><meta charset=utf-8><title>News</title>
<h1>News</h1><p id=story class=story>A story.</p>
<div id=from-start data-ad-cls=top style="height:90px">AD from the start</div>
<div id=stubborn class=ad_banner style="height:90px;display:block!important">AD that insists</div>
<script>
  window.loaded = {};
  window.early = getComputedStyle(document.getElementById('from-start')).display;
</script>
<script src="/app.js"></script>
${AD_SCRIPTS.map(([u]) => `<script async src="${u}" onload="loaded['${u}']='load'" onerror="loaded['${u}']='error'"></script>`).join('\n')}
<img src="http://tpc.googlesyndication.com/simgad/1234567" alt="">
<iframe src="http://googleads.g.doubleclick.net/pagead/ads?client=test"></iframe>
<script>
  fetch('http://ib.adnxs.com/ut/v3/prebid', { method: 'POST', mode: 'no-cors' }).catch(() => {});
  new Worker('/worker.js');
  // More of the page arrives after it has loaded, the way feeds do it.
  addEventListener('load', () => setTimeout(() => {
    const d = document.createElement('div');
    d.id = 'later'; d.className = 'sponsored-ad'; d.style.height = '90px'; d.textContent = 'AD added later';
    document.body.append(d);
    const s = document.createElement('p');
    s.id = 'later-story'; s.className = 'story-later'; s.textContent = 'More of the story.';
    document.body.append(s);
  }, 1200));
</script>`;

const hits = [];
let listsReachable = false;

const server = http.createServer((req, res) => {
  hits.push(req.url);
  const u = new URL(req.url, 'http://news.test');
  const send = (type, body) => {
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', 'access-control-allow-origin': '*' });
    res.end(body);
  };
  if (/\.test$/.test(u.hostname)) {
    if (u.pathname === '/app.js') return send('text/javascript', 'window.appLoaded = true;');
    if (u.pathname === '/worker.js') return send('text/javascript', `fetch('http://ads.pubmatic.com/AdServer/js/worker-ad').catch(() => {});`);
    return send('text/html; charset=utf-8', PAGE);
  }
  if (/\.js$/.test(u.pathname)) return send('text/javascript', 'window.realAds = (window.realAds || 0) + 1;');
  return send('text/html', 'an ad');
});

// The lists come from the real internet, through this machine's proxy if it has one.
const LIST_HOSTS = /^(easylist\.to|ublockorigin\.github\.io|pgl\.yoyo\.org|raw\.githubusercontent\.com):443$/;
server.on('connect', (req, sock, head) => {
  sock.on('error', () => {});
  if (!listsReachable || !LIST_HOSTS.test(req.url)) {
    sock.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
    return;
  }
  const via = process.env.HTTPS_PROXY && new URL(process.env.HTTPS_PROXY);
  const [host, port] = req.url.split(':');
  const up = net.connect(via ? Number(via.port) : Number(port), via ? via.hostname : host, () => {
    if (via) {
      up.write(`CONNECT ${req.url} HTTP/1.1\r\nHost: ${req.url}\r\n\r\n`);
    } else {
      sock.write('HTTP/1.1 200 OK\r\n\r\n');
    }
    up.write(head);
    up.pipe(sock).pipe(up);
  });
  up.on('error', () => sock.destroy());
});

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const proxy = server.address().port;
  const m = await launch({
    port: PORT,
    prefs: {
      'nimbus.media.systemSessions': false,
      'network.proxy.type': 1,
      'network.proxy.http': '127.0.0.1',
      'network.proxy.http_port': proxy,
      'network.proxy.ssl': '127.0.0.1',
      'network.proxy.ssl_port': proxy,
      // Everything stays plain http, so the server above can answer for any host.
      'dom.security.https_first': false,
      'network.stricttransportsecurity.preloadlist': false,
    },
  });
  const until = async (fn, ms) => {
    for (const end = Date.now() + ms; Date.now() < end; await m.wait(250)) {
      if (await fn()) return true;
    }
    return false;
  };
  const ready = () => m.run(`${ADBLOCK} return !!NimbusAdblock.engine && NimbusAdblock.observing;`);
  const open = async (url, settle = 4000) => {
    hits.length = 0;
    await m.context('content');
    await m.send('WebDriver:Navigate', { url });
    await m.wait(settle);
  };
  const reached = (part) => hits.some((h) => h.includes(part));
  const shown = (id) => m.run(`const e = document.getElementById(arguments[0]); return e ? getComputedStyle(e).display : 'missing';`, [id], 'content');
  try {
    // ---- starting without the internet ----
    await m.wait(6000);
    check('no engine while the lists are out of reach', !(await ready()));
    listsReachable = true;
    // Being back online is announced; the blocker shouldn't need a restart.
    await m.run(`Services.obs.notifyObservers(null, 'network:link-status-changed', 'up');`);
    const recovered = await until(ready, 20000);
    check('blocking starts by itself once they can be reached', recovered);
    if (!recovered) {
      await m.run(`${ADBLOCK} NimbusAdblock.update();`);
      if (!(await until(ready, 20000))) throw new Error('the engine never got ready');
    }

    // ---- requests ----
    const before = await m.run(`${ADBLOCK} return NimbusAdblock.count;`);
    await open('http://news.test/');
    const page = await m.run(`const w = window.wrappedJSObject; return { app: !!w.appLoaded, real: w.realAds || 0, loaded: JSON.parse(JSON.stringify(w.loaded)), googletag: typeof w.googletag?.pubads, early: w.early };`, [], 'content');
    for (const [url, standIn] of AD_SCRIPTS) {
      const host = new URL(url).host;
      check(`${host}${new URL(url).pathname} never leaves the computer`, !reached(host + new URL(url).pathname));
      if (standIn) check(`  and the page gets a stand-in`, page.loaded[url] === 'load' && page.real === 0, `${page.loaded[url]}, ${page.real} real ad scripts ran`);
    }
    check('pages can still call the ad tag they expect', page.googletag === 'function', page.googletag);
    check('ad picture blocked', !reached('tpc.googlesyndication.com'));
    check('ad frame blocked', !reached('googleads.g.doubleclick.net'));
    check('ad request from a script blocked', !reached('ib.adnxs.com'));
    check('ad request from a worker blocked', !reached('ads.pubmatic.com'));
    check("the page's own script loads", page.app && reached('news.test/app.js'));
    const after = await m.run(`${ADBLOCK} return NimbusAdblock.count;`);
    check('everything stopped is counted', after - before >= AD_SCRIPTS.length + 3, `${after - before} counted`);

    // ---- ad boxes ----
    check('ad box hidden', (await shown('from-start')) === 'none', await shown('from-start'));
    check('ad box hidden before the page shows it', page.early === 'none', page.early);
    check('ad box that insists on showing hidden', (await shown('stubborn')) === 'none', await shown('stubborn'));
    check('ad box added later hidden', (await shown('later')) === 'none', await shown('later'));
    check("the page's own text stays", (await shown('story')) === 'block' && (await shown('later-story')) === 'block');

    // ---- allowing ads on a site ----
    await m.run(`${ADBLOCK} NimbusAdblock.setAllowed('news.test', true);`);
    await open('http://news.test/');
    check('allowed site gets its ads', reached('securepubads.g.doubleclick.net') && (await shown('from-start')) === 'block');
    // Settings changes the list by its pref.
    await m.run(`Services.prefs.setStringPref('nimbus.adblock.allow', '');`);
    await m.wait(300);
    const shared = await m.run(`return Services.ppmm.sharedData.get('nimbus:adblock').allow.length;`);
    check('pages hear when Settings takes the site off the list', shared === 0, `${shared} still allowed`);
    await open('http://news.test/');
    check('and its ads are blocked again', !reached('securepubads.g.doubleclick.net') && (await shown('from-start')) === 'none');

    // ---- off and on ----
    await m.run(`Services.prefs.setBoolPref('nimbus.adblock', false);`);
    await m.wait(500);
    check('turning blocking off frees its memory', await m.run(`${ADBLOCK} return !NimbusAdblock.engine && !NimbusAdblock.observing;`));
    await m.run(`Services.prefs.setBoolPref('nimbus.adblock', true);`);
    check('turning it on again starts it', await until(ready, 10000));
    await open('http://news.test/');
    check('and it blocks', !reached('securepubads.g.doubleclick.net'));

    // ---- the lists ----
    // EasyList restyles a box on this site. Written the wrong way, that one
    // rule would make the browser drop the site's other rules too.
    const rules = await m.run(`${ADBLOCK} const { styles } = NimbusAdblock.start({ url: 'https://www.benzinga.com/' }, null);
      const sheet = new CSSStyleSheet(); sheet.replaceSync(styles);
      return [styles.split('{').length - 1, sheet.cssRules.length, [...sheet.cssRules].some((r) => r.style.marginTop === '0px')];`);
    check('a site with restyled boxes keeps all its rules', rules[0] === rules[1] && rules[2], JSON.stringify(rules));
    await m.run(`gNimbus.openSettings('privacy');`);
    await m.wait(2000);
    const row = () => m.run(`const r = gBrowser.selectedBrowser.contentDocument.querySelector('[data-setting="privacy.ads.lists"]'); return r ? [r.querySelector('.row-hint').textContent, r.querySelector('button').disabled] : null;`);
    check('Settings says how fresh the lists are', /^Updated (just now|\d+ minutes? ago)\./.test((await row())?.[0]), JSON.stringify(await row()));
    await m.run(`${ADBLOCK} NimbusAdblock.listsAt = 1; gBrowser.selectedBrowser.contentDocument.querySelector('[data-setting="privacy.ads.lists"] button').click();`);
    const busy = await row();
    check('Update now gets new ones', /Getting/.test(busy[0]) && busy[1] && (await until(async () => /^Updated just now/.test((await row())[0]), 20000)), JSON.stringify([busy, await row()]));
    const known = await m.run(`${ADBLOCK} return NimbusAdblock.listsAt || 0;`);
    check('knows when its lists were last updated', Date.now() - known < 600000, String(known));

    const errs = await m.run(`return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /nimbus/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage + ' @ ' + x.sourceName.split('/').pop() + ':' + x.lineNumber);`);
    check('no errors', errs.length === 0, errs.slice(0, 3).join(' | '));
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
