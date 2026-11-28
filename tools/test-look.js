// Nimbus's look on Firefox's own pages, panels, prompts and dialogs, in light
// and dark: the error pages (no connection and a certificate error, with their
// buttons and the Advanced flow unchanged), Passwords, Add-ons, Protections,
// the empty extensions panel, the site information panel, customize mode, the
// prompts, the preferences dialogs, Clear Recent History, Library and Page
// Info. Each is checked by its computed colours against Nimbus's tokens. Also:
// every art override in jar.mn serves Nimbus's file, web pages carry none of
// it, a theme change repaints open pages, and nothing logs a new error.
//
// Runs the browser from NIMBUS_EXE (see tools/marionette.js) on fresh profiles.
// NIMBUS_PORT (default 2860) is Marionette's port; the pages it opens use the
// ten ports from there (a plain page on +5, a self-signed certificate on +6,
// an expired one on +7, and nothing listening on +9). NIMBUS_PROFILES (a
// folder, default the system temp folder) is where the profiles and the
// throwaway certificates go. The certificates need openssl on the PATH (Git
// for Windows has one).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const { execFileSync } = require('node:child_process');
const { launch } = require('./marionette');

const results = [];
const check = (name, ok, info = '') => {
  const line = `${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`;
  results.push(line);
  console.error('  ' + line);
};
const PORT = Number(process.env.NIMBUS_PORT) || 2860;
const PROFILES = process.env.NIMBUS_PROFILES || os.tmpdir();
const PLAIN = PORT + 5;
const SELF_SIGNED = PORT + 6;
const EXPIRED = PORT + 7;
const CLOSED = PORT + 9;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Runs an async function body in the browser window and returns its result.
const call = (m, body) => m.runAsync(`const done = arguments[arguments.length - 1]; (async () => { ${body} })().then(done, (e) => done('ERR ' + e));`);

// Marionette runs page scripts in the tab it last switched to, so go to the
// newest one first.
async function inNewestTab(m, script, args = []) {
  await m.context('content');
  const handles = await m.send('WebDriver:GetWindowHandles');
  await m.send('WebDriver:SwitchToWindow', { handle: handles[handles.length - 1] });
  const r = await m.run(script, args, 'content');
  await m.context('chrome');
  return r;
}

// Waits for a script in the newest tab to return something true.
async function pageWhen(m, script, ms = 15000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      last = await inNewestTab(m, script);
      if (last && !(typeof last === 'string' && last.startsWith('ERR'))) {
        return last;
      }
    } catch (e) {
      last = String(e);
    }
    await sleep(300);
  }
  return last;
}

async function openTab(m, url) {
  await call(m, `gBrowser.selectedTab = gBrowser.addTrustedTab(${JSON.stringify(url)});`);
}
async function closeTab(m) {
  await call(m, `gBrowser.removeTab(gBrowser.selectedTab);`);
}

