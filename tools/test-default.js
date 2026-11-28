// A brand-new profile opens in the top tabs layout, and keeps it after a restart.
const os = require('node:os');
const path = require('node:path');
const { launch } = require('./marionette');

const profile = path.join(os.tmpdir(), 'nimbus-fx-default');
const results = [];
const check = (name, ok, info = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`);

(async () => {
  for (const fresh of [true, false]) {
    const m = await launch({ profile, fresh, prefs: { 'nimbus.media.systemSessions': false } });
    const when = fresh ? 'new profile' : 'after restart';
    try {
      await m.wait(5000);
      await m.context('chrome');
      const r = await m.run(`return {
        layout: document.documentElement.getAttribute('nimbus-layout'),
        vertical: Services.prefs.getBoolPref('sidebar.verticalTabs'),
        tabsOnTop: document.getElementById('TabsToolbar').contains(document.getElementById('tabbrowser-tabs')) && document.getElementById('TabsToolbar').getBoundingClientRect().height > 20,
        navOnTop: document.getElementById('nav-bar').parentNode.id === 'navigator-toolbox',
        order: [...document.querySelectorAll('#nav-bar-customization-target > *')].filter((el) => el.getBoundingClientRect().width > 0).map((el) => el.id).slice(0, 4).join(' '),
        strays: [...document.querySelectorAll('#nav-bar-customization-target > *')].filter((el) => el.getBoundingClientRect().width > 0 && /^(sidebar-button|customizableui-special-spring)/.test(el.id)).map((el) => el.id),
        fieldShare: document.getElementById('urlbar-container').getBoundingClientRect().width / document.getElementById('nav-bar-customization-target').getBoundingClientRect().width,
        capsule: (() => { const r = document.getElementById('sidebar-container').getBoundingClientRect(); return r.width > 0 && r.width <= 56; })(),
        page: gBrowser.selectedBrowser.currentURI.spec,
        field: gURLBar.value,
        errors: Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /nimbus/i.test(x.sourceName + ' ' + x.errorMessage)).length,
      };`);
      check(`${when}: top tabs layout`, r.layout === 'top' && r.vertical === false, `${r.layout} vertical=${r.vertical}`);
      check(`${when}: tabs and address across the top`, r.tabsOnTop && r.navOnTop);
      check(`${when}: back, forward, reload lead the address bar`, r.order === 'back-button forward-button stop-reload-button urlbar-container', r.order);
      check(`${when}: apps capsule at the left`, r.capsule);
      check(`${when}: no stray buttons or spacers in the address bar`, r.strays.length === 0 && r.fieldShare > 0.8, `${r.strays.join(' ')} field=${r.fieldShare.toFixed(2)}`);
      check(`${when}: Nimbus new tab`, r.page === 'chrome://browser/content/nimbus/newtab.html', r.page);
      check(`${when}: address field empty on the new tab`, r.field === '', r.field);
      check(`${when}: no Nimbus errors`, r.errors === 0, String(r.errors));
      if (fresh) {
        await m.screenshot('D:/nimbus-fx/shots/fx3-default.png');
      }
    } catch (e) {
      check(`${when}: no exceptions`, false, e.stack);
    } finally {
      await m.quit();
    }
  }
  console.log(results.join('\n'));
  console.log(`${results.filter((r) => r.startsWith('PASS')).length} of ${results.length} passed`);
})();
