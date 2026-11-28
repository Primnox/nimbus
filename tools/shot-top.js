// The top tabs layout with real sites open, the way it's used.
const { launch } = require('./marionette');
(async () => {
  const m = await launch({ prefs: { 'nimbus.media.systemSessions': false, 'nimbus.layout': 'top', 'media.autoplay.default': 0, 'media.autoplay.blocking_policy': 0 } });
  try {
    await m.wait(5000);
    await m.run(`
      const sys = Services.scriptSecurityManager.getSystemPrincipal();
      gBrowser.selectedBrowser.fixupAndLoadURIString('https://en.wikipedia.org/wiki/Watercolor_painting', { triggeringPrincipal: sys });
      gBrowser.addTrustedTab('https://github.com/');
      gBrowser.addTrustedTab('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    `);
    await m.wait(5000);
    await m.run(`gBrowser.selectedTab = gBrowser.tabs[2];`);
    await m.wait(9000);
    await m.run(`gBrowser.selectedTab = gBrowser.tabs[0];`);
    await m.wait(1500);
    await m.screenshot('D:/nimbus-fx/shots/fx3-top-sites.png');
  } finally {
    await m.quit();
  }
})();