const rgb = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})`;
};

// ---- throwaway servers -------------------------------------------------------

function opensslPath() {
  for (const p of ['openssl', 'C:/Program Files/Git/mingw64/bin/openssl.exe', '/mingw64/bin/openssl']) {
    try {
      execFileSync(p, ['version'], { stdio: 'ignore' });
      return p;
    } catch {}
  }
  return null;
}

// A self-signed certificate for localhost, valid or long expired.
function makeCert(dir, name, extra) {
  const ssl = opensslPath();
  if (!ssl) {
    return null;
  }
  const key = path.join(dir, `${name}.key`);
  const crt = path.join(dir, `${name}.crt`);
  const csr = path.join(dir, `${name}.csr`);
  const ext = path.join(dir, `${name}.ext`);
  fs.writeFileSync(ext, 'subjectAltName=DNS:localhost,IP:127.0.0.1\n');
  const env = { ...process.env, MSYS_NO_PATHCONV: '1' };
  execFileSync(ssl, ['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', csr, '-subj', '/CN=localhost'], { stdio: 'ignore', env });
  execFileSync(ssl, ['x509', '-req', '-in', csr, '-signkey', key, '-out', crt, '-extfile', ext, ...extra], { stdio: 'ignore', env });
  return { key: fs.readFileSync(key), cert: fs.readFileSync(crt) };
}

const PAGE = '<!doctype html><title>Example Domain</title><body style="font-family:sans-serif"><h1>Example Domain</h1><p>reached</p>';
function serve(servers) {
  const dir = path.join(PROFILES, 'nimbus-look-certs');
  fs.mkdirSync(dir, { recursive: true });
  const plain = http.createServer((q, s) => { s.setHeader('content-type', 'text/html'); s.end(PAGE); }).listen(PLAIN, '127.0.0.1');
  servers.push(plain);
  const have = { selfSigned: false, expired: false };
  try {
    const a = makeCert(dir, 'selfsigned', ['-days', '30']);
    const b = makeCert(dir, 'expired', ['-not_before', '20200101000000Z', '-not_after', '20200102000000Z']);
    if (a && b) {
      servers.push(https.createServer(a, (q, s) => { s.setHeader('content-type', 'text/html'); s.end(PAGE); }).listen(SELF_SIGNED, '127.0.0.1'));
      servers.push(https.createServer(b, (q, s) => { s.setHeader('content-type', 'text/html'); s.end(PAGE); }).listen(EXPIRED, '127.0.0.1'));
      have.selfSigned = have.expired = true;
    }
  } catch (e) {
    console.error('  no certificates: ' + e.message);
  }
  return have;
}

// ---- themes ------------------------------------------------------------------

// The window's own tokens for the theme in use, from scenes.mjs and the
// values in look.css and pages.css, once the theme has been applied.
async function applyTheme(m, scene) {
  await call(m, `Services.prefs.setStringPref('nimbus.scene', ${JSON.stringify(scene)});`);
  for (let i = 0; i < 40; i++) {
    const got = await call(m, `
      const { SCENES, inkOn } = await import('chrome://browser/content/nimbus/scenes.mjs');
      const root = document.documentElement;
      const s = SCENES[${JSON.stringify(scene)}];
      if (root.getAttribute('nimbus-theme') !== ${JSON.stringify(scene)} || root.style.getPropertyValue('--nimbus-accent').trim() !== s.accent) {
        return null;
      }
      return { tone: root.getAttribute('nimbus-tone'), accent: s.accent, ink: inkOn(s.accent), paper: s.paper, windowInk: root.style.getPropertyValue('--nimbus-on-accent').trim() };`);
    if (got && typeof got === 'object') {
      return {
        ...got,
        fg: got.tone === 'dark' ? rgb('#eeecf3') : rgb('#1f2420'),
        solid: got.tone === 'dark' ? 'rgb(44, 40, 56)' : 'rgb(252, 250, 245)',
        card: got.tone === 'dark' ? 'rgba(44, 40, 56, 0.78)' : 'rgba(252, 250, 245, 0.8)',
      };
    }
    await sleep(250);
  }
  throw new Error(`theme ${scene} was not applied`);
}

// Probe run inside an error page or one of the other pages: the computed
// colours that should be Nimbus's. `lookIn` finds the element whose text colour
// is checked, inside the page's shadow trees where it has to.
const PROBE = `
  const root = document.documentElement;
  const rs = getComputedStyle(root);
  const find = (sel) => { const walk = (r) => { const hit = r.querySelector(sel); if (hit) return hit; for (const e of r.querySelectorAll('*')) { if (e.shadowRoot) { const h = walk(e.shadowRoot); if (h) return h; } } return null; }; return walk(document); };
  const text = find(arguments[0] || 'h1');
  return {
    tone: root.getAttribute('nimbus-tone'),
    scheme: rs.colorScheme,
    accent: rs.getPropertyValue('--color-accent-primary').trim(),
    primaryButton: rs.getPropertyValue('--button-background-color-primary').trim(),
    paper: rs.backgroundColor,
    text: text ? getComputedStyle(text).color : null,
    hill: rs.getPropertyValue('--nimbus-hill-4').trim(),
  };`;

function expectLook(name, got, t) {
  const bad = [];
  if (!got || typeof got !== 'object') {
    check(`${name}: has the Nimbus look`, false, String(got));
    return;
  }
  if (got.tone !== t.tone) bad.push(`tone ${got.tone}`);
  if (got.scheme !== t.tone) bad.push(`scheme ${got.scheme}`);
  if (got.accent !== t.accent) bad.push(`accent ${got.accent}`);
  if (got.primaryButton !== t.accent) bad.push(`button ${got.primaryButton}`);
  if (got.paper !== rgb(t.paper)) bad.push(`background ${got.paper}`);
  if (got.text !== t.fg) bad.push(`text ${got.text}`);
  if (!/^#[0-9a-f]{6}$/i.test(got.hill)) bad.push(`hills ${got.hill}`);
  check(`${name}: tone, accent, background and text are Nimbus's`, bad.length === 0, bad.join('; ') || `${t.tone} ${t.accent}`);
}

