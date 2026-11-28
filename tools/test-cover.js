// The start-up cover: it's in each new window before the window is first
// shown, matches the layout and the kept painting, leaves once Nimbus is
// ready, plays the intro the first time, and can't stay if start-up fails.
const { launch } = require('./marionette');
const results = [];
const check = (name, ok, info = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`);

// Opens a window and reports the cover as it was just before the window was
// first shown, then how long it took to leave.
const OPEN = `const done = arguments[arguments.length - 1];
  (async () => {
    const [how, prefs] = [arguments[0], arguments[1]];
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    for (const [k, v] of Object.entries(prefs)) {
      typeof v === 'boolean' ? Services.prefs.setBoolPref(k, v) : Services.prefs.setStringPref(k, v);
    }
    const seen = new Promise((resolve) => {
      const obs = (w) => {
        Services.obs.removeObserver(obs, 'browser-window-before-show');
        const c = w.document.getElementById('nimbus-cover');
        resolve({ w, at: performance.now(), cover: c && { kind: c.getAttribute('kind'), layout: c.getAttribute('layout'), page: c.getAttribute('page'), tone: c.getAttribute('tone'), priv: c.hasAttribute('private'), image: c.style.getPropertyValue('--cover-image') } });
      };
      Services.obs.addObserver(obs, 'browser-window-before-show');
    });
    if (how === 'popup') {
      window.openDialog(AppConstants.BROWSER_CHROME_URL, '_blank', 'chrome,dialog=no,toolbar=no,menubar=no,width=520,height=420', 'about:blank');
    } else {
      OpenBrowserWindow({ private: how === 'private' });
    }
    const { w, at, cover } = await seen;
    while (w.document.getElementById('nimbus-cover') && performance.now() - at < 12000) {
      await wait(50);
    }
    const left = Math.round(performance.now() - at);
    const gone = !w.document.getElementById('nimbus-cover');
    const styled = w.document.documentElement.hasAttribute('nimbus');
    w.close();
    await wait(400);
    return { cover, left, gone, styled };
  })().then(done, (e) => done({ error: String(e) }));`;

(async () => {
  const m = await launch({ prefs: { 'nimbus.media.systemSessions': false } });
  const open = (how, prefs = {}) => m.runAsync(OPEN, [how, prefs]);
  try {
    await m.send('WebDriver:SetTimeouts', { script: 60000 });
    await m.wait(5000);

    const start = await m.runAsync(`const done = arguments[arguments.length - 1];
      (async () => {
        const saved = JSON.parse(Services.prefs.getStringPref('nimbus.cover', 'null'));
        const file = saved && saved.image && Services.io.newURI(saved.image).QueryInterface(Ci.nsIFileURL).file.path;
        return {
          gone: !document.getElementById('nimbus-cover'),
          saved,
          key: gNimbus.atmosphere.sceneKey,
          version: gNimbus.version,
          tone: document.documentElement.getAttribute('nimbus-tone'),
          fileOk: !!file && (await IOUtils.exists(file)) && (await IOUtils.stat(file)).size > 20000,
        };
      })().then(done, (e) => done({ error: String(e) }));`);
    check('the cover has left once Nimbus started', start.gone);
    check('the painting is kept for the next start', start.saved && start.saved.key === start.key && start.saved.version === start.version && start.fileOk, `${start.saved && start.saved.key} / ${start.key}, file ok ${start.fileOk}`);
    check('with its tone', start.saved && start.saved.tone === start.tone, `${start.saved && start.saved.tone} / ${start.tone}`);

    const plain = await open('window');
    check('a new window is covered before it shows', plain.cover && plain.cover.kind === 'skeleton', JSON.stringify(plain.cover));
    check('with the outline of the top layout over a new tab', plain.cover && plain.cover.layout === 'top' && plain.cover.page === 'newtab');
    check('and the kept painting', plain.cover && plain.cover.image.includes('nimbus-cover.jpg'), plain.cover && plain.cover.image);
    check('the cover leaves once the window is styled', plain.gone && plain.styled, `${plain.left} ms`);

    const side = await open('window', { 'nimbus.layout': 'sidebar' });
    check('the outline follows the sidebar layout', side.cover && side.cover.layout === 'sidebar', JSON.stringify(side.cover));
    await m.run(`Services.prefs.setStringPref('nimbus.layout', 'top');`);

    const priv = await open('private');
    check('a private window is covered in Night', priv.cover && priv.cover.priv && priv.cover.tone === 'dark' && !priv.cover.image, JSON.stringify(priv.cover));
    check('and the cover leaves', priv.gone, `${priv.left} ms`);

    const popup = await open('popup');
    check('a popup only gets the painting', popup.cover && popup.cover.kind === 'plain', JSON.stringify(popup.cover));
    check('and the cover leaves', popup.gone, `${popup.left} ms`);

    const first = await open('window', { 'nimbus.intro.done': false });
    check('the very first start plays the intro', first.cover && first.cover.kind === 'intro', JSON.stringify(first.cover));
    check('which plays through before it leaves', first.gone && first.left >= 1800, `${first.left} ms`);
    await m.run(`Services.prefs.setBoolPref('nimbus.intro.done', true);`);

    // If start-up never says it's done, the cover still goes.
    const stuck = await m.runAsync(`const done = arguments[arguments.length - 1];
      (async () => {
        gNimbus.uncovering = false;
        gNimbus.drawCover();
        const there = !!document.getElementById('nimbus-cover');
        await new Promise((r) => setTimeout(r, 11000));
        return { there, gone: !document.getElementById('nimbus-cover') };
      })().then(done, (e) => done({ error: String(e) }));`);
    check('a start-up that never finishes still loses the cover', stuck.there && stuck.gone, JSON.stringify(stuck));

    const errs = await m.run(`return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /cover|nimbus/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage.slice(0, 160));`);
    check('no Nimbus errors', errs.length === 0, errs.join(' | '));
  } catch (e) {
    check('no exceptions', false, e.stack);
  } finally {
    console.log(results.join('\n'));
    await m.quit();
  }
})();
