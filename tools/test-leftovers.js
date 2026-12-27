// Firefox's leftovers: what Nimbus hides, renames or sends elsewhere. Preferences
// and links (nothing points at Mozilla, the support links open the Nimbus
// website), the default bookmarks of a new profile, Firefox's section links
// (every one opens Nimbus Settings; tools/test-settings.js has the full list),
// the start pages and about: redirects, the menu items Nimbus has no use for, the
// About entries, and Firefox's product names.
//
// Runs the browser from NIMBUS_EXE (see tools/marionette.js) on its own port
// and fresh profiles. NIMBUS_PORT (default 2951) and NIMBUS_PROFILES (a folder
// for the profiles, default the system temp folder) change where.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { launch } = require('./marionette');

const results = [];
const check = (name, ok, info = '') => {
  const line = `${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`;
  results.push(line);
  console.error('  ' + line);
};
const PORT = Number(process.env.NIMBUS_PORT) || 2951;
const PROFILES = process.env.NIMBUS_PROFILES || os.tmpdir();
const profile = (name) => path.join(PROFILES, `nimbus-leftovers-${name}`);

// Runs an async function body in the browser window and returns its result.
const call = (m, body) => m.runAsync(`const done = arguments[arguments.length - 1]; (async () => { ${body} })().then(done, (e) => done('ERR ' + e));`);

// Marionette runs page scripts in the tab it last switched to, so go to the
// newest one first.
async function inNewestTab(m, script) {
  await m.context('content');
  const handles = await m.send('WebDriver:GetWindowHandles');
  await m.send('WebDriver:SwitchToWindow', { handle: handles[handles.length - 1] });
  return m.run(script, [], 'content');
}

const HOME = 'https://primnox.github.io/nimbus/';
const ISSUES = 'https://github.com/Primnox/nimbus/issues';
const MOZILLA = /mozilla|firefox|nightly/i;