// ---- the pages ---------------------------------------------------------------

async function errorPages(m, t, have, tone) {
  // No connection.
  await openTab(m, `http://127.0.0.1:${CLOSED}/`);
  const card = await pageWhen(m, `return !!document.querySelector('net-error-card') && !!document.querySelector('net-error-card').shadowRoot.querySelector('#error-title') && true;`);
  check(`${tone}: a connection error shows the card`, card === true, String(card));
  expectLook(`${tone}: connection error page`, await inNewestTab(m, PROBE, ['#error-title']), t);
  const art = await inNewestTab(m, `
    const art = document.querySelector('net-error-card').shadowRoot.querySelector('.felt-privacy-container');
    const cs = getComputedStyle(art, '::before');
    const card = getComputedStyle(art);
    return { image: cs.backgroundImage, width: cs.width, card: card.backgroundColor, radius: card.borderTopLeftRadius, pictures: document.querySelector('net-error-card').shadowRoot.querySelectorAll('img').length };`);
  check(`${tone}: its illustration is Nimbus's cloud`, art && /nimbus\/art\/no-connection\.svg/.test(art.image) && art.width === '120px', JSON.stringify(art));
  check(`${tone}: its card is the designed glass card`, art && art.card === t.card && parseFloat(art.radius) >= 16, JSON.stringify(art));
  const buttons = await inNewestTab(m, `
    const sr = document.querySelector('net-error-card').shadowRoot;
    return [...sr.querySelectorAll('moz-button')].map((b) => ({ id: b.id, visible: b.checkVisibility(), type: b.getAttribute('type') }));`);
  check(`${tone}: the connection error's buttons are Firefox's`, Array.isArray(buttons) && buttons.some((b) => b.id === 'tryAgainButton' && b.visible), JSON.stringify(buttons));
  await closeTab(m);

  if (!have.selfSigned) {
    check(`${tone}: certificate error page`, false, 'no openssl, so no throwaway certificate');
    return;
  }
  // A certificate error: Firefox's flow, untouched.
  await openTab(m, `https://127.0.0.1:${SELF_SIGNED}/`);
  const ready = await pageWhen(m, `const c = document.querySelector('net-error-card'); return !!c && !!c.shadowRoot && !!c.shadowRoot.querySelector('#advanced-button') && true;`);
  check(`${tone}: a certificate error shows the card`, ready === true, String(ready));
  expectLook(`${tone}: certificate error page`, await inNewestTab(m, PROBE, ['#error-title']), t);
  const cert = await inNewestTab(m, `
    const sr = document.querySelector('net-error-card').shadowRoot;
    const art = sr.querySelector('.felt-privacy-container');
    const probe = () => ({
      exception: !!sr.querySelector('#exception-button'),
      back: sr.querySelector('#returnButton') ? sr.querySelector('#returnButton').checkVisibility() : null,
      backType: sr.querySelector('#returnButton') ? sr.querySelector('#returnButton').getAttribute('type') : null,
      advanced: sr.querySelector('#advanced-button') ? sr.querySelector('#advanced-button').checkVisibility() : null,
      advancedL10n: sr.querySelector('#advanced-button') && sr.querySelector('#advanced-button').getAttribute('data-l10n-id'),
      url: document.documentURI.slice(0, 20),
    });
    return { image: getComputedStyle(art, '::before').backgroundImage, before: probe() };`);
  check(`${tone}: its illustration is Nimbus's security cloud`, cert && /nimbus\/art\/security-error\.svg/.test(cert.image), cert && cert.image);
  check(`${tone}: before Advanced there is no accept-the-risk button, only Go back and Advanced`, cert && cert.before.exception === false && cert.before.back === true && cert.before.backType === 'primary' && cert.before.advanced === true && cert.before.advancedL10n === 'fp-certerror-advanced-button', JSON.stringify(cert && cert.before));
  await inNewestTab(m, `document.querySelector('net-error-card').shadowRoot.querySelector('#advanced-button').click();`);
  const adv = await pageWhen(m, `
    const sr = document.querySelector('net-error-card').shadowRoot;
    const b = sr.querySelector('#exception-button');
    if (!b) return null;
    return { visible: b.checkVisibility(), l10n: b.getAttribute('data-l10n-id'), box: !!sr.querySelector('.advanced-container'), url: document.documentURI.slice(0, 18), hide: sr.querySelector('#advanced-button').getAttribute('data-l10n-id') };`);
  check(`${tone}: Advanced still reveals the accept-the-risk button, as Firefox has it`, adv && adv.visible === true && adv.l10n === 'fp-certerror-override-exception-button-2' && adv.box === true && adv.hide === 'fp-certerror-hide-advanced-button', JSON.stringify(adv));
  check(`${tone}: the page stays on the certificate error until the user accepts it`, adv && adv.url === 'about:certerror?e=', JSON.stringify(adv));
  // Go back leaves the page; accepting the risk is never clicked here.
  await inNewestTab(m, `document.querySelector('net-error-card').shadowRoot.querySelector('#returnButton').click();`);
  await sleep(1500);
  const after = await call(m, `return gBrowser.selectedBrowser.currentURI.spec;`);
  check(`${tone}: Go back leaves the certificate error`, !/^about:certerror/.test(String(after)), String(after));
  await closeTab(m).catch(() => {});

  if (have.expired) {
    await openTab(m, `https://127.0.0.1:${EXPIRED}/`);
    const ok = await pageWhen(m, `const c = document.querySelector('net-error-card'); return !!c && !!c.shadowRoot && !!c.shadowRoot.querySelector('#error-title') && true;`);
    check(`${tone}: an expired certificate shows the card too`, ok === true, String(ok));
    await closeTab(m).catch(() => {});
  }
}

