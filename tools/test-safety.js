// Scam and virus sites get the red warning page before anything is asked of
// them. A small server stands in for the sites and writes down every request
// that gets out. The lists are the real ones, so this needs the internet; no
// site on them is ever contacted.
//   node tools/test-safety.js
// Runs the browser from NIMBUS_EXE (see tools/marionette.js) on a fresh
// profile. NIMBUS_PORT (default 2852) changes Marionette's port.
const http = require('node:http');
const net = require('node:net');
const { launch } = require('./marionette');

const PORT = Number(process.env.NIMBUS_PORT) || 2852;
const SAFETY = `const { NimbusSafety, parse, listed } = ChromeUtils.importESModule('chrome://browser/content/nimbus/NimbusSafety.sys.mjs');`;
const results = [];
const check = (name, ok, info = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`);
};

const hits = [];
let listsReachable = false;
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x.test');
  hits.push(u.hostname);
  if (u.pathname === '/go') {
    res.writeHead(302, { location: `http://${u.searchParams.get('to')}/` });
    res.end();
    return;
  }
  res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' });
  res.end(`<!doctype html><title>${u.hostname}</title><p id=page>${u.hostname}</p>${u.searchParams.get('frame') ? `<iframe src="http://${u.searchParams.get('frame')}/"></iframe>` : ''}`);
});
// Only the lists come from the real internet, through this machine's proxy if it has one.
server.on('connect', (req, sock, head) => {
  sock.on('error', () => {});
  if (!listsReachable || !/^(malware-filter\.gitlab\.io|curbengh\.github\.io):443$/.test(req.url)) {
    sock.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
    return;
  }
  const via = process.env.HTTPS_PROXY && new URL(process.env.HTTPS_PROXY);
  const [host, port] = req.url.split(':');
  const up = net.connect(via ? Number(via.port) : Number(port), via ? via.hostname : host, () => {
    if (via) up.write(`CONNECT ${req.url} HTTP/1.1\r\nHost: ${req.url}\r\n\r\n`);
    else sock.write('HTTP/1.1 200 OK\r\n\r\n');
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
      'nimbus.adblock': false,
      // Remote control turns Safe Browsing off unless told not to.
      'remote.prefs.recommended': false,
      'network.proxy.type': 1,
      'network.proxy.http': '127.0.0.1',
      'network.proxy.http_port': proxy,
      'network.proxy.ssl': '127.0.0.1',
      'network.proxy.ssl_port': proxy,
      'dom.security.https_first': false,
      'network.stricttransportsecurity.preloadlist': false,
    },
  });
  const until = async (fn, ms) => {
    for (const end = Date.now() + ms; Date.now() < end; await m.wait(200)) if (await fn()) return true;
    return false;
  };
  // Opens an address in the tab and says what it shows.
  const open = async (url) => {
    hits.length = 0;
    await m.run(`gBrowser.selectedBrowser.fixupAndLoadURIString(arguments[0], { triggeringPrincipal: Services.scriptSecurityManager.createNullPrincipal({}) });`, [url]);
    await m.wait(1800);
    return m.run(`const b = gBrowser.selectedBrowser; return { doc: b.browsingContext.currentWindowGlobal.documentURI.spec, title: b.contentTitle };`);
  };
  const warned = (r, kind) => r.doc.startsWith(`about:blocked?e=${kind}`);
  const count = () => m.run(`${SAFETY} return Object.values(NimbusSafety.sites).reduce((n, s) => n + s.size, 0);`);
  try {
    await m.wait(4000);
    check('no lists while they are out of reach, and nothing breaks', (await count()) === 0 && (await open('http://shop.test/')).title === 'shop.test');
    listsReachable = true;
    await m.run(`Services.obs.notifyObservers(null, 'network:link-status-changed', 'up');`);
    const got = await until(async () => (await count()) > 5000, 30000);
    check('the lists arrive by themselves once online', got, `${await count()} sites`);
    // One from each real list, a plain name whose site is itself.
    const [phish, virus] = await m.run(`${SAFETY} const one = (s) => [...s].find((h) => /^[a-z0-9-]+\\.(com|net|org|xyz|top)$/.test(h)); return [one(NimbusSafety.sites.phishing), one(NimbusSafety.sites.malware)];`);

    let r = await open(`http://${phish}/login`);
    check('a real scam site from the list gets the warning', warned(r, 'deceptiveBlocked'), r.doc.slice(0, 40));
    check('and was never contacted', !hits.includes(phish), hits.join(' ') || 'no requests');
    r = await open(`http://sub.${phish}/`);
    check('so does a site under it', warned(r, 'deceptiveBlocked'));
    r = await open(`http://${virus}/file.exe`);
    check('a virus site gets the warning about harm', warned(r, 'malwareBlocked'), r.doc.slice(0, 40));
    r = await open(`http://shop.test/go?to=${phish}`);
    check('a redirect to a scam site is caught', warned(r, 'deceptiveBlocked') && !hits.includes(phish), hits.join(' '));
    r = await open(`http://shop.test/?frame=${phish}`);
    check('a scam site in a frame is caught, the page around it opens', r.title === 'shop.test' && !hits.includes(phish), hits.join(' '));
    r = await open('http://shop.test/');
    check('other sites open as always', r.title === 'shop.test');

    // Ignoring the warning, the way its link does it.
    await open(`http://${phish}/`);
    const click = async (css) => {
      await m.context('content');
      const found = await m.send('WebDriver:FindElement', { using: 'css selector', value: css });
      await m.send('WebDriver:ElementClick', { id: Object.values(found.value)[0] });
    };
    await click('#seeDetailsButton');
    const words = await m.run(`return document.body.innerText;`, [], 'content').catch((e) => String(e));
    check('the page speaks for Nimbus and offers a way past', /Nimbus blocked this page/.test(words) && /reported as a deceptive site/.test(words) && /ignore the risk/.test(words) && !/Firefox|Mozilla/.test(words), words.replace(/\s+/g, ' ').slice(0, 460));
    const report = await m.run(`return document.getElementById('report_detection').href;`, [], 'content');
    check('a mistake is reported to the people behind the list, not to Google', /^https:\/\/gitlab\.com\/malware-filter\//.test(report), report);
    await click('#ignore_warning_link').catch((e) => console.log('     ', e.message));
    await m.wait(2000);
    check('"ignore the risk" opens it', hits.includes(phish));
    r = await open(`http://${phish}/again`);
    check('and it stays open for this session', !warned(r, 'deceptiveBlocked') && hits.includes(phish));

    // The rules on their own.
    const rules = await m.run(`${SAFETY} const s = new Set(['pages.dev', 'bad.pages.dev', 'evil.com', '1.2.3.4']);
      return [listed('mine.pages.dev', s), listed('bad.pages.dev', s), listed('a.b.evil.com', s), listed('notevil.com', s), listed('1.2.3.4', s), listed('localhost', s),
        [...parse('# note\\nGood-Bad.com\\n<html>\\n\\nno spaces.com\\n1.2.3.4\\r\\ncom\\n')].join()];`);
    check('a shared host in a list never blocks everyone on it', rules[0] === null && rules[1] === 'bad.pages.dev', JSON.stringify(rules));
    check('names are matched whole', rules[2] === 'evil.com' && rules[3] === null && rules[4] === '1.2.3.4' && rules[5] === null);
    check('lines that are not a site are dropped', rules[6] === 'good-bad.com,1.2.3.4', rules[6]);

    const saved = await m.runAsync(`const done = arguments[arguments.length - 1]; ${SAFETY} IOUtils.readJSON(NimbusSafety.path()).then((j) => done([j.at === NimbusSafety.listsAt, j.phishing.length > 1000]), (e) => done(String(e)));`);
    check('the lists are kept for the next start', saved[0] === true && saved[1] === true, JSON.stringify(saved));
    await m.run(`gBrowser.selectedTab = gBrowser.addTrustedTab('chrome://browser/content/nimbus/settings.html#privacy');`);
    await m.wait(2500);
    const row = `const sw = [...gBrowser.selectedBrowser.contentDocument.querySelectorAll('.switch')].find((s) => /scam and virus/.test(s.getAttribute('aria-label')));`;
    const off = await m.run(`${row} if (!sw) return null; sw.click(); ${SAFETY} return [sw.getAttribute('aria-checked'), NimbusSafety.observing, Object.keys(NimbusSafety.sites).length];`);
    check('the switch in Settings turns it off and frees the lists', JSON.stringify(off) === '["false",false,0]', JSON.stringify(off));
    r = await open(`http://sub.${virus}/`);
    check('off means off', !warned(r, 'malwareBlocked') && hits.length > 0);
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
