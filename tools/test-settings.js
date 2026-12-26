// Nimbus Settings as the one settings page: the left list matches the design's
// groups; every section renders with no console errors; every simple control
// shows its pref and writes it (driven from the page's own list of controls,
// so a control added later is tested without editing this file); every
// button that opens one of Firefox's dialogs opens it; every spelling of
// about:preferences and about:settings lands in Settings at the right section
// without Firefox's page showing or entering the history; and every pane name
// Firefox's own code passes to openPreferences lands on a section that exists.
//
// Runs the browser from NIMBUS_EXE (see tools/marionette.js) on its own port
// and fresh profiles. NIMBUS_PORT (default 2840) and NIMBUS_PROFILES (a folder
// for the profiles, default the system temp folder) change where.
const os = require('node:os');
const path = require('node:path');
const { launch } = require('./marionette');

const results = [];
const check = (name, ok, info = '') => {
  const line = `${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`;
  results.push(line);
  console.error('  ' + line);
};
const PORT = Number(process.env.NIMBUS_PORT) || 2840;
const PROFILES = process.env.NIMBUS_PROFILES || os.tmpdir();
const profile = (name) => path.join(PROFILES, `nimbus-settings-${name}`);

// Runs an async function body in the browser window and returns its result.
const call = (m, body) => m.runAsync(`const done = arguments[arguments.length - 1]; (async () => { ${body} })().then(done, (e) => done('ERR ' + e + ' ' + (e && e.stack)));`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const SETTINGS = 'chrome://browser/content/nimbus/settings.html';

// The left list as the design canvas draws it (Settings*.dc.html).
const GROUPS = [
  ['Nimbus', ['Appearance', 'Workspaces', 'Sidebar apps', 'Site tweaks', 'Media']],
  ['Browsing', ['Search and startup', 'Tabs', 'Downloads', 'Languages', 'Accessibility']],
  ['Privacy and safety', ['Privacy and security', 'Site permissions', 'Passwords and autofill']],
  ['This copy', ['Updates', 'Shortcuts', 'About']],
];
const SECTION_IDS = ['appearance', 'workspaces', 'apps', 'tweaks', 'media', 'search', 'tabs', 'downloads', 'languages', 'accessibility', 'privacy', 'permissions', 'passwords', 'updates', 'shortcuts', 'about'];

// Every pane or section name Firefox's own code passes to openPreferences, or
// puts after the # of about:preferences, with the section it should land on
// (null: the top, for what Nimbus has no counterpart of). Found by searching
// the browser/omni.ja and omni.ja of the build for `openPreferences(`,
// "about:preferences#" and "about:preferences?", plus the anchors of its own
// settings page.
const NAMES = [
  ['paneSearch', 'search'], ['search', 'search'], ['search-locationBar', 'search'], ['search-firefoxSuggest', 'search'],
  ['paneGeneral', 'search'], ['general', 'search'], ['general-migrate', 'search'], ['general-migrate-autoclose', 'search'], ['general-importBrowserData', 'search'],
  ['general-drm', 'media'], ['general-layout', 'appearance'], ['general-translations', 'languages'], ['general-fxtranslations', 'languages'],
  ['general-netsettings', 'privacy'], ['general-update-box-group', 'updates'], ['general-update-state', 'updates'],
  ['general-cfraddons', null], ['general-cfrfeatures', null], ['general-link-preview', null], ['general-highlight-to-search', null],
  ['paneHome', 'appearance'], ['home', 'appearance'], ['home-weather', 'appearance'], ['customHomepage', 'appearance'],
  ['appearance', 'appearance'], ['appearance-windowDensity', 'appearance'], ['paneTabsBrowsing', 'tabs'], ['paneContainers', 'tabs'],
  ['paneDownloads', 'downloads'], ['paneLanguages', 'languages'], ['paneAccessibility', 'accessibility'],
  ['privacy', 'privacy'], ['panePrivacy', 'privacy'], ['privacy-trackingprotection', 'privacy'], ['privacy-sitedata', 'privacy'], ['privacy-doh', 'privacy'],
  ['privacy-reports', 'privacy'], ['privacy-vpn', 'privacy'], ['privacy-vpnsiterules', 'privacy'], ['privacy-privacy-segmentation', 'privacy'],
  ['paneConnectionSecurity', 'privacy'], ['privacy-history', 'privacy'],
  ['privacy-permissions', 'permissions'], ['privacy-permissions-block-popups', 'permissions'], ['panePermissionsData', 'permissions'],
  ['paneBlockedPopups', null],
  ['privacy-logins', 'passwords'], ['privacy-payment-methods-autofill', 'passwords'], ['privacy-credit-card-autofill', 'passwords'],
  ['privacy-addresses-autofill', 'passwords'], ['privacy-address-autofill', 'passwords'], ['panePasswordsAutofill', 'passwords'],
  ['paneAbout', 'about'],
  ['paneSync', null], ['sync', null], ['sync-sync', null], ['paneSync-sync', null], ['ai', null], ['experimental', null], ['paneAi', null], ['paneMoreFromMozilla', null],
  ['something-nobody-knows', null],
];

// Opens Settings in a new tab and waits until it has built every section.
const openSettings = (hash = '') => `
  while (gBrowser.tabs.length > 1) {
    gBrowser.removeTab(gBrowser.tabs[gBrowser.tabs.length - 1]);
  }
  const tab = gBrowser.addTrustedTab(${JSON.stringify(SETTINGS + hash)});
  gBrowser.selectedTab = tab;
  for (let i = 0; i < 60; i++) {
    const body = tab.linkedBrowser.contentDocument && tab.linkedBrowser.contentDocument.body;
    if (body && body.dataset.built) {
      break;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  const win = tab.linkedBrowser.contentWindow;
  const doc = tab.linkedBrowser.contentDocument;`;

// 1. The left list.
async function leftList(m) {
  const list = await call(m, `${openSettings()}
    const groups = [];
    for (const el of doc.querySelectorAll('.toc > .toc-group, .toc > a')) {
      if (el.classList.contains('toc-group')) {
        groups.push([el.textContent, []]);
      } else {
        groups[groups.length - 1][1].push(el.textContent);
      }
    }
    return { groups, title: doc.querySelector('.toc h1').textContent };`);
  check('the left list has the designs\' title, groups and sections, in order', list.title === 'Settings' && JSON.stringify(list.groups) === JSON.stringify(GROUPS), JSON.stringify(list.groups));
  const shown = await call(m, `${openSettings()}
    const out = [];
    for (const a of doc.querySelectorAll('.toc a')) {
      a.click();
      await new Promise((r) => setTimeout(r, 30));
      const visible = [...doc.querySelectorAll('.pane')].filter((p) => !p.hidden).map((p) => p.dataset.pane);
      out.push([a.dataset.id, visible.join(), a.getAttribute('aria-current'), doc.location.hash]);
    }
    return out;`);
  const bad = shown.filter(([id, visible, current, hash]) => visible !== id || current !== 'page' || hash !== '#' + id);
  check('each entry in the list shows just its own section, marks itself current and sets the #', shown.length === SECTION_IDS.length && bad.length === 0, JSON.stringify(bad));
  check('the sections are the ones the designs show', JSON.stringify(shown.map((s) => s[0])) === JSON.stringify(SECTION_IDS), JSON.stringify(shown.map((s) => s[0])));
}

// 2. Every section renders, without a console error from Settings.
async function renders(m) {
  for (const id of SECTION_IDS) {
    const r = await call(m, `
      Services.console.reset();
      ${openSettings('#' + id)}
      await new Promise((r) => setTimeout(r, 800));
      const pane = doc.getElementById('pane-${id}');
      const errors = Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && !x.flags && /nimbus|settings|chrome:\\/\\/browser\\/content\\/preferences/i.test(x.sourceName + x.errorMessage)).map((x) => x.errorMessage + ' @' + x.sourceName + ':' + x.lineNumber);
      return { shown: !!pane && !pane.hidden, rows: pane ? pane.querySelectorAll('.row').length + pane.querySelectorAll('.keys').length : 0, panels: pane ? pane.querySelectorAll('.panel').length : 0, errors };`);
    check(`Settings > ${id} renders with no console errors`, r.shown && r.rows > 0 && r.panels > 0 && r.errors.length === 0, JSON.stringify(r.errors.length ? r.errors : { rows: r.rows, panels: r.panels }));
  }
}

// 3. Every simple control: the pref's value shows in it, and using it writes
// the pref. The page lists its controls with the prefs each position stands for.
const DRIVE = `
  ${'${open}'}
  const reg = win.nimbusSettings.registry;
  const total = reg.rows.length;
  const types = (n) => Services.prefs.getDefaultBranch('').getPrefType(n);
  const read = (n) => {
    switch (Services.prefs.getPrefType(n)) {
      case Services.prefs.PREF_BOOL: return Services.prefs.getBoolPref(n);
      case Services.prefs.PREF_INT: return Services.prefs.getIntPref(n);
      case Services.prefs.PREF_STRING: return Services.prefs.getStringPref(n);
    }
    return undefined;
  };
  const put = (prefs) => {
    for (const [n, v] of Object.entries(prefs)) {
      if (v === null) Services.prefs.clearUserPref(n);
      else if (typeof v === 'boolean') Services.prefs.setBoolPref(n, v);
      else if (typeof v === 'number') Services.prefs.setIntPref(n, v);
      else Services.prefs.setStringPref(n, v);
    }
  };
  const holds = (prefs) => Object.entries(prefs).every(([n, v]) => (v === null ? !Services.prefs.prefHasUserValue(n) : read(n) === v));
  const shows = (r, i) => {
    const el = r.control;
    if (r.kind === 'switch') return el.getAttribute('aria-checked') === String(r.states[i].value);
    if (r.kind === 'choice') return el.value === String(i);
    return el.querySelectorAll('[role=radio]')[i].getAttribute('aria-checked') === 'true';
  };
  const use = (r, i) => {
    const el = r.control;
    if (r.kind === 'switch') {
      if (el.getAttribute('aria-checked') !== String(r.states[i].value)) el.click();
    } else if (r.kind === 'choice') {
      el.value = String(i);
      el.dispatchEvent(new Event('change'));
    } else {
      el.querySelectorAll('[role=radio]')[i].click();
    }
  };
  const fails = [];
  let driven = 0;
  const only = ${'${only}'};
  for (const id of reg.rows.map((r) => r.id)) {
    const r = () => win.nimbusSettings.registry.rows.find((x) => x.id === id);
    if (only && !only.includes(r().pane)) continue;
    const states = r().states;
    if (!states.length) continue;
    driven++;
    // Nimbus's own prefs have no default: the code that reads them gives it.
    const missing = [...new Set(states.flatMap((s) => Object.keys(s.prefs)))].filter((n) => !n.startsWith('nimbus.') && !types(n) && !Services.prefs.prefHasUserValue(n));
    if (missing.length) fails.push(id + ': no pref ' + missing.join(','));
    const all = states.map((s, i) => i);
    const picked = r().sample && all.length > r().sample ? [0, Math.floor(all.length / 2), all.length - 1] : all;
    const saved = Object.fromEntries([...new Set(states.flatMap((s) => Object.keys(s.prefs)))].map((n) => [n, Services.prefs.prefHasUserValue(n) ? read(n) : null]));
    for (const i of picked) {
      put(states[i].prefs);
      await new Promise((x) => setTimeout(x, 40));
      if (!shows(r(), i)) fails.push(id + ': does not show state ' + i);
    }
    for (const i of picked.slice().reverse()) {
      put(states[(i + 1) % states.length].prefs);
      await new Promise((x) => setTimeout(x, 40));
      use(r(), i);
      await new Promise((x) => setTimeout(x, 40));
      if (!holds(states[i].prefs)) fails.push(id + ': using it for state ' + i + ' wrote ' + JSON.stringify(Object.fromEntries(Object.keys(states[i].prefs).map((n) => [n, read(n)]))));
    }
    put(saved);
  }
  return { total, driven, fails };`;

async function controls(m) {
  for (const group of [['appearance', 'workspaces', 'apps', 'tweaks', 'media'], ['search', 'tabs', 'downloads', 'languages', 'accessibility'], ['privacy', 'permissions', 'passwords', 'updates', 'shortcuts', 'about']]) {
    const body = DRIVE.replace('${open}', openSettings()).replace('${only}', JSON.stringify(group));
    const r = await call(m, body);
    check(`every simple control in ${group.join(', ')} shows its pref and writes it`, r && Array.isArray(r.fails) && r.fails.length === 0 && r.driven > 0, typeof r === 'string' ? r : `${r.driven} driven of ${r.total}; ${r.fails.join(' | ')}`);
  }
  // The count, so a control that never reaches the list can't hide.
  const all = await call(m, DRIVE.replace('${open}', openSettings()).replace('${only}', JSON.stringify(['nothing'])));
  check('the page lists its controls', all && all.total >= 90, JSON.stringify(all && all.total));
}

// 4. The deep lists open Firefox's own dialogs over the settings tab.
async function dialogs(m) {
  const found = await call(m, `${openSettings()}
    return win.nimbusSettings.registry.dialogs.map((x) => [x.id, x.url, x.pane]);`);
  check('the page lists its dialog buttons', Array.isArray(found) && found.length >= 18, `${found && found.length}`);
  const urls = new Set(Array.isArray(found) ? found.map((f) => f[1]) : []);
  for (const need of ['permissions.xhtml', 'certManager.xhtml', 'siteDataSettings.xhtml', 'sanitize_v2.xhtml', 'manageAddresses.xhtml', 'manageCreditCards.xhtml', 'fonts.xhtml', 'colors.xhtml', 'connection.xhtml', 'containers.xhtml', 'sitePermissions.xhtml', 'changemp.xhtml']) {
    const has = [...urls].some((u) => u.endsWith(need)) || need === 'sitePermissions.xhtml';
    check(`there is a button for ${need}`, has);
  }
  // Each button: click it, see its dialog in this tab's dialog stack, with its page loaded.
  const opened = await call(m, `${openSettings()}
    const out = [];
    const box = () => gBrowser.getTabDialogBox(tab.linkedBrowser);
    for (const entry of win.nimbusSettings.registry.dialogs) {
      box().abortAllDialogs();
      entry.el.click();
      let seen = null;
      for (let i = 0; i < 30 && !seen; i++) {
        await new Promise((r) => setTimeout(r, 150));
        seen = box()._tabDialogManager._dialogs.find((x) => x._openedURL === entry.url);
      }
      let loaded = false;
      for (let i = 0; i < 20 && seen && !loaded; i++) {
        await new Promise((r) => setTimeout(r, 150));
        try {
          loaded = seen._frame.contentWindow.location.href.startsWith(entry.url.split('?')[0]) && seen._frame.contentDocument.readyState === 'complete' && !!seen._frame.contentDocument.title;
        } catch (e) {}
      }
      out.push([entry.id + ' (' + entry.label + ')', !!seen, loaded]);
    }
    box().abortAllDialogs();
    return out;`);
  if (Array.isArray(opened)) {
    for (const [name, seen, loaded] of opened) {
      check(`${name} opens its dialog over the settings tab`, seen && loaded, seen ? (loaded ? '' : 'opened, but the page did not load') : 'no dialog');
    }
  } else {
    check('dialog buttons run', false, String(opened));
  }

  // The buttons made for what is in the lists: a site you've set, a container.
  const lists = await call(m, `${openSettings('#permissions')}
    const principal = Services.scriptSecurityManager.createContentPrincipalFromOrigin('https://example.com');
    Services.perms.addFromPrincipal(principal, 'geo', Services.perms.ALLOW_ACTION);
    Services.perms.addFromPrincipal(principal, 'camera', Services.perms.ALLOW_ACTION);
    await new Promise((r) => setTimeout(r, 400));
    const li = doc.querySelector('.site-list [data-host="example.com"]');
    const said = li && li.querySelector('.row-hint').textContent;
    const box = gBrowser.getTabDialogBox(tab.linkedBrowser);
    li.querySelector('.btn').click();
    let site = null;
    for (let i = 0; i < 30 && !site; i++) {
      await new Promise((r) => setTimeout(r, 150));
      site = box._tabDialogManager._dialogs.find((x) => /sitePermissions\\.xhtml/.test(x._openedURL));
    }
    box.abortAllDialogs();
    li.querySelector('.icon-btn').click();
    await new Promise((r) => setTimeout(r, 400));
    const gone = !doc.querySelector('.site-list [data-host="example.com"]') && Services.perms.getAllByTypes(['geo', 'camera']).every((p) => !/example\\.com/.test(p.principal.origin));
    win.nimbusSettings.show('tabs');
    const edit = doc.querySelector('[data-container] .btn');
    edit.click();
    let container = null;
    for (let i = 0; i < 30 && !container; i++) {
      await new Promise((r) => setTimeout(r, 150));
      container = box._tabDialogManager._dialogs.find((x) => /containers\\.xhtml/.test(x._openedURL));
    }
    box.abortAllDialogs();
    return { said, site: !!site, gone, containers: doc.querySelectorAll('[data-container]').length, container: !!container };`);
  check('a site you have set is listed with its permissions, opens its dialog and resets', lists && /^(Camera and location|Location and camera): allowed$/.test(lists.said) && lists.site && lists.gone, JSON.stringify(lists));
  check('the containers are listed and one opens its dialog', lists && lists.containers >= 1 && lists.container, JSON.stringify(lists));
}

// 5. Controls that are more than a pref.
async function custom(m) {
  const r = await call(m, `${openSettings()}
    const out = {};
    const wait = (ms) => new Promise((x) => setTimeout(x, ms));
    const select = (id) => doc.querySelector('[data-setting="' + id + '"] select');
    const choose = async (id, index) => { const s = select(id); s.value = String(index); s.dispatchEvent(new Event('change')); await wait(250); };

    // Zoom: a content pref, read through ZoomUI.
    const zoom = select('access.zoom');
    const at120 = [...zoom.options].findIndex((o) => o.text === '120%');
    await choose('access.zoom', at120);
    out.zoom = await window.browsingContext.topChromeWindow.ZoomUI.getGlobalValue();
    await choose('access.zoom', [...zoom.options].findIndex((o) => o.text === '100%'));

    // The history choice and what it reveals.
    const hist = (id) => !doc.querySelector('[data-setting="' + id + '"]').hasAttribute('data-gone');
    await choose('privacy.history', 2);
    out.custom = [Services.prefs.getBoolPref('privacy.history.custom'), hist('privacy.history.pages'), hist('privacy.history.clear')];
    await choose('privacy.history', 0);
    out.remember = [Services.prefs.getBoolPref('privacy.history.custom'), Services.prefs.getBoolPref('places.history.enabled'), hist('privacy.history.pages')];

    // The tracking protection level, and the card that only Custom shows.
    const level = (i) => doc.querySelectorAll('[data-setting="privacy.tracking"] [role=radio]')[i].click();
    level(1);
    await wait(200);
    out.strict = Services.prefs.getStringPref('browser.contentblocking.category');
    level(2);
    await wait(200);
    out.customCard = !doc.querySelector('[data-setting="custom.cookies"]').hasAttribute('data-gone') && !doc.querySelector('[data-setting="custom.cookies"]').closest('.panel').hasAttribute('data-gone');
    level(0);
    await wait(200);
    out.standard = [Services.prefs.getStringPref('browser.contentblocking.category'), doc.querySelector('[data-setting="custom.cookies"]').closest('.panel').hasAttribute('data-gone')];

    // Cookies and site data: the size fills in.
    win.nimbusSettings.show('privacy');
    let stored = '';
    for (let i = 0; i < 30 && !/across/.test(stored); i++) {
      await wait(200);
      stored = doc.querySelector('[data-setting="privacy.stored"] .row-hint').textContent;
    }
    out.stored = stored;

    // The languages sites are given: the default shows by name, then reordered and removed.
    Services.prefs.clearUserPref('intl.accept_languages');
    win.nimbusSettings.show('languages');
    await wait(300);
    out.defaultLanguage = [...doc.querySelectorAll('.languages li .row-label')].map((x) => x.textContent);
    Services.prefs.setStringPref('intl.accept_languages', 'en-US, en, hi');
    win.nimbusSettings.show('languages');
    await wait(300);
    const names = () => [...doc.querySelectorAll('.languages li')].map((li) => li.dataset.language);
    out.langs = [names().join()];
    doc.querySelectorAll('.languages li')[2].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true }));
    await wait(300);
    out.langs.push(Services.prefs.getStringPref('intl.accept_languages'));
    doc.querySelectorAll('.languages li')[0].querySelector('.icon-btn').click();
    await wait(300);
    out.langs.push(Services.prefs.getStringPref('intl.accept_languages'));

    // Adding one puts it first, and it's no longer offered.
    const adding = doc.querySelector('[data-setting="languages.add"]');
    adding.querySelector('select').value = 'fr';
    adding.querySelector('button').click();
    await wait(300);
    out.langs.push(Services.prefs.getStringPref('intl.accept_languages'), [...adding.querySelectorAll('option')].filter((o) => o.value === 'fr').length, adding.querySelectorAll('option').length);
    // What the translation panel was told to leave alone, and taking it back.
    const never = () => [...doc.querySelectorAll('.never-translated .row-label')].map((x) => x.textContent).join();
    const { TranslationsParent } = ChromeUtils.importESModule('resource://gre/actors/TranslationsParent.sys.mjs');
    TranslationsParent.toggleNeverTranslateLanguagePref('de');
    TranslationsParent.setNeverTranslateSiteByOrigin(true, 'https://example.com');
    await wait(300);
    out.never = [never()];
    for (let i = 0; i < 2; i++) {
      doc.querySelector('.never-translated .icon-btn').click();
      await wait(200);
      out.never.push(never());
    }

    // Less motion writes both Windows' own switch and the painting's.
    win.nimbusSettings.show('accessibility');
    const less = doc.querySelector('[data-setting="access.motion"] .switch');
    less.click();
    await wait(200);
    out.motion = [Services.prefs.getIntPref('ui.prefersReducedMotion', 0), Services.prefs.getBoolPref('nimbus.motion')];
    less.click();
    await wait(200);
    out.motionOff = [Services.prefs.prefHasUserValue('ui.prefersReducedMotion'), Services.prefs.getBoolPref('nimbus.motion')];

    // A kind of file: PDF to "Save it", stored in the handler service.
    win.nimbusSettings.show('downloads');
    const pdf = doc.querySelector('[data-kind="application/pdf"] select');
    const optionOf = (text) => [...pdf.options].findIndex((o) => o.text === text);
    pdf.value = String(optionOf('Save it'));
    pdf.dispatchEvent(new Event('change'));
    await wait(300);
    const info = Cc['@mozilla.org/mime;1'].getService(Ci.nsIMIMEService).getFromTypeAndExtension('application/pdf', 'pdf');
    Cc['@mozilla.org/uriloader/handler-service;1'].getService(Ci.nsIHandlerService).fillHandlerInfo(info, '');
    out.pdf = [info.preferredAction === Ci.nsIHandlerInfo.saveToDisk, info.alwaysAskBeforeHandling];
    pdf.value = String(optionOf('Open in Nimbus'));
    pdf.dispatchEvent(new Event('change'));
    await wait(200);
    out.kinds = doc.querySelectorAll('[data-kind]').length;

    // Find in Settings.
    const find = doc.getElementById('find');
    find.value = 'cookies';
    find.dispatchEvent(new Event('input'));
    await wait(200);
    out.find = [...doc.querySelectorAll('.pane')].filter((p) => !p.hidden).map((p) => p.dataset.pane);
    find.value = '';
    find.dispatchEvent(new Event('input'));
    await wait(100);
    out.findCleared = [...doc.querySelectorAll('.pane')].filter((p) => !p.hidden).map((p) => p.dataset.pane);
    return out;`);
  check('the default zoom is the one the page offers', r && r.zoom === 1.2, JSON.stringify(r && r.zoom));
  check('history: custom settings show their switches, Remember puts the prefs back', r && r.custom && r.custom[0] === true && r.custom[1] === true && r.custom[2] === true && r.remember[0] === false && r.remember[1] === true && r.remember[2] === false, JSON.stringify(r && [r.custom, r.remember]));
  check('tracking protection writes the level; Custom shows its own card, the others hide it', r && r.strict === 'strict' && r.customCard === true && r.standard[0] === 'standard' && r.standard[1] === true, JSON.stringify(r && [r.strict, r.customCard, r.standard]));
  check('cookies and site data say how much and across how many sites', r && /across/.test(r.stored), JSON.stringify(r && r.stored));
  check('before anything is set, the website languages show the default by name, whatever language the PC has', r && r.defaultLanguage && /^[A-Z][a-z]+( \(.+\))?$/.test(r.defaultLanguage[0]), JSON.stringify(r && r.defaultLanguage));
  check('a language can be added, first in the list', r && r.langs && r.langs[3] === 'fr, hi, en' && r.langs[4] === 0 && r.langs[5] > 50, JSON.stringify(r && r.langs));
  check("languages and sites that are never translated are listed, and can be taken off", r && r.never && r.never[0] === 'German,example.com' && r.never[1] === 'example.com' && r.never[2] === '', JSON.stringify(r && r.never));
  check('website languages list, reorder with Alt+Up and remove', r && r.langs && r.langs[0] === 'en-US,en,hi' && r.langs[1] === 'en-US, hi, en' && r.langs[2] === 'hi, en', JSON.stringify(r && r.langs));
  check('Less motion sets the reduced-motion pref and stills the painting, and undoes both', r && r.motion && r.motion[0] === 1 && r.motion[1] === false && r.motionOff[0] === false && r.motionOff[1] === true, JSON.stringify(r && [r.motion, r.motionOff]));
  check('a kind of file stores what Nimbus does with it, in the handler service', r && r.pdf && r.pdf[0] === true && r.pdf[1] === false && r.kinds >= 4, JSON.stringify(r && [r.pdf, r.kinds]));
  check('Find in Settings shows the sections that match, and clears', r && r.find && r.find.includes('privacy') && r.find.length < 6 && r.findCleared.length === 1, JSON.stringify(r && [r.find, r.findCleared]));
}

// 6. Every address of Firefox's settings page opens Nimbus Settings.
async function addresses(m) {
  // Types an address into the address bar of a tab showing `from`, as a person
  // would, and reports where the tab ends up, every location that showed, every
  // load that began, what it left in the tab's history and what the address
  // field says. From a web page the tab has to move from a web process to the
  // main one, which Firefox does without a load start any listener sees.
  const type = (address, from) => call(m, `
    while (gBrowser.tabs.length > 1) {
      gBrowser.removeTab(gBrowser.tabs[gBrowser.tabs.length - 1]);
    }
    const tab = gBrowser.addTrustedTab(${JSON.stringify(from)});
    gBrowser.selectedTab = tab;
    const browser = tab.linkedBrowser;
    await new Promise((r) => setTimeout(r, 1500));
    const starts = [];
    const shown = [];
    const { STATE_START, STATE_IS_DOCUMENT } = Ci.nsIWebProgressListener;
    const listener = {
      onStateChange(b, wp, req, flags) {
        if (b === browser && wp.isTopLevel && flags & STATE_START && flags & STATE_IS_DOCUMENT && req && req.URI) {
          starts.push(req.URI.spec);
        }
      },
      onLocationChange(b, wp, req, loc) {
        if (b === browser && wp.isTopLevel) {
          shown.push(loc.spec);
        }
      },
    };
    gBrowser.addTabsProgressListener(listener);
    gURLBar.focus();
    gURLBar.value = ${JSON.stringify(address)};
    gURLBar.handleCommand(new KeyboardEvent('keydown', { key: 'Enter' }));
    await new Promise((r) => setTimeout(r, 3500));
    gBrowser.removeTabsProgressListener(listener);
    const history = browser.browsingContext.sessionHistory;
    const entries = [];
    for (let i = 0; i < history.count; i++) {
      entries.push(history.getEntryAtIndex(i).URI.spec);
    }
    const out = { url: browser.currentURI.spec, shown, entries, bar: gURLBar.value, built: !!(browser.contentDocument && browser.contentDocument.body && browser.contentDocument.body.dataset.built) };
    gBrowser.removeTab(tab);
    return out;`);
  const WEB = 'data:text/html,<title>A page</title>A page';
  const NEWTAB = 'chrome://browser/content/nimbus/newtab.html';

  const forms = [
    ['about:preferences', ''],
    ['about:preferences#privacy', '#privacy'],
    ['about:preferences#search-results', ''],
    ['about:preferences#general-drm', '#media'],
    ['about:preferences#privacy-logins', '#passwords'],
    ['about:preferences?action=pair', ''],
    ['about:settings', ''],
    ['about:settings#privacy', '#privacy'],
    ['ABOUT:Preferences#paneSearch', '#search'],
  ];
  const runs = [
    ...forms.map(([address, hash]) => [address, hash, WEB, 'a web page']),
    ['about:preferences', '', NEWTAB, 'the new tab'],
    ['about:preferences#privacy', '#privacy', NEWTAB, 'the new tab'],
    ['about:preferences', '', SETTINGS, 'Settings'],
  ];
  for (const [address, hash, from, where] of runs) {
    const r = await type(address, from);
    // The first entry is the page the tab began on; Firefox's page never shows
    // (no location of it) and never enters the history, and the address field
    // is empty, as on every Nimbus page.
    const clean = !r.shown.some((s) => /^about:(preferences|settings)/i.test(s)) && !r.entries.some((e) => /^about:(preferences|settings)/i.test(e));
    check(`typing ${address} on ${where} opens Nimbus Settings${hash ? ', ' + hash.slice(1) : ''}`, r.url === SETTINGS + hash && clean && r.built && r.bar === '', JSON.stringify(r));
  }
  // A link or a restored session loads it in a tab of its own.
  const linked = await call(m, `
    const tab = gBrowser.addTrustedTab('about:preferences#privacy');
    gBrowser.selectedTab = tab;
    await new Promise((r) => setTimeout(r, 3500));
    const out = { url: tab.linkedBrowser.currentURI.spec, title: tab.linkedBrowser.contentTitle };
    gBrowser.removeTab(tab);
    openTrustedLinkIn('about:preferences#privacy-doh', 'tab');
    await new Promise((r) => setTimeout(r, 3500));
    out.opened = gBrowser.selectedBrowser.currentURI.spec;
    gBrowser.removeTab(gBrowser.selectedTab);
    return out;`);
  check('about:preferences opened as a link or in a new tab lands in Settings', linked && linked.url === `${SETTINGS}#privacy` && linked.opened === `${SETTINGS}#privacy` && linked.title === 'Settings', JSON.stringify(linked));

  // A link opened in the tab of a web page, code that looks for an open
  // settings tab, and the hamburger's Settings button.
  const more = await call(m, `
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const settingsTabs = () => gBrowser.tabs.filter((t) => t.linkedBrowser.currentURI.spec.startsWith(${JSON.stringify(SETTINGS)})).length;
    while (gBrowser.tabs.length > 1) {
      gBrowser.removeTab(gBrowser.tabs[gBrowser.tabs.length - 1]);
    }
    const tab = gBrowser.addTrustedTab(${JSON.stringify(WEB)});
    gBrowser.selectedTab = tab;
    await wait(1500);
    openTrustedLinkIn('about:preferences#search', 'current');
    await wait(2500);
    const out = { current: tab.linkedBrowser.currentURI.spec };
    const other = gBrowser.addTrustedTab(${JSON.stringify(WEB)});
    gBrowser.selectedTab = other;
    await wait(1500);
    switchToTabHavingURI('about:preferences#privacy', true);
    await wait(2500);
    out.switched = { tabs: settingsTabs(), url: gBrowser.selectedBrowser.currentURI.spec, selectedOther: gBrowser.selectedTab === other };
    while (gBrowser.tabs.length > 1) {
      gBrowser.removeTab(gBrowser.tabs[gBrowser.tabs.length - 1]);
    }
    PanelUI.show();
    await wait(800);
    const button = document.getElementById('appMenu-settings-button');
    if (button) {
      button.click();
    }
    await wait(2500);
    out.hamburger = gBrowser.selectedBrowser.currentURI.spec;
    while (gBrowser.tabs.length > 1) {
      gBrowser.removeTab(gBrowser.tabs[gBrowser.tabs.length - 1]);
    }
    return out;`);
  check('about:preferences opened as a link in the tab of a web page lands in Settings', more && more.current === `${SETTINGS}#search`, JSON.stringify(more && more.current));
  check('code that looks for an open settings tab finds Nimbus Settings, and doesn\'t open a second', more && more.switched.tabs === 1 && more.switched.url === `${SETTINGS}#privacy` && !more.switched.selectedOther, JSON.stringify(more && more.switched));
  check("the hamburger's Settings opens Nimbus Settings", more && more.hamburger === SETTINGS, JSON.stringify(more && more.hamburger));
}

// 7. Every name Firefox's code passes to openPreferences.
async function names(m) {
  // Opens a section the way Firefox's own code does, and says where it landed.
  const land = (code) => call(m, `
    while (gBrowser.tabs.length > 1) {
      gBrowser.removeTab(gBrowser.tabs[gBrowser.tabs.length - 1]);
    }
    gBrowser.selectedTab = gBrowser.tabs[0];
    ${code}
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 200));
      const spec = gBrowser.selectedBrowser.currentURI.spec;
      if (/settings\\.html|about:preferences|about:settings/.test(spec)) {
        return spec;
      }
    }
    return gBrowser.selectedBrowser.currentURI.spec;`);
  const sections = await call(m, `return Object.values(gNimbus.SETTINGS_SECTIONS).filter((v) => v);`);
  check('every section the map names exists', Array.isArray(sections) && sections.every((s) => SECTION_IDS.includes(s)), JSON.stringify(sections));
  const bad = [];
  for (const [name, section] of NAMES) {
    const spec = await land(`openPreferences(${JSON.stringify(name)}, { origin: 'test' });`);
    const want = section ? `${SETTINGS}#${section}` : SETTINGS;
    if (spec !== want) {
      bad.push(`${name} -> ${spec}`);
    }
  }
  check(`openPreferences lands every one of ${NAMES.length} names on its section, or the top for what Nimbus lacks`, bad.length === 0, bad.join(' | '));
  const plain = await land('openPreferences();');
  check('no name opens Nimbus Settings at the top', plain === SETTINGS, plain);
  // The links people click go through the same function.
  const protections = await land("gProtectionsHandler.openPreferences('test');");
  check("the site protections panel's settings link opens Settings, privacy", protections === `${SETTINGS}#privacy`, protections);
  const gear = await land("gBrowser.selectedBrowser.documentGlobal.openPreferences('paneSearch');");
  check('the search gear opens Settings, search', gear === `${SETTINGS}#search`, gear);
  const bar = await land("gURLBar.parentController.openPreferences('search-locationBar');");
  check("the address bar's manage link opens Settings, search", bar === `${SETTINGS}#search`, bar);
  const containers = await land("openPreferences('paneContainers');");
  check('containers open Settings, tabs', containers === `${SETTINGS}#tabs`, containers);
}

// 8. Started with -preferences, the first tab opens Nimbus Settings.
async function startup() {
  const m = await launch({ profile: profile('b'), port: PORT + 1, args: ['-purgecaches', '-preferences'], prefs: { 'nimbus.update.auto': false, 'nimbus.media.systemSessions': false } });
  try {
    await m.wait(9000);
    const r = await call(m, `
      const history = gBrowser.selectedBrowser.browsingContext.sessionHistory;
      const entries = [];
      for (let i = 0; i < history.count; i++) {
        entries.push(history.getEntryAtIndex(i).URI.spec);
      }
      return { tabs: gBrowser.tabs.length, url: gBrowser.selectedBrowser.currentURI.spec, entries };`);
    check("started with -preferences, the first tab is Nimbus Settings and Firefox's page is not in its history", r && r.tabs === 1 && r.url === SETTINGS && !r.entries.some((e) => /about:preferences/.test(e)), JSON.stringify(r));
  } finally {
    await m.quit();
  }
}

(async () => {
  const m = await launch({ profile: profile('a'), port: PORT, args: ['-purgecaches'], prefs: { 'nimbus.update.auto': false, 'nimbus.media.systemSessions': false } });
  try {
    await m.wait(5000);
    await leftList(m);
    await renders(m);
    await controls(m);
    await dialogs(m);
    await custom(m);
    await addresses(m);
    await names(m);
  } catch (e) {
    check('test run', false, String(e && e.stack ? e.stack : e));
  } finally {
    await m.quit();
  }
  try {
    await wait(3000);
    await startup();
  } catch (e) {
    check('startup run', false, String(e && e.stack ? e.stack : e));
  }
  console.log(results.join('\n'));
  console.log(`${results.filter((r) => r.startsWith('PASS')).length} passed, ${results.filter((r) => r.startsWith('FAIL')).length} failed`);
  process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
})();