async function stockPages(m, t, tone) {
  for (const [url, name, selector] of [
    ['about:logins', 'Passwords', 'h1.heading'],
    ['about:addons', 'Add-ons', 'h1'],
    ['about:protections', 'Protections', 'h1'],
  ]) {
    await openTab(m, url);
    const ready = await pageWhen(m, `return document.readyState === 'complete' && document.documentElement.getAttribute('nimbus-tone') && true;`);
    check(`${tone}: ${name} (${url}) is ready`, ready === true, String(ready));
    expectLook(`${tone}: ${name}`, await inNewestTab(m, PROBE, [selector]), t);
    if (url === 'about:logins') {
      const logins = await pageWhen(m, `
        const intro = document.querySelector('login-intro');
        const sr = intro && intro.shadowRoot;
        const img = sr && sr.querySelector('img.illustration');
        const h = sr && sr.querySelector('h1.heading');
        if (!img || !img.complete || !h || !h.textContent.trim()) return null;
        const buttons = [...sr.querySelectorAll('p.intro-import-text a')].map((a) => a.textContent.trim());
        return { loaded: img.naturalWidth > 0, heading: h.textContent.trim(), buttons, sync: getComputedStyle(sr.querySelector('section ul')).display, title: getComputedStyle(document.body, '::before').content };`);
      check(`${tone}: Passwords' empty page is the designed one`, logins && logins.loaded && logins.heading === 'No saved passwords yet' && logins.buttons.join('|') === 'Import from another browser|Import a CSV file' && logins.sync === 'none' && /Passwords/.test(logins.title), JSON.stringify(logins));
    }
    await closeTab(m);
  }
}

// A theme change repaints a page that is already open.
async function repaint(m) {
  await applyTheme(m, 'meadow');
  await openTab(m, 'about:logins');
  await pageWhen(m, `return document.documentElement.getAttribute('nimbus-tone') === 'light' && true;`);
  const dark = await applyTheme(m, 'dusk');
  const now = await pageWhen(m, `return document.documentElement.getAttribute('nimbus-tone') === 'dark' && getComputedStyle(document.documentElement).getPropertyValue('--color-accent-primary').trim() === ${JSON.stringify(dark.accent)} && true;`, 8000);
  check('a theme change repaints an open page', now === true, String(now));
  // A glass theme gives the page its orbs over a sky in place of the hills,
  // and a watercolor theme brings the hills back.
  await applyTheme(m, 'nebula');
  const glass = await pageWhen(m, `const root = document.documentElement; return root.getAttribute('nimbus-paint') === 'glass' && getComputedStyle(root).backgroundImage.includes('linear-gradient') && true;`, 8000);
  check('a glass theme paints an open page with its orbs', glass === true, String(glass));
  await applyTheme(m, 'meadow');
  const hills = await pageWhen(m, `const root = document.documentElement; return !root.hasAttribute('nimbus-paint') && !getComputedStyle(root).backgroundImage.includes('linear-gradient') && true;`, 8000);
  check('and a watercolor theme brings back the hills', hills === true, String(hills));
  await closeTab(m);
}

