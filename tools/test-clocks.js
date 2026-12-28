// The new tab clock styles: each one draws, keeps time, and the words style
// says the right thing at awkward times. Films the wet ink clock across a real
// minute change (frames in NIMBUS_SHOTS).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { launch } = require('./marionette');

const OUT = process.env.NIMBUS_SHOTS || 'D:/nimbus-fx/shots/clocks';
const SRC = require('node:path').join(__dirname, '../firefox/browser/nimbus/content/clocks.mjs');
const STYLES = ['thin', 'glass', 'daylight', 'weight', 'ink', 'words', 'regulator'];

let failed = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!ok) failed++;
}

// clocks.mjs touches no page when it loads, so a copy that also exports its
// helpers runs in Node, where the time can be faked.
async function words() {
  const copy = path.join(os.tmpdir(), 'nimbus-clocks-probe.mjs');
  fs.writeFileSync(copy, fs.readFileSync(SRC, 'utf8') + '\nexport { timeInWords };\n');
  const RealDate = Date;
  let fake = null;
  globalThis.Date = class extends RealDate {
    constructor(...a) {
      super(...(a.length ? a : [fake ?? RealDate.now()]));
    }
  };
  try {
    const { timeInWords } = await import(pathToFileURL(copy).href + `?${RealDate.now()}`);
    const cases = [
      [0, 1, 'midnight', ''], [23, 58, 'midnight', ''], [11, 58, 'noon', ''], [12, 2, 'noon', ''],
      [10, 33, 'twenty-five to eleven', 'in the morning'], [10, 58, "eleven o'clock", 'in the morning'],
      [14, 15, 'quarter past two', 'in the afternoon'], [23, 41, 'twenty to twelve', 'at night'],
      [19, 2, "seven o'clock", 'in the evening'], [4, 59, "five o'clock", 'in the morning'], [12, 40, 'twenty to one', 'in the afternoon'],
    ];
    for (const [h, m, main, period] of cases) {
      const d = new RealDate();
      d.setHours(h, m, 0, 0);
      fake = d.getTime();
      const got = timeInWords();
      const time = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
      check(`words at ${time}`, got.main === main && (got.period || '') === period, `"${got.main}" / "${got.period || ''}"`);
    }
  } finally {
    globalThis.Date = RealDate;
  }
}

