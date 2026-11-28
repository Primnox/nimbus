// With more tabs than the sidebar can show, the tab list scrolls inside the
// sidebar: the sidebar stays within the window and the pinned apps and player
// at its foot stay in view. Checked in the sidebar and compact layouts.
const os = require('node:os');
const path = require('node:path');
const { launch } = require('./marionette');

const SHOTS = process.env.NIMBUS_SHOTS || path.join(os.tmpdir(), 'nimbus-sidebar-overflow');
const TABS = 60;
let failed = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!ok) failed++;
}

const SIDE = `
  const r = (el) => el.getBoundingClientRect();
  const box = r(document.getElementById('sidebar-container'));
  const foot = r(document.getElementById('nimbus-sidebar-foot'));
  const sb = gBrowser.tabContainer.arrowScrollbox.scrollbox;
  const list = r(sb);
  const sel = r(gBrowser.selectedTab);
  return {
    winH: window.innerHeight,
    boxBottom: Math.round(box.bottom),
    footBottom: Math.round(foot.bottom),
    scrollH: sb.scrollHeight,
    clientH: sb.clientHeight,
    selInList: sel.top >= list.top - 1 && sel.bottom <= list.bottom + 1,
  };`;

(async () => {
  const m = await launch({ prefs: { 'nimbus.media.systemSessions': false, 'nimbus.layout': 'sidebar' } });
  const run = (s, a) => m.run(s, a);
  try {
    await m.wait(4000);
    await run(`
      for (let i = 1; i < arguments[0]; i++) gBrowser.addTab('about:blank', { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });`, [TABS]);
    await m.wait(1500);
    check(`${TABS} tabs open`, (await run(`return gBrowser.visibleTabs.length;`)) === TABS);

    for (const layout of ['sidebar', 'compact']) {
      await run(`Services.prefs.setStringPref('nimbus.layout', arguments[0]);`, [layout]);
      await m.wait(1200);
      check(`${layout}: layout is on`, (await run(`return document.documentElement.getAttribute('nimbus-layout');`)) === layout);

      await run(`gBrowser.selectedTab = gBrowser.visibleTabs.at(-1);`);
      await m.wait(800);
      const s = await run(SIDE);
      check(`${layout}: sidebar stays within the window`, s.boxBottom <= s.winH, `bottom ${s.boxBottom}, window ${s.winH}`);
      check(`${layout}: foot stays inside the sidebar`, s.footBottom <= s.boxBottom + 1, `foot ${s.footBottom}, sidebar ${s.boxBottom}`);
      check(`${layout}: tab list scrolls`, s.scrollH > s.clientH, `content ${s.scrollH}px in ${s.clientH}px`);
      check(`${layout}: selected last tab is scrolled into view`, s.selInList);
      await m.screenshot(path.join(SHOTS, `${layout}.png`));
    }
  } catch (e) {
    console.log('ERROR', e.message);
    failed++;
  } finally {
    await m.quit();
  }
  console.log(failed ? `${failed} failed` : 'all passed', '| shots in', SHOTS);
  process.exit(failed ? 1 : 0);
})();