// ---- the window's own panels --------------------------------------------------

async function panels(m, t, tone) {
  // The extensions panel with nothing in it.
  await openTab(m, 'about:blank');
  const ext = await call(m, `
    document.getElementById('unified-extensions-button').click();
    const panel = document.getElementById('unified-extensions-panel');
    for (let i = 0; i < 40 && panel.state !== 'open'; i++) { await new Promise((r) => setTimeout(r, 150)); }
    await new Promise((r) => setTimeout(r, 600));
    const q = (s) => panel.querySelector(s);
    const find = q('#unified-extensions-discover-extensions');
    const manage = q('#unified-extensions-manage-extensions');
    const img = q('#unified-extensions-empty-state > img');
    const out = {
      state: panel.state,
      title: q('#unified-extensions-empty-state > h2') && q('#unified-extensions-empty-state > h2').textContent.trim(),
      find: find && { label: find.getAttribute('label') || find.textContent.trim(), bg: getComputedStyle(find).backgroundColor, visible: find.getBoundingClientRect().width > 0 },
      manageVisible: !!manage && manage.getBoundingClientRect().width > 0 && getComputedStyle(manage).display !== 'none',
      art: img && { width: img.getBoundingClientRect().width, stroke: getComputedStyle(img).stroke },
    };
    panel.hidePopup();
    return out;`);
  check(`${tone}: the empty extensions panel is the designed one`, ext && ext.state === 'open' && ext.title === 'No extensions yet' && ext.find && ext.find.label === 'Find extensions' && ext.find.visible && ext.manageVisible, JSON.stringify(ext));
  check(`${tone}: its button is the accent and its cloud is outlined in it`, ext && ext.find && ext.find.bg === rgb(t.accent) && ext.art && ext.art.width === 96 && ext.art.stroke === rgb(t.accent), JSON.stringify(ext));
  await closeTab(m);

  // The site information panel.
  await openTab(m, `http://127.0.0.1:${PLAIN}/`);
  await sleep(2500);
  const site = await call(m, `
    document.getElementById('trust-icon-container').click();
    const panel = document.getElementById('trustpanel-popup');
    for (let i = 0; i < 40 && panel.state !== 'open'; i++) { await new Promise((r) => setTimeout(r, 150)); }
    await new Promise((r) => setTimeout(r, 600));
    const img = document.getElementById('trustpanel-graphic-image') || document.getElementById('trustpanel-graphic-image-legacy');
    const shown = [document.getElementById('trustpanel-graphic-image'), document.getElementById('trustpanel-graphic-image-legacy')].find((e) => e && e.getBoundingClientRect().width > 0);
    const toggle = document.getElementById('trustpanel-toggle');
    const out = {
      state: panel.state,
      fill: shown && getComputedStyle(shown).fill,
      bg: shown && getComputedStyle(shown).backgroundImage,
      width: shown && shown.getBoundingClientRect().width,
      host: getComputedStyle(document.getElementById('trustpanel-popup-host')).fontWeight,
      accent: getComputedStyle(panel).getPropertyValue('--color-accent-primary').trim(),
      scheme: getComputedStyle(panel).colorScheme,
    };
    panel.hidePopup();
    return out;`);
  check(`${tone}: the site info panel draws Nimbus's shield in the accent`, site && site.state === 'open' && site.fill === rgb(t.accent) && /shield|trustpanel/.test(site.bg || '') && site.width === 56 && site.accent === t.accent, JSON.stringify(site));
  await closeTab(m);

  // Customize mode's overflow menu.
  const custom = await call(m, `
    gCustomizeMode.enter();
    await new Promise((r) => setTimeout(r, 2500));
    const wrap = document.getElementById('customization-panelWrapper');
    const cs = getComputedStyle(wrap);
    const out = { scheme: cs.colorScheme, bg: cs.getPropertyValue('--panel-background-color').trim() };
    gCustomizeMode.exit();
    await new Promise((r) => setTimeout(r, 800));
    return out;`);
  check(`${tone}: customize mode's menu takes the window's tone`, custom && custom.scheme === t.tone && custom.bg === (t.tone === 'dark' ? 'rgb(34, 31, 42)' : 'rgb(250, 248, 243)'), JSON.stringify(custom));

  // A permission prompt, and a prompt from the page (tab-modal).
  const perm = await call(m, `
    const mod = Services.prompt;
    const box = gBrowser.getTabDialogBox(gBrowser.selectedBrowser);
    mod.asyncConfirmCheck(gBrowser.selectedBrowser.browsingContext, mod.MODAL_TYPE_CONTENT, 'Close 3 tabs?', 'They come back next time.', 'Ask before closing more than one tab', true);
    let doc = null;
    for (let i = 0; i < 40 && !doc; i++) {
      await new Promise((r) => setTimeout(r, 200));
      const all = [box._tabDialogManager, box._contentDialogManager, box._dialogManager].filter(Boolean).flatMap((x) => x._dialogs);
      const d = all.find((x) => /commonDialog/.test(x._openedURL || ''));
      doc = d && d._frame && d._frame.contentDocument && d._frame.contentDocument.documentElement.getAttribute('nimbus-tone') ? d._frame.contentDocument : null;
    }
    if (!doc) return null;
    const cs = getComputedStyle(doc.documentElement);
    const accept = doc.querySelector('dialog').getButton('accept');
    const out = {
      tone: doc.documentElement.getAttribute('nimbus-tone'),
      accent: cs.getPropertyValue('--color-accent-primary').trim(),
      bg: cs.backgroundColor,
      text: getComputedStyle(doc.querySelector('#infoTitle') || doc.body).color,
      accept: accept && { bg: getComputedStyle(accept).backgroundColor, radius: parseFloat(getComputedStyle(accept).borderTopLeftRadius) },
    };
    for (const d of [box._tabDialogManager, box._contentDialogManager, box._dialogManager].filter(Boolean).flatMap((x) => [...x._dialogs])) { d.close(); }
    return out;`);
  check(`${tone}: a prompt is the designed card in the theme's accent`, perm && perm.tone === t.tone && perm.accent === t.accent && perm.bg === t.solid && perm.text === t.fg && perm.accept && perm.accept.bg === rgb(t.accent) && perm.accept.radius >= 16, JSON.stringify(perm));
}

