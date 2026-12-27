// Two ways Nimbus holds back. With a memory limit it frees what it can, then
// puts the longest-unused tabs to sleep until it's under, and leaves alone the
// ones that must stay awake and the ones you were just using. On battery its
// own motion stops and unused tabs sleep sooner, without touching your motion
// setting; plugged in, or without a battery, nothing changes.
// The pages are ones this script serves on 127.0.0.1, 60 MB each.
//   node tools/test-saving.js
// Runs the browser from NIMBUS_EXE (see tools/marionette.js) on a fresh
// profile. NIMBUS_PORT changes Marionette's port.
const http = require('node:http');
const { launch } = require('./marionette');

const results = [];
const check = (name, ok, info = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`);
};

// The longest unused first.
const OLD = ['Old1', 'Old2', 'Old3', 'Old4', 'Old5', 'Old6'];
const NAMES = [...OLD, 'Pinned', 'Form', 'Mail', 'Recent', 'Current'];
const server = http.createServer((req, res) => {
  const name = req.url.slice(1);
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><meta charset=utf-8><title>${name}</title><script>
    window.junk = new Uint8Array(60 * 1048576).fill(7);
    ${name === 'Form' ? "addEventListener('beforeunload', (e) => e.preventDefault());" : ''}</script>`);
});

