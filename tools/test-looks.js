// The floating command bar, a dark scene and a private window.
const { launch } = require('./marionette');
(async () => {
  const m = await launch();
  try {
    await m.wait(4000);
    await m.run(`gBrowser.selectedBrowser.fixupAndLoadURIString('https://en.wikipedia.org/wiki/Watercolor_painting', { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });`);
    await m.wait(5000);
    await m.run(`gURLBar.search('water');`);
    await m.wait(2500);
    await m.screenshot('D:/nimbus-fx/shots/fx-commandbar.png');
    await m.run(`gURLBar.view.close(); gURLBar.handleRevert(); gBrowser.selectedBrowser.focus();`);
    await m.run(`Services.prefs.setStringPref('nimbus.scene', 'dusk');`);
    await m.wait(2500);
    await m.screenshot('D:/nimbus-fx/shots/fx-dusk.png');
    console.log('dusk ok');
    return;
    await m.wait(5000);
    const handles = await m.send('WebDriver:GetChromeWindowHandles');
    await m.send('WebDriver:SwitchToWindow', { handle: handles[handles.length - 1] });
    await m.wait(1000);
    await m.screenshot('D:/nimbus-fx/shots/fx-private.png');
    console.log('done', handles.length);
  } catch (e) {
    console.log('FAILED', e.message);
  } finally {
    await m.quit();
  }
})();