// Firefox's preferences dialogs, as Nimbus Settings opens them over a tab.
const D = 'chrome://browser/content/preferences/dialogs/';
const DIALOGS = [
  ['permissions', `${D}permissions.xhtml`, { permissionType: 'popup', prefilledHost: '', disableETPVisible: false, hideStatusColumn: true }],
  ['certificates', 'chrome://pippki/content/certManager.xhtml'],
  ['security devices', 'chrome://pippki/content/device_manager.xhtml'],
  ['cookies and site data', `${D}siteDataSettings.xhtml`],
  ['Clear Recent History', 'chrome://browser/content/sanitize_v2.xhtml'],
  ['saved addresses', 'chrome://formautofill/content/manageAddresses.xhtml'],
  ['saved cards', 'chrome://formautofill/content/manageCreditCards.xhtml'],
  ['fonts', `${D}fonts.xhtml`],
  ['colours', `${D}colors.xhtml`],
  ['connection', `${D}connection.xhtml`],
  ['languages', `${D}languages.xhtml`],
  ['containers', `${D}containers.xhtml`, { userContextId: 0, identity: { name: 'Work', icon: 'briefcase', color: 'blue', userContextId: 0 }, windowtitle: 'Add container' }],
  ['sites in containers', `${D}siteContainer.xhtml`],
  ['translations', `${D}translations.xhtml`],
  ['site permissions', `${D}sitePermissions.xhtml`, { permissionType: 'desktop-notification', prefilledHost: '', disableETPVisible: false, hideStatusColumn: false }],
  ['DNS over HTTPS exceptions', `${D}dohExceptions.xhtml`],
  ['primary password (change)', 'chrome://mozapps/content/preferences/changemp.xhtml'],
  ['primary password (remove)', 'chrome://mozapps/content/preferences/removemp.xhtml'],
];

