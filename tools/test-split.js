// Firefox's split view inside every Nimbus layout: two pages side by side,
// the split shown in the tab strip, the picker for a new split, and undoing it.
const { launch } = require('./marionette');
const results = [];
const check = (name, ok, info = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`);

const page = (color, text) => `data:text/html,<body style="margin:0;background:${encodeURIComponent(color)};font:40px sans-serif;display:grid;place-items:center;height:100vh">${text}</body>`;

(async () => {
  const m = await launch({ prefs: { 'nimbus.media.systemSessions': false } });
  try {
    await m.wait(5000);
    await m.context('chrome');
    await m.run(`const P = Services.scriptSecurityManager.getSystemPrincipal();
      window.splitA = gBrowser.addTab(arguments[0], { triggeringPrincipal: P });
      window.splitB = gBrowser.addTab(arguments[1], { triggeringPrincipal: P });
      gBrowser.selectedTab = splitA;`, [page('#f6d3a8', 'Left page'), page('#a8d8f6', 'Right page')]);
    await m.wait(1500);
    await m.run(`gBrowser.addTabSplitView([splitA, splitB], { trigger: 'menu_open' }); gBrowser.selectedTab = splitA;`);
    await m.wait(1500);

    const measure = `const box = (el) => { const r = el.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; };
      const wrap = splitA.splitview;
      return { split: !!wrap && wrap.tabs.length, a: box(splitA.linkedBrowser), b: box(splitB.linkedBrowser), panels: box(document.getElementById('tabbrowser-tabpanels')),
        wrapper: wrap ? box(wrap) : null, splitter: !!document.querySelector('#tabbrowser-tabpanels splitter, .split-view-splitter, [id*=splitter][orient]'),
        layout: document.documentElement.getAttribute('nimbus-layout') };`;
    for (const layout of ['top', 'sidebar', 'compact', 'hidden']) {
      await m.run(`Services.prefs.setStringPref('nimbus.layout', arguments[0]);`, [layout]);
      await m.wait(1800);
      const r = await m.run(measure);
      const side = r.a[2] > 150 && r.b[2] > 150 && r.a[3] > 200 && r.b[3] > 200 && Math.abs(r.a[1] - r.b[1]) < 4 && r.a[0] + r.a[2] <= r.b[0] + 2;
      check(`${layout}: both pages side by side`, r.split === 2 && side, `left ${r.a.join(',')} right ${r.b.join(',')}`);
      const inside = r.a[0] >= r.panels[0] - 1 && r.b[0] + r.b[2] <= r.panels[0] + r.panels[2] + 1;
      check(`${layout}: pages stay inside the page area`, inside, `area ${r.panels.join(',')}`);
      if (layout !== 'hidden') {
        check(`${layout}: the split shows in the tab strip`, r.wrapper && r.wrapper[2] > 0 && r.wrapper[3] > 0, String(r.wrapper));
      }
      await m.screenshot(`D:/nimbus-fx/shots/split-${layout}.png`);
    }
    await m.run(`Services.prefs.setStringPref('nimbus.layout', 'top');`);
    await m.wait(1200);

    // The right side can be clicked into: it gets focus and keeps its page.
    const focus = await m.run(`gBrowser.selectedTab = splitB; return [gBrowser.selectedBrowser === splitB.linkedBrowser, splitA.linkedBrowser.getBoundingClientRect().width > 150];`);
    check('switching sides keeps both visible', focus[0] && focus[1]);

    // Undo the split: one page fills the area again.
    await m.run(`splitA.splitview.unsplitTabs(); gBrowser.selectedTab = splitA;`);
    await m.wait(1200);
    const back = await m.run(`const p = document.getElementById('tabbrowser-tabpanels').getBoundingClientRect(); const a = splitA.linkedBrowser.getBoundingClientRect(); return [!splitA.splitview, Math.round(a.width), Math.round(p.width)];`);
    check('separating fills the page area again', back[0] && back[1] >= back[2] - 4, `${back[1]} of ${back[2]}`);

    // A new split from the keyboard opens the tab picker beside the page.
    await m.run(`gBrowser.selectedTab = splitA; BrowserCommands.addTabSplitView();`);
    await m.wait(2500);
    const picker = await m.run(`const t = gBrowser.selectedTab; return { url: t.linkedBrowser.currentURI.spec, split: !!t.splitview, w: Math.round(t.linkedBrowser.getBoundingClientRect().width) };`);
    check('a new split opens the tab picker', picker.split && picker.url === 'about:opentabs' && picker.w > 150, JSON.stringify(picker));
    await m.screenshot('D:/nimbus-fx/shots/split-picker.png');

    const errs = await m.run(`return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /nimbus|split/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage + ' @ ' + x.sourceName.split('/').pop() + ':' + x.lineNumber);`);
    check('no errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  } catch (e) {
    check('no exceptions', false, e.stack);
  } finally {
    console.log(results.join('\n'));
    await m.quit();
  }
})();