// 1. Preferences and links.
async function preferences(m) {
  const prefs = await call(m, `
    const b = (p) => Services.prefs.getBoolPref(p, null);
    return {
      fxa: b('identity.fxaccounts.enabled'), pxi: b('identity.fxaccounts.toolbar.pxiToolbarEnabled'),
      more: b('browser.preferences.moreFromMozilla'), illustration: b('browser.netError.illustration.enabled'),
      relay: Services.prefs.getStringPref('signon.firefoxRelay.feature', null),
      recommendations: b('extensions.htmlaboutaddons.recommendations.enabled'), discovery: b('browser.discovery.enabled'),
    };`);
  check('no Firefox account, toolbar products or "More from Mozilla"', prefs.fxa === false && prefs.pxi === false && prefs.more === false, JSON.stringify(prefs));
  check('no error-page illustrations, Relay or add-on recommendations', prefs.illustration === false && prefs.relay === 'disabled' && prefs.recommendations === false && prefs.discovery === false, JSON.stringify(prefs));

  const links = await call(m, `
    const f = (p) => Services.urlFormatter.formatURLPref(p);
    return { support: f('app.support.baseURL'), feedback: f('app.feedback.baseURL'), info: Services.prefs.getStringPref('toolkit.datacollection.infoURL', null), help: getHelpLinkURL('private-browsing-myths') };`);
  check('support links open the Nimbus website, the topic only after #', links.support === HOME + '#' && links.help === HOME + '#private-browsing-myths', JSON.stringify(links));
  check('feedback goes to the issues page', links.feedback === ISSUES, links.feedback);
  check('there is no privacy notice link', links.info === '', JSON.stringify(links.info));

  // Firefox's own settings page is gone (about:preferences opens Nimbus
  // Settings), so what is left to check is Nimbus Settings: no link in it to a
  // Mozilla page, and no page for Mozilla's products.
  const settings = await call(m, `
    const tab = gBrowser.addTrustedTab('chrome://browser/content/nimbus/settings.html#privacy');
    gBrowser.selectedTab = tab;
    await new Promise((r) => setTimeout(r, 4500));
    const doc = tab.linkedBrowser.contentDocument;
    const urls = [...doc.querySelectorAll('a[href]')].map((a) => a.href).filter((u) => /^https?:/.test(u));
    const out = { more: !doc.getElementById('category-more-from-mozilla') && !/More from Mozilla/.test(doc.body.textContent), built: !!doc.body.dataset.built, urls };
    gBrowser.removeTab(tab);
    return out;`);
  const urls = Array.isArray(settings.urls) ? settings.urls : [];
  check('Settings has no "More from Mozilla" page', settings.more === true && settings.built, JSON.stringify(settings.more));
  check('Settings links to no Mozilla support or privacy page', !urls.some((u) => /mozilla/.test(u)), urls.join(' '));

  // A connection error page has no Firefox illustration.
  await call(m, `gBrowser.selectedTab = gBrowser.addTrustedTab('http://127.0.0.1:2959/'); await new Promise((r) => setTimeout(r, 3500));`);
  const neterr = await inNewestTab(m, `const card = document.querySelector('net-error-card'); return { card: !!card, pictures: card && card.shadowRoot ? card.shadowRoot.querySelectorAll('img').length : -1 };`);
  await call(m, `gBrowser.removeTab(gBrowser.selectedTab);`);
  check('an error page shows no illustration', neterr && neterr.card === true && neterr.pictures === 0, JSON.stringify(neterr));

  // Firefox's fox and logos, by name, in every picture in the package:
  // tools/rebrand-art.py puts Nimbus's in their place. Kept: Firefox's logo
  // beside Chrome's in the developer tools, and an icon that shows no fox.
  const foxes = await call(m, `
    const NAME = /(^|[-_.])(fox|foxy|kit|mascot|firefox|mozilla)([-_.@]|$)|firefox-|^share-firefox/i;
    const KEPT = /images\\/browsers\\/firefox\\.svg$|\\/firefox-view\\.svg$|\\/nimbus\\//;
    const looked = [], left = [], icons = new Set();
    for (const dir of ['GreD', 'XCurProcD']) {
      const file = Services.dirsvc.get(dir, Ci.nsIFile);
      file.append('omni.ja');
      if (!file.exists()) continue;
      const zip = Cc['@mozilla.org/libjar/zip-reader;1'].createInstance(Ci.nsIZipReader);
      zip.open(file);
      for (const entry of zip.findEntries(null)) {
        const name = entry.split('/').pop();
        if (!/\\.(svg|png|webp|avif|gif|ico)$/.test(name) || !NAME.test(name) || KEPT.test(entry)) continue;
        const input = Cc['@mozilla.org/binaryinputstream;1'].createInstance(Ci.nsIBinaryInputStream);
        input.setInputStream(zip.getInputStream(entry));
        const data = input.readBytes(input.available());
        looked.push(entry);
        // The logo, a 256 pixel PNG of it, its GIF, or Nimbus's .ico.
        const png = data.startsWith('\\x89PNG') && data.charCodeAt(18) === 1 && data.charCodeAt(22) === 1;
        const gif = data.startsWith('GIF8') && /\\.gif$/.test(name) && data.length === 75783;
        if (/\\.ico$/.test(name)) icons.add(data);
        else if (/\\.svg$/.test(name) ? !/Nimbus/.test(data) : !png && !gif) left.push(entry);
      }
      zip.close();
    }
    return { looked: looked.length, left, icons: icons.size };`);
  check("none of Firefox's fox drawings or logos is left in the package", foxes.looked > 80 && foxes.left.length === 0 && foxes.icons <= 1, JSON.stringify(foxes));

  // Some whose names don't say what they show.
  const quiet = await call(m, `
    const left = [];
    for (const url of ['chrome://browser/skin/privatebrowsing/favicon.svg', 'chrome://browser/skin/privatebrowsing/pbm-logo.svg', 'chrome://browser/skin/illustrations/tab-groups.svg',
      'chrome://mozapps/skin/extensions/line.svg', 'chrome://browser/skin/trustpanel-graphic-enabled.svg']) {
      if (!/Nimbus/.test(await (await fetch(url)).text())) left.push(url);
    }
    return left;`);
  check('private windows, tab groups and the shield panel show no fox', quiet.length === 0, JSON.stringify(quiet));

  // Searches say nothing of Firefox, and still work.
  const searches = await call(m, `
    const { SearchService } = ChromeUtils.importESModule('moz-src:///toolkit/components/search/SearchService.sys.mjs');
    await SearchService.init();
    const out = {};
    for (const e of await SearchService.getVisibleEngines()) out[e.name] = [e.getSubmission('two words').uri.spec, e.getSubmission('two words', 'application/x-suggestions+json')?.uri.spec || '', e.getSubmission('', 'application/x-trending+json')?.uri.spec || ''];
    return out;`);
  const coded = Object.entries(searches).filter(([, [url]]) => /firefox|mozilla|=moz|=ffab/i.test(new URL(url).search));
  check("no search carries Mozilla's partner codes", Object.keys(searches).length > 3 && coded.length === 0, JSON.stringify(coded));
  check('and each still asks for what you typed', Object.values(searches).every(([url]) => /two(\+|%20)words/.test(url)), Object.values(searches).map(([u]) => u).join(' '));
  check('suggestions and trending searches from Google still come in the format the address bar reads', /client=firefox/.test(searches.Google?.[1] || '') && /client=firefox/.test(searches.Google?.[2] || ''), searches.Google?.slice(1).join(' '));

  // Nobody to send crash reports to, so nothing offers to.
  const crash = await call(m, `
    const { TabCrashHandler } = ChromeUtils.importESModule('resource:///modules/ContentCrashHandlers.sys.mjs');
    let address = '';
    try { address = Services.appinfo.QueryInterface(Ci.nsICrashReporter).serverURL?.spec || ''; } catch {}
    const box = gBrowser.getNotificationBox();
    const bars = box.allNotifications.length;
    await TabCrashHandler.showSubFrameNotification(gBrowser.selectedBrowser, 1, 'x');
    return { address, page: TabCrashHandler.onAboutTabCrashedLoad ? TabCrashHandler.onAboutTabCrashedLoad(gBrowser.selectedBrowser).hasReport : null, bars: box.allNotifications.length - bars, list: Services.prefs.getCharPref('breakpad.reportURL') };`);
  check('nothing offers to send a crash report', crash.address === '' && crash.page === false && crash.bars === 0 && crash.list === '', JSON.stringify(crash));

  // The country comes from the PC's own settings; Firefox asks a Mozilla server.
  const country = await call(m, `
    const { Region } = ChromeUtils.importESModule('resource://gre/modules/Region.sys.mjs');
    const asked = [];
    const watch = { observe(subject) { asked.push(subject.QueryInterface(Ci.nsIHttpChannel).URI.host); } };
    Services.obs.addObserver(watch, 'http-on-modify-request');
    Region._setCurrentRegion('');
    await Region._fetchRegion();
    Services.obs.removeObserver(watch, 'http-on-modify-request');
    return { set: Cc['@mozilla.org/intl/ospreferences;1'].getService(Ci.mozIOSPreferences).regionalPrefsLocales[0] || '', found: Region.current, zoneUS: Region._isUSTimezone(), url: Services.prefs.getCharPref('browser.region.network.url'), asked: asked.filter((h) => /location/.test(h)) };`);
  const place = /-([A-Z]{2})$/.exec(country.set)?.[1] || '';
  // Firefox takes "US" only from a PC in a US time zone.
  check('the country comes from the PC, not from a Mozilla server', country.url === '' && country.asked.length === 0 && country.found === (place === 'US' && !country.zoneUS ? '' : place), JSON.stringify(country));

  // Every address in the settings. Any of Mozilla's that isn't listed here is new.
  const addresses = await call(m, `
    const all = Services.prefs.getDefaultBranch('');
    return all.getChildList('').filter((p) => all.getPrefType(p) === all.PREF_STRING).map((p) => { try { return [p, all.getStringPref(p)]; } catch { return [p, '']; } })
      .filter(([, v]) => /(https?|wss?|chrome|about|moz-\\w+):/.test(v) && /mozilla\\.(org|com|net)|firefox\\.com|mozgcp|firefox-portal|mozilla[-.a-z]*fastly/i.test(v));`);
  const KNOWN = [
    // The add-on store, its updates and its list of harmful add-ons.
    /^extensions\.(getAddons|update|blocklist|abuseReport|addonAbuseReport)\./, /^browser\.(dictionaries\.download|search\.searchEngines)U?\.?(url|URL)$/, /^webextensions\.storage\.sync\.serverURL$/,
    // Lists of trackers and bad certificates, notifications from sites, video modules, and tools for web developers.
    /^services\.settings\./, /^browser\.safebrowsing\.provider\.mozilla\./, /^dom\.push\.serverURL$/, /^media\.gmp-manager\.url$/, /^devtools\./,
    // Features Nimbus has off: accounts and Sync, Monitor, Relay, VPN, the start page, suggestions, AI, tours, system add-ons, reports.
    /^identity\./, /^browser\.contentblocking\.report\./, /^signon\.firefoxRelay\./, /^browser\.ipProtection\./, /^browser\.newtabpage\./, /^browser\.topsites\.contile\./, /^browser\.urlbar\.merino\./,
    /^browser\.(ml|smartwindow|widgets|uitour)\./, /^extensions\.systemAddon\.update\.url$/, /^security\.certerrors\.mitm\.priming\.endpoint$/, /^(dap|toolkit\.shopping|toolkit\.telemetry\.dap)\./,
  ];
  const strangers = addresses.filter(([p]) => !KNOWN.some((k) => k.test(p)));
  check('no other setting has an address of Mozilla in it', Array.isArray(addresses) && addresses.length > 20 && strangers.length === 0, JSON.stringify(Array.isArray(addresses) ? strangers : addresses));
  const off = await call(m, `const on = (p) => Services.prefs.getBoolPref(p, false); return ['identity.fxaccounts.enabled', 'browser.contentblocking.report.monitor.enabled', 'browser.contentblocking.report.vpn.enabled', 'browser.newtabpage.activity-stream.showSponsoredTopSites',
    'browser.newtabpage.activity-stream.widgets.weather.enabled', 'browser.urlbar.quicksuggest.enabled', 'browser.uitour.enabled', 'extensions.systemAddon.update.enabled', 'security.certerrors.mitm.priming.enabled', 'places.semanticHistory.featureGate',
    'browser.smartwindow.enabled', 'extensions.widgets.generated.enabled', 'browser.topsites.useRemoteSetting', 'browser.shell.setDefaultGuidanceNotifications'].filter(on);`);
  check('and those features are off', Array.isArray(off) && off.length === 0, JSON.stringify(off));
  const quick = await call(m, `
    const { QuickActionsLoaderDefault } = ChromeUtils.importESModule('moz-src:///browser/components/urlbar/QuickActionsLoaderDefault.sys.mjs');
    const { ActionsProviderQuickActions } = ChromeUtils.importESModule('moz-src:///browser/components/urlbar/ActionsProviderQuickActions.sys.mjs');
    await QuickActionsLoaderDefault.load();
    const text = await (await fetch('moz-src:///browser/components/urlbar/QuickActionsLoaderDefault.sys.mjs')).text();
    return { view: !!ActionsProviderQuickActions.getAction?.('firefoxview'), help: !!ActionsProviderQuickActions.getAction?.('help'), sends: /mozilla\\.org\\/(products|kb)/.test(text) };`);
  check('typing "help" in the address bar opens Nimbus\'s site', quick.sends === false && quick.view === false && quick.help === true, JSON.stringify(quick));

  // The sidebar's tip about pinning tabs had one too.
  const tip = await call(m, `
    Services.prefs.setStringPref('nimbus.layout', 'sidebar');
    await new Promise((r) => setTimeout(r, 2500));
    const promo = document.querySelector('sidebar-pins-promo');
    const out = promo && promo.shadowRoot ? [...promo.shadowRoot.querySelectorAll('.icon-cell img')].map((i) => i.src.split('/').pop()) : null;
    Services.prefs.clearUserPref('nimbus.layout');
    await new Promise((r) => setTimeout(r, 1500));
    return { tip: out };`);
  check('the tip about pinned tabs shows no fox', Array.isArray(tip.tip) && tip.tip.length === 3 && !tip.tip.some((s) => /kit|fox-/.test(s)), JSON.stringify(tip));
}

