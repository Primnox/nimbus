// Screenshots of the six designed Settings sections, each beside its artboard
// from the design canvas, so the differences can be seen and fixed.
//
// NIMBUS_DESIGNS is the folder with the Settings*.dc.html artboards (1280x1000
// each) and NIMBUS_SHOTS where the pictures go (default the system temp
// folder). NIMBUS_PORT (default 2846) and NIMBUS_PROFILES pick the port and the
// folder for the profile. Writes <section>.png for Settings, and
// <section>-design.png for the artboard. NIMBUS_ONLY=privacy,tabs limits it.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { launch } = require('./marionette');

const SHOTS = process.env.NIMBUS_SHOTS || os.tmpdir();
const DESIGNS = process.env.NIMBUS_DESIGNS;
const PORT = Number(process.env.NIMBUS_PORT) || 2846;
const PROFILES = process.env.NIMBUS_PROFILES || os.tmpdir();

const SECTIONS = {
  privacy: 'SettingsPrivacy',
  permissions: 'SettingsPermissions',
  passwords: 'SettingsPasswords',
  downloads: 'SettingsDownloads',
  languages: 'SettingsLanguages',
  accessibility: 'SettingsAccessibility',
};

(async () => {
  const only = (process.env.NIMBUS_ONLY || Object.keys(SECTIONS).join(',')).split(',');
  const m = await launch({ profile: path.join(PROFILES, 'nimbus-shot-settings'), port: PORT, args: ['-purgecaches'], prefs: { 'nimbus.update.auto': false, 'nimbus.media.systemSessions': false } });
  try {
    await m.wait(5000);
    // The artboards are 1280 by 1000: make the window that tall, and look at
    // the page area the way the artboard draws it.
    await m.context('chrome');
    await m.send('WebDriver:SetWindowRect', { width: 1296, height: 1130 });
    await m.wait(1200);
    for (const id of only) {
      await m.runAsync(`
        const done = arguments[arguments.length - 1];
        (async () => {
          while (gBrowser.tabs.length > 1) gBrowser.removeTab(gBrowser.tabs[gBrowser.tabs.length - 1]);
          const tab = gBrowser.addTrustedTab('chrome://browser/content/nimbus/settings.html#${id}');
          gBrowser.selectedTab = tab;
          for (let i = 0; i < 60; i++) {
            const body = tab.linkedBrowser.contentDocument && tab.linkedBrowser.contentDocument.body;
            if (body && body.dataset.built) break;
            await new Promise((r) => setTimeout(r, 250));
          }
          await new Promise((r) => setTimeout(r, 1500));
        })().then(done, (e) => done('ERR ' + e));`);
      await m.screenshot(path.join(SHOTS, `${id}.png`));
      if (DESIGNS && fs.existsSync(path.join(DESIGNS, `${SECTIONS[id]}.dc.html`))) {
        const file = path.join(DESIGNS, `${SECTIONS[id]}.dc.html`).replace(/\\/g, '/');
        await m.runAsync(`
          const done = arguments[arguments.length - 1];
          (async () => {
            gBrowser.selectedTab = gBrowser.addTrustedTab('file:///${file}');
            await new Promise((r) => setTimeout(r, 2500));
          })().then(done, (e) => done('ERR ' + e));`);
        await m.screenshot(path.join(SHOTS, `${id}-design.png`));
      }
    }
  } finally {
    await m.quit();
  }
})();
