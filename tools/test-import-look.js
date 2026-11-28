// The import wizard in Nimbus colours: a glass card in the theme's tone, the
// theme's accent on the Import button, Nimbus controls inside. Takes
// screenshots in a light and a dark theme with the browser list open and the
// data list expanded. Nothing is imported.
const { launch } = require('./marionette');

const results = [];
const check = (name, ok, info = '') => {
  const line = `${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`;
  results.push(line);
  console.error('  ' + line);
};

const FIND = `const f = [...document.querySelectorAll('.dialogFrame')].find((x) => x.contentWindow && /migration-dialog/.test(x.contentWindow.location.href));
  const doc = f && f.contentDocument; const w = doc && doc.getElementById('wizard'); const sr = w && w.shadowRoot;`;

// '#faf8f3' as getComputedStyle writes it.
const cs2rgb = (hex) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;

(async () => {
  const m = await launch({ prefs: { 'nimbus.media.systemSessions': false } });
  try {
    await m.wait(4000);
    for (const scene of ['meadow', 'dusk']) {
      await m.run(`Services.prefs.setStringPref('nimbus.scene', '${scene}');`);
      await m.wait(800);
      await m.run(`gNimbus.openSettings('search');`);
      await m.wait(2500);
      await m.run(`const doc = gBrowser.selectedBrowser.contentDocument; [...doc.querySelectorAll('.row')].find((x) => /Import from another browser/.test(x.textContent)).querySelector('button').click();`);
      // Wait for the browser list to fill in.
      const ready = await m.runAsync(`const done = arguments[arguments.length - 1]; let tries = 0;
        const look = () => { ${FIND}
          if ((sr && sr.querySelector('named-deck').getAttribute('selected-view') !== 'page-loading') || tries++ > 30) done(!!sr); else setTimeout(look, 300); };
        look();`);
      check(`${scene}: the wizard opens`, ready);
      await m.wait(900);
      const look = await m.run(`${FIND}
        const box = f.closest('.dialogBox'); const cs = (el) => f.contentWindow.getComputedStyle(el);
        const imp = sr.querySelector('#import'); const sel = sr.querySelector('#browser-profile-selector');
        return { tone: doc.documentElement.dataset.tone, accent: doc.documentElement.style.getPropertyValue('--accent'),
          marked: box.hasAttribute('nimbus-import'), boxRadius: getComputedStyle(box).borderTopLeftRadius,
          rootBg: cs(doc.documentElement).backgroundColor, importBg: cs(imp).backgroundColor, importRadius: cs(imp).borderTopLeftRadius,
          selRadius: cs(sel).borderTopLeftRadius, font: cs(sr.querySelector('div[name="page-selection"] h1')).fontFamily };`);
      const sceneTone = scene === 'dusk' ? 'dark' : 'light';
      check(`${scene}: the page takes the theme's tone`, look.tone === sceneTone, look.tone);
      check(`${scene}: the box around it is Nimbus glass`, look.marked && parseFloat(look.boxRadius) >= 16, look.boxRadius);
      check(`${scene}: the page itself is clear over the glass`, look.rootBg === 'rgba(0, 0, 0, 0)', look.rootBg);
      check(`${scene}: Import is a pill in the theme's accent`, parseFloat(look.importRadius) > 100 && look.importBg !== '' && look.accent !== '', `${look.importBg} accent ${look.accent}`);
      check(`${scene}: the browser picker has Nimbus corners`, parseFloat(look.selRadius) >= 8, look.selRadius);
      check(`${scene}: Nimbus type`, /Segoe UI Variable/.test(look.font), JSON.stringify(look.font));
      await m.screenshot(`D:/nimbus-fx/shots/import-${scene}.png`);

      // The browser list.
      await m.run(`${FIND} const sel = sr.querySelector('#browser-profile-selector'); sel.dispatchEvent(new f.contentWindow.MouseEvent('mousedown', { bubbles: true, composed: true, button: 0 }));`);
      await m.wait(900);
      const list = await m.run(`${FIND} const p = sr.querySelector('panel'); const cs = f.contentWindow.getComputedStyle;
        const item = sr.querySelector('panel-item.selected'); const btn = item && item.shadowRoot.querySelector('button');
        return { state: p ? p.state : 'none', bg: p && p.shadowRoot ? cs(p.shadowRoot.querySelector('[part~="content"]')).backgroundColor : '', paper: cs(doc.documentElement).getPropertyValue('--paper').trim(), picked: btn ? cs(btn).backgroundColor : '' };`);
      check(`${scene}: the browser list opens`, list.state === 'open', list.state);
      check(`${scene}: the list is Nimbus paper, the chosen browser in the accent`, list.paper !== '' && list.bg === cs2rgb(list.paper) && /^(rgba?|color)\(/.test(list.picked) && list.picked !== 'rgba(0, 0, 0, 0)', JSON.stringify(list));
      await m.screenshot(`D:/nimbus-fx/shots/import-${scene}-list.png`);
      await m.run(`${FIND} const p = sr.querySelector('panel'); if (p) p.hidePopup();`);
      await m.wait(500);

      // What to bring over.
      await m.run(`${FIND} sr.querySelector('details.resource-selection-details').open = true;`);
      await m.wait(700);
      await m.screenshot(`D:/nimbus-fx/shots/import-${scene}-data.png`);
      await m.run(`for (const f of document.querySelectorAll('.dialogFrame')) { const w = f.contentWindow; if (w && /migration/.test(w.location.href)) w.close(); }`);
      await m.wait(800);
      const leftover = await m.run(`return document.querySelectorAll('.dialogBox[nimbus-import]').length;`);
      check(`${scene}: closing leaves no marked box behind`, leftover === 0, String(leftover));
    }
    const errs = await m.run(`return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /nimbus|migrat/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage + ' @ ' + x.sourceName.split('/').pop() + ':' + x.lineNumber);`);
    check('no errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  } catch (e) {
    check('no exceptions', false, e.stack);
  } finally {
    console.log(results.join('\n'));
    await m.quit();
  }
})();