// 2. A new profile has no Mozilla, Firefox or Nightly bookmarks.
async function bookmarks(m) {
  const tree = await call(m, `
    const { PlacesBrowserStartup } = ChromeUtils.importESModule('moz-src:///browser/components/places/PlacesBrowserStartup.sys.mjs');
    for (let i = 0; i < 60 && !PlacesBrowserStartup._placesBrowserInitComplete; i++) {
      await new Promise((r) => setTimeout(r, 500));
    }
    const root = await PlacesUtils.promiseBookmarksTree(PlacesUtils.bookmarks.rootGuid);
    const found = [];
    const walk = (n) => {
      if (n.guid !== PlacesUtils.bookmarks.rootGuid && !PlacesUtils.bookmarks.userContentRoots.includes(n.guid)) {
        found.push((n.title || '') + ' ' + (n.uri || ''));
      }
      (n.children || []).forEach(walk);
    };
    walk(root);
    const registry = Cc['@mozilla.org/chrome/chrome-registry;1'].getService(Ci.nsIChromeRegistry);
    const resolved = registry.convertChromeURL(Services.io.newURI('chrome://browser/content/default-bookmarks.html')).spec;
    return { done: PlacesBrowserStartup._placesBrowserInitComplete, roots: root.children.length, found, resolved };`);
  if (typeof tree === 'string') {
    throw new Error(tree);
  }
  check('the default bookmarks come from the Nimbus file', /nimbus\/default-bookmarks\.html$/.test(tree.resolved || ''), tree.resolved);
  check('a new profile has no Mozilla, Firefox or Nightly bookmarks', tree.done === true && tree.roots === 4 && !tree.found.some((b) => MOZILLA.test(b)), JSON.stringify(tree.found));
  check('a new profile has no default bookmarks at all', tree.found.length === 0, `${tree.found.length} found`);
}

