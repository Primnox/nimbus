// A private window: forced dusk, the private new tab page.
const { launch } = require('./marionette');
(async () => {
  const m = await launch();
  try {
    await m.wait(4000);
    await m.context('chrome');
    const before = await m.send('WebDriver:GetWindowHandles');
    await m.run('OpenBrowserWindow({ private: true });');
    await m.wait(5000);
    const after = await m.send('WebDriver:GetWindowHandles');
    const list = after.value || after;
    const prev = before.value || before;
    const handle = list.find((h) => !prev.includes(h));
    await m.send('WebDriver:SwitchToWindow', { handle });
    await m.wait(1500);
    const info = await m.run(`return { private: PrivateBrowsingUtils.isWindowPrivate(window), tone: document.documentElement.getAttribute('nimbus-tone'), nimbus: document.documentElement.hasAttribute('nimbus'), url: gBrowser.selectedBrowser.currentURI.spec };`);
    console.log(JSON.stringify(info));
    const order = await m.run(`return [...document.querySelectorAll('#nav-bar-customization-target > *, #nav-bar > *')].map((el) => { const r = el.getBoundingClientRect(); return (el.id || el.localName) + ' x=' + Math.round(r.x) + ' w=' + Math.round(r.width) + ' order=' + getComputedStyle(el).order + ' dir=' + getComputedStyle(el).direction; });`);
    console.log(order.filter((l) => !l.includes(' w=0 ')).join('\n'));
    console.log('placements', JSON.stringify(await m.run(`return CustomizableUI.getWidgetIdsInArea('nav-bar');`)));
    console.log('main window', JSON.stringify(await m.run(`const w = BrowserWindowTracker.orderedWindows.find((x) => x !== window); return [...w.document.getElementById('nav-bar-customization-target').children].map((el) => el.id);`)));
    await m.screenshot('D:/nimbus-fx/shots/fx-private.png');
  } catch (e) {
    console.log('FAILED', e.message);
  } finally {
    await m.quit();
  }
})();
