// Quick hands: things done quickly, twice, in the wrong order, in a second
// window or in a private one, and what used to go wrong when they were.
//   node tools/test-quick-hands.js
// Runs the browser from NIMBUS_EXE (see tools/marionette.js) on a fresh
// profile, twice. NIMBUS_PORT changes Marionette's port, NIMBUS_SITE_PORT the
// port of the test's own pages (default 8767).
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');
const { launch } = require('./marionette');

const results = [];
const check = (name, ok, info = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`);
};

const SITE_PORT = Number(process.env.NIMBUS_SITE_PORT) || 8767;
const BASE = `http://127.0.0.1:${SITE_PORT}`;
const NEWTAB = 'chrome://browser/content/nimbus/newtab.html';
const SETTINGS = 'chrome://browser/content/nimbus/settings.html';
const DOWNLOADS = 'chrome://browser/content/nimbus/downloads.html';
const cover = (color) => ({ type: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="${color}"/></svg>` });
const PAGES = {
  '/one.html': { body: '<title>One</title><p>One' },
  '/two.html': { body: '<title>Two</title><p>Two' },
  '/slow.html': { body: '<title>Slow</title><p>Slow', wait: 1500 },
  '/red.svg': { ...cover('#e01010'), wait: 1200 },
  '/blue.svg': cover('#1030e0'),
};
const server = http.createServer((req, res) => {
  const page = PAGES[req.url];
  setTimeout(() => {
    res.writeHead(page ? 200 : 404, { 'Content-Type': page?.type || 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(page ? page.body : '');
  }, page?.wait || 0);
});

// What the scripts below share. They run in the browser window.
const HELP = `
  const nb = (file, name) => ChromeUtils.importESModule('chrome://browser/content/nimbus/' + file + '.sys.mjs')[name];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(40)) { try { const v = await fn(); if (v) return v; } catch {} } return null; };
  const go = async (browser, url) => { browser.fixupAndLoadURIString(url, { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() }); await until(() => browser.currentURI.spec === url && !browser.webProgress.isLoadingDocument); await sleep(150); };
  const started = (win) => until(() => win.gNimbus?.prefObserver && (win.gNimbus.workspaces.ready || win.gNimbus.workspaces.private) && win.gNimbus.atmosphere.painted !== null, 15000);
  const open = async (how = '') => { const win = window.openDialog(AppConstants.BROWSER_CHROME_URL, '_blank', 'chrome,all,dialog=no' + how, 'about:blank'); await started(win); await sleep(500); return win; };
  const others = async () => { for (const win of Services.wm.getEnumerator('navigator:browser')) { if (win !== window) win.close(); } while (gBrowser.tabs.length > 1) gBrowser.removeTab(gBrowser.tabs.at(-1), { animate: false }); await sleep(200); };
  const picture = (color) => new Promise((r) => { const c = document.createElementNS('http://www.w3.org/1999/xhtml', 'canvas'); c.width = c.height = 64; const x = c.getContext('2d'); x.fillStyle = color; x.fillRect(0, 0, 64, 64); c.toBlob(r, 'image/png'); });
  const click = async (el) => { const win = el.ownerDocument.defaultView; const r = el.getBoundingClientRect(); for (const [type, buttons] of [['mousemove', 0], ['mousedown', 1], ['mouseup', 0]]) { win.synthesizeMouseEvent(type, r.left + r.width / 2, r.top + r.height / 2, { button: 0, buttons, clickCount: 1, inputSource: 1 }, {}); await sleep(60); } };
  const painting = (win) => win.gNimbus.atmosphere.scenes.lastElementChild?.querySelector('img');
`;

(async () => {
  await new Promise((r) => server.listen(SITE_PORT, '127.0.0.1', r));
  const prefs = { 'nimbus.media.systemSessions': false, 'nimbus.adblock': false, 'browser.safebrowsing.phishing.enabled': false, 'browser.safebrowsing.malware.enabled': false };
  let m;
  const start = async (options) => {
    m = await launch({ prefs, ...options });
    await m.send('WebDriver:SetTimeouts', { script: 60000 });
    m.go = async (body, ...args) => {
      const r = await m.runAsync(`const done = arguments[arguments.length - 1]; const a = [...arguments].slice(0, -1); ${HELP} (async () => { ${body} })().then(done, (e) => done({ failed: e + ' ' + e.stack }));`, args);
      if (r?.failed) throw new Error(r.failed);
      return r;
    };
    await m.go(`await started(window); await sleep(1500);`);
  };
  // Each part on its own, so one that goes wrong doesn't take the rest along.
  const part = async (fn) => {
    try {
      await fn();
    } catch (e) {
      check('no exceptions', false, String(e.stack || e).slice(0, 300));
    }
    await m.go(`await others();`).catch(() => {});
  };

  try {
    await start();

    await part(async () => {
      const kept = await m.go(`const refs = []; for (let i = 0; i < 15; i++) { const win = window.openDialog(AppConstants.BROWSER_CHROME_URL, '_blank', 'chrome,all,dialog=no', 'about:blank'); await new Promise((r) => win.addEventListener('load', r, { once: true })); await sleep(i * 20); refs.push(Cu.getWeakReference(win)); win.close(); await sleep(80); } const left = () => refs.filter((r) => r.get()).length; const memory = Cc['@mozilla.org/memory-reporter-manager;1'].getService(Ci.nsIMemoryReporterManager); await until(async () => { await new Promise((r) => memory.minimizeMemoryUsage(r)); return left() <= 1; }, 6000); return left();`);
      // The last one closed can still be on its way out.
      check('a window closed before it has started is let go', kept <= 1, `${kept} of 15 still in memory`);
    });

    // ---- link peek and the notebook ----
    await part(async () => {
      const r = await m.go(`gNimbus.peek.open(a[0], Services.scriptSecurityManager.getSystemPrincipal()); await sleep(200); gNimbus.peek.openInTab(); return gBrowser.tabs.length;`, `${BASE}/slow.html`);
      check('"Open in a tab" works before the peeked page has come', r === 2, `${r} tabs`);
    });
    await part(async () => {
      const r = await m.go(`const book = nb('NimbusNotebook', 'NimbusNotebook'); const b = gBrowser.selectedBrowser; await go(b, a[0]); gNimbus.notebook.show('later'); await go(b, a[1]); document.querySelector('#nimbus-notebook .nb-action').click(); await sleep(200); return [book.later.map((x) => x.title).join(), document.querySelector('#nimbus-notebook .nb-action').textContent];`, `${BASE}/one.html`, `${BASE}/two.html`);
      check('"Save this page" saves the page in view, not the one before', r[0] === 'Two' && r[1] === 'This page is saved', JSON.stringify(r));
      const two = await m.go(`const book = nb('NimbusNotebook', 'NimbusNotebook'); gNimbus.notebook.show('notes'); await book.addNote('old'); const win = await open(); win.gNimbus.notebook.show('notes'); await sleep(100); const type = (w, text) => { const area = w.document.querySelector('.nb-note'); area.value += text; area.dispatchEvent(new w.Event('input')); }; type(window, ' and new'); await sleep(100); type(win, '!'); await sleep(100); gNimbus.notebook.hide(); return book.notes[0].text;`);
      check('a note typed in two windows keeps both', two === 'old and new!', JSON.stringify(two));
      const secret = await m.go(`const book = nb('NimbusNotebook', 'NimbusNotebook'); book.later = []; book.notes = []; const win = await open(',private'); await go(win.gBrowser.selectedBrowser, a[0]); win.gNimbus.notebook.show('later'); win.document.querySelector('.nb-action').click(); win.gNimbus.notebook.show('notes'); win.document.querySelector('.nb-action').click(); await sleep(700); return IOUtils.readUTF8(PathUtils.join(PathUtils.profileDir, 'nimbus-notebook.json'));`, `${BASE}/one.html`);
      check("the notebook keeps no address of a private window's page", !/one\.html/.test(secret) && /"notes":\[\{/.test(secret), secret);
      const long = await m.go(`const book = nb('NimbusNotebook', 'NimbusNotebook'); await book.addLater({ url: 'https://' + 'averylonghostname'.repeat(3) + '.example.com/', title: '\\u0645\\u0631\\u062d\\u0628\\u0627 '.repeat(20) }); gNimbus.notebook.show('later'); await sleep(200); const [title, meta, list] = ['.nb-title', '.nb-meta', '.nb-list'].map((s) => document.querySelector('#nimbus-notebook ' + s)); const range = document.createRange(); range.selectNodeContents(meta); const r = [getComputedStyle(title).direction, range.getBoundingClientRect().right <= list.getBoundingClientRect().right]; gNimbus.notebook.hide(); return r;`);
      check('a long Arabic title keeps its beginning, and a long site name stays inside', long[0] === 'rtl' && long[1] === true, JSON.stringify(long));
    });

    // ---- workspaces ----
    await part(async () => {
      const shown = await m.go(`const ws = gNimbus.workspaces; const { id } = ws.create(); await go(gBrowser.selectedBrowser, a[0]); ws.switchTo('home'); ws.remove(id); await sleep(200); return gBrowser.visibleTabs.map((t) => t.label);`, `${BASE}/one.html`);
      check("deleting a workspace shows its tabs in the one you're in", shown.includes('One'), JSON.stringify(shown));
    });
    await part(async () => {
      const r = await m.go(`const ws = gNimbus.workspaces; const { id } = ws.create(); ws.switchTo('home'); const tab = gBrowser.addTrustedTab(a[0]); gBrowser.pinTab(tab); ws.switchTo(id); gBrowser.unpinTab(tab); gBrowser.selectedTab = tab; await sleep(200); const stayed = ws.currentId === id; const all = JSON.parse(Services.prefs.getStringPref('nimbus.workspaces')); all[1].name = '\\ud83d\\udcda Books'; Services.prefs.setStringPref('nimbus.workspaces', JSON.stringify(all)); const dot = ws.root.querySelectorAll('.ws-dot')[1].textContent; ws.remove(id); return [stayed, dot];`, `${BASE}/one.html`);
      check('a tab you unpin stays in the workspace in view', r[0] === true, JSON.stringify(r));
      check('a workspace can start with an emoji', r[1] === '\u{1f4da}', JSON.stringify(r[1]));
    });
    await part(async () => {
      const r = await m.go(`const ws = gNimbus.workspaces; const { id } = ws.create(); const win = await open(); const there = win.gNimbus.workspaces; await go(win.gBrowser.selectedBrowser, a[0]); there.switchTo(id); const last = win.gBrowser.selectedTab; const tab = win.gBrowser.addTrustedTab(a[1]); await until(() => tab.label === 'Two'); const drag = async (t) => { win.gBrowser.selectedTab = t; const out = win.gBrowser.replaceTabWithWindow(t); await started(out); await sleep(500); return out; };
        const out = await drag(tab); const r = { shows: out.gBrowser.selectedBrowser.currentURI.spec, tabs: out.gBrowser.tabs.length };
        there.switchTo('home'); const moved = win.gBrowser.adoptTab(out.gBrowser.tabs.find((t) => t.label === 'Two'), { tabIndex: 1 }); win.gBrowser.selectedTab = moved; await sleep(200); r.at = there.currentId;
        win.gBrowser.removeTab(moved, { animate: false }); there.switchTo(id); await drag(last); r.open = !win.closed && win.gBrowser.tabs.some((t) => t.linkedBrowser.currentURI.spec === a[0]); ws.remove(id); return r;`, `${BASE}/one.html`, `${BASE}/two.html`);
      check('a tab dragged out into its own window is what that window shows', r.shows === `${BASE}/two.html` && r.tabs === 1, `${r.shows}, ${r.tabs} tabs`);
      check('dropped in another window, a tab joins the workspace there', r.at === 'home', String(r.at));
      check("dragging a workspace's last tab out leaves the other workspaces' tabs open", r.open === true);
    });

    // ---- the player, with made-up songs ----
    const SONG = `const media = nb('NimbusMedia', 'NimbusMedia'); const song = (title, art) => ({ id: 7, kind: 'tab', title, artist: 'X', album: '', artwork: a[0] + art, favicon: null, playing: true, muted: false, keys: [], volume: 0.2, position: 1, duration: 100, rate: 1, at: Date.now(), source: 's', sourceName: 'Site', tabTitle: title });
      const play = (...list) => { media.state = () => ({ sessions: list, focusId: list[0]?.id ?? null, sleepAt: 0 }); media.notify(); };`;
    await part(async () => {
      const colors = await m.go(`${SONG} play(song('First', '/red.svg')); await sleep(100); play(song('Second', '/blue.svg')); await sleep(1700); media.notify(); await sleep(100); return [document.documentElement.style.getPropertyValue('--nimbus-glow'), gNimbus.player.root.style.getPropertyValue('--pa')];`, BASE);
      check('skipping a song leaves the colors of the one playing', colors.every((c) => c === 'rgb(16, 48, 224)'), colors.join(' and '));
      const vol = await m.go(`${SONG} play(song('Second', '/blue.svg')); const sent = []; media.command = (id, action, value) => sent.push([action, value]); gNimbus.showPlayer(); await sleep(400); const { vol } = gNimbus.player; vol.setPointerCapture = () => {}; const box = vol.getBoundingClientRect(); const drag = (type, at) => vol.dispatchEvent(new PointerEvent(type, { button: 0, pointerId: 1, clientX: box.left + box.width * at })); drag('pointerdown', 0.3); drag('pointerup', 0.3); await sleep(300); drag('pointerdown', 0.3); await sleep(500); drag('pointermove', 0.8); drag('pointerup', 0.8); const last = sent.at(-1)[1]; sent.length = 0;
        const key = (target, key, more) => target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more })); key(gNimbus.player.root, 'n', { ctrlKey: true }); gURLBar.focus(); key(gURLBar.inputField, 'p'); const taken = sent.length; key(gNimbus.player.root, 'n'); return { last, taken, plain: sent.map(([x]) => x).join() };`, BASE);
      check('setting the volume twice in a row takes the second one', Math.abs(vol.last - 0.8) < 0.02, String(vol.last));
      check("the player leaves Ctrl+N and what's typed in the address field alone", vol.taken === 0 && vol.plain === 'next', JSON.stringify(vol));
      const ghost = await m.go(`${SONG} gNimbus.player.hide(); await sleep(350); play(); await sleep(100); gNimbus.showPlayer(); const { open } = gNimbus.player; gNimbus.player.hide(); delete media.state; delete media.command; return open;`, BASE);
      check("the player doesn't open on a song whose tab has closed", ghost === false);
      const heard = await m.go(`const media = nb('NimbusMedia', 'NimbusMedia'); const c = Object.assign(new EventTarget(), { isActive: true, isPlaying: true, isMuted: false, supportedKeys: [], getMetadata: () => ({ title: 'Song', artist: '', album: '', artwork: [] }) }); media.watch(c, gBrowser.selectedBrowser); c.dispatchEvent(new Event('activated')); const n = media.tabs.size; media.scan(); return n;`);
      check('the player hears about a tab at once, not at its next look around', heard === 1, String(heard));
    });
    if (process.platform === 'linux') {
      await part(async () => {
        // Windows' helper is a program that keeps running; here a stand-in is.
        const windows = path.join(m.profile, 'windows');
        fs.mkdirSync(path.join(windows, 'System32/WindowsPowerShell/v1.0'), { recursive: true });
        fs.writeFileSync(path.join(windows, 'System32/WindowsPowerShell/v1.0/powershell.exe'), '#!/bin/sh\nexec sleep 53.7\n', { mode: 0o755 });
        await m.go(`const { system } = nb('NimbusMedia', 'NimbusMedia'); system.enabled = () => Services.prefs.getBoolPref('nimbus.media.systemSessions'); const bar = { QueryInterface() { return this; }, defaultGroupId: 'x', defaultPrivateGroupId: 'y' }; Components.manager.QueryInterface(Ci.nsIComponentRegistrar).registerFactory(Services.uuid.generateUUID(), '', '@mozilla.org/windows-taskbar;1', { createInstance: () => bar }); const all = Cu.getGlobalForObject(system); const real = all.Ci; all.Ci = new Proxy(real, { get: (t, k) => (k === 'nsIWinTaskbar' ? t.nsISupports : t[k]) }); window.putBack = () => { all.Ci = real; delete system.enabled; }; Services.env.set('SystemRoot', a[0]);`, windows);
        const set = async (...values) => {
          await m.go(`for (const v of a[0]) Services.prefs.setBoolPref('nimbus.media.systemSessions', v); await sleep(900);`, values);
          return Number(execSync(`ps -eo args | grep -c '^sleep 53.7' || true`).toString());
        };
        const counts = [await set(true), await set(false, true), await set(false), await set(true, false)];
        await m.go(`window.putBack();`);
        check('the helper for other apps\' music stops when it is turned off right after on', counts.join() === '1,1,0,0', counts.join());
      });
    }

    // ---- the new tab, the painting and wallpapers ----
    await part(async () => {
      const clock = await m.go(`Services.prefs.setBoolPref('nimbus.newtab.clock', true); const { NewTabUtils } = ChromeUtils.importESModule('resource://gre/modules/NewTabUtils.sys.mjs'); const links = NewTabUtils.activityStreamLinks; const real = links.getTopSites; links.getTopSites = async (...x) => { await sleep(1300); return real.apply(links, x); }; const b = gBrowser.selectedBrowser; await go(b, a[0]); const el = await until(() => b.contentDocument.querySelector('.clock')); links.getTopSites = real; el.textContent = 'stopped'; await sleep(1300); Services.prefs.clearUserPref('nimbus.newtab.clock'); return el.textContent;`, NEWTAB);
      check('the clock runs when the new tab was slow to fill', clock !== 'stopped' && /\d/.test(clock), clock);
      const space = await m.go(`const b = gBrowser.selectedBrowser; const add = await until(() => b.contentDocument.querySelector('.site.add')); add.focus(); return !add.dispatchEvent(new b.contentWindow.KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));`);
      check('Space presses the button it is on', space === false);
    });
    await part(async () => {
      const r = await m.go(`const win = await open(); const tab = win.gBrowser.addTrustedTab(a[0]); win.gBrowser.selectedTab = tab; await until(() => tab.linkedBrowser.contentDocument?.querySelector('.search')); const out = win.gBrowser.replaceTabWithWindow(tab); await started(out); out.focus(); await sleep(600); const went = []; for (const [name, w] of [['old', win], ['new', out]]) { const { focus } = w.gURLBar; w.gURLBar.focus = function () { went.push(name); return focus.call(this); }; } await click(out.gBrowser.selectedBrowser.contentDocument.querySelector('.search')); await sleep(100); return went.join();`, NEWTAB);
      check("in a new tab dragged out, the search field is its own window's", r === 'new', r);
    });
    await part(async () => {
      const own = await m.go(`const ws = gNimbus.workspaces; const { id } = ws.create(); ws.setScene(id, 'ember'); const b = gBrowser.selectedBrowser; await go(b, a[0]); const win = b.contentWindow; const data = new win.DataTransfer(); data.items.add(new win.File([await (await picture('#3060ff')).arrayBuffer()], 'p.png', { type: 'image/png' })); win.dispatchEvent(new win.DragEvent('drop', { dataTransfer: data, cancelable: true })); const set = await until(() => Services.prefs.getChildList('nimbus.wallpaper.').join(), 3000); ws.remove(id); for (const p of Services.prefs.getChildList('nimbus.wallpaper.')) Services.prefs.clearUserPref(p); return set;`, NEWTAB);
      check("a picture dropped in a workspace is for that workspace's painting", own === 'nimbus.wallpaper.ember', String(own));
      const one = await m.go(`const wallpapers = nb('NimbusWallpapers', 'NimbusWallpapers'); await wallpapers.set('meadow', await (await picture('#3060ff')).arrayBuffer(), 'image/png', { tone: 'light' }); await until(() => painting(window).naturalWidth === 64); const win = await open(); await until(() => painting(win)?.naturalWidth === 64); return painting(win).src === painting(window).src && painting(win).naturalWidth === 64;`);
      check('two windows share one copy of your wallpaper', one === true);
      const gone = await m.go(`Services.prefs.setStringPref('nimbus.wallpaper.meadow', JSON.stringify({ name: 'gone.png', tone: 'light' })); const win = await open(); await until(() => painting(win)?.naturalWidth, 3000); const width = painting(win)?.naturalWidth ?? 0; Services.prefs.clearUserPref('nimbus.wallpaper.meadow'); return width;`);
      check("when your wallpaper's file is gone, the theme's painting shows", gone === 1920, String(gone));
    });
    await part(async () => {
      const r = await m.go(`const look = () => JSON.parse(Services.prefs.getStringPref('nimbus.cover')); const on = async (id) => { Services.prefs.setStringPref('nimbus.scene', id); await until(() => gNimbus.atmosphere.sceneId === id && painting(window).complete); const { src } = painting(window); await until(() => painting(window).src !== src, 1200); }; await sleep(1500); const { write } = IOUtils; IOUtils.write = async (...x) => { await sleep(700); return write.apply(IOUtils, x); }; await on('tide'); await sleep(100); await on('meadow'); await sleep(2500); IOUtils.write = write; const kept = await IOUtils.read(PathUtils.join(PathUtils.profileDir, 'nimbus-cover.jpg')); const now = new Uint8Array(await (await fetch(painting(window).src)).arrayBuffer()); Services.prefs.clearUserPref('nimbus.scene'); return { key: look().key, same: kept.length === now.length && kept.every((v, i) => v === now[i]) };`);
      check("another theme and straight back keeps the right painting for the next start", /^meadow/.test(r.key) && r.same === true, JSON.stringify(r));
    });

    // ---- settings ----
    await part(async () => {
      const r = await m.go(`const tweaks = nb('NimbusTweaks', 'NimbusTweaks'); await tweaks.setCss('a.example', 'p {}'); await tweaks.addHide('b.example', '.x'); gNimbus.workspaces.create(); const all = JSON.parse(Services.prefs.getStringPref('nimbus.workspaces')); all.push({ id: 'ws-third', name: 'Third' }); Services.prefs.setStringPref('nimbus.workspaces', JSON.stringify(all));
        const tab = (gBrowser.selectedTab = gBrowser.addTrustedTab(a[0] + '#tweaks')); await until(() => tab.linkedBrowser.contentDocument?.body?.dataset.built); const win = tab.linkedBrowser.contentWindow; const doc = win.document; await sleep(500); const changed = (el, value) => { el.focus(); el.value = value; el.dispatchEvent(new win.Event('change', { bubbles: true })); };
        const again = [...doc.querySelectorAll('.tweak .link')].find((b) => b.textContent === 'Show them again'); again.scrollIntoView({ block: 'center' }); const box = again.getBoundingClientRect(); const mouse = (type, buttons) => win.synthesizeMouseEvent(type, box.left + box.width / 2, box.top + box.height / 2, { button: 0, buttons, clickCount: 1, inputSource: 1 }, {}); mouse('mousemove', 0); mouse('mousedown', 1); changed(doc.querySelector('.tweak textarea'), 'p { color: red }'); await sleep(80); mouse('mouseup', 0); await sleep(200); const out = { left: tweaks.get('b.example').hide.length, css: tweaks.get('a.example').css };
        win.nimbusSettings.show('workspaces'); const names = () => [...doc.querySelectorAll('.ws-row input')]; changed(names()[1], 'Study'); const next = names()[2]; next.focus(); next.value = 'Wor'; await sleep(1200); out.typed = names()[2].value; out.focus = doc.activeElement === names()[2]; out.name = gNimbus.workspaces.list[1].name;
        let looks = 0; const { replaceChildren } = win.Element.prototype; for (const id of ['tide', 'dune', 'meadow']) { const built = doc.body.dataset.built; Services.prefs.setStringPref('nimbus.scene', id); await until(() => doc.body.dataset.built !== built); } win.Element.prototype.replaceChildren = function (...x) { looks += this.matches('.row') && /default browser/.test(this.textContent) ? 1 : 0; return replaceChildren.apply(this, x); }; win.dispatchEvent(new win.Event('focus')); win.Element.prototype.replaceChildren = replaceChildren; out.looks = looks; Services.prefs.clearUserPref('nimbus.scene'); Services.prefs.clearUserPref('nimbus.workspaces'); return out;`, SETTINGS);
      check('Settings: a click that saves a style also does what it was for', r.left === 0 && r.css === 'p { color: red }', JSON.stringify(r));
      check('Settings: naming one workspace keeps what you type for the next', r.name === 'Study' && r.typed === 'Wor' && r.focus === true, `${r.name}, ${r.typed}`);
      check("Settings: coming back asks Windows once, however often it was redrawn", r.looks === 1, `${r.looks} times`);
    });

    // ---- the clock, private windows, downloads and apps ----
    await part(async () => {
      const n = await m.go(`const updates = nb('NimbusUpdates', 'NimbusUpdates'); let n = 0; updates.check = async () => n++; Services.prefs.setIntPref('nimbus.update.lastCheck', Math.floor(Date.now() / 1000) + 400 * 86400); updates.maybeCheck(); delete updates.check; const safety = nb('NimbusSafety', 'NimbusSafety'); let lists = 0; safety.enabled = () => true; const { refresh, listsAt } = safety; safety.refresh = async () => lists++; safety.listsAt = Date.now() + 400 * 86400000; await safety.refreshIfOld(); safety.refresh = refresh; safety.listsAt = listsAt; const ads = nb('NimbusAdblock', 'NimbusAdblock'); Services.prefs.setIntPref('nimbus.adblock.set', 2); ads.enabled = () => true; ads.engine = {}; ads.refresh = async () => lists++; ads.listsAt = Date.now() + 400 * 86400000; await ads.refreshIfOld(); ads.engine = null; ads.listsAt = 0; delete ads.enabled; delete ads.refresh; return [n, lists];`);
      check('updates and lists go on after the clock was wrong once', n[0] === 1 && n[1] === 2, JSON.stringify(n));
      const ads = await m.go(`const ads = nb('NimbusAdblock', 'NimbusAdblock'); const win = await open(',private'); await go(win.gBrowser.selectedBrowser, a[0]); win.document.getElementById('nimbus-context-allow-ads').dispatchEvent(new win.Event('command')); const now = ads.isAllowed('127.0.0.1'); const saved = Services.prefs.getStringPref('nimbus.adblock.allow', ''); win.close(); await until(() => !ads.isAllowed('127.0.0.1'), 5000); return [now, saved, ads.isAllowed('127.0.0.1')];`, `${BASE}/one.html`);
      check('ads allowed in a private window are allowed until it closes, and nothing is saved', ads[0] === true && ads[1] === '' && ads[2] === false, JSON.stringify(ads));
      const days = await m.go(`const { Downloads } = ChromeUtils.importESModule('resource://gre/modules/Downloads.sys.mjs'); const dl = await Downloads.createDownload({ source: a[0], target: PathUtils.join(PathUtils.tempDir, 'nimbus-quick-hands.html') }); await (await Downloads.getList(Downloads.PUBLIC)).add(dl); await dl.start(); const tab = (gBrowser.selectedTab = gBrowser.addTrustedTab(a[1])); const win = await until(() => tab.linkedBrowser.contentDocument.querySelector('#groups h2') && tab.linkedBrowser.contentWindow); const label = () => win.document.querySelector('#groups h2').textContent; const today = label(); const { Date: Real } = win; win.Date = class extends Real { constructor(...x) { super(...(x.length ? x : [Real.now() + 86400000])); } static now() { return Real.now() + 86400000; } }; gBrowser.selectedTab = gBrowser.tabs[0]; await sleep(300); gBrowser.selectedTab = tab; await sleep(500); await IOUtils.remove(dl.target.path, { ignoreAbsent: true }); return [today, label()];`, `${BASE}/one.html`, DOWNLOADS);
      check("the downloads page left open overnight moves today's to Yesterday", days.join() === 'Today,Yesterday', days.join());
      const badge = await m.go(`const apps = nb('NimbusApps', 'NimbusApps'); const dock = gNimbus.apps; dock.createBrowser({ id: 'whatsapp', url: a[0] }); dock.unread.set('whatsapp', 3); await apps.remove('whatsapp'); await apps.reset(); await sleep(100); apps.setWidth(640); return document.querySelector('#nimbus-apps [data-app="whatsapp"]').title;`, `${BASE}/one.html`);
      check('an app removed and brought back has no old unread count', badge === 'WhatsApp', badge);
    });

    await part(async () => {
      const song = (id, priv) => ({ id, kind: 'tab', private: priv, title: priv ? 'Secret song' : 'Open song', artist: '', artwork: null, favicon: null, playing: true, keys: [], volume: 1, position: 0, duration: 60, rate: 1, at: Date.now(), source: 'a.example', sourceName: 'A', tabTitle: 'A' });
      const songs = await m.go(`gNimbus.onMedia({ sessions: a[0], focusId: 2, sleepAt: 0 }); const seen = gNimbus.lastMedia.sessions.map((s) => s.title); gNimbus.onMedia({ sessions: [], focusId: null, sleepAt: 0 }); return seen;`, [song(1, false), song(2, true)]);
      check('a song in a private window is not shown in a normal one', JSON.stringify(songs) === '["Open song"]', JSON.stringify(songs));
      const sites = await m.go(`const ads = nb('NimbusAdblock', 'NimbusAdblock'); ads.setAllowed('one.example', true); ads.setAllowed('two.example', true);
        const tab = (gBrowser.selectedTab = gBrowser.addTrustedTab('chrome://browser/content/nimbus/settings.html#privacy')); const x = () => tab.linkedBrowser.contentDocument?.querySelector('button[aria-label="Block ads on one.example again"]'); await until(x);
        ads.setAllowed('three.example', true); x().click(); await sleep(300); const left = Services.prefs.getStringPref('nimbus.adblock.allow', '');
        const doc = tab.linkedBrowser.contentDocument; const win = doc.defaultView; const book = nb('NimbusNotebook', 'NimbusNotebook'); await until(() => doc.querySelector('button[aria-label="Block ads on two.example again"]'));
        const again = doc.querySelector('button[aria-label="Block ads on two.example again"]'); again.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 })); await sleep(300);
        const kept = Services.prefs.getStringPref('nimbus.adblock.allow', ''); for (const s of ['two', 'three']) ads.setAllowed(s + '.example', false); gBrowser.removeTab(tab, { animate: false }); return [left, kept];`);
      check('taking one site off the list keeps the ones added meanwhile', sites[0] === 'two.example,three.example', sites[0]);
      check('the second click of a double-click removes nothing more', sites[1] === sites[0], sites[1]);
    });

    // Typed, and closed at once.
    await m.go(`const book = nb('NimbusNotebook', 'NimbusNotebook'); const note = await book.addNote('first words'); await sleep(700); book.setNote(note.id, 'first words, last words'); Services.tm.dispatchToMainThread(() => Services.startup.quit(Ci.nsIAppStartup.eAttemptQuit));`).catch(() => {});
    await new Promise((r) => (m.proc.exitCode !== null ? r() : m.proc.on('exit', r)));
    check('the last words of a note are saved when Nimbus closes right after', /last words/.test(fs.readFileSync(path.join(m.profile, 'nimbus-notebook.json'), 'utf8')));
    await start({ profile: m.profile, fresh: false });
    const width = await m.go(`gNimbus.apps.createBrowser = () => document.createXULElement('box'); gNimbus.apps.open('telegram'); return gNimbus.apps.panel.style.width;`);
    check('the app panel is as wide as you left it after a restart', width === '640px', width);
    // A file that got damaged.
    const file = path.join(m.profile, 'nimbus-notebook.json');
    await m.quit();
    fs.writeFileSync(file, '{"notes":[{"id":"n1","text":"half a fi');
    await start({ profile: m.profile, fresh: false });
    await m.go(`const book = nb('NimbusNotebook', 'NimbusNotebook'); await book.init(); await book.addNote('new'); await book.save();`);
    check("a notebook that can't be read is kept beside the new one", /half a fi$/.test(fs.existsSync(file + '.kept') ? fs.readFileSync(file + '.kept', 'utf8') : '') && /"new"/.test(fs.readFileSync(file, 'utf8')));
  } catch (e) {
    check('no exceptions', false, String(e.stack || e).slice(0, 400));
  } finally {
    if (m) await m.quit();
    server.closeAllConnections();
    server.close();
  }
  const good = results.filter(Boolean).length;
  console.log(`${good} of ${results.length} passed`);
  process.exit(good === results.length ? 0 : 1);
})();