// 3. Firefox's links into its settings: every one opens Nimbus Settings, at
// the section that holds what the link promises.
const SETTINGS = 'chrome://browser/content/nimbus/settings.html';
async function settingsLinks(m) {
  // Opens a section the way Firefox's own code does, and says where it landed.
  const land = (code) => call(m, `
    while (gBrowser.tabs.length > 1) {
      gBrowser.removeTab(gBrowser.tabs[gBrowser.tabs.length - 1]);
    }
    gBrowser.selectedTab = gBrowser.tabs[0];
    ${code}
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 250));
      const spec = gBrowser.selectedBrowser.currentURI.spec;
      if (/settings\.html|about:preferences|about:settings/.test(spec)) {
        return spec;
      }
    }
    return gBrowser.selectedBrowser.currentURI.spec;`);

  const nimbus = [
    ['privacy-trackingprotection', 'privacy'],
    ['privacy-sitedata', 'privacy'],
    ['paneSearch', 'search'],
    ['search', 'search'],
    ['general-migrate', 'search'],
    ['general-migrate-autoclose', 'search'],
    // These used to open Firefox's page.
    ['privacy-doh', 'privacy'],
    ['privacy-logins', 'passwords'],
    ['privacy-reports', 'privacy'],
    ['privacy-permissions-block-popups', 'permissions'],
    ['search-locationBar', 'search'],
    ['general-drm', 'media'],
    ['paneContainers', 'tabs'],
    ['paneHome', 'appearance'],
    ['privacy', 'privacy'],
  ];
  for (const [name, section] of nimbus) {
    const spec = await land(`openPreferences(${JSON.stringify(name)}, { origin: 'test' });`);
    check(`${name} opens Nimbus Settings, ${section}`, spec === `${SETTINGS}#${section}`, spec);
  }
  const plain = await land('openPreferences();');
  check('no section opens Nimbus Settings', plain === SETTINGS, plain);

  // The links people click go through the same function.
  const protections = await land("gProtectionsHandler.openPreferences('test');");
  check("the site protections panel's settings link opens Nimbus Settings, privacy", protections === `${SETTINGS}#privacy`, protections);
  const gear = await land("gBrowser.selectedBrowser.documentGlobal.openPreferences('paneSearch');");
  check("the search gear opens Nimbus Settings, search", gear === `${SETTINGS}#search`, gear);
  const bar = await land("gURLBar.parentController.openPreferences('search-locationBar');");
  check("the address bar's manage link opens Nimbus Settings, search", bar === `${SETTINGS}#search`, bar);
  const dnsLink = await land("gURLBar.parentController.openPreferences('paneSearch');");
  check('the address bar controller reaches Nimbus Settings too', dnsLink === `${SETTINGS}#search`, dnsLink);
  await call(m, 'while (gBrowser.tabs.length > 1) { gBrowser.removeTab(gBrowser.tabs[gBrowser.tabs.length - 1]); }');
}

