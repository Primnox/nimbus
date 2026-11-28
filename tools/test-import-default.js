// Import from another browser and Make default, from Settings and the intro.
// The import wizard should open over the page and list the browsers it found
// (nothing is imported). In an uninstalled build, Make default should say to
// install Nimbus first rather than offer a button that can't work.
const { launch } = require('./marionette');

const results = [];
const check = (name, ok, info = '') => {
  const line = `${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`;
  results.push(line);
  console.error('  ' + line);
};

(async () => {
  const m = await launch({ prefs: { 'nimbus.media.systemSessions': false } });
  // The wizard opens in a dialog over the tab; its list of browsers sits in a
  // shadow root that fills in a moment later.
  const wizard = () => m.runAsync(`const done = arguments[arguments.length - 1];
    let tries = 0;
    const look = () => {
      const frames = [...document.querySelectorAll('.dialogFrame, browser.dialogFrame')].filter((f) => /migration-dialog/.test(f.getAttribute('src') || (f.currentURI && f.currentURI.spec) || ''));
      const frame = frames[0];
      const doc = frame && (frame.contentDocument || null);
      const w = doc && doc.querySelector('migration-wizard');
      const items = w && w.shadowRoot ? [...w.shadowRoot.querySelectorAll('panel-item, option')].map((x) => (x.getAttribute('displayname') || x.textContent || '').trim()).filter(Boolean) : [];
      if ((frame && items.length) || tries++ > 30) {
        done({ open: !!frame, items });
      } else {
        setTimeout(look, 300);
      }
    };
    look();`);
  const closeWizard = () => m.run(`for (const f of document.querySelectorAll('.dialogFrame')) { const w = f.contentWindow; if (w && /migration/.test(w.location.href)) w.close(); }`);
  try {
    await m.wait(4000);
    await m.run(`gNimbus.openSettings('search');`);
    await m.wait(2500);
    const row = await m.run(`const doc = gBrowser.selectedBrowser.contentDocument; const r = [...doc.querySelectorAll('.row')].find((x) => /default browser/.test(x.textContent)); return r ? [r.querySelector('.row-label').textContent, r.querySelector('.row-hint') && r.querySelector('.row-hint').textContent, r.querySelector('button') && r.querySelector('button').textContent] : null;`);
    check('Settings explains that an uninstalled copy cannot be the default', row && /isn't installed/.test(row[1]) && row[2] === 'Get the installer', JSON.stringify(row));

    await m.run(`const doc = gBrowser.selectedBrowser.contentDocument; [...doc.querySelectorAll('.row')].find((x) => /Import from another browser/.test(x.textContent)).querySelector('button').click();`);
    await m.wait(1500);
    const s = await wizard();
    check('Import in Settings opens the wizard over the page', s.open, JSON.stringify(s));
    check('the wizard lists the browsers on this PC', s.items.length > 0, s.items.join(', '));
    await m.screenshot('D:/nimbus-fx/shots/import-wizard.png');
    await closeWizard();
    await m.wait(800);
    const stillSettings = await m.run(`return gBrowser.selectedBrowser.currentURI.spec;`);
    check('it stays on the Nimbus Settings page', /nimbus\/settings\.html/.test(stillSettings), stillSettings);

    // The intro's last step.
    await m.run(`gNimbus.openIntro();`);
    await m.wait(2500);
    for (let i = 0; i < 5; i++) {
      await m.run(`const doc = gBrowser.selectedBrowser.contentDocument; const b = doc.querySelector('.actions .btn.primary, .foot .btn.primary'); if (b && !/Finish/.test(b.textContent)) b.click();`);
      await m.wait(700);
    }
    const intro = await m.run(`const doc = gBrowser.selectedBrowser.contentDocument; return [doc.querySelector('h1').textContent, [...doc.querySelectorAll('.row')].map((r) => r.textContent).find((t) => /default browser/.test(t)) || null];`);
    check('the intro shows the same default-browser row', intro[0] === 'Make it yours' && /isn't installed/.test(intro[1] || ''), JSON.stringify(intro));
    await m.run(`const doc = gBrowser.selectedBrowser.contentDocument; [...doc.querySelectorAll('.row')].find((x) => /bookmarks and passwords/.test(x.textContent)).querySelector('button').click();`);
    await m.wait(1500);
    const s2 = await wizard();
    check('Import in the intro opens the wizard', s2.open && s2.items.length > 0, JSON.stringify(s2));
    await closeWizard();

    const errs = await m.run(`return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /nimbus|migrat/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage + ' @ ' + x.sourceName.split('/').pop() + ':' + x.lineNumber);`);
    check('no errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  } catch (e) {
    check('no exceptions', false, e.stack);
  } finally {
    console.log(results.join('\n'));
    await m.quit();
  }
})();
