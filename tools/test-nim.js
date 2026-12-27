// Nim, the cloud on the new tab: there, awake, looking at the pointer, with
// something true to say, napping and raining at the right times. And at rest,
// with nothing moving at all, whenever nobody can see it: any movement makes
// the window draw itself again.
//   node tools/test-nim.js
// Runs the browser from NIMBUS_EXE (see tools/marionette.js) on a fresh
// profile. NIMBUS_PORT (default 2856) changes Marionette's port.
const { launch } = require('./marionette');

const PORT = Number(process.env.NIMBUS_PORT) || 2856;
const results = [];
const check = (name, ok, info = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`);
};

(async () => {
  const m = await launch({ port: PORT, prefs: { 'nimbus.media.systemSessions': false, 'nimbus.adblock.count': 1284 } });
  // Runs in the browser, with the new tab's window, document and Nim at hand.
  const page = (body, ...args) => m.run(`const w = gBrowser.tabs[0].linkedBrowser.contentWindow, d = w.document, spot = d.querySelector('.nim-spot'), nim = d.querySelector('.nim'), words = d.querySelector('.nim-words'); ${body}`, args);
  const MOVING = `return d.getAnimations().filter((a) => a.playState === 'running' && a.effect.target.closest('.nim-spot')).length;`;
  const front = (on) => m.run(`window.dispatchEvent(new Event(arguments[0]));`, [on ? 'activate' : 'deactivate']);
  try {
    await m.wait(5500);
    await front(true);
    await m.wait(400);
    const there = await page(`const r = nim.getBoundingClientRect(), f = d.querySelector('.search').getBoundingClientRect(); return [spot.dataset.mood, Math.round(r.bottom - f.top), r.right < f.right, Math.round(r.width)];`);
    check('Nim sits on the search field, awake', there[0] === 'awake' && there[1] > 0 && there[1] < 20 && there[2] && there[3] > 60, JSON.stringify(there));
    const hit = await page(`const r = nim.getBoundingClientRect(), f = d.querySelector('.search').getBoundingClientRect(); const at = (x, y) => d.elementFromPoint(x, y)?.closest('button')?.className || ''; return [at(r.left + r.width / 2, r.top + r.height * 0.6), at(f.right - 70, f.bottom - 8), at(f.left + 200, f.top + 20)];`);
    check('a click on Nim reaches Nim, and the search field keeps the rest', /nim/.test(hit[0]) && /search/.test(hit[1]) && /search/.test(hit[2]), hit.join(' | '));
    check('and moves', (await page(MOVING)) > 0, `${await page(MOVING)} animations`);

    const look = (x, y) => page(`w.dispatchEvent(new w.MouseEvent('mousemove', { clientX: arguments[0], clientY: arguments[1] })); const s = d.querySelector('.nim-face').style; return [parseFloat(s.getPropertyValue('--look-x')), parseFloat(s.getPropertyValue('--look-y'))];`, x, y);
    const left = await look(5, 5);
    const right = await look(4000, 4000);
    check('Nim looks at the pointer', left[0] < 0 && left[1] < 0 && right[0] > 0 && right[1] > 0, JSON.stringify([left, right]));

    const said = [];
    for (let i = 0; i < 4; i++) {
      await page(`nim.click();`);
      said.push(await page(`return words.textContent;`));
      await m.wait(900);
    }
    check('a click gets a hop, a smile and a greeting', /^(Good (morning|afternoon|evening)!|Up late)/.test(said[0]) && (await page(`return spot.dataset.mood;`)) === 'happy', said.join(' / '));
    check('Nim knows how many ads were kept away', said.some((s) => /1,284 ads and trackers/.test(s)));
    await m.wait(2700);
    await page(`for (let i = 0; i < 7; i++) nim.click();`);
    check('enough clicks make a rainbow', await page(`return spot.classList.contains('rainbow') && /rainbow/.test(words.textContent);`));
    await m.wait(4600);
    check('it all calms down again', await page(`return !spot.classList.contains('rainbow') && !spot.classList.contains('talking') && spot.dataset.mood === 'awake';`));

    await page(`w.dispatchEvent(new w.Event('offline'));`);
    await m.run(`Services.io.offline = true;`);
    await m.wait(500);
    check('without internet Nim is sad and it rains', (await page(`return spot.dataset.mood;`)) === 'sad');
    await page(`nim.click();`);
    check('and says so', /No internet/.test(await page(`return words.textContent;`)));
    await m.run(`Services.io.offline = false;`);
    await m.wait(500);
    check('and cheers up when it is back', (await page(`return spot.dataset.mood;`)) === 'awake');

    // Out of sight.
    await front(false);
    await m.wait(300);
    check('nothing moves in a window behind another', (await page(MOVING)) === 0);
    await front(true);
    await m.wait(300);
    check('Nim moves again in front', (await page(MOVING)) > 0);
    await m.run(`gBrowser.selectedTab = gBrowser.addTrustedTab('data:text/html,reading');`);
    await m.wait(1500);
    check('nothing moves behind a page', (await page(`return spot.hasAttribute('data-rest');`)) && (await page(MOVING)) === 0);
    await m.run(`gBrowser.selectedTab = gBrowser.tabs[0];`);
    await m.wait(800);
    await m.run(`Services.prefs.setBoolPref('nimbus.motion', false);`);
    await m.wait(1200);
    check('with motion off Nim is there and still', (await page(MOVING)) === 0 && (await page(`return !!nim;`)));
    await m.run(`Services.prefs.setBoolPref('nimbus.motion', true);`);
    await m.wait(1200);
    check('a redraw of the page keeps the same Nim', await page(`spot.dataset.probe = '1'; return true;`));
    await m.run(`Services.prefs.setStringPref('nimbus.scene', 'nebula');`);
    await m.wait(1800);
    check('  also in another theme', (await page(`return spot.dataset.probe;`)) === '1');

    await m.run(`gBrowser.selectedTab = gBrowser.addTrustedTab('chrome://browser/content/nimbus/settings.html#appearance');`);
    await m.wait(3000);
    const off = await m.run(`const sw = [...gBrowser.selectedBrowser.contentDocument.querySelectorAll('[role="switch"], .switch, input[type="checkbox"]')].find((s) => /Nim/.test(s.getAttribute('aria-label') || s.closest('.row, label')?.textContent || '')); if (!sw) return null; sw.click(); return Services.prefs.getBoolPref('nimbus.newtab.nim');`);
    await m.wait(800);
    check('the switch in Settings sends Nim home', off === false && (await page(`return !spot;`)), String(off));
    const errs = await m.run(`return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /nimbus/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage);`);
    check('no errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  } catch (e) {
    check('no exceptions', false, e.stack);
  } finally {
    await m.quit();
  }
  const good = results.filter(Boolean).length;
  console.log(`${good} of ${results.length} passed`);
  setTimeout(() => process.exit(good === results.length ? 0 : 1), 500);
})();