// 4. Redirects: Firefox's start pages and Pocket pages open the Nimbus page
// whenever they load, and about:rights opens the licence.
const NEWTAB = 'chrome://browser/content/nimbus/newtab.html';
const LICENSE = 'https://github.com/Primnox/nimbus/blob/main/LICENSE';
async function redirects(m) {
  // Types an address into the address bar of a tab that shows Nimbus Settings,
  // as a person would, and reports where the tab ends up, every load that began
  // and what it left in the tab's history.
  const type = (address, settle = 3500) => call(m, `
    while (gBrowser.tabs.length > 1) {
      gBrowser.removeTab(gBrowser.tabs[gBrowser.tabs.length - 1]);
    }
    const tab = gBrowser.addTrustedTab(${JSON.stringify(SETTINGS)});
    gBrowser.selectedTab = tab;
    const browser = tab.linkedBrowser;
    await new Promise((r) => setTimeout(r, 1500));
    const starts = [];
    const { STATE_START, STATE_IS_DOCUMENT } = Ci.nsIWebProgressListener;
    const listener = {
      onStateChange(b, wp, req, flags) {
        if (b === browser && wp.isTopLevel && flags & STATE_START && flags & STATE_IS_DOCUMENT && req && req.URI) {
          starts.push(req.URI.spec);
        }
      },
    };
    gBrowser.addTabsProgressListener(listener);
    gURLBar.focus();
    gURLBar.value = ${JSON.stringify(address)};
    gURLBar.handleCommand(new KeyboardEvent('keydown', { key: 'Enter' }));
    await new Promise((r) => setTimeout(r, ${settle}));
    gBrowser.removeTabsProgressListener(listener);
    const history = browser.browsingContext.sessionHistory;
    const entries = [];
    for (let i = 0; i < history.count; i++) {
      entries.push(history.getEntryAtIndex(i).URI.spec);
    }
    const out = { url: browser.currentURI.spec, bar: gURLBar.value, starts, entries };
    gBrowser.removeTab(tab);
    return out;`);

  for (const address of ['about:home', 'about:newtab', 'about:welcome', 'about:pocket-saved', 'about:pocket-signup', 'about:pocket-home']) {
    const r = await type(address);
    const clean = !r.entries.some((e) => /^about:(home|newtab|welcome|pocket)/.test(e));
    check(`typing ${address} opens the Nimbus new tab`, r.url === NEWTAB && r.bar === '' && clean && r.entries[0] === SETTINGS, JSON.stringify(r));
  }
  // The licence is a page on GitHub, so it gets longer than the local pages do.
  const rights = await type('about:rights', 9000);
  check('typing about:rights opens the licence, and asks Mozilla for nothing', rights.url === LICENSE && rights.starts.includes(LICENSE) && !rights.starts.some((s) => /mozilla/.test(s)), JSON.stringify(rights));

  // A page that loads in a new tab, as from a link or a restored session, is sent on too.
  const linked = await call(m, `
    const tab = gBrowser.addTrustedTab('about:pocket-home');
    gBrowser.selectedTab = tab;
    await new Promise((r) => setTimeout(r, 3000));
    const first = tab.linkedBrowser.currentURI.spec;
    tab.linkedBrowser.fixupAndLoadURIString('about:newtab', { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });
    await new Promise((r) => setTimeout(r, 3000));
    const out = { first, second: tab.linkedBrowser.currentURI.spec, title: tab.linkedBrowser.contentTitle };
    gBrowser.removeTab(tab);
    return out;`);
  check('a Pocket page or about:newtab loaded some other way is sent to the Nimbus new tab', linked.first === NEWTAB && linked.second === NEWTAB && linked.title === 'New tab', JSON.stringify(linked));
  const stories = await call(m, `return [Services.prefs.getBoolPref('browser.newtabpage.activity-stream.feeds.section.topstories', null), Services.prefs.getBoolPref('browser.newtabpage.activity-stream.feeds.system.topstories', null)];`);
  check("Firefox's stories feeds are off", stories[0] === false && stories[1] === false, JSON.stringify(stories));

  // New tabs and the Home button were never about: pages, and still work.
  const opened = await call(m, `
    BrowserCommands.openTab();
    await new Promise((r) => setTimeout(r, 2500));
    const fresh = gBrowser.selectedBrowser.currentURI.spec;
    BrowserCommands.home();
    await new Promise((r) => setTimeout(r, 2500));
    const home = gBrowser.selectedBrowser.currentURI.spec;
    gBrowser.removeTab(gBrowser.selectedTab);
    return { fresh, home, bar: gURLBar.value };`);
  check('a new tab and the Home button open the Nimbus new tab', opened.fresh === NEWTAB && opened.home === NEWTAB, JSON.stringify(opened));

  // A private window opens the Nimbus page as its first tab, and later loads of Firefox's pages too.
  const priv = await call(m, `
    const win = OpenBrowserWindow({ private: true });
    await new Promise((r) => setTimeout(r, 7000));
    const first = win.gBrowser.selectedBrowser.currentURI.spec;
    const isPrivate = PrivateBrowsingUtils.isWindowPrivate(win);
    win.gBrowser.selectedBrowser.fixupAndLoadURIString('about:home', { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });
    await new Promise((r) => setTimeout(r, 3000));
    const later = win.gBrowser.selectedBrowser.currentURI.spec;
    win.close();
    return { isPrivate, first, later };`);
  check('a private window starts on the Nimbus new tab, and about:home there too', priv.isPrivate === true && priv.first === NEWTAB && priv.later === NEWTAB, JSON.stringify(priv));

  // With the Nimbus new tab turned off, Firefox's pages are left alone.
  await call(m, `Services.prefs.setBoolPref('nimbus.newtab', false);`);
  const off = await type('about:home');
  await call(m, `Services.prefs.clearUserPref('nimbus.newtab');`);
  check("with nimbus.newtab off, about:home is Firefox's", off.url === 'about:home', JSON.stringify(off));
}

