// Pictures of Nimbus Setup's page (setup/ui/index.html, as build.rs fills it)
// in each of its screens, drawn by a headless Nimbus so no window opens.
//   node tools/shot-setup.js <filled index.html> <out folder>
const fs = require('node:fs');
const path = require('node:path');
const { launch } = require('./marionette');

const [page, outDir] = process.argv.slice(2);
(async () => {
  const m = await launch({ args: ['-headless'], prefs: { 'nimbus.intro.done': true } });
  try {
    await m.send('WebDriver:SetWindowRect', { width: 880, height: 560 });
    await m.context('content');
    await m.send('WebDriver:Navigate', { url: 'file:///' + path.resolve(page).replace(/\\/g, '/') });
    await m.run(`window.wrappedJSObject.eval("window.ipc = { postMessage() {} }");`, [], 'content');
    await m.wait(1800);
    const shoot = async (name) => {
      await m.context('content');
      const r = await m.send('WebDriver:TakeScreenshot', { full: false, hash: false });
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, `setup-${name}.png`), Buffer.from(r.value, 'base64'));
      console.log('saved', `setup-${name}.png`);
    };
    await shoot('welcome');
    await m.run(`document.getElementById('toggle-options').click();`, [], 'content');
    await m.wait(900);
    await shoot('options');
    await m.run(`document.getElementById('toggle-options').click(); document.getElementById('install').click(); window.wrappedJSObject.setup.progress(0.62);`, [], 'content');
    await m.wait(1200);
    await shoot('installing');
    await m.run(`window.wrappedJSObject.setup.done(false, true);`, [], 'content');
    await m.wait(1800);
    await shoot('done');
    await m.run(`window.wrappedJSObject.setup.failed('Windows needs your permission to install Nimbus. Try again and choose Yes.');`, [], 'content');
    await m.wait(1200);
    await shoot('failed');
  } finally {
    await m.quit();
  }
})();
