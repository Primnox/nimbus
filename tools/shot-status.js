// The link status pill over a page.
const { launch } = require('./marionette');
(async () => {
  const m = await launch({ prefs: { 'nimbus.media.systemSessions': false } });
  try {
    await m.wait(4000);
    await m.run(`gBrowser.selectedBrowser.fixupAndLoadURIString('https://example.com/', { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });`);
    await m.wait(3000);
    await m.run(`XULBrowserWindow.setOverLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ');`);
    await m.wait(600);
    const r = await m.run(`const l = document.getElementById('statuspanel-label'); const r = l.getBoundingClientRect(); const c = gBrowser.selectedBrowser.getBoundingClientRect(); return { left: Math.round(r.x - c.x), bottom: Math.round(c.bottom - r.bottom), h: Math.round(r.height), radius: getComputedStyle(l).borderTopLeftRadius, text: l.textContent };`);
    console.log(JSON.stringify(r));
    await m.screenshot('D:/nimbus-fx/shots/fx2-status.png');
  } finally {
    await m.quit();
  }
})();