// 5. Menus: nothing for Firefox View, Sync, sending to a device, Relay or
// Mozilla's feedback pages in the menu bar (Alt) or the hamburger, and
// About Nimbus opens Nimbus Settings > About.
const VERSION = /VERSION = "([0-9.]+)"/.exec(fs.readFileSync(path.join(__dirname, '../firefox/browser/nimbus/content/version.mjs'), 'utf8'))[1];
async function menus(m) {
  // What a person could see: the shown menu items and buttons whose label is
  // one of the leftovers. An item counts as gone when it, or what holds it
  // inside the menu or view, is hidden or not displayed.
  const GONE = `
    const shown = (el, boundary) => {
      for (let n = el; n && n !== boundary; n = n.parentElement) {
        if (n.hidden || getComputedStyle(n).display === 'none') {
          return false;
        }
      }
      return true;
    };
    const labelOf = (el) => (el.getAttribute('label') || el.label || (el.localName === 'toolbarbutton' || el.localName === 'moz-promo' ? el.textContent : '') || '').trim();
    const ITEMS = 'menuitem, menu, toolbarbutton, moz-promo, moz-button';
    const BAD = /^Firefox View$|Synced Tabs|Tabs From Other Devices|Mobile Bookmarks|Sync Bookmarks to Mobile|Switching to a New Device|Share Ideas and Feedback|Report Broken Site|Send (Page|Link|Tab)? ?to (Device|Mobile)|Send to (Device|Mobile)|Relay|Sign In|Turn on Sync|Sync Now|Reconnect to|migrate your data|new device/i;
    const leftovers = (root, boundary) => [...root.querySelectorAll(ITEMS)].filter((el) => BAD.test(labelOf(el)) && shown(el, boundary)).map((el) => el.id + ': ' + labelOf(el).slice(0, 40));`;

  // Each menu of the menu bar is opened, since Firefox changes its items as it
  // opens and a closed menu has no style to read.
  const bar = await call(m, `${GONE}
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const menubar = document.getElementById('main-menubar');
    const targets = ['menu_openFirefoxView', 'menu_tabsSidebar', 'sync-tabs-menuitem', 'bookmarksRemoteTabsPromo', 'menu_mobileBookmarks', 'helpSwitchDevice', 'feedbackPage', 'help_reportBrokenSite', 'sync-setup', 'sync-syncnowitem'];
    const found = [];
    const state = {};
    let opened = 0;
    for (const popup of menubar.querySelectorAll('menupopup')) {
      if (!popup.children.length) {
        continue;
      }
      const shownEvent = new Promise((r) => popup.addEventListener('popupshown', r, { once: true }));
      popup.openPopupAtScreen(200, 200, false);
      await Promise.race([shownEvent, wait(1500)]);
      opened++;
      found.push(...leftovers(popup, popup.parentElement));
      for (const id of targets) {
        const el = popup.querySelector('#' + id);
        if (el) {
          state[id] = !shown(el, popup.parentElement);
        }
      }
      const hiddenEvent = new Promise((r) => popup.addEventListener('popuphidden', r, { once: true }));
      popup.hidePopup();
      await Promise.race([hiddenEvent, wait(1000)]);
    }
    return { found, state, opened, targets };`);
  check('the menu bar (Alt) has none of them', Array.isArray(bar.found) && bar.found.length === 0 && bar.opened > 5, JSON.stringify(bar.found) + ` ${bar.opened} menus opened`);
  check('each menu bar entry for them is there, and hidden', !!bar.state && bar.targets.every((id) => bar.state[id] === true), JSON.stringify(bar.targets && bar.targets.filter((id) => !bar.state || bar.state[id] !== true)));

  // The hamburger: the main view, then the views that are built when first opened.
  const burger = await call(m, `${GONE}
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const found = {};
    const seen = {};
    await PanelUI.show();
    await wait(800);
    found.main = leftovers(document.getElementById('appMenu-mainView'), document.getElementById('appMenu-mainView'));
    for (const [name, button] of [['help', 'appMenu-help-button2'], ['history', 'appMenu-history-button'], ['bookmarks', 'appMenu-bookmarks-button'], ['more', 'appMenu-more-button2']]) {
      document.getElementById(button).click();
      await wait(1000);
      const view = document.querySelector('panelview[visible]');
      found[name] = view ? leftovers(view, view) : ['no view'];
      if (name === 'help' && view) {
        seen.help = [...view.querySelectorAll('toolbarbutton, toolbarseparator, moz-promo')].filter((el) => shown(el, view)).map((el) => (el.localName === 'toolbarseparator' ? '---' : el.id));
      }
      PanelUI.hide();
      await wait(500);
      await PanelUI.show();
      await wait(600);
    }
    PanelUI.hide();
    const gone = ['appMenu-report-broken-site-button', 'appMenu_feedbackPage', 'appMenu-nova-switch-device-promo'].map((id) => [id, !!document.getElementById(id), document.getElementById(id) ? !shown(document.getElementById(id), document.documentElement) : null]);
    return { found, seen, gone };`);
  const burgerLeft = burger && burger.found ? Object.values(burger.found).flat() : ['no result'];
  check('the hamburger and its Help, History, Bookmarks and More Tools views have none of them', burgerLeft.length === 0, JSON.stringify(burger && burger.found));
  const help = (burger && burger.seen && burger.seen.help) || [];
  check('Help has no Report Broken Site, Share Ideas or migrate card, and keeps Get Help and About', !!burger.gone && burger.gone.every(([, exists, gone]) => exists && gone) && help.includes('appMenu_menu_openHelp') && help.includes('appMenu_aboutName'), JSON.stringify([burger.gone, help]));
  const gaps = help.some((x, i, all) => x === '---' && (all[i + 1] === '---' || i === all.length - 1));
  check("Help has no empty gaps between its lines", help.length > 0 && !gaps, help.join(' '));

  // The page's own menus and panels.
  const context = await call(m, `${GONE}
    const ids = ['context_sendTabToDevice', 'context-sendlinktodevice', 'context-sendpagetodevice', 'use-relay-mask', 'share-panel-send-to-device', 'protections-popup-report-broken-site-button'];
    return ids.map((id) => [id, !document.getElementById(id) || !shown(document.getElementById(id), document.documentElement)]);`);
  check('no Send to Device, Relay mask or Report Broken Site in the right-click menus and panels', Array.isArray(context) && context.every(([, gone]) => gone), JSON.stringify(context));

  // About Nimbus opens Nimbus Settings > About, from the menu bar and the hamburger.
  const about = async (open) => {
    const spec = await call(m, `
      while (gBrowser.tabs.length > 1) {
        gBrowser.removeTab(gBrowser.tabs[gBrowser.tabs.length - 1]);
      }
      gBrowser.selectedTab = gBrowser.tabs[0];
      ${open}
      await new Promise((r) => setTimeout(r, 3000));
      return [gBrowser.selectedBrowser.currentURI.spec, !!Services.wm.getMostRecentWindow('Browser:About')];`);
    const text = await inNewestTab(m, "const about = document.getElementById('pane-about'); return about ? about.innerText : null;");
    return { spec, text };
  };
  const fromBar = await about("document.getElementById('aboutName').doCommand();");
  check("Help > About Nimbus opens Settings > About, not Firefox's window", !!fromBar.spec && fromBar.spec[0] === `${SETTINGS}#about` && fromBar.spec[1] === false, JSON.stringify(fromBar.spec));
  check("and Settings > About shows Nimbus's version", typeof fromBar.text === 'string' && fromBar.text.includes(`Version ${VERSION}`), JSON.stringify(fromBar.text));
  const fromBurger = await about(`
    await PanelUI.show();
    await new Promise((r) => setTimeout(r, 800));
    document.getElementById('appMenu-help-button2').click();
    await new Promise((r) => setTimeout(r, 1000));
    document.getElementById('appMenu_aboutName').click();`);
  check("the hamburger's About Nimbus does the same", !!fromBurger.spec && fromBurger.spec[0] === `${SETTINGS}#about` && fromBurger.spec[1] === false, JSON.stringify(fromBurger.spec));
  await call(m, 'PanelUI.hide(); while (gBrowser.tabs.length > 1) { gBrowser.removeTab(gBrowser.tabs[gBrowser.tabs.length - 1]); }');
}

