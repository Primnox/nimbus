// Tab search, with real key presses on pages served from this machine: what it
// finds and in which order, tabs in another workspace and another window,
// private windows keeping to themselves, sleeping tabs staying asleep, closing
// from the list, duplicates and undo, tabs closed lately, the keyboard and what
// a screen reader is told, the ways in, and how long typing takes with 200 tabs.
//
// NIMBUS_PORT (default 2966) is Marionette's port and NIMBUS_SITE_PORT (default
// 3000 above it) the test pages'. NIMBUS_SHOTS is a folder for two pictures of
// the panel, one in a light theme and one in a dark one; without it none are taken.
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { launch } = require('./marionette');

const PORT = Number(process.env.NIMBUS_PORT) || 2966;
const SITE_PORT = Number(process.env.NIMBUS_SITE_PORT) || PORT + 3000;
const SHOTS = process.env.NIMBUS_SHOTS;
const BASE = `http://127.0.0.1:${SITE_PORT}`;

const results = [];
const check = (name, ok, info = '') => {
  const line = `${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`;
  results.push(line);
  console.error('  ' + line);
};

// /p/Some%20title is a page with that title. The last three hold on to things.
const BODIES = {
  '/form': '<title>Form</title><textarea id="t" rows="4"></textarea>',
  '/post': '<title>Post</title><div id="t" contenteditable="true"></div>',
  '/asks': '<title>Asks first</title><script>addEventListener("beforeunload", (e) => e.preventDefault())</script>',
  '/keys': '<title>Greedy keys</title><script>addEventListener("keydown", (e) => { e.preventDefault(); document.title = "Greedy got " + e.key; }, true)</script>',
};
const server = http.createServer((req, res) => {
  const name = decodeURIComponent(req.url.replace(/^\/p\//, '').split('?')[0]);
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><meta charset="utf-8">${BODIES[req.url] || `<title>${name}</title><h1>${name}</h1>`}`);
});

const KEY = { ctrl: '\uE009', shift: '\uE008', enter: '\uE007', esc: '\uE00C', up: '\uE013', down: '\uE015', del: '\uE017', tab: '\uE004', back: '\uE003' };

(async () => {
  await new Promise((r) => server.listen(SITE_PORT, '127.0.0.1', r));
  const m = await launch({ port: PORT, profile: path.join(os.tmpdir(), 'nimbus-fx-tabsearch'), prefs: { 'nimbus.media.systemSessions': false, 'nimbus.scene': 'meadow' } });

  // Real key presses, to whatever has the focus: press('ctrl', 'shift', 'a').
  const press = async (...keys) => {
    await m.context('chrome');
    const v = keys.map((k) => KEY[k] || k);
    const actions = [...v.map((value) => ({ type: 'keyDown', value })), ...v.reverse().map((value) => ({ type: 'keyUp', value }))];
    await m.send('WebDriver:PerformActions', { actions: [{ type: 'key', id: 'kb', actions }] });
  };
  const type = async (text) => {
    for (const c of text) await press(c);
  };
  const until = async (script, args = [], ms = 8000) => {
    const end = Date.now() + ms;
    for (;;) {
      const v = await m.run(script, args);
      if (v || Date.now() > end) return v;
      await m.wait(60);
    }
  };
  const isOpen = () => m.run(`const r = document.getElementById('nimbus-tabsearch'); return !!r && !r.hidden;`);
  const open = async () => {
    if (!(await isOpen())) await press('ctrl', 'shift', 'a');
    return until(`const r = document.getElementById('nimbus-tabsearch'); return !!r && !r.hidden && document.activeElement.classList.contains('ts-input');`);
  };
  const shut = async () => {
    if (await isOpen()) await press('esc');
  };
  const clear = () => m.run(`const f = document.querySelector('.ts-input'); f.value = ''; f.dispatchEvent(new Event('input'));`);
  // What the list shows, and which row is picked.
  const list = () =>
    m.run(`const rows = [...document.querySelectorAll('#nimbus-tabsearch .ts-row')];
      const read = (r) => ({ title: r.querySelector('.ts-title').textContent, site: r.querySelector('.ts-site').textContent, workspace: r.querySelector('.ts-workspace')?.textContent || '', asleep: !!r.querySelector('.ts-asleep'), closed: !!r.closest('[role=group]') });
      const on = rows.filter((r) => r.getAttribute('aria-selected') === 'true');
      const foot = document.querySelector('#nimbus-tabsearch .ts-foot');
      return { rows: rows.map(read), picked: on.map((r) => read(r).title), told: document.querySelector('.ts-input').getAttribute('aria-activedescendant') === (on[0] ? on[0].id : null), foot: foot.hidden ? '' : foot.innerText.replace(/\\s+/g, ' ').trim(), none: !document.querySelector('.ts-none').hidden };`);
  const titles = async () => (await list()).rows.filter((r) => !r.closed).map((r) => r.title);
  // Opens pages in the background, oldest first, and says when each was used.
  const addTabs = (pages) =>
    m.runAsync(
      `const done = arguments[arguments.length - 1]; const P = Services.scriptSecurityManager.getSystemPrincipal();
      const tabs = arguments[0].map(([url, minutes]) => [gBrowser.addTab(url, { triggeringPrincipal: P }), minutes]);
      const ready = () => tabs.every(([t]) => !t.hasAttribute('busy') && t.linkedBrowser.currentURI.spec !== 'about:blank');
      const wait = () => { if (!ready()) { setTimeout(wait, 50); return; } tabs.forEach(([t, min]) => t.updateLastAccessed(Date.now() - min * 60000)); done(true); };
      wait();`,
      [pages]
    );
  const windowOf = async (script) => {
    const before = await m.send('WebDriver:GetWindowHandles');
    await m.run(script);
    for (let i = 0; i < 100; i++) {
      const now = await m.send('WebDriver:GetWindowHandles');
      const fresh = (now.value || now).find((x) => !(before.value || before).includes(x));
      if (fresh) return fresh;
      await m.wait(100);
    }
    throw new Error('no new window');
  };
  const into = async (handle) => {
    await m.send('WebDriver:SwitchToWindow', { handle, focus: true });
    await until(`return !!(window.gNimbus && gNimbus.version && gNimbus.notebook && document.documentElement.hasAttribute('nimbus-tone'));`);
    await m.wait(500);
  };

  try {
    await m.context('chrome');
    await until(`return !!(gNimbus.notebook && gNimbus.workspaces.ready && !document.getElementById('nimbus-cover'));`, [], 15000);
    const main = await m.send('WebDriver:GetWindowHandle');
    const mainHandle = main.value || main;

    // ---- the ways in ----
    const fresh = await m.run(`return [!!document.getElementById('nimbus-tabsearch'), !!gNimbus.tabSearch];`);
    check('nothing is built at start-up', !fresh[0] && !fresh[1], fresh.join());
    const keys = await m.run(`return [...document.querySelectorAll('key')].filter((k) => (k.getAttribute('key') || '').toLowerCase() === 'a' && /shift/.test(k.getAttribute('modifiers')) && /accel|control/.test(k.getAttribute('modifiers')) && k.getAttribute('disabled') !== 'true').map((k) => k.id);`);
    check('Ctrl+Shift+A belongs to nothing else', keys.join() === 'key_searchTabs', keys.join());

    await m.run(`gBrowser.selectedBrowser.fixupAndLoadURIString(arguments[0], { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });`, [`${BASE}/keys`]);
    await until(`return gBrowser.selectedTab.label === 'Greedy keys';`);
    await m.run(`gBrowser.selectedBrowser.focus();`);
    await m.wait(300);
    await press('ctrl', 'shift', 'a');
    const opened = await until(`const r = document.getElementById('nimbus-tabsearch'); return !!r && !r.hidden && document.activeElement.classList.contains('ts-input');`);
    check('Ctrl+Shift+A opens it over a page that keeps every key', !!opened);
    const got = await m.run(`return gBrowser.tabs.find((t) => /^Greedy/.test(t.label)).label;`);
    check("and the page doesn't get it", got !== 'Greedy got A' && got !== 'Greedy got a', got);
    await press('ctrl', 'shift', 'a');
    check('pressed again it closes', !!(await until(`return document.getElementById('nimbus-tabsearch').hidden;`, [], 2000)));

    await m.run(`document.getElementById('menu_openAddons').doCommand();`);
    const addons = await until(`return gBrowser.selectedBrowser.currentURI.spec === 'about:addons';`);
    check('the add-ons page still opens from its menu', !!addons);
    await m.run(`gBrowser.removeTab(gBrowser.selectedTab, { animate: false }); document.getElementById('menu_searchTabs').doCommand();`);
    check('Search tabs in the History menu opens the same panel', !!(await until(`const r = document.getElementById('nimbus-tabsearch'); return !!r && !r.hidden;`)));
    await shut();

    const menu = (id, strip) =>
      m.runAsync(
        `const done = arguments[arguments.length - 1]; const menu = document.getElementById(arguments[0]); const at = arguments[1] ? document.getElementById('tabbrowser-tabs') : gBrowser.selectedTab; const r = at.getBoundingClientRect();
        const popup = () => setTimeout(() => { const item = [...menu.querySelectorAll('menuitem')].find((x) => x.label === 'Search tabs'); const seen = !!item && !item.hidden && item.getBoundingClientRect().height > 0; if (seen) menu.activateItem(item); else menu.hidePopup(); setTimeout(() => { const p = document.getElementById('nimbus-tabsearch'); done([seen, !!p && !p.hidden, item && item.getAttribute('acceltext')]); }, 500); }, 200);
        menu.addEventListener('popupshown', popup, { once: true });
        at.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: r.right - 3, clientY: r.top + 8, screenX: window.mozInnerScreenX + r.right - 3, screenY: window.mozInnerScreenY + r.top + 8, view: window }));`,
        [id, strip]
      );
    const tabMenu = await menu('tabContextMenu', false);
    check("a tab's right-click menu has Search tabs", tabMenu[0] && tabMenu[1], JSON.stringify(tabMenu));
    await shut();
    const strip = await menu('toolbar-context-menu', true);
    check('and so does the menu of the strip around the tabs', strip[0] && strip[1], JSON.stringify(strip));
    await shut();

    // ---- matching and order ----
    await addTabs([
      [`${BASE}/p/Mailbox`, 90],
      [`${BASE}/p/Mail%20rules`, 50],
      [`${BASE}/p/Email%20digest`, 2],
      [`${BASE}/p/R%C3%A9sum%C3%A9%20of%20Zo%C3%AB`, 30],
      [`${BASE}/p/Weather?where=Oslo`, 20],
    ]);
    await open();
    const all = await titles();
    check('with nothing typed, the most recently used come first and this tab last', all[0] === 'Email digest' && all[1] === 'Weather' && /^Greedy/.test(all.at(-1)), all.join(', '));
    await type('mail');
    let l = await titles();
    check('the start of a word beats the middle, and recent beats old', l.join() === 'Mail rules,Mailbox,Email digest', l.join(', '));
    await clear();
    await type('RESUME zoe');
    l = await titles();
    check('capitals and accents make no difference, and words can be apart', l.join() === 'Résumé of Zoë', l.join(', '));
    await clear();
    await type('oslo');
    l = await titles();
    check('the address counts too', l.join() === 'Weather', l.join(', '));
    await clear();
    await type('zzz');
    const none = await list();
    check('it says so when nothing matches', none.none && !none.rows.length && none.told, JSON.stringify(none));
    await clear();
    const ranks = await m.runAsync(`const done = arguments[arguments.length - 1]; import('chrome://browser/content/nimbus/tabsearch.mjs').then(({ best, fold }) => {
      const item = (title, address, ending, at) => ({ title, words: fold(title), address, ending, at });
      done([best([item('News', 'news.com/', [4, 8], 9), item('Comics', 'xkcd.org/', [4, 8], 1)], ['com']).map((x) => x.title).join(), fold('Łódź STRASSE ß Ærø')]);
    });`);
    check('".com" in an address is not the start of a word', ranks[0] === 'Comics,News' && ranks[1] === 'lodz strasse ss aero', ranks.join(' | '));

    // ---- keyboard and screen reader ----
    const roles = await m.run(`const f = document.querySelector('.ts-input'); const l = document.querySelector('.ts-list'); const c = document.querySelector('.ts-card');
      return [f.getAttribute('role'), document.getElementById(f.getAttribute('aria-controls')) === l, l.getAttribute('role'), [...document.querySelectorAll('.ts-row')].every((r) => r.getAttribute('role') === 'option' && r.id), c.getAttribute('role'), c.getAttribute('aria-label'), document.querySelector('.ts-status').getAttribute('role')];`);
    check('it is a combobox with a listbox of options in a named dialog', roles.join() === 'combobox,true,listbox,true,dialog,Search tabs,status', roles.join());
    const first = await list();
    await press('down');
    const second = await list();
    await press('up');
    await press('up');
    const last = await list();
    check('Up and Down move, round the ends, and say where they are', first.picked[0] === first.rows[0].title && second.picked[0] === first.rows[1].title && last.picked[0] === last.rows.at(-1).title && first.told && second.told && last.told, [first, second, last].map((x) => x.picked).join(' > '));
    await press('esc');
    const focus = await m.run(`return document.activeElement === gBrowser.selectedBrowser;`);
    check('Escape closes it and gives the page the keys back', !(await isOpen()) && focus);
    await open();
    await type('mailb');
    await press('enter');
    const went = await until(`return gBrowser.selectedTab.label === 'Mailbox' && document.activeElement === gBrowser.selectedBrowser;`);
    check('Enter goes to the tab, with the keys on its page', !!went && !(await isOpen()));

    // ---- another workspace ----
    await m.run(`const ws = gNimbus.workspaces; Services.prefs.setStringPref('nimbus.workspaces', JSON.stringify([{ id: 'home', name: 'Home', scene: null }, { id: 'study', name: 'Study', scene: null }]));
      ws.switchTo('study'); ws.tabsOf('study')[0].linkedBrowser.fixupAndLoadURIString(arguments[0], { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });`, [`${BASE}/p/Thesis`]);
    await until(`return gBrowser.selectedTab.label === 'Thesis';`);
    await m.run(`gNimbus.workspaces.switchTo('home');`);
    await open();
    await type('thes');
    const thesis = (await list()).rows[0];
    check('a tab in another workspace is found, with its workspace', thesis && thesis.title === 'Thesis' && thesis.workspace === 'Study', JSON.stringify(thesis));
    await clear();
    await type('mailb');
    const own = (await list()).rows[0];
    check("this workspace isn't named", own && own.workspace === '', JSON.stringify(own));
    await clear();
    await type('thes');
    await press('enter');
    const study = await until(`return gBrowser.selectedTab.label === 'Thesis' && gNimbus.workspaces.currentId === 'study' && gBrowser.visibleTabs.length;`);
    check('choosing it switches to that workspace', study === 1, String(study));
    await m.run(`gNimbus.workspaces.switchTo('home');`);

    // ---- another window ----
    const other = await windowOf(`OpenBrowserWindow();`);
    await into(other);
    await addTabs([[`${BASE}/p/Harbour%20map`, 5]]);
    await into(mainHandle);
    await m.run(`window.focus();`);
    await open();
    await type('harb');
    const far = await list();
    check('a tab in another window is found', far.rows.length === 1 && far.rows[0].title === 'Harbour map', JSON.stringify(far.rows));
    await press('enter');
    const front = await until(`const w = Services.wm.getMostRecentWindow('navigator:browser'); return w !== window && w.gBrowser.selectedTab.label === 'Harbour map' && Services.focus.activeWindow === w;`);
    check('choosing it brings that window to the front', !!front);

    // ---- a private window ----
    const priv = await windowOf(`OpenBrowserWindow({ private: true });`);
    await into(priv);
    await addTabs([[`${BASE}/p/Harbour%20secret`, 5]]);
    await open();
    await type('harb');
    const inside = await list();
    await clear();
    const insideAll = await list();
    check('a private window finds its own tabs and no others', inside.rows.map((r) => r.title).join() === 'Harbour secret' && insideAll.rows.length === 2, insideAll.rows.map((r) => r.title).join(', '));
    await shut();
    await into(mainHandle);
    await m.run(`window.focus();`);
    await open();
    await type('harb');
    const outside = await list();
    check("no other window finds the private one's", outside.rows.map((r) => r.title).join() === 'Harbour map', outside.rows.map((r) => r.title).join(', '));
    await shut();
    await into(priv);
    await m.run(`gBrowser.removeTab(gBrowser.tabs.at(-1), { animate: false });`);
    await open();
    const privClosed = await list();
    check('its closed tabs come back only there', privClosed.rows.some((r) => r.closed && r.title === 'Harbour secret'), JSON.stringify(privClosed.rows));
    await shut();
    await into(mainHandle);
    await m.run(`window.focus();`);
    await open();
    await type('secret');
    const leak = await list();
    check('and are not among the closed tabs elsewhere', !leak.rows.length, JSON.stringify(leak.rows));
    await shut();
    await m.run(`for (const w of Services.wm.getEnumerator('navigator:browser')) if (w !== window) w.close();`);
    await m.wait(500);

    // ---- a sleeping tab ----
    const slept = await m.runAsync(`const done = arguments[arguments.length - 1]; const t = gBrowser.tabs.find((x) => x.label === 'Weather'); gBrowser.prepareDiscardBrowser(t).then(() => { gBrowser.discardBrowser(t); done(!t.linkedPanel); });`);
    await open();
    await type('weath');
    const dozing = (await list()).rows[0];
    await press('down');
    await press('up');
    await m.wait(400);
    const still = await m.run(`return !gBrowser.tabs.find((x) => x.label === 'Weather').linkedPanel;`);
    check('a sleeping tab is marked and stays asleep in the list', slept && dozing.title === 'Weather' && dozing.asleep && still, JSON.stringify([slept, dozing, still]));
    await press('enter');
    const awake = await until(`const t = gBrowser.selectedTab; return t.label === 'Weather' && !!t.linkedPanel && !t.hasAttribute('pending');`);
    check('it wakes when chosen', !!awake);

    // ---- closing from the list, and bringing back ----
    await open();
    await type('mail r');
    const before = await m.run(`return gBrowser.tabs.length;`);
    await press('del');
    const untouched = await m.run(`return gBrowser.tabs.length;`);
    await press('shift', 'del');
    const after = await list();
    const left = await m.run(`return [gBrowser.tabs.length, gBrowser.tabs.some((t) => t.label === 'Mail rules'), document.querySelector('.ts-input').value, document.activeElement.className];`);
    check('Shift+Delete closes the tab and the panel stays', untouched === before && left[0] === before - 1 && !left[1] && (await isOpen()) && left[3] === 'ts-input', JSON.stringify(left));
    check('Delete in a field with text only edits it', untouched === before && left[2] === 'mail r', left[2]);
    check('a closed tab moves to Recently closed', after.rows.length === 1 && after.rows[0].closed && after.rows[0].title === 'Mail rules', JSON.stringify(after.rows));
    await press('enter');
    const back = await until(`return gBrowser.selectedTab.label === 'Mail rules';`);
    check('choosing it there brings it back', !!back && !(await isOpen()));
    await open();
    await m.run(`const row = [...document.querySelectorAll('.ts-row')].find((r) => r.querySelector('.ts-title').textContent === 'Email digest'); row.querySelector('.ts-close').click();`);
    const crossed = await m.run(`return !gBrowser.tabs.some((t) => t.label === 'Email digest');`);
    const top = (await titles())[0];
    await press('del');
    const emptied = await m.run(`return !gBrowser.tabs.some((t) => t.label === arguments[0]);`, [top]);
    check('the x closes a tab, and so does Delete in an empty field', crossed && emptied && (await isOpen()), `x ${crossed}, Delete ${emptied} (${top})`);
    await shut();
    // More closed tabs than fit.
    await addTabs([1, 2, 3, 4, 5, 6, 7].map((n) => [`${BASE}/p/Gone%20${n}`, 1]));
    await m.runAsync(`const done = arguments[arguments.length - 1]; (async () => { for (const t of gBrowser.tabs.filter((x) => /^Gone/.test(x.label))) { gBrowser.removeTab(t, { animate: false }); await new Promise((r) => setTimeout(r, 30)); } done(true); })();`);
    await open();
    await type('gone');
    const gone = await list();
    check('at most five closed tabs show, the latest first', gone.rows.map((r) => r.title).join() === 'Gone 7,Gone 6,Gone 5,Gone 4,Gone 3', gone.rows.map((r) => r.title).join(', '));
    await shut();

    // ---- duplicates ----
    const copies = (n, url) => Array.from({ length: n }, (x, i) => [url, 10 + i]);
    await addTabs([...copies(4, `${BASE}/p/Copy`), ...copies(2, `${BASE}/p/Pinned`), ...copies(2, `${BASE}/p/Playing`), ...copies(2, `${BASE}/form`), ...copies(2, `${BASE}/post`)]);
    await m.run(`const of = (l) => gBrowser.tabs.filter((t) => t.label === l); gBrowser.pinTab(of('Pinned')[1]); of('Playing')[1].toggleAttribute('soundplaying', true);
      window.keeper = of('Copy')[2]; keeper.updateLastAccessed(Date.now() - 1000); gNimbus.workspaces.moveTab(of('Copy')[3], 'study');`);
    // Something typed, by hand, in the older copy of each of the last two.
    for (const name of ['Form', 'Post']) {
      const n = await m.run(`const t = gBrowser.tabs.filter((x) => x.label === arguments[0])[1]; gBrowser.selectedTab = t; t.linkedBrowser.focus(); return t.linkedPanel;`, [name]);
      await m.wait(400);
      await m.context('content');
      const handles = await m.send('WebDriver:GetWindowHandles');
      const id = await m.run(`return String(gBrowser.selectedBrowser.browserId);`);
      await m.context('content');
      for (const x of handles.value || handles) {
        await m.send('WebDriver:SwitchToWindow', { handle: x, focus: false });
        if ((await m.run(`return document.title;`, [], 'content')) === name && (await m.run(`return document.visibilityState;`, [], 'content')) === 'visible') break;
      }
      const el = await m.send('WebDriver:FindElement', { using: 'css selector', value: '#t' });
      await m.send('WebDriver:ElementSendKeys', { id: Object.values(el.value || el)[0], text: 'half a thought' });
      await m.context('chrome');
    }
    await m.run(`gBrowser.selectedTab = gBrowser.tabs.find((t) => t.label === 'Mailbox') || gBrowser.tabs[0]; for (const n of ['Form', 'Post']) { const [a, b] = gBrowser.tabs.filter((t) => t.label === n); a.updateLastAccessed(Date.now() - 1000); b.updateLastAccessed(Date.now() - 600000); }`);
    const tally = () => m.run(`const n = {}; for (const t of gBrowser.tabs) if (/^(Copy|Pinned|Playing|Form|Post)$/.test(t.label)) n[t.label] = (n[t.label] || 0) + 1; return n;`);
    const start = await tally();
    await open();
    await until(`return !document.querySelector('.ts-foot').hidden;`);
    const offer = await list();
    check('one row offers to close the duplicates', offer.foot === 'Close 3 duplicate tabs', offer.foot);
    // Tab reaches it, Space presses it.
    await press('tab');
    const ring = await m.run(`const b = document.activeElement; return [b.textContent, getComputedStyle(b).outlineStyle];`);
    check('Tab reaches it, with a ring round it', ring[0] === 'Close 3 duplicate tabs' && ring[1] === 'solid', ring.join());
    await press(' ');
    await until(`return /^Closed/.test(document.querySelector('.ts-foot').innerText.trim());`);
    const closed = await tally();
    const kept = await m.run(`return gBrowser.tabs.find((t) => t.label === 'Copy') === keeper;`);
    check('it keeps the most recently used copy', closed.Copy === 1 && kept, JSON.stringify(closed));
    check('pinned, playing and half-written tabs stay', closed.Pinned === 2 && closed.Playing === 2 && closed.Form === 2 && closed.Post === 2, JSON.stringify(closed));
    const undoRow = await m.run(`return [document.querySelector('.ts-foot').innerText.replace(/\\s+/g, ' ').trim(), document.activeElement.textContent];`);
    check('it offers Undo, with the keys on it', undoRow[0] === 'Closed 3 duplicate tabs Undo' && undoRow[1] === 'Undo', undoRow.join(' | '));
    await press(' ');
    await m.wait(600);
    const undone = await tally();
    const places = await m.run(`return [gNimbus.workspaces.currentId, gBrowser.selectedTab.label, gBrowser.tabs.filter((t) => t.label === 'Copy' && t.hidden).length, document.querySelector('.ts-foot').innerText.trim()];`);
    check('Undo brings them all back where they were', JSON.stringify(undone) === JSON.stringify(start) && places[0] === 'home' && places[1] !== 'Copy' && places[2] === 1, JSON.stringify([undone, places]));
    check('and the same copy is still the one to keep', places[3] === 'Close 3 duplicate tabs', places[3]);
    await m.run(`document.querySelector('.ts-action').click();`);
    await until(`return /^Closed/.test(document.querySelector('.ts-foot').innerText.trim());`);
    await shut();
    await press('ctrl', 'shift', 't');
    const restored = await until(`return gBrowser.tabs.filter((t) => t.label === 'Copy').length === 4;`);
    check('Ctrl+Shift+T brings them back too', !!restored, JSON.stringify(await tally()));

    await m.run(`gBrowser.tabs.filter((t) => /^(Copy|Pinned|Playing|Form|Post)$/.test(t.label)).forEach((t) => gBrowser.removeTab(t, { animate: false, skipPermitUnload: true }));`);

    // ---- a page that asks before it closes ----
    // Marionette turns those questions off, and they need a click in the page.
    await m.run(`Services.prefs.setBoolPref('dom.disable_beforeunload', false); Services.prefs.setBoolPref('dom.require_user_interaction_for_beforeunload', false);`);
    await addTabs([...copies(2, `${BASE}/asks`)]);
    await open();
    await m.wait(600);
    const asking = await list();
    check('a page that would ask is never taken for a spare copy', asking.foot === '' && asking.rows.filter((r) => r.title === 'Asks first').length === 2, asking.foot);
    // Closing waits for the answer, so it can't be waited for here.
    await m.run(`const row = [...document.querySelectorAll('.ts-row')].find((r) => r.querySelector('.ts-title').textContent === 'Asks first'); setTimeout(() => row.querySelector('.ts-close').click(), 0);`);
    const dialog = `gBrowser.getTabDialogBox(gBrowser.selectedBrowser).getContentDialogManager()`;
    const asked = await until(`return gBrowser.selectedTab.label === 'Asks first' && ${dialog}.dialogs.length === 1 && document.getElementById('nimbus-tabsearch').hidden;`);
    check('closing it from the list makes way for its question', !!asked);
    await m.run(`${dialog}.abortDialogs();`);
    await m.wait(400);
    const stayed = await m.run(`return gBrowser.tabs.filter((t) => t.label === 'Asks first' && !t.closing).length;`);
    check('and it stays open unless you say so', stayed === 2, String(stayed));
    await m.run(`gBrowser.tabs.filter((t) => t.label === 'Asks first').forEach((t) => gBrowser.removeTab(t, { animate: false, skipPermitUnload: true })); Services.prefs.clearUserPref('dom.require_user_interaction_for_beforeunload'); Services.prefs.setBoolPref('dom.disable_beforeunload', true);`);

    // ---- other shortcuts while it is open ----
    await open();
    await press('ctrl', 't');
    const newTab = await until(`return document.getElementById('nimbus-tabsearch').hidden && gBrowser.selectedBrowser.currentURI.spec.endsWith('newtab.html');`);
    await m.run(`gBrowser.removeTab(gBrowser.selectedTab, { animate: false });`);
    await open();
    await press('ctrl', 'l');
    const address = await until(`return document.getElementById('nimbus-tabsearch').hidden && gURLBar.focused;`);
    check('a new tab or the address field takes over from it', !!newTab && !!address, `Ctrl+T ${newTab}, Ctrl+L ${address}`);
    await m.run(`gBrowser.selectedBrowser.focus(); gNimbus.peek.open(arguments[0], Services.scriptSecurityManager.createNullPrincipal({}));`, [`${BASE}/p/Peeked`]);
    await open();
    await press('esc');
    const over = await m.run(`return [document.getElementById('nimbus-tabsearch').hidden, gNimbus.peek.isOpen];`);
    await m.run(`gNimbus.peek.close();`);
    check('over a peeked link, Escape closes the search and leaves the link', over[0] && over[1], over.join());

    // ---- less motion, light and dark, 200 tabs ----
    await open();
    const moving = await m.run(`return getComputedStyle(document.querySelector('.ts-card')).animationName;`);
    await shut();
    await m.run(`Services.prefs.setBoolPref('nimbus.motion', false);`);
    await open();
    const calm = await m.run(`return getComputedStyle(document.querySelector('.ts-card')).animationName;`);
    check('it holds still with Less motion', moving !== 'none' && calm === 'none', `${moving}, ${calm}`);
    await shut();
    await m.run(`Services.prefs.clearUserPref('nimbus.motion');`);

    // How far the text stands out from the panel, over white and over black.
    const contrast = () =>
      m.run(`const c = document.createElementNS('http://www.w3.org/1999/xhtml', 'canvas').getContext('2d', { willReadFrequently: true }); c.canvas.width = c.canvas.height = 1;
        const over = (base, ...tops) => { c.fillStyle = base; c.fillRect(0, 0, 1, 1); for (const t of tops) { c.fillStyle = t; c.fillRect(0, 0, 1, 1); } return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3); };
        const lum = (rgb) => { const [r, g, b] = rgb.map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
        const css = (q) => getComputedStyle(document.querySelector('#nimbus-tabsearch ' + q));
        const panel = css('.ts-card').backgroundColor; const row = css('.ts-row[aria-selected=true]').backgroundColor;
        let least = 99;
        for (const page of ['#fff', '#000']) for (const on of [[panel], [panel, row]]) for (const q of ['.ts-title', '.ts-site', '.ts-label']) {
          const [a, b] = [lum(over(page, ...on, css(q).color)), lum(over(page, ...on))].sort((x, y) => y - x);
          least = Math.min(least, (a + 0.05) / (b + 0.05));
        }
        return Math.round(least * 10) / 10;`);
    const lazy = (title, url, minutes) => [title, url, minutes];
    await m.run(`for (const [title, url, min] of arguments[0]) gBrowser.addTrustedTab(url, { createLazyBrowser: true, lazyTabTitle: title }).updateLastAccessed(Date.now() - min * 60000);`, [
      [lazy('Tide tables for the northern harbours and the islands beyond them, by month', 'https://tides.example.org/north', 3), lazy('Bread that rises overnight', 'https://recipes.example.com/bread', 4), lazy('Train times', 'https://trains.example.net/', 6), lazy('Train times', 'https://trains.example.net/', 40)],
    ]);
    await m.run(`gNimbus.workspaces.moveTab(gBrowser.tabs.find((t) => /^Bread/.test(t.label)), 'study');`);
    for (const [tone, scene] of [['light', 'meadow'], ['dark', 'dusk']]) {
      await m.run(`Services.prefs.setStringPref('nimbus.scene', arguments[0]);`, [scene]);
      await until(`return document.documentElement.getAttribute('nimbus-tone') === arguments[0];`, [tone]);
      await m.wait(1300);
      await open();
      await until(`return !document.querySelector('.ts-foot').hidden;`);
      await press('down');
      await m.wait(400);
      const least = await contrast();
      check(`${tone}: all its text reads on the panel`, least >= 4.5, `at least ${least} to 1`);
      const cut = await m.run(`const card = document.querySelector('.ts-card').getBoundingClientRect(); return [...document.querySelectorAll('#nimbus-tabsearch :is(.ts-row, .ts-action, .ts-field)')].filter((x) => { const r = x.getBoundingClientRect(); return r.left < card.left || r.right > card.right; }).length;`);
      check(`${tone}: nothing sticks out of it`, cut === 0, String(cut));
      if (SHOTS) await m.screenshot(path.join(SHOTS, `tabsearch-${tone}.png`));
      await shut();
    }

    await m.run(`const n = 200 - gBrowser.tabs.length; for (let i = 0; i < n; i++) gBrowser.addTrustedTab('https://site' + i + '.example.com/page/' + i, { createLazyBrowser: true, lazyTabTitle: 'Page number ' + i + ' about ' + ['tea', 'trains', 'tides', 'type'][i % 4] });`);
    await m.wait(500);
    const speed = await m.runAsync(`const done = arguments[arguments.length - 1]; (async () => {
      const search = await gNimbus.tabSearch; const times = []; const frame = () => new Promise((r) => requestAnimationFrame(r));
      let t = performance.now(); search.show(); search.list.getBoundingClientRect(); const opening = performance.now() - t;
      await frame();
      // Each text three times, and the best of them: other programs on the PC
      // can only make it look slower than it is.
      const f = search.field; const typed = ['t', 'tr', 'tra', 'trai', 'train', 'trai', 't', '', 'p', 'pa', 'page', 'page 1', '', 'site', 'tide', ''];
      const best = typed.map(() => Infinity);
      for (let round = 0; round < 3; round++) {
        for (const [i, text] of typed.entries()) {
          t = performance.now(); f.value = text; f.dispatchEvent(new Event('input')); search.list.getBoundingClientRect(); best[i] = Math.min(best[i], performance.now() - t);
          await frame();
        }
      }
      times.push(...best);
      const rows = search.list.querySelectorAll('.ts-row').length; const woken = gBrowser.tabs.filter((x) => /^Page number/.test(x.label) && x.linkedPanel).length;
      search.hide(); times.sort((a, b) => a - b);
      done({ tabs: gBrowser.tabs.length, rows, woken, opening: Math.round(opening), median: Math.round(times[times.length >> 1] * 10) / 10, worst: Math.round(times.at(-1) * 10) / 10 });
    })();`);
    // About 15 ms on a busy PC with 4 cores; the limits leave room for a slower one.
    check('with 200 tabs typing stays quick', speed.tabs === 200 && speed.rows >= 200 && speed.worst < 80 && speed.median < 40, JSON.stringify(speed));
    check('and none of them woke up', speed.woken === 0, String(speed.woken));
    const resting = await m.runAsync(`const done = arguments[arguments.length - 1]; gNimbus.tabSearch.then((s) => done([document.querySelectorAll('#nimbus-tabsearch .ts-row').length, s.rows.size, s.tabs.length, s.watched.length, s.timer]));`);
    check('closed, it keeps no rows and follows no tabs', resting.every((x) => !x), resting.join());

    await m.runAsync(`const done = arguments[arguments.length - 1]; const own = gBrowser.selectedTab; gBrowser.removeTabs(gBrowser.tabs.filter((x) => x !== own), { animate: false, suppressWarnAboutClosingWindow: true }); setTimeout(() => done(true), 300);`);
    await open();
    await press('del');
    await m.wait(500);
    const alone = await m.run(`return [gBrowser.tabs.length, gBrowser.selectedBrowser.currentURI.spec.split('/').pop(), document.getElementById('nimbus-tabsearch').hidden, document.activeElement.className];`);
    check("closing the window's last tab leaves a new tab, and the panel with the keys", alone.join() === '1,newtab.html,false,ts-input', alone.join());
    await shut();

    await m.run(`gNimbus.openSettings('shortcuts');`);
    const line = await until(`const doc = gBrowser.selectedBrowser.contentDocument; const k = doc && [...doc.querySelectorAll('.keys kbd')].find((x) => x.textContent === 'Ctrl+Shift+A'); return k && k.previousElementSibling.textContent;`);
    check('Settings lists the shortcut', line === 'Search tabs', String(line));

    const errs = await m.run(`return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /nimbus|tabsearch/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage + ' @ ' + x.sourceName.split('/').pop() + ':' + x.lineNumber);`);
    check('no errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  } catch (e) {
    check('no exceptions', false, e.stack);
  } finally {
    const failed = results.filter((r) => r.startsWith('FAIL')).length;
    console.log(results.join('\n'));
    console.log(`${results.length - failed} passed, ${failed} failed`);
    await m.quit();
    server.close();
    process.exitCode = failed ? 1 : 0;
  }
})();
