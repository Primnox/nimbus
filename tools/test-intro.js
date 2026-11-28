// The setup intro on a brand-new profile: it takes the first tab, each choice
// changes the real window, the steps fit without scrolling, and it ends on the
// new tab. Settings can run it again.
const { launch } = require('./marionette');
const results = [];
const check = (name, ok, info = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`);
const INTRO = 'chrome://browser/content/nimbus/intro.html';
const SHOTS = 'D:/nimbus-fx/shots';

(async () => {
  const m = await launch({ prefs: { 'nimbus.intro.done': false, 'nimbus.media.systemSessions': false } });
  // Music is a side feature, so the intro doesn't give it a step.
  // The intro runs in the parent process, so its document is reachable from chrome.
  const page = (body, args = []) => m.run(`const doc = gBrowser.selectedBrowser.contentDocument; ${body}`, args);
  const click = (sel) => page(`const el = doc.querySelector(arguments[0]); if (!el) return false; el.click(); return true;`, [sel]);
  const fits = () => page(`const s = doc.scrollingElement; return [s.scrollHeight, doc.defaultView.innerHeight];`);
  try {
    await m.wait(5500);
    const first = await m.run(`const b = gBrowser.selectedBrowser; return { url: b.currentURI.spec, tabs: gBrowser.tabs.length, transparent: b.hasAttribute('transparent'), blank: document.documentElement.hasAttribute('nimbus-blank'), field: gURLBar.value, done: Services.prefs.getBoolPref('nimbus.intro.done') };`);
    check('a new profile opens the intro', first.url === INTRO && first.tabs === 1, `${first.url}, ${first.tabs} tab(s)`);
    check('the painting shows through it', first.transparent && first.blank);
    check('the address field stays empty', first.field === '', first.field);
    check('it counts as shown', first.done);
    const hello = await page(`return { h1: doc.querySelector('h1') && doc.querySelector('h1').textContent, logo: doc.querySelector('.logo') && doc.querySelector('.logo').naturalWidth };`);
    check('welcome with the logo', hello.h1 === "Primnox's Nimbus" && hello.logo > 0, JSON.stringify(hello));
    await m.screenshot(`${SHOTS}/intro-0-welcome.png`);

    // Painting: picking one repaints the window behind the page.
    await click('.actions .btn.primary');
    await m.wait(900);
    await click('[data-key="scene-dusk"]');
    await m.wait(2500);
    const painted = await m.run(`return [Services.prefs.getStringPref('nimbus.scene'), document.documentElement.getAttribute('nimbus-theme'), document.documentElement.getAttribute('nimbus-tone')];`);
    const tone = await page(`return [doc.documentElement.dataset.tone, doc.querySelector('[data-key="scene-dusk"]').getAttribute('aria-pressed'), doc.documentElement.style.getPropertyValue('--on-accent')];`);
    check('choosing a painting changes the window', painted[0] === 'dusk' && painted[1] === 'dusk' && painted[2] === 'dark', painted.join(' '));
    check('the intro follows it', tone[0] === 'dark' && tone[1] === 'true', tone.join(' '));
    check('buttons read on a light accent', tone[2] === '#1d1a24', tone[2]);
    const words = await page(`return doc.body.textContent;`).catch(() => '');
    check('no music step', !/Your music|runs your music/.test(words));
    let f = await fits();
    check('painting step fits without scrolling', f[0] <= f[1] + 2, f.join(' in '));
    await m.screenshot(`${SHOTS}/intro-1-painting.png`);
    await click('[data-key="scene-bloom"]');
    await m.wait(2200);

    // Layout: the window rearranges.
    await click('.foot .btn.primary');
    await m.wait(900);
    await click('[data-key="layout-sidebar"]');
    await m.wait(1800);
    const lay = await m.run(`return document.documentElement.getAttribute('nimbus-layout');`);
    check('choosing a layout rearranges the window', lay === 'sidebar', lay);
    const wells = await page(`return [...doc.querySelectorAll('.well')].map((w) => (w.classList.contains('done') ? 'done' : w.classList.contains('on') ? 'on' : '-')).join(' ');`);
    check('the palette fills as you go', wells === 'done on - -', wells);
    f = await fits();
    check('layout step fits', f[0] <= f[1] + 2, f.join(' in '));
    await m.screenshot(`${SHOTS}/intro-2-layout.png`);
    await click('[data-key="layout-top"]');
    await m.wait(1500);

    // Apps: pinning and unpinning.
    await click('.foot .btn.primary');
    await m.wait(1500);
    const IMPORT = `const { NimbusApps } = ChromeUtils.importESModule('chrome://browser/content/nimbus/NimbusApps.sys.mjs'); await NimbusApps.load();`;
    const hasDiscord = () => m.runAsync(`const done = arguments[arguments.length - 1]; (async () => { ${IMPORT} return NimbusApps.list.some((a) => a.url.includes('discord.com')); })().then(done);`);
    const chips = await page(`return [doc.querySelectorAll('.app').length, doc.querySelectorAll('.app[aria-pressed="true"]').length];`);
    check('apps to pick from, defaults already pinned', chips[0] === 12 && chips[1] === 4, chips.join(' shown, ') + ' pinned');
    await click('[data-key="app-Discord"]');
    await m.wait(800);
    const pinned = await hasDiscord();
    const pressed = await page(`return doc.querySelector('[data-key="app-Discord"]').getAttribute('aria-pressed');`);
    check('picking an app pins it to the sidebar', pinned && pressed === 'true');
    await m.screenshot(`${SHOTS}/intro-3-apps.png`);
    await click('[data-key="app-Discord"]');
    await m.wait(800);
    check('picking it again unpins it', !(await hasDiscord()));
    f = await fits();
    check('apps step fits', f[0] <= f[1] + 2, f.join(' in '));

    // Your things.
    await click('.foot .btn.primary');
    await m.wait(1500);
    const yours = await page(`return { rows: doc.querySelectorAll('.rows .row').length, engines: doc.querySelectorAll('select option').length, finish: doc.querySelector('.foot .btn.primary').textContent };`);
    check('your things: import, default, search, ads, startup', yours.rows === 5 && yours.engines > 1 && yours.finish === 'Finish', JSON.stringify(yours));
    f = await fits();
    check('your things step fits', f[0] <= f[1] + 2, f.join(' in '));
    await m.screenshot(`${SHOTS}/intro-4-yours.png`);

    // Goodbye, then the new tab.
    await click('.foot .btn.primary');
    await m.wait(900);
    const bye = await page(`return [doc.querySelector('h1').textContent, doc.querySelectorAll('.tips kbd').length];`);
    check('the end lists a few shortcuts', bye[0] === "You're all set" && bye[1] === 4, bye.join(', '));
    await m.screenshot(`${SHOTS}/intro-5-done.png`);
    await click('.actions .btn.primary');
    await m.wait(2000);
    const after = await m.run(`return [gBrowser.selectedBrowser.currentURI.spec, gURLBar.value, Services.prefs.getStringPref('nimbus.scene'), Services.prefs.getStringPref('nimbus.layout', 'top')];`);
    check('it ends on the new tab, choices kept', after[0].endsWith('/newtab.html') && after[1] === '' && after[2] === 'bloom' && after[3] === 'top', after.join(' | '));

    // Only once, and Settings can bring it back.
    await m.run(`gNimbus.maybeIntro();`);
    await m.wait(800);
    check('it does not come back by itself', await m.run(`return gBrowser.tabs.length === 1 && !gBrowser.selectedBrowser.currentURI.spec.endsWith('intro.html');`));
    await m.run(`gNimbus.openSettings();`);
    await m.wait(2500);
    await page(`[...doc.querySelectorAll('.row')].find((r) => r.textContent.includes('Walk through')).querySelector('button').click();`);
    await m.wait(2000);
    check('Settings runs it again', await m.run(`return gBrowser.selectedBrowser.currentURI.spec === arguments[0];`, [INTRO]));

    const errs = await m.run(`return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /nimbus|intro/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage + ' @ ' + x.sourceName.split('/').pop() + ':' + x.lineNumber);`);
    check('no errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  } catch (e) {
    check('no exceptions', false, e.stack);
  } finally {
    console.log(results.join('\n'));
    await m.quit();
  }
})();
