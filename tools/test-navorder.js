// The toolbar order holds in new windows and across a restart.
const os = require('node:os');
const path = require('node:path');
const { launch } = require('./marionette');
const profile = path.join(os.tmpdir(), 'nimbus-fx-navorder');
const ORDER = `return [...document.querySelectorAll('#nav-bar-customization-target > *')].filter((el) => el.getBoundingClientRect().width > 0).map((el) => el.id).join(' ');`;

(async () => {
  for (const fresh of [true, false]) {
    const m = await launch({ profile, fresh });
    try {
      await m.wait(4000);
      await m.context('chrome');
      console.log(fresh ? 'first run' : 'restart', '|', await m.run(ORDER));
      const before = await m.send('WebDriver:GetWindowHandles');
      await m.run('OpenBrowserWindow({ private: true });');
      await m.wait(4000);
      const after = await m.send('WebDriver:GetWindowHandles');
      const prev = before.value || before;
      await m.send('WebDriver:SwitchToWindow', { handle: (after.value || after).find((h) => !prev.includes(h)) });
      await m.wait(1000);
      console.log('  private window |', await m.run(ORDER), '|', await m.run('return gBrowser.selectedBrowser.currentURI.spec;'));
    } finally {
      await m.quit();
    }
  }
})();
