// Workspaces: separate sets of tabs, a painting each, moving tabs, the
// switcher in every layout, Settings, and the same state after a restart.
const os = require('node:os');
const path = require('node:path');
const { launch } = require('./marionette');

const results = [];
const check = (name, ok, info = '') => { const line = `${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`; results.push(line); console.error('  ' + line); };
const profile = path.join(os.tmpdir(), 'nimbus-fx-workspaces');
const page = (text) => `data:text/html,<title>${text}</title><body style="font:30px sans-serif">${text}</body>`;

(async () => {
  let m = await launch({ profile, fresh: true, prefs: { 'nimbus.media.systemSessions': false, 'browser.startup.page': 3, 'nimbus.scene': 'meadow' } });
  const W = 'const ws = gNimbus.workspaces;';
  const visible = () => m.run(`return gBrowser.visibleTabs.filter((t) => !t.pinned).map((t) => t.label);`);
  try {
    await m.wait(5000);
    const start = await m.run(`${W} const bar = document.getElementById('nimbus-workspaces'); return { chips: bar.querySelectorAll('.ws').length, current: ws.current().name, before: bar.nextElementSibling && bar.nextElementSibling.id, ready: !!ws.ready };`);
    check('starts with one workspace, Home', start.chips === 1 && start.current === 'Home' && start.ready, JSON.stringify(start));
    check('the switcher sits before the tabs across the top', start.before === 'tabbrowser-tabs', start.before);

    await m.run(`const P = Services.scriptSecurityManager.getSystemPrincipal(); gBrowser.selectedTab = gBrowser.addTab(arguments[0], { triggeringPrincipal: P }); gBrowser.addTab(arguments[1], { triggeringPrincipal: P });`, [page('Alpha'), page('Beta')]);
    await m.wait(1500);

    // A new workspace starts with a fresh tab and a name field.
    await m.run(`${W} ws.create();`);
    await m.wait(800);
    const named = await m.run(`const f = document.querySelector('#nimbus-workspaces .ws-field'); if (!f) return null; f.value = 'Study'; f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return true;`);
    await m.wait(500);
    const study = await m.run(`${W} return { names: ws.list.map((w) => w.name), current: ws.current().name, tabs: gBrowser.visibleTabs.filter((t) => !t.pinned).length, hidden: gBrowser.tabs.filter((t) => t.hidden).length };`);
    check('a new workspace is named in place', named && study.names.join(',') === 'Home,Study' && study.current === 'Study', JSON.stringify(study));
    check('it starts with one tab, the others hidden', study.tabs === 1 && study.hidden === 3, `${study.tabs} visible, ${study.hidden} hidden`);
    await m.run(`gBrowser.selectedTab = gBrowser.addTab(arguments[0], { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });`, [page('Gamma')]);
    await m.wait(1200);
    await m.screenshot('D:/nimbus-fx/shots/ws-top.png');

    // Back to Home: its tabs, and the one you had open.
    await m.run(`${W} ws.switchTo(ws.list[0].id);`);
    await m.wait(800);
    const home = await visible();
    const homeSel = await m.run(`return gBrowser.selectedTab.label;`);
    check('switching shows only that workspace\'s tabs', home.includes('Alpha') && home.includes('Beta') && !home.includes('Gamma'), home.join(', '));
    check('and returns to the tab you had there', homeSel === 'Alpha', homeSel);

    // Alt+2 goes to the second workspace.
    await m.run(`document.getElementById('key_nimbusWorkspace2').dispatchEvent(new Event('command'));`);
    await m.wait(800);
    const alt = await m.run(`${W} return [ws.current().name, gBrowser.selectedTab.label];`);
    check('Alt+2 switches to the second workspace', alt[0] === 'Study' && alt[1] === 'Gamma', alt.join(' on '));

    // A painting of its own.
    await m.run(`${W} ws.setScene(ws.list[1].id, 'dusk');`);
    await m.wait(1500);
    const painted = await m.run(`return [document.documentElement.getAttribute('nimbus-theme'), document.documentElement.getAttribute('nimbus-tone')];`);
    check('a workspace can have its own painting', painted[0] === 'dusk' && painted[1] === 'dark', painted.join(' '));
    await m.screenshot('D:/nimbus-fx/shots/ws-study-dusk.png');
    await m.run(`${W} ws.switchTo(ws.list[0].id);`);
    await m.wait(1500);
    const back = await m.run(`return document.documentElement.getAttribute('nimbus-theme');`);
    check('and the theme comes back in the other', back === 'meadow', back);

    // Moving a tab.
    await m.run(`${W} const beta = gBrowser.tabs.find((t) => t.label === 'Beta'); ws.moveTab(beta, ws.list[1].id);`);
    await m.wait(500);
    const moved = await visible();
    check('a moved tab leaves this workspace', !moved.includes('Beta'), moved.join(', '));

    // Picking a tab from another workspace goes there.
    await m.run(`gBrowser.selectedTab = gBrowser.tabs.find((t) => t.label === 'Gamma');`);
    await m.wait(800);
    const jumped = await m.run(`${W} return [ws.current().name, gBrowser.visibleTabs.map((t) => t.label).sort().join(',')];`);
    check('choosing another workspace\'s tab goes to it', jumped[0] === 'Study' && jumped[1].includes('Beta') && jumped[1].includes('Gamma'), jumped.join(': '));

    // The right-click menu offers the move.
    const offered = await m.runAsync(`const done = arguments[arguments.length - 1]; const tab = gBrowser.selectedTab; const menu = document.getElementById('tabContextMenu'); const r = tab.getBoundingClientRect();
      tab.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: r.left + 5, clientY: r.top + 5, screenX: window.screenX + r.left + 5, screenY: window.screenY + r.top + 60, view: window }));
      setTimeout(() => {
        const item = document.getElementById('nimbus-move-workspace');
        const out = [menu.state, item && !item.hidden, item ? item.querySelectorAll('menuitem').length : 0];
        menu.hidePopup();
        done(out);
      }, 600);`);
    check('a tab\'s menu offers Move to workspace', offered[1] === true && offered[2] === 2, JSON.stringify(offered));

    // Closing a workspace's last tab leaves a new tab there.
    await m.run(`for (const t of gBrowser.visibleTabs.filter((x) => !x.pinned && x.label !== 'Gamma')) gBrowser.removeTab(t, { animate: false });`);
    await m.wait(600);
    await m.run(`gBrowser.removeTab(gBrowser.selectedTab, { animate: false });`);
    await m.wait(1200);
    const last = await m.run(`${W} return [ws.current().name, gBrowser.visibleTabs.filter((t) => !t.pinned).length, gBrowser.selectedTab.linkedBrowser.currentURI.spec];`);
    check('closing its last tab stays in the workspace', last[0] === 'Study' && last[1] === 1 && /newtab/.test(last[2]), last.join(' | '));

    // Layouts.
    for (const layout of ['sidebar', 'compact', 'top']) {
      await m.run(`Services.prefs.setStringPref('nimbus.layout', arguments[0]);`, [layout]);
      await m.wait(1500);
      const r = await m.run(`const bar = document.getElementById('nimbus-workspaces'); const b = bar.getBoundingClientRect(); return { parent: bar.parentNode.id, next: bar.nextElementSibling && bar.nextElementSibling.id, w: Math.round(b.width), h: Math.round(b.height) };`);
      const placed = layout === 'top' ? r.next === 'tabbrowser-tabs' : r.parent === 'nimbus-sidebar-head';
      check(`${layout}: the switcher is in place and visible`, placed && r.w > 18 && r.h > 18, JSON.stringify(r));
      if (layout !== 'top') {
        await m.screenshot(`D:/nimbus-fx/shots/ws-${layout}.png`);
      }
    }

    // Settings lists them and can change the painting.
    await m.run(`gNimbus.openSettings('workspaces');`);
    await m.wait(2500);
    const settings = await m.run(`const doc = gBrowser.selectedBrowser.contentDocument; const rows = doc.querySelectorAll('.ws-row'); const sel = rows[0].querySelector('select'); sel.value = 'tide'; sel.dispatchEvent(new Event('change')); return rows.length;`);
    await m.wait(600);
    const homeScene = await m.run(`${W} return ws.list[0].scene;`);
    check('Settings lists workspaces and sets a painting', settings === 2 && homeScene === 'tide', `${settings} rows, Home painting ${homeScene}`);
    await m.screenshot('D:/nimbus-fx/shots/ws-settings.png');
    await m.run(`gBrowser.removeTab(gBrowser.selectedTab, { animate: false });`);
    await m.wait(800);

    // After a restart: the same workspaces, the same tabs in each.
    await m.run(`${W} ws.switchTo(ws.list[1].id);`);
    await m.wait(800);
    const beforeQuit = await m.run(`${W} return [ws.current().name, gBrowser.visibleTabs.filter((t) => !t.pinned).map((t) => t.label).sort().join(','), gBrowser.tabs.filter((t) => t.hidden).length];`);
    await m.quit();
    m = await launch({ profile, fresh: false, prefs: { 'nimbus.media.systemSessions': false, 'browser.startup.page': 3 } });
    await m.wait(7000);
    const afterQuit = await m.run(`${W} return [ws.current().name, gBrowser.visibleTabs.filter((t) => !t.pinned).map((t) => t.label).sort().join(','), gBrowser.tabs.filter((t) => t.hidden).length];`);
    check('a restart keeps workspaces and their tabs', JSON.stringify(beforeQuit) === JSON.stringify(afterQuit), `${beforeQuit.join(' | ')} then ${afterQuit.join(' | ')}`);

    // Deleting a workspace keeps its tabs, in the first one.
    const countBefore = await m.run(`return gBrowser.tabs.length;`);
    await m.run(`${W} ws.remove(ws.list[1].id);`);
    await m.wait(1200);
    const gone = await m.run(`${W} return [ws.list.length, ws.current().name, gBrowser.tabs.length, gBrowser.tabs.filter((t) => t.hidden).length];`);
    check('deleting a workspace keeps its tabs', gone[0] === 1 && gone[1] === 'Home' && gone[2] === countBefore && gone[3] === 0, JSON.stringify(gone));

    const errs = await m.run(`return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /nimbus|workspace/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage + ' @ ' + x.sourceName.split('/').pop() + ':' + x.lineNumber);`);
    check('no errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  } catch (e) {
    check('no exceptions', false, e.stack);
  } finally {
    console.log(results.join('\n'));
    await m.quit();
  }
})();
