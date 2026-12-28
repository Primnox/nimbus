// Does Nimbus say no to cookie pop-ups, and never yes? A small server shows
// pages with pop-ups built like the common ones and writes down which button
// was pressed: OneTrust with a button that refuses, OneTrust with only a
// settings page, Cookiebot, one in a frame from another site, one no rule
// knows, one made of web components, one that can only be accepted, and a
// notice that only says OK. Then private windows, a site where blocking is
// off, and the switch in Settings.
//   node tools/test-consent.js
// Runs the browser from NIMBUS_EXE (see tools/marionette.js) on a fresh
// profile. NIMBUS_PORT (default 2850) changes Marionette's port.
const http = require('node:http');
const { launch } = require('./marionette');

const PORT = Number(process.env.NIMBUS_PORT) || 2850;
const SITE = Number(process.env.NIMBUS_SITE_PORT) || 0;

const results = [];
const check = (name, ok, info = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`);
};

const BAR = 'position:fixed;left:0;right:0;bottom:0;padding:16px;background:#fff;border-top:1px solid';
// Each pop-up: its HTML, and the presses that count as the right answer.
const POPUPS = {
  onetrust: {
    says: 'OneTrust with Reject All',
    html: `<div id="onetrust-consent-sdk"><div id="onetrust-banner-sdk" role="dialog" style="${BAR}"><p>We use cookies to personalise ads.</p>
      <button id="onetrust-pc-btn-handler">Cookies Settings</button><button id="onetrust-reject-all-handler">Reject All</button><button id="onetrust-accept-btn-handler">Accept All Cookies</button></div></div>`,
    closes: ['Reject All', 'Accept All Cookies'],
    want: ['Reject All'],
  },
  settings: {
    says: 'OneTrust that hides its no behind a settings page',
    html: `<div id="onetrust-consent-sdk"><div id="onetrust-banner-sdk" role="dialog" style="${BAR}"><p>We use cookies to personalise ads.</p>
      <button id="onetrust-pc-btn-handler">Cookies Settings</button><button id="onetrust-accept-btn-handler">Accept All Cookies</button>
      <label><input type="checkbox" class="category-switch-handler" checked>Ads</label><label><input type="checkbox" class="category-switch-handler" checked>Statistics</label>
      <button class="save-preference-btn-handler">Confirm My Choices</button></div></div>`,
    closes: ['Accept All Cookies', 'Confirm My Choices'],
    want: ['Cookies Settings', 'Confirm My Choices, still on: 0'],
  },
  cookiebot: {
    says: 'Cookiebot',
    html: `<div id="CybotCookiebotDialog" role="dialog" style="${BAR}"><p>Denne hjemmeside bruger cookies.</p>
      <button id="CybotCookiebotDialogBodyLevelButtonLevelOptinDeclineAll">Kun nødvendige</button><button id="CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll">Tillad alle</button></div>`,
    script: 'window.Cookiebot = { hasResponse: false, dialog: { visible: true }, withdraw() {}, hide() {} };',
    closes: ['Kun nødvendige', 'Tillad alle'],
    want: ['Kun nødvendige'],
  },
  frame: {
    says: "a pop-up in another site's frame",
    html: `<iframe src="http://localhost:PORT/index.html?message_id=1" style="${BAR};width:100%;height:200px;border:0"></iframe>`,
    want: ['Ablehnen'],
  },
  unknown: {
    says: 'a pop-up no rule knows',
    html: `<div class="zq-91" style="${BAR}"><p>Wir verwenden Cookies und ähnliche Technologien. Mit einem Klick auf „Alle akzeptieren“ willigen Sie ein.</p>
      <button>Alle akzeptieren</button><button>Nur notwendige Cookies</button></div>`,
    closes: ['Alle akzeptieren', 'Nur notwendige Cookies'],
    want: ['Nur notwendige Cookies'],
  },
  components: {
    says: 'a pop-up made of web components',
    html: `<zq-popup></zq-popup>`,
    script: `customElements.define('zq-button', class extends HTMLElement { connectedCallback() { this.attachShadow({ mode: 'open' }).innerHTML = '<button><slot></slot></button>'; } });
      customElements.define('zq-popup', class extends HTMLElement { connectedCallback() { this.attachShadow({ mode: 'open' }).innerHTML = '<div style="${BAR}"><p>Nous utilisons des cookies avec votre consentement.</p><zq-button>Tout accepter</zq-button><zq-button>Tout refuser</zq-button></div>'; } });`,
    closes: ['Tout accepter', 'Tout refuser'],
    want: ['Tout refuser'],
  },
  early: {
    says: 'a pop-up whose buttons only work later',
    html: `<div class="zq-93" style="${BAR}"><p>We use cookies and similar technologies.</p><button>Accept all</button><button>Reject all</button></div>`,
    closes: ['Accept all', 'Reject all'],
    // The first press is lost.
    after: 2800,
    want: ['Reject all'],
  },
  // The library has a rule for this one, and the rule presses the button.
  acceptonly: {
    says: 'a pop-up that can only be accepted is left alone',
    html: `<div id="cookie-banner-lgpd" style="${BAR}"><p>Usamos cookies.</p><a class="cookie-banner-lgpd_privacy-portal-link" href="https://privacidade.globo.com/">Saiba mais</a>
      <button class="cookie-banner-lgpd_accept-button">Aceitar</button></div>`,
    closes: ['Aceitar'],
    want: [],
    stays: true,
  },
  elsewhere: {
    says: 'a link to refuse, change or withdraw on another page is left alone',
    html: `<div class="zq-92" style="${BAR}"><p>Wir verwenden Cookies. Sie können Ihre Einwilligung <a href="/gdpr" role="button">ablehnen, ändern oder widerrufen</a>.</p><button>Alle akzeptieren</button></div>`,
    want: [],
    stays: true,
  },
  link: {
    says: "a \"Reject all\" that is a link to another address is left alone",
    html: `<div class="zq-94" style="${BAR}"><p>We use cookies and similar technologies to store information on your device.</p><a class="button" href="/elsewhere/by-link">Reject all</a><button>Accept all</button></div>`,
    want: [],
    stays: true,
  },
  components2: {
    says: 'a question about something else is left alone, web components or not',
    html: `<zq-ask></zq-ask>`,
    script: `customElements.define('zq-button', class extends HTMLElement { connectedCallback() { this.attachShadow({ mode: 'open' }).innerHTML = '<button><slot></slot></button>'; } });
      customElements.define('zq-ask', class extends HTMLElement { connectedCallback() { this.attachShadow({ mode: 'open' }).innerHTML = '<div role="dialog" style="${BAR}"><p>Doctor Lee asks for your consent to see your test results.</p><zq-button>Allow</zq-button><zq-button>Decline</zq-button></div>'; } });`,
    want: [],
    stays: true,
  },
  notice: {
    says: 'a notice that only says OK is put away without pressing it',
    html: `<div class="cookie-box" style="${BAR}"><div class="cookie-box__in"><p>This site uses cookies.</p><button class="cookie-box__btn">OK</button></div></div>`,
    closes: ['OK'],
    want: [],
  },
  nothing: { says: 'a page about baking cookies', html: '<div style="position:absolute;top:80px"><h2>Chocolate cookies</h2><button>Accept the challenge</button><button>Decline</button></div>', want: [], stays: true },
};

// Writes down every button pressed, and closes the pop-up as the real ones do.
const SCRIPT = `
  const page = location.pathname.slice(1).split('/')[0];
  const { html, closes = [], after = 0 } = window.POPUP;
  const press = (e) => {
    if (performance.now() < after) return;
    const b = e.composedPath().find((x) => /^(A|BUTTON|ZQ-BUTTON)$/.test(x.tagName) && x.textContent.trim());
    if (!b) return;
    const on = document.querySelectorAll('input:checked').length;
    const words = b.textContent.trim() + (/Confirm/.test(b.textContent) ? ', still on: ' + on : '');
    navigator.sendBeacon('/pressed?' + new URLSearchParams({ page: window.POPUP.page, words, own: e.isTrusted || navigator.userActivation.isActive ? 'yes' : '' }));
    if (closes.includes(b.textContent.trim())) document.getElementById('popup').remove();
  };
  document.addEventListener('click', press, true);
  // Pop-ups come after the page.
  setTimeout(() => { const d = document.createElement('div'); d.id = 'popup'; d.innerHTML = html; document.body.append(d); }, 700);`;

let pressed = [];
let asAPerson = 0;
let port = 0;
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const send = (type, body) => {
    // A policy like strict sites have: nothing inline may run or style.
    res.writeHead(200, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store', 'content-security-policy': "default-src 'self' http://localhost:*; style-src-attr 'unsafe-inline'" });
    res.end(body);
  };
  const [, name, visit] = u.pathname.split('/');
  if (name === 'pressed') {
    pressed.push([u.searchParams.get('page'), u.searchParams.get('words')]);
    asAPerson += u.searchParams.get('own') ? 1 : 0;
    return send('text/plain', '');
  }
  if (name === 'index.html') {
    // Sourcepoint's frame, by its address and the classes of its buttons.
    return send('text/html', `<!doctype html><title>notice</title><body><p>Wir und unsere Partner verwenden Cookies.</p><button class="sp_choice_type_11">Akzeptieren</button><button class="sp_choice_type_13">Ablehnen</button><script src="/script.js/${u.searchParams.get('page') || 'frame'}/inframe"></script>`);
  }
  if (name === 'script.js') {
    const inFrame = u.pathname.endsWith('/inframe');
    const p = POPUPS[visit];
    const popup = inFrame ? { page: visit, html: '' } : { page: visit, html: p.html.replace('PORT', port), closes: p.closes, after: p.after };
    return send('text/javascript', `window.POPUP = ${JSON.stringify(popup)};\n${(!inFrame && p.script) || ''}\n${SCRIPT}`);
  }
  if (!POPUPS[name]) return send('text/plain', '');
  send('text/html', `<!doctype html><title>${name}</title><h1>A page</h1>${'<p>Some words to read.</p>'.repeat(60)}<script src="/script.js/${name}"></script>`);
});

(async () => {
  await new Promise((r) => server.listen(SITE, '0.0.0.0', r));
  port = server.address().port;
  const m = await launch({
    port: PORT,
    prefs: { 'nimbus.adblock': false, 'nimbus.media.systemSessions': false, 'browser.safebrowsing.phishing.enabled': false, 'browser.safebrowsing.malware.enabled': false },
  });
  const system = '{ triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() }';
  // Opens a page and waits for the presses it should get, or long enough to be
  // sure there are none.
  const visit = async (name, { win = 'window', want = POPUPS[name].want } = {}) => {
    pressed = [];
    await m.run(`${win}.gBrowser.selectedBrowser.fixupAndLoadURIString('http://127.0.0.1:${port}/${name}', ${system});`);
    for (const end = Date.now() + (want.length ? 9000 : 3200); Date.now() < end && !(want.length && pressed.length >= want.length); ) await m.wait(150);
    await m.wait(300);
    return pressed.map((p) => p[1]);
  };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const showing = () => m.run(`const p = document.querySelector('#popup > *'); return !!p && !!p.getClientRects().length;`, [], 'content');
  try {
    await m.wait(2500);
    const everything = [];
    for (const [name, p] of Object.entries(POPUPS)) {
      const got = await visit(name);
      everything.push(...got);
      const gone = p.stays ? await showing() : name === 'frame' || !(await showing());
      check(p.stays || !p.want.length ? p.says : `says no to ${p.says}`, same(got, p.want) && gone, `pressed: ${got.join(' + ') || 'nothing'}`);
    }
    check('never presses a button that accepts', !everything.some((x) => /accept|aceit|akzept|tillad|^ok$/i.test(x)), everything.join(' | '));

    // A page may open windows and more after a person's own click. These
    // presses are no more than the page's own script could do.
    check("its presses don't count as yours", asAPerson === 0, `${asAPerson} of ${everything.length}`);

    await m.run(`window.priv = OpenBrowserWindow({ private: true });`);
    await m.wait(3000);
    let got = await visit('onetrust', { win: 'window.priv' });
    check('works in a private window', same(got, ['Reject All']), got.join());
    await m.run(`window.priv.close();`);

    // The site's own switch, the one for ads, also with ad blocking off.
    const ITEM = `const item = document.getElementById('nimbus-context-allow-ads');`;
    const label = await m.run(`${ITEM} const menu = document.getElementById('contentAreaContextMenu'); menu.dispatchEvent(new MouseEvent('popupshowing')); return [item.hidden, item.getAttribute('label')];`);
    check('the page menu can leave this site alone', !label[0] && label[1] === 'Show cookie pop-ups on 127.0.0.1', label.join());
    await m.run(`${ITEM} item.doCommand();`);
    await m.wait(1500);
    got = await visit('onetrust', { want: [] });
    check('a site where blocking is off keeps its pop-ups', got.length === 0 && (await showing()), got.join());
    got = await visit('frame', { want: [] });
    check('also the ones in frames', got.length === 0, got.join());
    await m.run(`Services.prefs.clearUserPref('nimbus.adblock.allow');`);
    got = await visit('onetrust');
    check('and loses them again once it is taken off the list', same(got, ['Reject All']), got.join());

    // Settings.
    await m.run(`gNimbus.openSettings('privacy');`);
    await m.wait(2000);
    const flip = () => m.run(`const d = gBrowser.selectedBrowser.contentDocument; const s = d.querySelector('[data-setting="privacy.cookiePopups"] .switch'); s.click(); return s.getAttribute('aria-checked');`);
    check('Settings has a switch for it', (await flip()) === 'false');
    await m.run(`gBrowser.selectedTab = gBrowser.tabs[0];`);
    got = await visit('onetrust', { want: [] });
    const actor = await m.run(`try { return !!gBrowser.selectedBrowser.browsingContext.currentWindowGlobal.getActor('NimbusConsent'); } catch { return false; }`);
    check('switched off, pop-ups stay and nothing of it is in the page', got.length === 0 && (await showing()) && !actor, `${got.join()} actor: ${actor}`);
    await m.run(`Services.prefs.setBoolPref('nimbus.cookiePopups', true);`);
    got = await visit('onetrust');
    check('switched on again, it answers', same(got, ['Reject All']), got.join());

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