async function dialogs(m, t, tone) {
  await openTab(m, 'about:blank');
  for (const [name, url, arg] of DIALOGS) {
    const got = await call(m, `
      const box = gBrowser.getTabDialogBox(gBrowser.selectedBrowser);
      box.open(${JSON.stringify(url)}, { features: null, allowDuplicateDialogs: false, keepOpenSameOriginNav: true }${arg ? ', ' + JSON.stringify(arg) : ''});
      let doc = null;
      for (let i = 0; i < 50 && !doc; i++) {
        await new Promise((r) => setTimeout(r, 200));
        const d = box._tabDialogManager._dialogs.find((x) => x._openedURL === ${JSON.stringify(url)});
        doc = d && d._frame && d._frame.contentDocument && d._frame.contentDocument.documentElement.getAttribute('nimbus-tone') ? d._frame.contentDocument : null;
      }
      if (!doc) return null;
      const root = doc.documentElement;
      const cs = getComputedStyle(root);
      const buttons = [...doc.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().width > 0);
      const accept = doc.querySelector('dialog') && doc.querySelector('dialog').getButton && doc.querySelector('dialog').getButton('accept');
      const out = {
        tone: root.getAttribute('nimbus-tone'),
        scheme: cs.colorScheme,
        accent: cs.getPropertyValue('--color-accent-primary').trim(),
        bg: cs.backgroundColor,
        accept: accept ? { bg: getComputedStyle(accept).backgroundColor, radius: parseFloat(getComputedStyle(accept).borderTopLeftRadius) } : null,
        radius: buttons.length ? Math.max(...buttons.map((b) => parseFloat(getComputedStyle(b).borderTopLeftRadius) || 0)) : null,
      };
      for (const d of [...box._tabDialogManager._dialogs]) { try { d.close(); } catch (e) {} }
      await new Promise((r) => setTimeout(r, 400));
      return out;`);
    // A button that deletes is Nimbus's warning colour, not the accent.
    const danger = t.tone === 'dark' ? rgb('#e9a28f') : rgb('#a8432c');
    const ok = got && typeof got === 'object' && got.tone === t.tone && got.scheme === t.tone && got.accent === t.accent && got.bg === t.solid && (got.accept ? (got.accept.bg === rgb(t.accent) || got.accept.bg === danger) && got.accept.radius >= 16 : got.radius === null || got.radius >= 16);
    check(`${tone}: ${name} dialog looks like Nimbus`, ok, JSON.stringify(got));
  }
  await closeTab(m);
}

// The windows Firefox opens by itself: Library and Page Info.
async function windows(m, t, tone) {
  await openTab(m, `http://127.0.0.1:${PLAIN}/`);
  await sleep(2000);
  for (const [name, open, type] of [
    ['Library', `PlacesCommandHook.showPlacesOrganizer('History');`, 'Places:Organizer'],
    ['Page Info', `BrowserCommands.pageInfo();`, 'Browser:page-info'],
  ]) {
    const got = await call(m, `
      ${open}
      let win = null;
      for (let i = 0; i < 50; i++) {
        await new Promise((r) => setTimeout(r, 200));
        win = Services.wm.getMostRecentWindow(${JSON.stringify(type)});
        if (win && win.document.readyState === 'complete' && win.document.documentElement.getAttribute('nimbus-tone')) break;
      }
      if (!win || !win.document.documentElement.getAttribute('nimbus-tone')) return null;
      const root = win.document.documentElement;
      const cs = win.getComputedStyle(root);
      const out = { tone: root.getAttribute('nimbus-tone'), scheme: cs.colorScheme, accent: cs.getPropertyValue('--color-accent-primary').trim(), bg: cs.backgroundColor, fg: cs.color };
      win.close();
      await new Promise((r) => setTimeout(r, 500));
      return out;`);
    check(`${tone}: ${name} looks like Nimbus`, got && got.tone === t.tone && got.scheme === t.tone && got.accent === t.accent && got.bg === t.solid && got.fg === t.fg, JSON.stringify(got));
  }
  await closeTab(m);
}

// ---- art, web pages, errors -----------------------------------------------------

