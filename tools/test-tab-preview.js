// Firefox's tab hover card on Nimbus's own pages: named Nimbus rather than
// "browser", and pictured over the window's painting rather than empty. Web
// pages keep their site name and picture.
const { launch } = require('./marionette');
const results = [];
const check = (name, ok, info = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`);

const CARD = `const done = arguments[arguments.length - 1];
  (async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const sys = Services.scriptSecurityManager.getSystemPrincipal();
    const tab = gBrowser.addTrustedTab(arguments[0], { triggeringPrincipal: sys });
    await wait(2500);
    gBrowser.selectedTab = gBrowser.addTrustedTab('about:blank', { triggeringPrincipal: sys });
    await wait(800);
    // The event a real hover sends, so the window's own listener opens the card.
    tab.dispatchEvent(new window.CustomEvent('TabHoverStart', { bubbles: true }));
    await wait(1800);
    const set = gBrowser.tabContainer.previewPanel;
    const p = set.tabPanel.panelElement;
    const canvas = p.querySelector('.tab-preview-thumbnail-container canvas');
    let filled = 0;
    if (canvas) {
      const d = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      let opaque = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 200) opaque++;
      filled = Math.round((100 * opaque) / (d.length / 4));
    }
    const out = { open: p.state === 'open', uri: p.querySelector('.tab-preview-uri').textContent, filled };
    set.deactivate(null, { force: true });
    while (gBrowser.tabs.length > 1) gBrowser.removeTab(gBrowser.tabs[gBrowser.tabs.length - 1], { animate: false });
    return out;
  })().then(done, (e) => done({ error: String(e) }));`;

(async () => {
  const m = await launch({ prefs: { 'nimbus.media.systemSessions': false, 'nimbus.layout': 'compact', 'nimbus.scene': 'dusk' } });
  try {
    await m.send('WebDriver:SetTimeouts', { script: 60000 });
    await m.wait(4500);
    const newtab = await m.runAsync(CARD, ['chrome://browser/content/nimbus/newtab.html']);
    check('a new tab\'s card opens', newtab.open, JSON.stringify(newtab));
    check('it says Nimbus, not "browser"', newtab.uri === 'Nimbus', newtab.uri);
    check('its picture has the painting behind the page', newtab.filled >= 95, `${newtab.filled}% filled`);
    const settings = await m.runAsync(CARD, ['chrome://browser/content/nimbus/settings.html']);
    check('Settings says Nimbus too', settings.uri === 'Nimbus', settings.uri);
    check('and is pictured over the painting', settings.filled >= 95, `${settings.filled}% filled`);
    const web = await m.runAsync(CARD, ['https://example.com/']);
    check('a web page keeps its site name', web.uri === 'example.com', web.uri);
    check('and its own picture', web.filled >= 95, `${web.filled}% filled`);
    const errs = await m.run(`return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /nimbus|tab-hover|PageThumbs/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage.slice(0, 160));`);
    check('no errors', errs.length === 0, errs.join(' | '));
  } catch (e) {
    check('no exceptions', false, e.stack);
  } finally {
    console.log(results.join('\n'));
    await m.quit();
  }
})();