// 6. Firefox's product names: the browser's own features are Nimbus's, and the
// Mozilla services it doesn't offer lose the Firefox or Mozilla in their names.
async function brandNames(m) {
  const NAMED = /Firefox (Home|View|Suggest|Labs|Profiler|Translations|Monitor|Relay)|Mozilla (VPN|Monitor)/;
  const messages = await call(m, `
    const l10n = new Localization(['branding/brand.ftl', 'toolkit/branding/brandings.ftl', 'browser/preferences/preferences.ftl', 'browser/firefoxView.ftl', 'browser/menubar.ftl'], true);
    const ids = ['home-mode-choice-default-fx', 'menu-tools-firefox-view', 'firefoxview-page-title'];
    const formatted = l10n.formatMessagesSync(ids.map((id) => ({ id })));
    return Object.fromEntries(ids.map((id, i) => [id, formatted[i] && (formatted[i].value || (formatted[i].attributes.find((a) => a.name === 'label') || {}).value)]));`);
  check('Settings > Home says "Nimbus Home (Default)" for new tabs', messages['home-mode-choice-default-fx'] === 'Nimbus Home (Default)', JSON.stringify(messages));
  check('the Tools menu entry and the page for Firefox View say Nimbus View', messages['menu-tools-firefox-view'] === 'Nimbus View' && /^Nimbus View/.test(messages['firefoxview-page-title'] || ''), JSON.stringify(messages));

  // The text a person can see on the pages where these names appeared.
  const sweep = async (url) => {
    await call(m, `gBrowser.selectedTab = gBrowser.addTrustedTab(${JSON.stringify(url)}); await new Promise((r) => setTimeout(r, 4500));`);
    const texts = await inNewestTab(m, `
      const out = [document.title];
      const walk = (root) => {
        for (const el of root.querySelectorAll('*')) {
          if (el.shadowRoot) {
            walk(el.shadowRoot);
          }
          const parent = el.parentElement;
          const visible = el.checkVisibility && (el.checkVisibility() || (el.tagName === 'OPTION' && parent && parent.checkVisibility()));
          if (visible && !['SCRIPT', 'STYLE', 'LINK', 'TEMPLATE'].includes(el.tagName)) {
            for (const n of el.childNodes) {
              if (n.nodeType === 3 && n.textContent.trim()) {
                out.push(n.textContent.trim());
              }
            }
            for (const a of ['label', 'title', 'description', 'heading', 'placeholder', 'aria-label']) {
              if (el.getAttribute(a)) {
                out.push(el.getAttribute(a));
              }
            }
          }
        }
      };
      walk(document);
      return out;`);
    await call(m, 'gBrowser.removeTab(gBrowser.selectedTab);');
    return Array.isArray(texts) ? texts : [];
  };
  // Firefox's settings page is gone; its names are checked through the strings
  // above, and Nimbus Settings has none of them.
  const pages = {
    'about:firefoxview': /Nimbus View/,
    'about:logging': /the Profiler/,
  };
  for (const [url, expected] of Object.entries(pages)) {
    const texts = await sweep(url);
    const old = texts.filter((s) => NAMED.test(s));
    check(`${url} shows the new names and none of Firefox's`, texts.length > 5 && old.length === 0 && texts.some((s) => expected.test(s)), old.length ? 'still: ' + old.join(' | ') : `${texts.length} texts; wanted ${expected}`);
  }
}

(async () => {
  let m = await launch({ profile: profile('a'), port: PORT, args: ['-purgecaches'], prefs: { 'nimbus.media.systemSessions': false } });
  try {
    await m.wait(5000);
    await preferences(m);
    await bookmarks(m);
    await settingsLinks(m);
    await redirects(m);
    await menus(m);
    await brandNames(m);
  } catch (e) {
    check('test run', false, String(e && e.stack ? e.stack : e));
  } finally {
    await m.quit();
  }
  console.log(results.join('\n'));
  process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
})();
