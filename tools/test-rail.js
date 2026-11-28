// The compact rail keeps one centre line: the buttons, workspaces, each
// tab's icon and highlight, and the new tab button. The sidebar layout keeps
// its full-width tabs.
const { launch } = require('./marionette');
const results = [];
const check = (name, ok, info = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`);

const MEASURE = `const done = arguments[arguments.length - 1];
  (async () => {
    Services.prefs.setStringPref('nimbus.layout', arguments[0]);
    await new Promise((r) => setTimeout(r, 1500));
    const mid = (el) => { const b = el && el.getBoundingClientRect(); return b && b.width ? +(b.left + b.width / 2).toFixed(1) : null; };
    const tab = gBrowser.selectedTab;
    return {
      rail: mid(document.getElementById('sidebar-container')),
      back: mid(document.getElementById('back-button')),
      ws: mid(document.querySelector('#nimbus-workspaces .ws')),
      icon: mid(tab.querySelector('.tab-icon-stack') || tab.querySelector('.tab-icon-image')),
      highlight: mid(tab.querySelector('.tab-background')),
      highlightWidth: Math.round(tab.querySelector('.tab-background').getBoundingClientRect().width),
      tabWidth: Math.round(tab.getBoundingClientRect().width),
      newtab: mid(document.getElementById('tabs-newtab-button')),
    };
  })().then(done, (e) => done({ error: String(e) }));`;

(async () => {
  const m = await launch({ prefs: { 'nimbus.media.systemSessions': false } });
  try {
    await m.send('WebDriver:SetTimeouts', { script: 60000 });
    await m.wait(4500);
    await m.run(`gBrowser.selectedTab = gBrowser.addTrustedTab('chrome://browser/content/nimbus/settings.html', { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() }); return true;`);
    const c = await m.runAsync(MEASURE, ['compact']);
    const off = (k) => Math.abs(c[k] - c.rail);
    for (const k of ['back', 'ws', 'icon', 'highlight', 'newtab']) {
      check(`compact: ${k} on the rail's centre line`, c[k] !== null && off(k) <= 1.5, `${c[k]} against ${c.rail}`);
    }
    const s = await m.runAsync(MEASURE, ['sidebar']);
    check('sidebar: tab highlights still fill the tab, less 6px each side', s.highlightWidth === s.tabWidth - 12, `${s.highlightWidth} in ${s.tabWidth}`);
    await m.run(`Services.prefs.setStringPref('nimbus.layout', 'top'); return true;`);
  } catch (e) {
    check('no exceptions', false, e.stack);
  } finally {
    console.log(results.join('\n'));
    await m.quit();
  }
})();
