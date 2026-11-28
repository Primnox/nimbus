// Opens the build, screenshots it and prints the layout of the main window.
const path = require('node:path');
const { launch } = require('./marionette');

const OUT = process.argv[2] || 'D:/nimbus-fx/shots';
(async () => {
  const m = await launch();
  try {
    await m.wait(5000);
    await m.screenshot(path.join(OUT, 'fx-01.png'));
    const info = await m.run(`
      const q = (s) => document.querySelector(s);
      const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; };
      const path = (el) => { const out = []; while (el && el !== document.documentElement) { out.unshift(el.id ? '#' + el.id : el.localName); el = el.parentNode && el.parentNode.host ? el.parentNode.host : el.parentNode; } return out.join(' > '); };
      return {
        nimbus: document.documentElement.getAttribute('nimbus'),
        tone: document.documentElement.getAttribute('nimbus-tone'),
        atmo: !!q('#nimbus-atmo'),
        ridges: document.querySelectorAll('#nimbus-atmo .ridge').length,
        size: [window.innerWidth, window.innerHeight],
        navbar: path(q('#nav-bar')), navbarBox: box(q('#nav-bar')),
        urlbar: box(q('#urlbar')),
        buttons: path(q('.titlebar-buttonbox-container')), buttonsBox: box(q('.titlebar-buttonbox-container')),
        toolbox: box(q('#navigator-toolbox')),
        tabsToolbar: box(q('#TabsToolbar')), tabsToolbarHidden: q('#TabsToolbar') && q('#TabsToolbar').hidden,
        sidebarContainer: box(q('#sidebar-container')), sidebarHidden: q('#sidebar-container').hidden,
        sidebarChildren: [...q('#sidebar-container').children].map((c) => c.id || c.localName),
        verticalTabs: box(q('#vertical-tabs')), tabs: path(q('#tabbrowser-tabs')),
        tabbox: box(q('#tabbrowser-tabbox')),
        browserChildren: [...q('#browser').children].map((c) => c.id || c.localName),
        bodyChildren: [...document.body.children].map((c) => c.id || c.localName),
        verticalPref: Services.prefs.getBoolPref('sidebar.verticalTabs'),
      };
    `);
    console.log(JSON.stringify(info, null, 1));
  } catch (e) {
    console.error('FAILED', e.message);
  } finally {
    await m.quit();
  }
})();