async function page() {
  const m = await launch({ prefs: { 'nimbus.media.systemSessions': false, 'nimbus.newtab.clock': true, 'nimbus.newtab.clock.style': 'thin' } });
  const style = async (id) => {
    await m.run(`Services.prefs.setStringPref('nimbus.newtab.clock.style', arguments[0]);`, [id]);
    await m.wait(1500);
  };
  try {
    await m.wait(5000);
    for (const id of STYLES) {
      await style(id);
      const box = await m.run(`const c = document.querySelector('.clock'); if (!c) return null; const r = c.getBoundingClientRect(); return { style: c.dataset.style, w: Math.round(r.width), h: Math.round(r.height) };`, [], 'content');
      check(`${id} draws`, box && box.style === id && box.w > 40 && box.h > 30 && box.h <= 210, JSON.stringify(box));
    }

    // The regulator's seconds hand moves.
    await style('regulator');
    const svg = `return document.querySelector('.clock svg').innerHTML;`;
    const a = await m.run(svg, [], 'content');
    await m.wait(2200);
    check('regulator keeps ticking', a !== (await m.run(svg, [], 'content')));

    // Across a real minute change, the clock shows the new minute.
    await style('ink');
    const wait = 60000 - (Date.now() % 60000) - 1000;
    await m.wait(wait < 0 ? wait + 60000 : wait);
    const shown = `return [...document.querySelectorAll('.clock-ink-svg g')].filter((g) => g.getAttribute('opacity') !== '0').map((g) => g.textContent).join('');`;
    const now = `const d = new Date(); return [d.getHours(), d.getMinutes()];`;
    const before = await m.run(shown, [], 'content');
    for (let i = 0; i < 12; i++) {
      await m.screenshot(path.join(OUT, `ink-frame-${String(i).padStart(2, '0')}.png`));
      await m.wait(80);
    }
    await m.wait(1500);
    const after = await m.run(shown, [], 'content');
    const [, mm] = await m.run(now, [], 'content');
    check('wet ink shows the new minute', after.endsWith(String(mm).padStart(2, '0')) && after !== before, `${before} then ${after}`);
    const left = await m.run(`return document.querySelectorAll('.clock-ink-svg filter').length;`, [], 'content');
    check('old ink is cleaned up', left === after.length, `${left} filters for ${after.length} characters`);
    const box = await m.run(`const r = document.querySelector('.clock').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, dpr: devicePixelRatio };`, [], 'content');
    const at = await m.run(`const r = gBrowser.selectedBrowser.getBoundingClientRect(); return { x: r.x, y: r.y, dpr: devicePixelRatio };`);
    fs.writeFileSync(path.join(OUT, 'ink-box.json'), JSON.stringify({ ...box, px: at.x, py: at.y, cdpr: at.dpr }));

    // The picker in Settings.
    // Marionette's page context stays on the old tab, so follow the new one.
    const handles = async () => {
      const r = await m.send('WebDriver:GetWindowHandles');
      return r.value || r;
    };
    const tabsBefore = await handles();
    await m.run(`Services.prefs.setBoolPref('nimbus.newtab.clock', false); gNimbus.openSettings('appearance');`);
    await m.wait(2500);
    const fresh = (await handles()).find((x) => !tabsBefore.includes(x));
    if (fresh) {
      await m.send('WebDriver:SwitchToWindow', { handle: fresh });
    }
    const cards = `return [...document.querySelectorAll('.clock-cards .card')].map((c) => c.dataset.clock + (c.getAttribute('aria-pressed') === 'true' ? '*' : ''));`;
    check('no picker while the clock is off', (await m.run(cards, [], 'content')).length === 0);
    await m.run(`Services.prefs.setBoolPref('nimbus.newtab.clock', true);`);
    await m.wait(1500);
    let list = await m.run(cards, [], 'content');
    check('picker shows all seven styles', list.length === 7, list.join(' '));
    check('the current style is marked', list.includes('ink*'), list.join(' '));
    const sizes = await m.run(`return [...document.querySelectorAll('.clock-preview')].map((p) => { const c = p.querySelector('.clock').getBoundingClientRect(), r = p.getBoundingClientRect(); return c.width > 8 && c.height > 8 && c.width <= r.width + 1 && c.height <= r.height + 1; });`, [], 'content');
    check('every preview fits its card', sizes.length === 7 && sizes.every(Boolean), JSON.stringify(sizes));
    await m.run(`document.querySelector('.clock-cards .card[data-clock="glass"]').click();`, [], 'content');
    await m.wait(1200);
    check('picking a card sets the style', (await m.run(`return Services.prefs.getStringPref('nimbus.newtab.clock.style');`)) === 'glass');
    list = await m.run(cards, [], 'content');
    check('and marks it', list.includes('glass*') && !list.includes('ink*'), list.join(' '));
    await m.run(`document.querySelector('.clock-cards').scrollIntoView({ block: 'center' });`, [], 'content');
    await m.wait(800);
    await m.screenshot(path.join(OUT, 'settings-picker.png'));
    const pick = await m.run(`const r = document.querySelector('.clock-cards').closest('.row').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height };`, [], 'content');
    fs.writeFileSync(path.join(OUT, 'picker-box.json'), JSON.stringify({ ...pick, px: at.x, py: at.y, cdpr: at.dpr }));

    const errs = await m.run(`return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /nimbus|clock/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage);`);
    check('no Nimbus errors', errs.length === 0, errs.join(' | '));
  } finally {
    await m.quit();
  }
}

(async () => {
  try {
    await words();
    await page();
  } catch (e) {
    console.log('ERROR', e.stack);
    failed++;
  }
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