const LIMIT = 'nimbus.memory.limitMB';
const CLEANUP = `const { NimbusTabCleanup } = ChromeUtils.importESModule('chrome://browser/content/nimbus/NimbusTabCleanup.sys.mjs');`;
const MOVING = `return [!document.documentElement.hasAttribute('nimbus-still'), !!gNimbus.ambient.raf, !document.querySelector('#nimbus-atmo').classList.contains('still')].join();`;

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  // Each page is a site of its own, so it gets a process of its own.
  const host = (name) => `${name.toLowerCase()}.test`;
  const at = (name) => `http://${host(name)}:${server.address().port}/${name}`;
  const m = await launch({
    prefs: {
      'nimbus.media.systemSessions': false,
      'nimbus.tabs.sleepMinutes': 0,
      'network.proxy.type': 0,
      'network.dns.localDomains': [...NAMES, 'Private'].map(host).join(','),
      'dom.security.https_first': false,
      'dom.require_user_interaction_for_beforeunload': false,
    },
  });
  const call = (body, args = []) => m.runAsync(`const done = arguments[arguments.length - 1]; const args = [...arguments]; (async () => { ${body} })().then(done, (e) => done('ERR ' + e + ' ' + e?.stack));`, args);
  const awake = () => m.run(`return window.T.filter((t) => t.linkedPanel).map((t) => t.label);`);
  const total = () => call(`const i = await ChromeUtils.requestProcInfo(); return Math.round((i.memory + i.children.reduce((n, c) => n + c.memory, 0)) / 1048576);`);
  // The minute's check, a number of minutes from now. Says how many tabs went to
  // sleep and how often it looked at the memory.
  const keepUnder = (minutes = 0) =>
    call(`${CLEANUP} let looks = 0; const all = async () => { looks++; const i = await ChromeUtils.requestProcInfo(); return i.memory + i.children.reduce((n, c) => n + c.memory, 0); };
      return [await NimbusTabCleanup.keepUnder(Date.now() + args[0] * 60000, all), looks];`, [minutes]);
  const setLimit = (mb) => m.run(`Services.prefs.setIntPref('${LIMIT}', arguments[0]);`, [mb]);
  const rows = `const doc = gBrowser.selectedBrowser.contentDocument; const row = (id) => doc.querySelector('[data-setting="' + id + '"]');`;
  try {
    await m.wait(4000);

    // ---- battery ----
    check('no battery here: it moves as before', (await m.run(`return gNimbus.saving() === false && gNimbus.battery.charging;`)) && (await m.run(MOVING)) === 'true,true,true', await m.run(MOVING));
    await m.run(`gNimbus.followBattery(false); window.power = new EventTarget(); power.charging = false; gNimbus.askBattery = async () => power; gNimbus.followBattery();
      window.plug = (on) => { power.charging = on; power.dispatchEvent(new Event('chargingchange')); };`);
    await m.wait(500);
    check('on battery Nimbus holds still', (await m.run(MOVING)) === 'false,false,false', await m.run(MOVING));
    check('and so does the new tab', await m.run(`return gBrowser.selectedBrowser.contentDocument.documentElement.hasAttribute('data-still');`));
    check('and an open Nimbus page, which moves again when plugged in', (await call(`const page = gBrowser.addTrustedTab(gNimbus.DOWNLOADS_URL); gBrowser.selectedTab = page;
      await new Promise((r) => setTimeout(r, 1500));
      const still = () => page.linkedBrowser.contentDocument.documentElement.hasAttribute('data-still');
      const seen = [still()]; plug(true); seen.push(still()); plug(false); seen.push(still());
      gBrowser.removeTab(page); await new Promise((r) => setTimeout(r, 500)); return seen.join();`)) === 'true,false,true');
    check('your own motion setting is as you left it', await m.run(`return Services.prefs.getBoolPref('nimbus.motion') && !Services.prefs.prefHasUserValue('nimbus.motion');`));
    await m.run(`plug(true);`);
    await m.wait(300);
    check('plugged in, it moves again', (await m.run(MOVING)) === 'true,true,true' && !(await m.run(`return gBrowser.selectedBrowser.contentDocument.documentElement.hasAttribute('data-still');`)));
    await m.run(`plug(false); Services.prefs.setBoolPref('nimbus.battery.saver', false);`);
    await m.wait(300);
    check('with the setting off it moves on battery too', (await m.run(MOVING)) === 'true,true,true');
    await m.run(`Services.prefs.clearUserPref('nimbus.battery.saver');`);
    await m.wait(300);
    check('it is on by default', (await m.run(MOVING)) === 'false,false,false');

    // ---- the pages ----
    const opened = await call(`const P = Services.scriptSecurityManager.getSystemPrincipal();
      window.T = args[0].map((u) => gBrowser.addTab(u, { triggeringPrincipal: P }));
      const win = OpenBrowserWindow({ private: true });
      await new Promise((r) => win.addEventListener('load', r, { once: true }));
      for (let i = 0; i < 50 && !win.gBrowser?.selectedBrowser; i++) await new Promise((r) => setTimeout(r, 100));
      window.secret = win.gBrowser.addTab(args[1], { triggeringPrincipal: P });
      const loading = () => [...T, secret].some((t) => t.hasAttribute('busy') || t.linkedBrowser.currentURI.spec === 'about:blank');
      for (let i = 0; i < 200 && loading(); i++) await new Promise((r) => setTimeout(r, 100));
      gBrowser.pinTab(T[6]);
      Services.perms.addFromPrincipal(T[8].linkedBrowser.contentPrincipal, 'desktop-notification', Services.perms.ALLOW_ACTION);
      gBrowser.selectedTab = T[10];
      // Three hours down to twenty minutes; Recent was just in use.
      T.slice(0, 9).forEach((t, i) => t.updateLastAccessed(Date.now() - (i < 6 ? 180 - i * 32 : 200) * 60000));
      secret.updateLastAccessed(Date.now() - 500 * 60000);
      return loading() ? 'still loading' : T.map((t) => t.label).join();`, [NAMES.map(at), at('Private')]);
    check('the pages are open', opened === NAMES.join(), opened);
    await m.wait(3000);

    // ---- tabs sleep sooner on battery ----
    await m.run(`Services.prefs.setIntPref('nimbus.tabs.sleepMinutes', 720); plug(true);`);
    const dozed = async () => [await call(`${CLEANUP} return NimbusTabCleanup.doze();`), (await awake()).length];
    const plugged = await dozed();
    // Three hours is a quarter of twelve; only Old1 is that old.
    await m.run(`plug(false); T[0].updateLastAccessed(Date.now() - 181 * 60000);`);
    const onBattery = await dozed();
    check('on battery a tab sleeps after a quarter of the time set', plugged[0] === 0 && onBattery[0] === 1 && !(await awake()).includes('Old1'), `plugged in ${plugged[0]}, on battery ${onBattery[0]}`);
    await m.run(`plug(true); Services.prefs.setIntPref('nimbus.tabs.sleepMinutes', 0); gBrowser.reloadTab(T[0]);`);
    await m.wait(4000);
    await m.run(`T[0].updateLastAccessed(Date.now() - 180 * 60000);`);

    // ---- the limit ----
    check('no limit by default, and then nothing is measured', String(await keepUnder()) === '0,0' && (await m.run(`return Services.prefs.getIntPref('${LIMIT}');`)) === 0);
    const before = await total();
    await setLimit(before + 200);
    check('under the limit nothing happens', String(await keepUnder()) === '0,1');

    // A little over: what it only keeps to be quick is enough.
    await setLimit(before - 60);
    const [none] = await keepUnder();
    const freed = await total();
    console.log(`     limit ${before - 60} MB: ${before} MB before, ${freed} MB after, no tab asleep`);
    check('over the limit it frees what it can first', none === 0 && freed < before - 60 && (await awake()).length === NAMES.length, `${before} MB before, ${freed} MB after`);

    // Still over: tabs go, until it's a tenth below. Loading Old1 again from its
    // menu a moment ago counts as using it.
    const limit = freed - 40;
    await setLimit(limit);
    const [n] = await keepUnder(1);
    const after = await total();
    const up = await awake();
    const slept = NAMES.filter((x) => !up.includes(x));
    console.log(`     limit ${limit} MB: ${freed} MB before, ${after} MB after, asleep: ${slept.join(', ')}`);
    check('then the longest-unused tabs sleep until it is a tenth below', n > 0 && after < limit * 0.92, `${after} of ${limit} MB`);
    check('in order, and no more than needed', slept.length === n && slept.join() === OLD.slice(1, 1 + n).join() && after > limit * 0.9 - 100, slept.join());
    check('a tab just loaded again stays awake', up.includes('Old1'));
    check('then it is content', String(await keepUnder(2)) === '0,1');

    // A tab just woken by selecting it, and a limit nothing can meet.
    await m.run(`gBrowser.selectedTab = T[1];`);
    await m.wait(2500);
    await m.run(`gBrowser.selectedTab = T[10];`);
    const high = await total();
    await setLimit(200);
    await keepUnder();
    const low = await total();
    const left = await awake();
    console.log(`     limit 200 MB: ${high} MB before, ${low} MB after, awake: ${left.join(', ')}`);
    check('a tab you just woke is not put back to sleep', left.includes('Old2'));
    check('pinned, unsaved, notifying, recent and selected tabs stay awake', ['Pinned', 'Form', 'Mail', 'Recent', 'Current'].every((x) => left.includes(x)));
    check('so do tabs in a private window', await m.run(`return !!secret.linkedPanel;`));
    check('everything else went', left.length === 7, `${left.length} awake`);
    check('then it stops trying for a while', String(await keepUnder(1)) === '0,0');
    const again = await keepUnder(6);
    check('and tries again later, with the tabs unused by then', again[0] === 3 && again[1] > 1, String(again));

    // ---- Settings ----
    await setLimit(0);
    await m.run(`gNimbus.openSettings('tabs');`);
    await m.wait(4000);
    const off = await m.run(`${rows} const r = row('perf.limit'); return [r.querySelector('select').selectedOptions[0].textContent, r.querySelector('.memory-now').textContent, [...r.querySelectorAll('option')].map((o) => o.textContent).join(), Services.sysinfo.getProperty('memsize') / 1024 ** 3];`);
    const steps = off[2].split(',').slice(1).map((x) => parseInt(x));
    check('Settings shows what Nimbus uses now', off[0] === 'Off' && /^Nimbus is using [\d.]+ [MG]B now\.$/.test(off[1]), off.slice(0, 2).join(', '));
    check('and offers only what this PC has', steps.length > 0 && steps.every((gb) => gb < off[3]), `${off[2]} of ${off[3].toFixed(1)} GB`);
    await m.run(`${rows} const s = row('perf.limit').querySelector('select'); s.value = '1'; s.dispatchEvent(new doc.defaultView.Event('change'));`);
    check('choosing sets it', (await m.run(`return Services.prefs.getIntPref('${LIMIT}');`)) === 1024);
    await setLimit(210);
    // As the minute timer calls it.
    await call(`${CLEANUP} return NimbusTabCleanup.keepUnder();`);
    await m.wait(5500);
    const said = await m.run(`${rows} return row('perf.limit').querySelector('.memory-now').textContent;`);
    check('it says so when the rest must stay awake', /over the limit, but the tabs left are in use or have to stay awake/.test(said), said);
    await m.run(`plug(false);`);
    await m.wait(500);
    const battery = await m.run(`${rows} const sw = row('perf.battery').querySelector('.switch'); const motion = row('nimbus.motion').querySelector('.row-hint').textContent; const was = sw.getAttribute('aria-checked'); sw.click(); return [was, sw.getAttribute('aria-checked'), Services.prefs.getBoolPref('nimbus.battery.saver'), /battery/.test(motion)].join();`);
    check('the battery switch is there and works, and the motion setting says why it rests', battery === 'true,false,false,true', battery);

    const errs = await m.run(`return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /nimbus/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage + ' @ ' + x.sourceName.split('/').pop() + ':' + x.lineNumber);`);
    check('no errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  } catch (e) {
    check('no exceptions', false, e.stack);
  } finally {
    console.log(`${results.filter(Boolean).length} of ${results.length} passed`);
    process.exitCode = results.every(Boolean) ? 0 : 1;
    // The page that asks before it closes would hold up quitting.
    await m.run(`gBrowser.removeTab(T[7], { animate: false, skipPermitUnload: true });`).catch(() => {});
    await m.quit();
    server.closeAllConnections();
    server.close();
  }
})();
