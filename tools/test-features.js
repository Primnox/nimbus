// End-to-end checks for layouts, pinned apps, settings, the find bar,
// consistency fixes and ad blocking, with screenshots along the way.
const { launch } = require('./marionette');

const SHOTS = 'D:/nimbus-fx/shots';
const results = [];
const check = (name, ok, info = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`);

(async () => {
  // Starts in the sidebar layout and walks through the others from there.
  const m = await launch({ prefs: { 'nimbus.media.systemSessions': false, 'nimbus.layout': 'sidebar' } });
  const run = (s, a) => m.run(s, a);
  const waitFor = async (fn, ms = 10000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      try {
        if (await fn()) return true;
      } catch {}
      await m.wait(250);
    }
    return false;
  };
  const rect = (sel) => run(`const el = document.querySelector(arguments[0]); if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right) };`, [sel]);
  const layout = async (mode) => {
    await run(`Services.prefs.setStringPref('nimbus.layout', arguments[0]);`, [mode]);
    await m.wait(900);
  };
  try {
    await m.wait(5000);
    await m.context('chrome');

    // ---- basics ----
    const errors = async () => run(`return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /nimbus/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage + ' @ ' + x.sourceName.split('/').pop() + ':' + x.lineNumber);`);
    check('starts without Nimbus errors', (await errors()).length === 0, (await errors()).join(' | '));
    check('painting shown', await waitFor(() => run(`return !!document.querySelector('#nimbus-atmo .atmo-paint');`)));
    check('new tab button reads New tab', (await run(`return document.getElementById('tabs-newtab-button').getAttribute('label');`)) === 'New tab');
    const main = await rect('sidebar-main');
    const tabBg = await rect('.tabbrowser-tab[selected] .tab-background');
    const field = await rect('#urlbar-container');
    check('tabs span the sidebar', tabBg && main && Math.abs(main.right - 6 - tabBg.right) <= 2, JSON.stringify({ main, tabBg }));
    check('tabs line up with the address field', tabBg && field && Math.abs(tabBg.x - field.x) <= 2 && Math.abs(tabBg.right - field.right) <= 2, JSON.stringify({ tabBg, field }));
    check('card frame hidden on new tab', await run(`return document.documentElement.hasAttribute('nimbus-blank') && getComputedStyle(document.getElementById('tabbrowser-tabbox')).boxShadow === 'none';`));
    check('search engine switch hidden at rest', await run(`const s = document.querySelector('#urlbar .searchmode-switcher'); return !!s && getComputedStyle(s).display === 'none';`));
    await m.screenshot(`${SHOTS}/fx2-sidebar.png`);

    // ---- compact ----
    await run(`document.getElementById('key_nimbusCompact').doCommand();`);
    await m.wait(900);
    check('Ctrl+Shift+B switches to compact', (await run(`return Services.prefs.getStringPref('nimbus.layout');`)) === 'compact');
    const rail = await rect('#sidebar-container');
    check('compact rail is narrow', rail && rail.w <= 64, JSON.stringify(rail));
    check('tabs show as icons', await run(`return !document.getElementById('tabbrowser-tabs').hasAttribute('expanded');`));
    check('rail search button shown', await run(`const b = document.getElementById('nimbus-rail-search'); return getComputedStyle(b).display !== 'none' && b.getBoundingClientRect().width > 0;`));
    await m.screenshot(`${SHOTS}/fx2-compact.png`);
    await run(`document.getElementById('nimbus-rail-search').click();`);
    await m.wait(600);
    const floating = await run(`const u = document.getElementById('urlbar'); const r = u.getBoundingClientRect(); const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return { focused: u.hasAttribute('focused'), w: Math.round(r.width), onTop: !!hit && u.contains(hit) };`);
    check('rail search opens the floating bar', floating.focused && floating.w > 400 && floating.onTop, JSON.stringify(floating));
    await run(`gURLBar.view.close(); gURLBar.handleRevert(); gBrowser.selectedBrowser.focus();`);
    await run(`document.getElementById('key_nimbusCompact').doCommand();`);
    await m.wait(900);
    check('Ctrl+Shift+B switches back', (await run(`return Services.prefs.getStringPref('nimbus.layout');`)) === 'sidebar');

    // ---- hidden ----
    await run(`document.getElementById('key_nimbusHide').doCommand();`);
    await m.wait(900);
    check('Ctrl+\\ hides the sidebar', (await run(`return Services.prefs.getStringPref('nimbus.layout');`)) === 'hidden');
    const off = await rect('#sidebar-container');
    check('sidebar is off screen', off && off.right <= 0, JSON.stringify(off));
    const card = await rect('#tabbrowser-tabbox');
    check('page fills the window', card && card.x <= 12, JSON.stringify(card));
    await run(`const e = document.getElementById('nimbus-edge'); e.dispatchEvent(new MouseEvent('mouseenter'));`);
    await m.wait(700);
    const peek = await rect('#sidebar-container');
    check('edge hover slides the sidebar in', peek && peek.x >= 8 && peek.x <= 12, JSON.stringify(peek));
    await m.screenshot(`${SHOTS}/fx2-hidden-peek.png`);
    await run(`gNimbus.setPeek(false);`);
    await m.wait(500);
    await run(`gURLBar.focus(); gURLBar.select();`);
    await m.wait(500);
    const hiddenBar = await run(`const u = document.getElementById('urlbar'); const r = u.getBoundingClientRect(); const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return { x: Math.round(r.x), w: Math.round(r.width), onTop: !!hit && u.contains(hit), winW: innerWidth };`);
    check('floating bar works while hidden', hiddenBar.onTop && hiddenBar.x > 0, JSON.stringify(hiddenBar));
    await run(`gURLBar.handleRevert(); gBrowser.selectedBrowser.focus();`);
    await run(`document.getElementById('nimbus-strip-toggle').click();`);
    await m.wait(900);
    check('strip button brings it back', (await run(`return Services.prefs.getStringPref('nimbus.layout');`)) === 'sidebar');

    // ---- top ----
    await layout('top');
    await m.wait(800);
    check('top layout uses horizontal tabs', (await run(`return Services.prefs.getBoolPref('sidebar.verticalTabs');`)) === false);
    check('tabs row shown', await run(`const t = document.getElementById('TabsToolbar'); return t.getBoundingClientRect().height > 20 && t.contains(document.getElementById('tabbrowser-tabs'));`));
    check('address bar across the top', await run(`return document.getElementById('nav-bar').parentNode.id === 'navigator-toolbox' && document.getElementById('nav-bar').getBoundingClientRect().width > 600;`));
    const topRail = await rect('#sidebar-container');
    const browserArea = await rect('#browser');
    check('apps float in a capsule at the left', topRail && topRail.w <= 56 && topRail.x <= 12 && topRail.h < browserArea.h - 100 && Math.abs(topRail.y + topRail.h / 2 - (browserArea.y + browserArea.h / 2)) <= 3, JSON.stringify({ topRail, browserArea }));
    const pill = await run(`const t = document.getElementById('nav-bar-customization-target'); const s = getComputedStyle(t); return { radius: s.borderTopLeftRadius, hasBack: t.contains(document.getElementById('back-button')), hasField: t.contains(document.getElementById('urlbar-container')) };`);
    check('navigation sits inside one address pill', pill.radius === '12px' && pill.hasBack && pill.hasField, JSON.stringify(pill));
    check('mini player moves to the toolbar', await run(`return document.getElementById('nimbus-mini').parentNode.id === 'nav-bar';`));
    await run(`document.getElementById('nimbus-sidebar-foot').append(document.getElementById('nimbus-mini')); const { NimbusMedia } = ChromeUtils.importESModule('chrome://browser/content/nimbus/NimbusMedia.sys.mjs'); NimbusMedia.notify();`);
    check('mini player puts itself back if moved', await waitFor(() => run(`return document.getElementById('nimbus-mini').parentNode.id === 'nav-bar';`), 4000));
    await m.screenshot(`${SHOTS}/fx2-top.png`);
    await layout('sidebar');
    await m.wait(800);
    check('back to vertical tabs', (await run(`return Services.prefs.getBoolPref('sidebar.verticalTabs');`)) === true);
    check('navigation back in the sidebar', await run(`return document.getElementById('nav-bar').parentNode.id === 'nimbus-sidebar-head';`));
    check('mini player back in the sidebar', await run(`return document.getElementById('nimbus-mini').parentNode.id === 'nimbus-sidebar-foot';`));
    const order = await run(`return [...document.querySelectorAll('#nav-bar-customization-target > *')].filter((el) => el.getBoundingClientRect().width > 0).map((el) => el.id).join(' ');`);
    check('toolbar order kept after switching', order.startsWith('back-button forward-button stop-reload-button'), order);

    // ---- pinned apps ----
    const apps = await run(`return [...document.querySelectorAll('#nimbus-apps .app')].map((b) => b.getAttribute('aria-label'));`);
    check('default apps in the sidebar', apps.join(',') === 'WhatsApp,Telegram,Messenger,Instagram,Add an app', apps.join(','));
    await run(`document.querySelector('#nimbus-apps .app[data-app="whatsapp"]').click();`);
    await m.wait(1000);
    const panel = await rect('#nimbus-app-panel');
    check('app opens in a side panel', panel && panel.w >= 400 && panel.w <= 440, JSON.stringify(panel));
    const side = await rect('#sidebar-container');
    const pageCard = await rect('#tabbrowser-tabbox');
    check('panel sits between the sidebar and the page', panel && side && pageCard && panel.x > side.right && panel.right < pageCard.x, JSON.stringify({ side, panel, pageCard }));
    check('app loads its site', await waitFor(() => run(`const b = document.querySelector('#nimbus-app-deck browser[nimbus-app="whatsapp"]'); return !!b && /whatsapp\\.com/.test(b.currentURI.spec);`), 20000));
    check('app button shows open', await run(`return document.querySelector('#nimbus-apps .app[data-app="whatsapp"]').classList.contains('open');`));
    await m.wait(3000);
    await m.screenshot(`${SHOTS}/fx2-app-panel.png`);
    await run(`document.querySelector('#nimbus-app-panel .app-head-btn[title="Close panel"]').click();`);
    await m.wait(400);
    check('panel closes, app keeps running', await run(`return document.getElementById('nimbus-app-panel').hidden && document.querySelector('#nimbus-apps .app[data-app="whatsapp"]').classList.contains('running');`));
    await m.runAsync(`const done = arguments[arguments.length - 1]; const { NimbusApps } = ChromeUtils.importESModule('chrome://browser/content/nimbus/NimbusApps.sys.mjs'); NimbusApps.add('example.com').then((a) => done(a && a.name));`);
    check('adding an app', await waitFor(() => run(`return [...document.querySelectorAll('#nimbus-apps .app')].some((b) => b.getAttribute('aria-label') === 'Example');`)));
    await m.runAsync(`const done = arguments[arguments.length - 1]; const { NimbusApps } = ChromeUtils.importESModule('chrome://browser/content/nimbus/NimbusApps.sys.mjs'); const a = NimbusApps.list.find((x) => x.name === 'Example'); NimbusApps.remove(a.id).then(() => done(true));`);
    check('removing an app', await waitFor(() => run(`return ![...document.querySelectorAll('#nimbus-apps .app')].some((b) => b.getAttribute('aria-label') === 'Example');`)));
    check('app right-click menu exists', await run(`return document.getElementById('nimbus-app-menu').querySelectorAll('menuitem').length === 7;`));

    // ---- settings ----
    await run(`openPreferences();`);
    check('menu Settings opens Nimbus settings', await waitFor(() => run(`return gBrowser.selectedBrowser.currentURI.spec === 'chrome://browser/content/nimbus/settings.html';`)));
    check('settings sections built', await waitFor(() => run(`const doc = gBrowser.selectedBrowser.contentDocument; return doc && doc.querySelectorAll('section.pane').length === doc.querySelectorAll('nav button, nav a').length && doc.querySelectorAll('section.pane').length >= 16;`)));
    await run(`const doc = gBrowser.selectedBrowser.contentDocument; [...doc.querySelectorAll('.card')].find((c) => c.textContent.startsWith('Compact')).click();`);
    await m.wait(800);
    check('layout card changes the layout', (await run(`return Services.prefs.getStringPref('nimbus.layout');`)) === 'compact');
    await layout('sidebar');
    await run(`const doc = gBrowser.selectedBrowser.contentDocument; [...doc.querySelectorAll('.card')].find((c) => c.textContent.startsWith('Mist')).click();`);
    await m.wait(800);
    check('theme card changes the theme', (await run(`return Services.prefs.getStringPref('nimbus.scene');`)) === 'tide');
    await run(`gBrowser.selectedBrowser.contentWindow.scrollTo(0, 0);`);
    await m.wait(1500);
    await m.screenshot(`${SHOTS}/fx2-settings.png`);
    check('a request for one pane opens that part of Nimbus settings', await (async () => {
      await run(`openPreferences('panePrivacy');`);
      return waitFor(() => run(`return gBrowser.selectedBrowser.currentURI.spec === 'chrome://browser/content/nimbus/settings.html#privacy';`));
    })());

    // ---- find bar ----
    await run(`gBrowser.selectedBrowser.fixupAndLoadURIString('https://example.com/', { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });`);
    await waitFor(() => run(`return gBrowser.selectedBrowser.currentURI.spec === 'https://example.com/';`));
    await m.wait(1500);
    await run(`gLazyFindCommand('onFindCommand');`);
    await m.wait(800);
    const fb = await run(`const f = gBrowser.getCachedFindBar(); if (!f || f.hidden) return null; const r = f.getBoundingClientRect(); const c = gBrowser.selectedBrowser.closest('.browserContainer').getBoundingClientRect(); return { right: Math.round(c.right - r.right), bottom: Math.round(c.bottom - r.bottom), w: Math.round(r.width), cw: Math.round(c.width) };`);
    check('find bar floats at the bottom right', fb && fb.right >= 10 && fb.right <= 24 && fb.bottom >= 10 && fb.bottom <= 24 && fb.w < fb.cw, JSON.stringify(fb));
    await run(`gBrowser.getCachedFindBar().close(true);`);

    // ---- ad blocking ----
    const engineReady = await waitFor(() => m.runAsync(`const done = arguments[arguments.length - 1]; const { NimbusAdblock } = ChromeUtils.importESModule('chrome://browser/content/nimbus/NimbusAdblock.sys.mjs'); done(!!NimbusAdblock.engine && NimbusAdblock.observing);`), 90000);
    check('ad blocking engine ready', engineReady);
    // A fresh tab, so the content context isn't left on a page that changed process.
    await run(`gBrowser.selectedTab = gBrowser.addTrustedTab('https://example.com/');`);
    await waitFor(() => run(`return gBrowser.selectedBrowser.currentURI.spec === 'https://example.com/' && !gBrowser.selectedBrowser.webProgress.isLoadingDocument;`));
    await m.wait(1500);
    // Marionette's content commands stay on the tab they started with, so point
    // them at the new one.
    await m.context('content');
    const handles = await m.send('WebDriver:GetWindowHandles');
    const list = handles.value || handles;
    await m.send('WebDriver:SwitchToWindow', { handle: list[list.length - 1] });
    const probe = (url) => m.runAsync(`const done = arguments[arguments.length - 1]; fetch(arguments[0], { mode: 'no-cors', cache: 'no-store' }).then(() => done('loaded'), () => done('blocked'));`, [url], 'content');
    // One that is only ever stopped; scripts like Google's ad tag get a stand-in,
    // which loads (test-adblock.js checks those).
    const AD = 'https://googleads.g.doubleclick.net/pagead/id';
    const ad = await probe(AD);
    const normal = await probe('https://www.iana.org/favicon.ico');
    check('ad request blocked', ad === 'blocked', ad);
    check('normal request loads', normal === 'loaded', normal);
    check('blocked count goes up', await m.runAsync(`const done = arguments[arguments.length - 1]; const { NimbusAdblock } = ChromeUtils.importESModule('chrome://browser/content/nimbus/NimbusAdblock.sys.mjs'); done(NimbusAdblock.count > 0);`));
    await m.runAsync(`const done = arguments[arguments.length - 1]; const { NimbusAdblock } = ChromeUtils.importESModule('chrome://browser/content/nimbus/NimbusAdblock.sys.mjs'); NimbusAdblock.setAllowed('example.com', true); done(true);`);
    check('allowed site loads ads', (await probe(AD)) === 'loaded');
    await m.runAsync(`const done = arguments[arguments.length - 1]; const { NimbusAdblock } = ChromeUtils.importESModule('chrome://browser/content/nimbus/NimbusAdblock.sys.mjs'); NimbusAdblock.setAllowed('example.com', false); done(true);`);
    check('engine cached in the profile', await m.runAsync(`const done = arguments[arguments.length - 1]; IOUtils.exists(PathUtils.join(PathUtils.profileDir, 'nimbus-adblock.bin')).then(done);`));
    check('context menu item added', await run(`return !!document.getElementById('nimbus-context-allow-ads');`));

    await run(`XULBrowserWindow.setOverLink('https://www.youtube.com/');`);
    await m.wait(400);
    const status = await run(`const l = document.getElementById('statuspanel-label'); const r = l.getBoundingClientRect(); const c = gBrowser.selectedBrowser.getBoundingClientRect(); return { left: Math.round(r.x - c.x), bottom: Math.round(c.bottom - r.bottom), radius: getComputedStyle(l).borderTopLeftRadius };`);
    check('link status is a pill in the corner', status.left === 12 && status.bottom === 12 && status.radius === '999px', JSON.stringify(status));
    await run(`XULBrowserWindow.setOverLink('');`);
    check('settings address stays clean', await (async () => {
      await run(`gNimbus.openSettings();`);
      await m.wait(1500);
      return run(`return gURLBar.value === '';`);
    })());
    check('no Nimbus errors after everything', (await errors()).length === 0, (await errors()).join(' | '));
  } catch (e) {
    check('no exceptions', false, e.stack);
  } finally {
    console.log(results.join('\n'));
    console.log(`${results.filter((r) => r.startsWith('PASS')).length} of ${results.length} passed`);
    await m.quit();
  }
})();
