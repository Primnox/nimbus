// Tabs of one site share memory: with Nimbus's default they run in one
// process; Settings, Tabs, "Memory by site and tab" lists the site once with
// its tabs, process and memory, and what each tab uses; its Sleep button puts
// the background tabs to sleep, with what was typed in them kept, and keeps the
// one in view; pointing at a tab shows its memory; and the "Tabs of the same site share
// memory" switch turns sharing off (new tabs get processes of their own) and
// on again. The site is a small page this script serves on 127.0.0.1.
//
// Runs the browser from NIMBUS_EXE (see tools/marionette.js) on a fresh
// profile. NIMBUS_PORT (default 2842) and NIMBUS_SITE_PORT (default 8765)
// change the ports.
const http = require('node:http');
const { launch } = require('./marionette');

const results = [];
const check = (name, ok, info = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`);
const PORT = Number(process.env.NIMBUS_PORT) || 2842;
const SITE_PORT = Number(process.env.NIMBUS_SITE_PORT) || 8765;
const SITE = `http://127.0.0.1:${SITE_PORT}`;
const SETTINGS = 'chrome://browser/content/nimbus/settings.html';
const SITES = 'chrome://browser/content/nimbus/NimbusSites.sys.mjs';

// Runs an async function body in the browser window and returns its result.
const call = (m, body) => m.runAsync(`const done = arguments[arguments.length - 1]; (async () => { ${body} })().then(done, (e) => done('ERR ' + e + ' ' + (e && e.stack)));`);

// Opens tabs of the site, as bookmarks open them, and waits for each to load.
const openTabs = (paths) => `
  const p = Services.scriptSecurityManager.getSystemPrincipal();
  const tabs = ${JSON.stringify(paths)}.map((path) => gBrowser.addTab(${JSON.stringify(SITE)} + path, { triggeringPrincipal: p }));
  for (const t of tabs) {
    gBrowser.selectedTab = t;
    for (let i = 0; i < 80 && (t.hasAttribute('busy') || t.linkedBrowser.currentURI.spec === 'about:blank'); i++) {
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  const pidOf = (t) => t.linkedBrowser.browsingContext?.currentWindowGlobal?.osPid || 0;`;

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><meta charset=utf-8><title>Page ${req.url}</title><p>${'Some words. '.repeat(300)}</p>
<script>window.junk = Array.from({ length: 50000 }, (_, i) => ({ i, s: 'item ' + i }));${req.url === '/c' ? ' window.big = new Uint8Array(60e6).fill(1);' : ''}</script><input id=field>`);
});

(async () => {
  await new Promise((r) => server.listen(SITE_PORT, '127.0.0.1', r));
  const m = await launch({ port: PORT, prefs: { 'nimbus.media.systemSessions': false } });
  try {
    await m.wait(3000);
    const pref = await m.run(`return Services.prefs.getIntPref('dom.ipc.processCount.webIsolated');`);
    check('tabs of one site share one process by default', pref === 1, `dom.ipc.processCount.webIsolated = ${pref}`);

    const pids = await call(m, `${openTabs(['/a', '/b', '/c'])}
      window.nimbusSiteTabs = tabs;
      gBrowser.selectedTab = tabs[0];
      return tabs.map(pidOf);`);
    check('three tabs of the site run in one process', Array.isArray(pids) && pids.every((pid) => pid && pid === pids[0]), JSON.stringify(pids));

    const snap = await call(m, `const { NimbusSites } = ChromeUtils.importESModule(${JSON.stringify(SITES)});
      return (await NimbusSites.snapshot()).find((s) => s.site === '127.0.0.1') || null;`);
    check('Memory by site counts the site once: 3 tabs, 1 process, its memory', snap && snap.tabs === 3 && snap.processes === 1 && snap.memory > 0 && snap.sleepable === 2, JSON.stringify(snap));

    const mb = (n) => Math.round(n / 1048576);
    const each = snap ? snap.list.map((t) => mb(t.memory)) : [];
    check('each tab has its own figure, and the page holding 60 MB more shows it', snap && snap.list[0].title === 'Page /c' && each[0] - each[1] >= 50 && each[0] - each[1] <= 75 && each[2] > 0, `${each.join(', ')} MB`);
    const real = await call(m, `const info = await ChromeUtils.requestProcInfo();
      return info.children.find((c) => c.pid === window.nimbusSiteTabs[0].linkedBrowser.browsingContext.currentWindowGlobal.osPid).memory;`);
    check("the tabs add up to their process's memory", snap && Math.abs(each.reduce((a, b) => a + b, 0) - mb(real)) <= Math.max(6, mb(real) * 0.1), `${each.join(' + ')} MB, process ${mb(real)} MB`);

    const hover = await call(m, `window.nimbusSiteTabs[2].dispatchEvent(new window.CustomEvent('TabHoverStart', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 1800));
      const line = document.querySelector('#tab-preview-panel .tab-preview-memory');
      gBrowser.tabContainer.previewPanel.deactivate(null, { force: true });
      return line && !line.hidden && line.textContent;`);
    check('pointing at a tab shows its memory', /^\d+ MB of memory$/.test(hover) && Math.abs(parseInt(hover, 10) - each[0]) <= 15, String(hover));

    // Typed the moment before Sleep: it has to be saved on the way.
    const slept = await call(m, `
      window.nimbusSiteTabs[1].linkedBrowser.messageManager.loadFrameScript('data:,' + encodeURIComponent("const f = content.document.getElementById('field'); f.value = 'just typed'; f.dispatchEvent(new content.Event('input', { bubbles: true })); sendAsyncMessage('typed');"), false);
      await new Promise((r) => window.nimbusSiteTabs[1].linkedBrowser.messageManager.addMessageListener('typed', r));const { NimbusSites } = ChromeUtils.importESModule(${JSON.stringify(SITES)});
      const n = await NimbusSites.sleep('127.0.0.1');
      window.nimbusKept = JSON.stringify(JSON.parse(SessionStore.getTabState(window.nimbusSiteTabs[1])).formdata || null);
      await new Promise((r) => setTimeout(r, 1000));
      const after = (await NimbusSites.snapshot()).find((s) => s.site === '127.0.0.1');
      return { n, asleep: window.nimbusSiteTabs.map((t) => !t.linkedPanel), after };`);
    check('Sleep puts the two background tabs to sleep and keeps the one in view', slept && slept.n === 2 && JSON.stringify(slept.asleep) === '[false,true,true]' && slept.after && slept.after.asleep === 2, JSON.stringify(slept));

    const kept = await m.run(`return window.nimbusKept;`);
    check('what was typed just before is kept', /just typed/.test(kept), kept);

    const ui = await call(m, `
      const tab = gBrowser.addTrustedTab(${JSON.stringify(SETTINGS + '#tabs')});
      gBrowser.selectedTab = tab;
      let doc = null;
      for (let i = 0; i < 80; i++) {
        doc = tab.linkedBrowser.contentDocument;
        if (doc && doc.body && doc.body.dataset.built && doc.querySelector('.memory-sites [data-site="127.0.0.1"]')) {
          break;
        }
        await new Promise((r) => setTimeout(r, 250));
      }
      const sw = doc.querySelector('[data-setting="perf.sharePerSite"] .switch');
      const row = doc.querySelector('.memory-sites [data-site="127.0.0.1"]');
      const out = {
        old: !!doc.querySelector('[data-setting="perf.processes"]'),
        on: sw && sw.getAttribute('aria-checked'),
        row: row && row.textContent,
        sleepDisabled: row && row.querySelector('button').disabled,
        tabs: [...doc.querySelectorAll('.memory-sites .one-tab')].map((r) => r.querySelector('.row-label').textContent + ': ' + r.querySelector('.site-mem').textContent),
        total: doc.querySelector('.memory-total').textContent + '. ' + doc.querySelector('.memory-total + .row-hint').textContent,
      };
      sw.click();
      out.offPref = Services.prefs.getIntPref('dom.ipc.processCount.webIsolated');
      out.offShown = sw.getAttribute('aria-checked');
      return out;`);
    check('the old "Pages that can run at once" row is gone', ui && ui.old === false, JSON.stringify(ui));
    check('the switch shows sharing on', ui && ui.on === 'true', JSON.stringify(ui));
    // Settings is the tab in view now, so the site's last awake tab can sleep too.
    check('Memory by site lists the site with its tabs and the two asleep', ui && /127\.0\.0\.1/.test(ui.row) && /3 tabs/.test(ui.row) && /1 process/.test(ui.row) && /2 asleep/.test(ui.row) && /Sleep 1/.test(ui.row) && ui.sleepDisabled === false, JSON.stringify(ui));
    check('and a line for each tab', ui && ui.tabs.length === 3 && ui.tabs.filter((t) => /: Asleep$/.test(t)).length === 2 && ui.tabs.some((t) => /^Page \/a: \d+ MB$/.test(t)), JSON.stringify(ui && ui.tabs));
    check('and what Nimbus uses in all', ui && /^Nimbus is using [\d.]+ [MG]B\. [\d.]+ [MG]B for your tabs, [\d.]+ [MG]B for the browser itself\.$/.test(ui.total), ui && ui.total);
    check('turning the switch off lets each site use up to 4 processes', ui && ui.offPref === 4 && ui.offShown === 'false', JSON.stringify(ui));

    const spread = await call(m, `${openTabs(['/d', '/e'])}
      return { first: pidOf(window.nimbusSiteTabs[0]), d: pidOf(tabs[0]), e: pidOf(tabs[1]) };`);
    check('with sharing off, new tabs of the site get processes of their own', spread && spread.d && spread.e && new Set([spread.first, spread.d, spread.e]).size === 3, JSON.stringify(spread));

    const back = await call(m, `
      const tab = gBrowser.tabs.find((t) => t.linkedBrowser.currentURI.spec.startsWith(${JSON.stringify(SETTINGS)}));
      gBrowser.selectedTab = tab;
      const sw = tab.linkedBrowser.contentDocument.querySelector('[data-setting="perf.sharePerSite"] .switch');
      sw.click();
      return { pref: Services.prefs.getIntPref('dom.ipc.processCount.webIsolated'), shown: sw.getAttribute('aria-checked') };`);
    check('turning it on again shares one process per site', back && back.pref === 1 && back.shown === 'true', JSON.stringify(back));
  } catch (e) {
    check('no exceptions', false, e.message);
  } finally {
    console.log(results.join('\n'));
    await m.quit();
    server.close();
  }
})();
