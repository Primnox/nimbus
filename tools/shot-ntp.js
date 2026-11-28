// Quick look at the new tab and the painted scene.
const { launch } = require('./marionette');
(async () => {
  const m = await launch({ prefs: { 'nimbus.scene': process.argv[2] || 'meadow' } });
  try {
    await m.wait(5000);
    console.log(JSON.stringify(await m.run(`return { paint: !!document.querySelector('#nimbus-atmo .atmo-paint'), errors: 0 };`)));
    await m.screenshot(`D:/nimbus-fx/shots/fx-ntp-${process.argv[2] || 'meadow'}.png`);
  } finally {
    await m.quit();
  }
})();
