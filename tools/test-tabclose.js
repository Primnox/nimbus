// Closing a tab in the top tab layout leaves no gap: the closed tab really goes
// away, the tabs after it slide back, and so does the new tab button.
const os = require('node:os');
const path = require('node:path');
const { launch } = require('./marionette');

const SHOTS = process.env.NIMBUS_SHOTS || path.join(os.tmpdir(), 'nimbus-tabclose');
let failed = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!ok) failed++;
}

// Every tab element in the strip, the gaps between the visible ones, and the
// gap between the last tab and the new tab button.
const STRIP = `
  const box = document.getElementById('tabbrowser-arrowscrollbox');
  const els = [...box.querySelectorAll('tab.tabbrowser-tab')];
  const r = (el) => el.getBoundingClientRect();
  const shown = els.filter((t) => !t.pinned && !t.hidden && !t.closing);
  const rects = shown.map((t) => [Math.round(r(t).left), Math.round(r(t).right)]);
  const gaps = [];
  for (let i = 1; i < rects.length; i++) gaps.push(rects[i][0] - rects[i - 1][1]);
  const plus = r(document.getElementById('tabs-newtab-button'));
  return {
    dom: els.length,
    ghosts: els.filter((t) => t.closing).length,
    gaps,
    plusGap: Math.round(plus.left - rects.at(-1)[1]),
    widths: shown.map((t) => Math.round(r(t).width)),
  };`;

// A real left click, reported as coming from a mouse, so Firefox treats it the
// way it treats a person closing a tab.
const CLICK_CLOSE = `
  const tab = gBrowser.visibleTabs[arguments[0]];
  const b = tab.querySelector('.tab-close-button').getBoundingClientRect();
  const x = b.left + b.width / 2, y = b.top + b.height / 2;
  const mouse = (type, clickCount, buttons) =>
    window.synthesizeMouseEvent(type, x, y, { button: 0, buttons, clickCount, inputSource: MouseEvent.MOZ_SOURCE_MOUSE }, {});
  mouse('mousemove', 0, 0);
  mouse('mousedown', 1, 1);
  mouse('mouseup', 1, 0);`;

(async () => {
  const m = await launch({ prefs: { 'nimbus.media.systemSessions': false, 'nimbus.layout': 'top' } });
  const run = (s, a) => m.run(s, a);
  const strip = () => run(STRIP);
  const shot = (name) => m.screenshot(path.join(SHOTS, `${name}.png`));
  try {
    await m.wait(4000);
    check('top tab layout is on', (await run(`return document.documentElement.getAttribute('nimbus-layout');`)) === 'top');

    const openFour = async () => {
      await run(`
        while (gBrowser.visibleTabs.length > 1) gBrowser.removeTab(gBrowser.visibleTabs.at(-1), { animate: false });
        for (let i = 0; i < 3; i++) gBrowser.addTab('about:blank', { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });
        gBrowser.tabContainer._unlockTabSizing();`);
      await m.wait(1200);
    };

    await openFour();
    let s = await strip();
    check('four tabs open', s.dom === 4, `dom ${s.dom}`);
    await shot('1-four-tabs');

    // Close the last tab with its close button (the case in the bug report).
    await run(`gBrowser.selectedTab = gBrowser.visibleTabs.at(-1);`);
    await m.wait(400);
    await run(CLICK_CLOSE, [3]);
    await m.wait(1500);
    s = await strip();
    check('closed last tab is gone from the strip', s.ghosts === 0 && s.dom === 3, `dom ${s.dom}, ghosts ${s.ghosts}`);
    check('new tab button sits right after the last tab', s.plusGap >= 0 && s.plusGap <= 12, `gap ${s.plusGap}px`);
    await shot('2-closed-last');

    // Close a middle tab with its close button: the tabs after it slide back.
    await run(`gBrowser.selectedTab = gBrowser.visibleTabs[1];`);
    await m.wait(400);
    await run(CLICK_CLOSE, [1]);
    await m.wait(1500);
    s = await strip();
    check('closed middle tab is gone from the strip', s.ghosts === 0 && s.dom === 2, `dom ${s.dom}, ghosts ${s.ghosts}`);
    check('no gap between the tabs left', s.gaps.every((g) => g <= 6), `gaps ${s.gaps.join(',')}`);
    await shot('3-closed-middle');

    // Moving the pointer onto the page lets the tabs grow back to full width.
    await run(`
      const b = gBrowser.selectedBrowser.getBoundingClientRect();
      window.synthesizeMouseEvent('mousemove', b.left + b.width / 2, b.top + b.height / 2, { button: 0, buttons: 0, inputSource: MouseEvent.MOZ_SOURCE_MOUSE }, {});`);
    await m.wait(800);
    s = await strip();
    check('tab widths unlock once the pointer leaves', !(await run(`return gBrowser.tabContainer._hasTabTempMaxWidth;`)));
    check('new tab button follows the tabs', s.plusGap >= 0 && s.plusGap <= 12, `gap ${s.plusGap}px, widths ${s.widths.join(',')}`);
    await shot('4-pointer-left');

    // Ctrl+W and other ways of closing animate too.
    await openFour();
    await run(`gBrowser.selectedTab = gBrowser.visibleTabs[1]; gBrowser.removeCurrentTab({ animate: true });`);
    await m.wait(1500);
    s = await strip();
    check('tab closed from the keyboard is gone', s.ghosts === 0 && s.dom === 3, `dom ${s.dom}, ghosts ${s.ghosts}`);
    check('no gap after closing from the keyboard', s.gaps.every((g) => g <= 6) && s.plusGap <= 12, `gaps ${s.gaps.join(',')}, plus ${s.plusGap}px`);

    // Tabs still stop at their usual width in this layout.
    check('tabs stay at most 200px wide', s.widths.every((w) => w <= 200), `widths ${s.widths.join(',')}`);

    // New tabs open fully, with nothing half drawn.
    await run(`gBrowser.addTab('about:blank', { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });`);
    await m.wait(1200);
    s = await strip();
    check('a new tab opens to full width', s.dom === 4 && Math.min(...s.widths) > 60, `widths ${s.widths.join(',')}`);
    await shot('5-reopened');
  } catch (e) {
    console.log('ERROR', e.message);
    failed++;
  } finally {
    await m.quit();
  }
  console.log(failed ? `${failed} failed` : 'all passed', '| shots in', SHOTS);
  process.exit(failed ? 1 : 0);
})();