// Every override in jar.mn resolves to Nimbus's file, and serves its bytes.
async function art(m) {
  const jar = fs.readFileSync(path.join(__dirname, '..', 'firefox', 'browser', 'nimbus', 'jar.mn'), 'utf8');
  const pairs = [...jar.matchAll(/^%\s+override\s+(\S+)\s+(\S+)/gm)].map((x) => [x[1], x[2]]).filter(([a]) => /\.(svg|png)$/.test(a));
  check('jar.mn overrides Firefox art', pairs.length >= 20, `${pairs.length} art overrides`);
  const got = await call(m, `
    const reg = Cc['@mozilla.org/chrome/chrome-registry;1'].getService(Ci.nsIChromeRegistry);
    const bad = [];
    for (const [from, to] of ${JSON.stringify(pairs)}) {
      try {
        const a = reg.convertChromeURL(Services.io.newURI(from)).spec;
        const b = reg.convertChromeURL(Services.io.newURI(to)).spec;
        const [ta, tb] = await Promise.all([fetch(from).then((r) => r.text()), fetch(to).then((r) => r.text())]);
        if ((a !== to && a !== b) || ta !== tb || !tb.includes('<svg')) { bad.push(from.split('/').pop() + ' -> ' + a.split('!').pop()); }
      } catch (e) {
        bad.push(from.split('/').pop() + ': ' + e);
      }
    }
    return bad;`);
  check('every overridden art URL serves Nimbus\'s file', Array.isArray(got) && got.length === 0, Array.isArray(got) ? got.join('; ') : String(got));
  const kits = await call(m, `
    const names = ['kit-signed-out', 'kit-happy', 'cpm-fox-illustration', 'extensions-panel-empty-onboarding', 'window-firefox', 'mozilla-16', 'mozilla-logo', 'trustpanel-graphic-enabled', 'trustpanel-graphic-disabled', 'trustpanel-graphic-warning'];
    return names.filter((n) => !${JSON.stringify(pairs)}.some(([a]) => a.includes(n)));`);
  check('the listed Firefox pictures are all replaced', Array.isArray(kits) && kits.length === 0, String(kits));
}

// Web pages carry none of it.
async function webPage(m) {
  await openTab(m, `http://127.0.0.1:${PLAIN}/`);
  await sleep(2000);
  const page = await inNewestTab(m, `const root = document.documentElement; const cs = getComputedStyle(root); return { tone: root.getAttribute('nimbus-tone'), accent: cs.getPropertyValue('--nimbus-accent'), look: cs.getPropertyValue('--nl-fg'), hasSheet: cs.getPropertyValue('--color-accent-primary') };`);
  check('a web page gets no look: no tone, no accent, no tokens', page && page.tone === null && page.accent === '' && page.look === '' && page.hasSheet === '', JSON.stringify(page));
  const actor = await call(m, `
    try { gBrowser.selectedBrowser.browsingContext.currentWindowGlobal.getActor('NimbusLook'); return 'created'; } catch (e) { return 'none'; }`);
  check('and no NimbusLook actor exists for it', actor === 'none', String(actor));
  await closeTab(m);
}

// Nothing new in the console from Nimbus's files or its style sheets.
async function console_(m, before) {
  const msgs = await call(m, `
    return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError).map((x) => ({ flags: x.flags, cat: x.category, text: x.errorMessage, src: x.sourceName || '', line: x.lineNumber }));`);
  const fresh = Array.isArray(msgs) ? msgs.slice(before) : [];
  const mine = fresh.filter((x) => (x.flags === 0 && /nimbus|look\.css|NimbusLook/i.test(x.src + ' ' + x.text)) || (/CSS Parser/i.test(x.cat) && /look\.css|nimbus\.css/.test(x.src)));
  check('no new console errors from Nimbus\'s files or style sheets', mine.length === 0, mine.slice(0, 3).map((x) => `${x.text} @ ${x.src.split('/').pop()}:${x.line}`).join(' | '));
}

(async () => {
  const servers = [];
  const have = serve(servers);
  const m = await launch({ profile: path.join(PROFILES, 'nimbus-look-a'), port: PORT, args: ['-purgecaches'], prefs: { 'nimbus.update.auto': false, 'nimbus.media.systemSessions': false } });
  try {
    await sleep(5000);
    const before = await call(m, `return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError).length;`);
    await art(m);
    for (const [tone, scene] of [['light', 'meadow'], ['dark', 'dusk'], ['light (Mist)', 'tide']]) {
      const t = await applyTheme(m, scene);
      check(`${tone}: the window's theme is ${t.tone} with accent ${t.accent}`, true);
      if (scene !== 'tide') {
        await errorPages(m, t, have, tone);
        await dialogs(m, t, tone);
        await windows(m, t, tone);
      }
      await stockPages(m, t, tone);
      await panels(m, t, tone);
    }
    await repaint(m);
    await webPage(m);
    await console_(m, before);
  } catch (e) {
    check('test run', false, String(e && e.stack ? e.stack : e));
  } finally {
    await m.quit();
    servers.forEach((s) => s.close());
  }
  const failed = results.filter((r) => r.startsWith('FAIL'));
  console.log(failed.join('\n') || 'no failures');
  console.log(`${results.length - failed.length} of ${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();
