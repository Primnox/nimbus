// The Nimbus downloads page: what it lists, what each button does, live
// progress, search, the empty state, private windows, history from an earlier
// run, and that Ctrl+J, Tools > Downloads, "Show all downloads", the Library's
// Downloads item and about:downloads all open the page (reusing its tab) and
// never Firefox's Library window.
//
// It starts a small HTTP server of its own: a fast file, a slow throttled one
// that honours Range (for pause, resume and cancel), one that always fails
// half way and one that fails once. Downloads go to a folder under the
// profiles folder. Opening a file and showing it in its folder are replaced
// by recorders, so the test never launches a program or Explorer; everything
// else is Firefox's real code.
//
// Runs the browser from NIMBUS_EXE (see tools/marionette.js) on its own port
// and fresh profiles. NIMBUS_PORT (default 2957) is Marionette's and the next
// port is the server's. NIMBUS_PROFILES (a folder for the profiles and the
// downloaded files, default the system temp folder) changes where. NIMBUS_SHOTS
// (a folder) saves screenshots of the page in its states.
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { launch } = require('./marionette');

const results = [];
const check = (name, ok, info = '') => {
  const line = `${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`;
  results.push(line);
  console.error('  ' + line);
};
const PORT = Number(process.env.NIMBUS_PORT) || 2957;
const HTTP = PORT + 1;
const PROFILES = process.env.NIMBUS_PROFILES || os.tmpdir();
const SHOTS = process.env.NIMBUS_SHOTS || '';
const profile = (name) => path.join(PROFILES, `nimbus-downloads-${name}`);
const HERE = path.join(PROFILES, 'nimbus-downloads-files');
// The same folder as the browser sees it: NIMBUS_WINE is the Windows build
// under Wine, where this computer's files are on Z:.
const WINDOWS = process.platform === 'win32' || !!process.env.NIMBUS_WINE;
const SEP = WINDOWS ? '\\' : '/';
const FILES = (process.env.NIMBUS_WINE ? 'Z:' : '') + (WINDOWS ? HERE.replaceAll('/', SEP) : HERE);
const seen = (name) => FILES + SEP + name;
const ORIGIN = `http://127.0.0.1:${HTTP}`;
const PAGE = 'chrome://browser/content/nimbus/downloads.html';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- the server ----

const SLOW_SIZE = 3 * 1024 * 1024;
const FAST_SIZE = 24 * 1024;
const FAIL_SIZE = 600 * 1024;
const body = (n, byte) => Buffer.alloc(n, byte);

// state.turbo makes the slow file arrive at once; state.ranges collects the
// Range headers it was asked for; state.flaky counts requests for the file
// that fails only the first time.
function startServer(port) {
  const state = { turbo: false, ranges: [], flaky: 0, slowOpen: 0 };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, ORIGIN);
    const send = (status, type, data, extra = {}) => {
      res.writeHead(status, { 'Content-Type': type, 'Content-Length': data.length, ...extra });
      res.end(data);
    };
    // Sends the first `n` bytes, then drops the connection. With none sent
    // there is no partial file, so a retry starts from the beginning.
    const breakAfter = (n) => {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': FAIL_SIZE });
      res.flushHeaders();
      if (n) {
        res.write(body(n, 66));
      }
      setTimeout(() => req.socket.destroy(), 80);
    };
    if (url.pathname === '/') {
      return send(200, 'text/html', Buffer.from('<!doctype html><title>Test files</title><a href="/fast-file.txt" download>fast</a>'));
    }
    if (url.pathname === '/fast-file.txt') {
      return send(200, 'text/plain', body(FAST_SIZE, 102));
    }
    if (url.pathname === '/fail-file.pdf') {
      return breakAfter(40 * 1024);
    }
    if (url.pathname === '/flaky-file.bin') {
      return ++state.flaky === 1 ? breakAfter(0) : send(200, 'application/octet-stream', body(FAST_SIZE, 70));
    }
    if (url.pathname.startsWith('/slow-')) {
      const range = /^bytes=(\d+)-/.exec(req.headers.range || '');
      const from = range ? Number(range[1]) : 0;
      if (req.headers.range) {
        state.ranges.push(req.headers.range);
      }
      res.writeHead(range ? 206 : 200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': SLOW_SIZE - from,
        'Accept-Ranges': 'bytes',
        ETag: '"slow-1"',
        'Last-Modified': 'Wed, 21 Oct 2026 07:28:00 GMT',
        ...(range ? { 'Content-Range': `bytes ${from}-${SLOW_SIZE - 1}/${SLOW_SIZE}` } : {}),
      });
      let sent = from;
      state.slowOpen++;
      const tick = () => {
        if (res.destroyed || res.writableEnded) {
          return;
        }
        const chunk = Math.min(state.turbo ? 512 * 1024 : 40 * 1024, SLOW_SIZE - sent);
        res.write(body(chunk, 83));
        sent += chunk;
        if (sent >= SLOW_SIZE) {
          state.slowOpen--;
          return res.end();
        }
        setTimeout(tick, state.turbo ? 5 : 100);
      };
      req.on('close', () => {
        state.slowOpen = Math.max(0, state.slowOpen - (sent < SLOW_SIZE ? 1 : 0));
      });
      return tick();
    }
    send(404, 'text/plain', Buffer.from('not found'));
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ server, state })));
}

// ---- helpers ----

// Runs an async function body in the browser window and returns its result.
const call = async (m, code) => {
  const value = await m.runAsync(`const done = arguments[arguments.length - 1]; (async () => { ${code} })().then(done, (e) => done('ERR ' + e + ' ' + (e && e.stack)));`);
  if (typeof value === 'string' && value.startsWith('ERR ')) {
    throw new Error(value);
  }
  return value;
};

// What a body sees: the selected tab's downloads page, its rows and the helpers.
const PRE = `
  const win = window;
  const doc = () => gBrowser.selectedBrowser.contentDocument;
  const rows = () => [...doc().querySelectorAll('.dl')];
  const row = (name) => rows().find((r) => r.querySelector('.dl-name').textContent === name);
  const text = (r) => r ? { name: r.querySelector('.dl-name').textContent, meta: r.querySelector('.dl-meta').textContent, state: r.dataset.state, kind: r.dataset.kind, type: r.querySelector('.dl-type').textContent, buttons: [...r.querySelectorAll('button')].map((b) => b.textContent.trim() || b.getAttribute('aria-label')) } : null;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn, ms = 8000) => { const end = Date.now() + ms; for (;;) { try { const v = await fn(); if (v) return v; } catch (e) {} if (Date.now() > end) return false; await wait(60); } };
  const click = (r, label) => { const b = [...r.querySelectorAll('button')].find((x) => (x.textContent.trim() || x.getAttribute('aria-label')) === label || (x.getAttribute('aria-label') || '').startsWith(label)); if (!b) throw new Error('no button ' + label + ' in ' + JSON.stringify(text(r))); b.click(); };
  const menuOf = async (name) => { const r = row(name); r.querySelector('[aria-haspopup]').click(); await wait(50); return [...doc().querySelectorAll('#menu button')].map((b) => b.textContent); };
  const choose = (label) => { const b = [...doc().querySelectorAll('#menu button')].find((x) => x.textContent === label); if (!b) throw new Error('no menu item ' + label); b.click(); };
  const { Downloads } = ChromeUtils.importESModule('resource://gre/modules/Downloads.sys.mjs');
  const ORIGIN = ${JSON.stringify(ORIGIN)};
  const FILES = ${JSON.stringify(FILES)}, SEP = ${JSON.stringify(SEP)};
`;
const run = (m, code) => call(m, PRE + code);

// Starts a download of `file` into the downloads folder as `name`, from a
// page of the test server (so it has a referrer).
const START = `
  const startDownload = async (file, name, extra = {}) => {
    const list = await Downloads.getList(extra.isPrivate ? Downloads.PRIVATE : Downloads.PUBLIC);
    const referrerInfo = Cc['@mozilla.org/referrer-info;1'].createInstance(Ci.nsIReferrerInfo);
    referrerInfo.init(Ci.nsIReferrerInfo.EMPTY, true, Services.io.newURI(ORIGIN + '/'));
    const dl = await Downloads.createDownload({ source: { url: ORIGIN + file, referrerInfo, isPrivate: !!extra.isPrivate }, target: { path: FILES + SEP + name, partFilePath: FILES + SEP + name + '.part' }, tryToKeepPartialData: true });
    await list.add(dl);
    dl.start().catch(() => {});
    return dl;
  };
`;

async function shot(m, name) {
  if (SHOTS) {
    await sleep(500);
    await m.screenshot(path.join(SHOTS, name + '.png'));
  }
}

async function ctrlJ(m) {
  await m.context('chrome');
  // Firefox has another key for it on Linux: Ctrl+Shift+Y.
  const keys = WINDOWS ? ['\uE009', 'j'] : ['\uE009', '\uE008', 'y'];
  const actions = [{ type: 'key', id: 'keys', actions: [...keys.map((value) => ({ type: 'keyDown', value })), ...keys.toReversed().map((value) => ({ type: 'keyUp', value }))] }];
  await m.send('WebDriver:PerformActions', { actions });
  await m.send('WebDriver:ReleaseActions');
}

// The state of tabs and the Library after an entry point.
const WHERE = `
  const spec = gBrowser.selectedBrowser.currentURI.spec;
  const pages = gBrowser.tabs.filter((t) => t.linkedBrowser.currentURI.spec === ${JSON.stringify(PAGE)}).length;
  const library = Services.wm.getMostRecentWindow('Places:Organizer');
  return { spec, pages, tabs: gBrowser.tabs.length, library: !!(library && !library.closed), transparent: gBrowser.selectedBrowser.hasAttribute('transparent') };
`;

async function entryPoints(m) {
  const fresh = async (label) => {
    // A blank tab in front, so that arriving at the page is visible.
    await call(m, `gBrowser.selectedTab = gBrowser.addTrustedTab('about:blank'); await new Promise((r) => setTimeout(r, 300));`);
  };
  const where = () => call(m, WHERE);
  const open = async (name, trigger) => {
    await fresh();
    await trigger();
    await sleep(1500);
    const w = await where();
    check(`${name} opens the Nimbus page, not the Library`, w.spec === PAGE && !w.library && w.transparent, JSON.stringify(w));
    return w;
  };

  const first = await open('Ctrl+J', () => ctrlJ(m));
  check('the page has its own title and an address field with no chrome:// address', (await call(m, `return [gBrowser.selectedTab.label, gURLBar.value];`)).join('|') === 'Downloads|', '');
  const tabsBefore = first.tabs;
  await open('Tools > Downloads', () => call(m, `document.getElementById('menu_openDownloads').doCommand();`));
  const second = await where();
  check('an open downloads tab is reused', second.pages === 1 && second.tabs === tabsBefore + 1, JSON.stringify(second));
  await open('the toolbar and hamburger Downloads item', () => call(m, `document.getElementById('Tools:Downloads').doCommand();`));
  await open('"Show all downloads" in the downloads panel', async () => {
    await call(m, `DownloadsPanel.showPanel(); await new Promise((r) => setTimeout(r, 800));`);
    await call(m, `document.getElementById('downloadsHistory').click();`);
  });
  await open('PlacesCommandHook.showPlacesOrganizer("Downloads")', () => call(m, `PlacesCommandHook.showPlacesOrganizer('Downloads');`));
  await open('typing about:downloads', () => call(m, `gBrowser.selectedBrowser.fixupAndLoadURIString('about:downloads', { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });`));
  const last = await where();
  check('after all of them there is still one page tab per tab opened for it, and the typed address left no Firefox page behind', last.spec === PAGE && !(await call(m, `return gBrowser.tabs.some((t) => t.linkedBrowser.currentURI.spec === 'about:downloads');`)), JSON.stringify(last));
  // Every tab but the first and the blank ones can go.
  await call(m, `for (const t of [...gBrowser.tabs].slice(1)) gBrowser.removeTab(t);`);

  // The other views of the Library stay Firefox's.
  const lib = await call(m, `PlacesCommandHook.showPlacesOrganizer('History'); await new Promise((r) => setTimeout(r, 1500)); const w = Services.wm.getMostRecentWindow('Places:Organizer'); const open = !!(w && !w.closed); if (open) w.close(); return open;`);
  check("the Library still opens for history and bookmarks", lib === true);

  // The Library's own Downloads item shows the Nimbus page in the browser
  // window, and the Library goes back to History.
  const item = await call(m, `
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    for (const t of [...gBrowser.tabs].slice(1)) gBrowser.removeTab(t);
    PlacesCommandHook.showPlacesOrganizer('History');
    await wait(1500);
    const w = Services.wm.getMostRecentWindow('Places:Organizer');
    if (!w) return null;
    w.PlacesOrganizer.selectLeftPaneBuiltIn('Downloads');
    await wait(1500);
    const node = w.PlacesOrganizer._places.selectedNode;
    const out = {
      tab: gBrowser.selectedBrowser.currentURI.spec,
      libraryShows: node && node.bookmarkGuid === w.PlacesUtils.virtualHistoryGuid ? 'History' : String(node && node.title),
      place: w.ContentArea.currentPlace,
    };
    // Firefox's downloads list is the query for download visits.
    out.downloadsView = /transition=7/.test(out.place || '');
    w.close();
    return out;`);
  check("the Library's own Downloads item opens the Nimbus page, and the Library goes back to History", item && item.tab === PAGE && item.libraryShows === 'History' && !item.downloadsView, JSON.stringify(item));
}

// ---- the main run ----

async function main() {
  fs.rmSync(HERE, { recursive: true, force: true });
  fs.mkdirSync(HERE, { recursive: true });
  if (SHOTS) {
    fs.mkdirSync(SHOTS, { recursive: true });
  }
  const { server, state } = await startServer(HTTP);
  const prefs = {
    'nimbus.update.auto': false,
    'nimbus.media.systemSessions': false,
    'browser.download.dir': FILES,
    'browser.download.folderList': 2,
    'browser.download.useDownloadDir': true,
    'browser.download.always_ask_before_handling_new_types': false,
    'browser.download.alwaysOpenPanel': false,
    'browser.safebrowsing.downloads.enabled': false,
    'browser.safebrowsing.downloads.remote.enabled': false,
    'browser.download.improvements_to_download_panel': true,
  };
  let m = await launch({ profile: profile('main'), prefs, port: PORT });
  let m2 = null;
  try {
    await sleep(3500);
    // Recorders instead of the real things.
    await call(m, `
      const { DownloadsCommon } = ChromeUtils.importESModule('moz-src:///browser/components/downloads/DownloadsCommon.sys.mjs');
      window.__rec = { open: [], show: [], dir: [], confirm: [], answer: 'cancel' };
      DownloadsCommon.openDownload = async (dl, opts) => { window.__rec.open.push({ path: dl.target.path, opts }); };
      DownloadsCommon.showDownloadedFile = (f) => window.__rec.show.push(f.path);
      DownloadsCommon.showDirectory = (f) => window.__rec.dir.push(f.path);
      DownloadsCommon.confirmUnblockDownload = async (o) => { window.__rec.confirm.push({ verdict: o.verdict, dialogType: o.dialogType, reputation: o.becauseBlockedByReputationCheck }); return window.__rec.answer; };
    `);

    await entryPoints(m);

    // Empty.
    await call(m, `BrowserCommands.downloadsUI(); await new Promise((r) => setTimeout(r, 1200));`);
    const empty = await run(m, `
      const d = doc();
      return { rows: rows().length, title: d.getElementById('empty-title').textContent, shown: !d.getElementById('empty').hidden, clear: d.getElementById('clear').disabled, where: d.getElementById('where').textContent, note: d.getElementById('private-note').hidden, groups: d.querySelectorAll('.group').length };`);
    check('with no downloads the page says so, and Clear list is off', empty.rows === 0 && empty.shown && empty.title === 'No downloads yet' && empty.clear && empty.groups === 0, JSON.stringify(empty));
    check('it names the folder files save to, and has no private-window note', empty.where === `Files save to ${path.basename(HERE)}.` && empty.note === true, empty.where);
    await shot(m, 'empty');

    // A fast file.
    await run(m, START + `await startDownload('/fast-file.txt', 'fast-file.txt');`);
    const fast = await run(m, `await until(() => row('fast-file.txt') && row('fast-file.txt').dataset.state === '1'); return text(row('fast-file.txt'));`);
    check('a finished download is listed with its type, size, site and time', fast && fast.type === 'TXT' && fast.kind === 'document' && /^24 KB · 127\.0\.0\.1:\d+ · \d{1,2}:\d\d/i.test(fast.meta), JSON.stringify(fast));
    check('and offers Open, Show in folder and More options', fast && fast.buttons.join('|') === 'Open|Show fast-file.txt in its folder|More options for fast-file.txt', JSON.stringify(fast && fast.buttons));
    check('the file is on disk', fs.existsSync(path.join(HERE, 'fast-file.txt')) && fs.statSync(path.join(HERE, 'fast-file.txt')).size === FAST_SIZE);
    const grouped = await run(m, `const d = doc(); return { heads: [...d.querySelectorAll('.group h2')].map((h) => h.textContent), empty: d.getElementById('empty').hidden, clear: d.getElementById('clear').disabled };`);
    check('it sits under Today, and Clear list is on', grouped.heads.join() === 'Today' && grouped.empty && !grouped.clear, JSON.stringify(grouped));

    // Open and Show in folder.
    await run(m, `click(row('fast-file.txt'), 'Open'); click(row('fast-file.txt'), 'Show'); await wait(300);`);
    const rec = await call(m, `return window.__rec;`);
    check('Open asks Firefox to open the file in a tab, Show in folder reveals it', rec.open.length === 1 && rec.open[0].path === seen('fast-file.txt') && rec.open[0].opts.openWhere === 'tab' && rec.show.length === 1 && rec.show[0] === seen('fast-file.txt'), JSON.stringify(rec));
    await run(m, `doc().getElementById('open-folder').click(); await wait(400);`);
    check('Open folder reveals the downloads folder', (await call(m, `return window.__rec.dir;`)).join() === FILES);

    // Live progress, pause, resume.
    await run(m, START + `await startDownload('/slow-file.zip', 'slow-file.zip');`);
    const samples = [];
    for (let i = 0; i < 3; i++) {
      await sleep(900);
      samples.push(await run(m, `const r = row('slow-file.zip'); const bar = r && r.querySelector('.dl-bar'); return r && { meta: r.querySelector('.dl-meta').textContent, now: bar && Number(bar.getAttribute('aria-valuenow')), width: bar && bar.firstChild.style.width, buttons: text(r).buttons, state: r.dataset.state };`));
    }
    const last = samples[samples.length - 1];
    check('a running download shows percent, size so far, speed and time left', last && /^\d+% · [\d.]+ [KM]B of 3 MB · [\d.]+ [KM]B\/s · .*(left|done)$/.test(last.meta), JSON.stringify(last));
    check('the bar and the numbers move as the file arrives', samples[2].now > samples[0].now && parseFloat(samples[2].width) > parseFloat(samples[0].width), JSON.stringify(samples.map((s) => s.now)));
    check('it offers Pause and Cancel', last.buttons.join('|') === 'Pause|Cancel download of slow-file.zip', JSON.stringify(last.buttons));
    await shot(m, 'downloading');

    await run(m, `click(row('slow-file.zip'), 'Pause');`);
    await sleep(700);
    const paused = await run(m, `const r = row('slow-file.zip'); return { ...text(r), partial: (await IOUtils.stat(FILES + SEP + 'slow-file.zip.part').catch(() => ({ size: -1 }))).size };`);
    await sleep(700);
    const still = await run(m, `return (await IOUtils.stat(FILES + SEP + 'slow-file.zip.part').catch(() => ({ size: -1 }))).size;`);
    check('Pause stops it: the row says Paused with Resume, and no more arrives', paused.state === '4' && /^Paused · [\d.]+ [KM]B of 3 MB$/.test(paused.meta) && paused.buttons[0] === 'Resume' && paused.partial > 0 && paused.partial === still, JSON.stringify(paused) + ' then ' + still);
    await shot(m, 'paused');
    await run(m, `click(row('slow-file.zip'), 'Resume');`);
    await sleep(1200);
    const resumed = await run(m, `const r = row('slow-file.zip'); return { ...text(r), partial: (await IOUtils.stat(FILES + SEP + 'slow-file.zip.part').catch(() => ({ size: -1 }))).size };`);
    check('Resume continues from where it stopped (a Range request)', resumed.state === '0' && resumed.partial > paused.partial && state.ranges.length >= 1 && /^bytes=\d+-$/.test(state.ranges[0]), JSON.stringify(state.ranges) + ' ' + resumed.partial);
    state.turbo = true;
    const done = await run(m, `await until(() => row('slow-file.zip') && row('slow-file.zip').dataset.state === '1', 15000); return text(row('slow-file.zip'));`);
    state.turbo = false;
    check('the finished file is whole and the row has Open again', done && done.buttons[0] === 'Open' && /^3 MB · /.test(done.meta) && fs.statSync(path.join(HERE, 'slow-file.zip')).size === SLOW_SIZE, JSON.stringify(done));
    check('it is listed above the earlier one, same day group', (await run(m, `return rows().map((r) => r.querySelector('.dl-name').textContent).join();`)) === 'slow-file.zip,fast-file.txt');

    // Cancel, then try again.
    await run(m, START + `await startDownload('/slow-cancel.zip', 'cancel-me.zip');`);
    await sleep(1500);
    await run(m, `click(row('cancel-me.zip'), 'Cancel');`);
    const canceled = await run(m, `await until(() => row('cancel-me.zip') && row('cancel-me.zip').dataset.state === '3'); return text(row('cancel-me.zip'));`);
    check('Cancel leaves a Canceled row with Try again and a remove button, and no partial file', canceled && /^Canceled · 127\.0\.0\.1:\d+ · /.test(canceled.meta) && canceled.buttons.join('|') === 'Try again|Remove cancel-me.zip from the list' && !fs.existsSync(path.join(HERE, 'cancel-me.zip.part')) && !fs.existsSync(path.join(HERE, 'cancel-me.zip')), JSON.stringify(canceled));
    state.turbo = true;
    await run(m, `click(row('cancel-me.zip'), 'Try again');`);
    const again = await run(m, `await until(() => row('cancel-me.zip') && row('cancel-me.zip').dataset.state === '1', 15000); return text(row('cancel-me.zip'));`);
    state.turbo = false;
    check('Try again downloads it', again && again.buttons[0] === 'Open' && fs.existsSync(path.join(HERE, 'cancel-me.zip')), JSON.stringify(again));

    // Failures.
    await run(m, START + `await startDownload('/fail-file.pdf', 'fail-file.pdf'); await startDownload('/flaky-file.bin', 'flaky-file.bin');`);
    const failed = await run(m, `await until(() => row('fail-file.pdf') && row('fail-file.pdf').dataset.state === '2' && row('flaky-file.bin') && row('flaky-file.bin').dataset.state === '2'); return [text(row('fail-file.pdf')), text(row('flaky-file.bin'))];`);
    check("a download that breaks off says it didn't finish, in red, with Try again", failed[0] && failed[0].meta === "Didn't finish: the site stopped sending it" && failed[0].buttons.join('|') === 'Try again|Remove fail-file.pdf from the list' && failed[0].kind === 'document' && failed[0].type === 'PDF', JSON.stringify(failed));
    check('and the line is drawn as an error', await run(m, `return row('fail-file.pdf').querySelector('.dl-meta').classList.contains('bad');`));
    await shot(m, 'failed');
    await run(m, `click(row('flaky-file.bin'), 'Try again');`);
    const flaky = await run(m, `await until(() => row('flaky-file.bin') && row('flaky-file.bin').dataset.state === '1'); return text(row('flaky-file.bin'));`);
    check('Try again works when the site does', flaky && flaky.buttons[0] === 'Open' && state.flaky === 2, JSON.stringify(flaky));
    await run(m, `click(row('fail-file.pdf'), 'Try again');`);
    check('and fails again when it does not', await run(m, `await wait(1500); return row('fail-file.pdf').dataset.state === '2';`));
    await run(m, `click(row('fail-file.pdf'), 'Remove');`);
    check('the remove button takes it off the list', await run(m, `return await until(() => !row('fail-file.pdf'));`));

    // The menu.
    const menu = await run(m, `return await menuOf('fast-file.txt');`);
    check('More options has the Library\'s choices for a finished file', ['Show in folder', 'Go to download page', 'Copy download link', 'Delete file', 'Remove from list'].every((l) => menu.includes(l)), menu.join(' | '));
    await run(m, `choose('Copy download link'); await wait(200);`);
    const clip = await call(m, `const t = Cc['@mozilla.org/widget/transferable;1'].createInstance(Ci.nsITransferable); t.init(null); t.addDataFlavor('text/plain'); Services.clipboard.getData(t, Ci.nsIClipboard.kGlobalClipboard); const o = {}; t.getTransferData('text/plain', o); return o.value.QueryInterface(Ci.nsISupportsString).data;`);
    check('Copy download link puts the address on the clipboard', clip === `${ORIGIN}/fast-file.txt`, clip);
    const tabs0 = await call(m, `return gBrowser.tabs.length;`);
    await run(m, `await menuOf('fast-file.txt'); choose('Go to download page'); await wait(1200);`);
    const opened = await call(m, `return { n: gBrowser.tabs.length, url: gBrowser.selectedBrowser.currentURI.spec };`);
    check('Go to download page opens the page it came from in a new tab', opened.n === tabs0 + 1 && opened.url === `${ORIGIN}/`, JSON.stringify(opened));
    await call(m, `gBrowser.removeTab(gBrowser.selectedTab); const t = gBrowser.tabs.find((x) => x.linkedBrowser.currentURI.spec === ${JSON.stringify(PAGE)}); gBrowser.selectedTab = t; await new Promise((r) => setTimeout(r, 300));`);
    // Right click.
    const ctx = await run(m, `const r = row('fast-file.txt'); r.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 300 })); await wait(80); const items = [...doc().querySelectorAll('#menu button')].map((b) => b.textContent); doc().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await wait(50); return { items, closed: doc().getElementById('menu').hidden };`);
    check('a right click opens the same menu, and Escape closes it', ctx.items.includes('Delete file') && ctx.closed, JSON.stringify(ctx));

    // Delete the file, then remove from the list.
    await run(m, `await menuOf('cancel-me.zip'); choose('Delete file');`);
    const deleted = await run(m, `await until(() => /^File deleted/.test(row('cancel-me.zip').querySelector('.dl-meta').textContent)); return text(row('cancel-me.zip'));`);
    check('Delete file removes the file and the row says so, with no Open', deleted && /^File deleted · /.test(deleted.meta) && !deleted.buttons.includes('Open') && !fs.existsSync(path.join(HERE, 'cancel-me.zip')), JSON.stringify(deleted));
    check('and the menu no longer offers to delete it', !(await run(m, `return await menuOf('cancel-me.zip');`)).includes('Delete file'));
    await run(m, `choose('Remove from list');`);
    check('Remove from list takes it off and the file stays gone', await run(m, `return await until(() => !row('cancel-me.zip'));`));
    await run(m, `await menuOf('flaky-file.bin'); choose('Remove from list');`);
    check("Remove from list keeps the file", (await run(m, `return await until(() => !row('flaky-file.bin'));`)) && fs.existsSync(path.join(HERE, 'flaky-file.bin')));

    // Blocked downloads: Firefox's verdict and the same choices.
    const blocked = await run(m, `
      const makeBlocked = async (name, verdict, withData = true) => {
        const list = await Downloads.getList(Downloads.PUBLIC);
        const dl = await Downloads.createDownload({ source: { url: ORIGIN + '/' + name }, target: FILES + SEP + name });
        if (withData) {
          await IOUtils.writeUTF8(FILES + SEP + name + '.part', 'blocked data');
          dl.target.partFilePath = FILES + SEP + name + '.part';
        }
        dl.error = new Downloads.Error({ becauseBlockedByReputationCheck: true, reputationCheckVerdict: verdict });
        dl.hasBlockedData = withData;
        await list.add(dl);
        return dl;
      };
      await makeBlocked('uncommon.exe', Downloads.Error.BLOCK_VERDICT_UNCOMMON);
      await makeBlocked('malware.exe', Downloads.Error.BLOCK_VERDICT_MALWARE);
      await makeBlocked('unwanted.exe', Downloads.Error.BLOCK_VERDICT_POTENTIALLY_UNWANTED);
      await makeBlocked('gone.exe', Downloads.Error.BLOCK_VERDICT_MALWARE, false);
      await until(() => row('gone.exe'));
      return ['uncommon.exe', 'malware.exe', 'unwanted.exe', 'gone.exe'].map((n) => text(row(n)));`);
    check("a blocked download shows Firefox's verdict in red", blocked[0].meta.startsWith('This file is not commonly downloaded. · ') && blocked[1].meta.startsWith('This file contains a virus or malware. · ') && blocked[2].meta.startsWith('This file may harm your computer. · '), JSON.stringify(blocked.map((b) => b.meta)));
    check('the milder verdicts offer Remove or allow, malware only Remove file, a permanent block only a remove button', blocked[0].buttons[0] === 'Remove or allow' && blocked[2].buttons[0] === 'Remove or allow' && blocked[1].buttons[0] === 'Remove file' && blocked[3].buttons[0].startsWith('Remove gone.exe'), JSON.stringify(blocked.map((b) => b.buttons)));
    await shot(m, 'blocked');
    await run(m, `window.__rec.answer = 'cancel'; click(row('uncommon.exe'), 'Remove or allow'); await wait(300);`);
    let rec2 = await call(m, `return window.__rec.confirm;`);
    check("Remove or allow asks Firefox's question (chooseUnblock) with the verdict, and Cancel changes nothing", rec2.length === 1 && rec2[0].dialogType === 'chooseUnblock' && rec2[0].reputation === true && rec2[0].verdict === 'Uncommon' && (await run(m, `return row('uncommon.exe').dataset.state;`)) === '8', JSON.stringify(rec2));
    await run(m, `window.__rec.answer = 'unblock'; click(row('uncommon.exe'), 'Remove or allow');`);
    const allowed = await run(m, `await until(() => row('uncommon.exe').dataset.state === '1'); return text(row('uncommon.exe'));`);
    check('allowing it saves the file and the row becomes an ordinary finished download', allowed.state === '1' && allowed.buttons[0] === 'Open' && fs.existsSync(path.join(HERE, 'uncommon.exe')) && !fs.existsSync(path.join(HERE, 'uncommon.exe.part')), JSON.stringify(allowed));
    await run(m, `window.__rec.answer = 'confirmBlock'; click(row('unwanted.exe'), 'Remove or allow');`);
    const removed = await run(m, `await until(() => /^File discarded/.test(row('unwanted.exe').querySelector('.dl-meta').textContent)); return text(row('unwanted.exe'));`);
    check('choosing Remove file deletes the blocked data', removed && /^File discarded \(Blocked\)/.test(removed.meta) && !fs.existsSync(path.join(HERE, 'unwanted.exe.part')) && !fs.existsSync(path.join(HERE, 'unwanted.exe')), JSON.stringify(removed));
    const before = (await call(m, `return window.__rec.confirm.length;`));
    await run(m, `click(row('malware.exe'), 'Remove file');`);
    const mal = await run(m, `await until(() => /^File discarded/.test(row('malware.exe').querySelector('.dl-meta').textContent)); return text(row('malware.exe'));`);
    check('malware gets no choice: Remove file deletes it at once', mal && !fs.existsSync(path.join(HERE, 'malware.exe.part')) && (await call(m, `return window.__rec.confirm.length;`)) === before, JSON.stringify(mal));
    // The menu's Allow download, and the policy that turns overriding off.
    await run(m, `
      const list = await Downloads.getList(Downloads.PUBLIC);
      const dl = await Downloads.createDownload({ source: { url: ORIGIN + '/pua.exe' }, target: FILES + SEP + 'pua.exe' });
      await IOUtils.writeUTF8(FILES + SEP + 'pua.exe.part', 'x'); dl.target.partFilePath = FILES + SEP + 'pua.exe.part';
      dl.error = new Downloads.Error({ becauseBlockedByReputationCheck: true, reputationCheckVerdict: Downloads.Error.BLOCK_VERDICT_MALWARE }); dl.hasBlockedData = true;
      await list.add(dl); await until(() => row('pua.exe'));`);
    const menuBlocked = await run(m, `return await menuOf('pua.exe');`);
    check('the menu of a blocked download has Allow download, as the Library does', menuBlocked.includes('Allow download'), menuBlocked.join(' | '));
    await run(m, `window.__rec.answer = 'cancel'; choose('Allow download'); await wait(300);`);
    const unblockAsk = (await call(m, `return window.__rec.confirm;`)).pop();
    check('and it asks the plain unblock question', unblockAsk.dialogType === 'unblock' && unblockAsk.verdict === 'Malware', JSON.stringify(unblockAsk));
    await call(m, `Services.prefs.setBoolPref('browser.safebrowsing.allowOverride', false);`);
    await run(m, `await until(() => true); const dl = (await (await Downloads.getList(Downloads.PUBLIC)).getAll()).find((d) => d.target.path.endsWith('pua.exe')); dl._notifyChange(); await wait(400);`);
    const noOverride = await run(m, `return { menu: await menuOf('pua.exe'), buttons: text(row('pua.exe')).buttons };`);
    await run(m, `doc().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));`);
    check('with overriding turned off there is no way to allow it, only to remove it', !noOverride.menu.includes('Allow download') && noOverride.buttons[0] === 'Remove file', JSON.stringify(noOverride));
    await call(m, `Services.prefs.clearUserPref('browser.safebrowsing.allowOverride');`);

    // Search.
    await run(m, `
      const s = doc().getElementById('search');
      window.__search = (v) => { s.value = v; s.dispatchEvent(new Event('input', { bubbles: true })); };`);
    const byName = await run(m, `window.__search('FAST'); await wait(200); return rows().filter((r) => !r.hidden).map((r) => r.querySelector('.dl-name').textContent);`);
    check('search matches the file name, whatever the case', byName.join() === 'fast-file.txt', byName.join());
    const byUrl = await run(m, `window.__search('slow-file'); await wait(200); return rows().map((r) => r.querySelector('.dl-name').textContent);`);
    check("search matches the address too (the download's own source)", byUrl.join() === 'slow-file.zip', byUrl.join());
    const none = await run(m, `window.__search('nothing-like-this'); await wait(200); const d = doc(); return { rows: rows().length, groups: d.querySelectorAll('.group').length, shown: !d.getElementById('empty').hidden, title: d.getElementById('empty-title').textContent };`);
    check('a search with no match says so, and shows no groups', none.rows === 0 && none.groups === 0 && none.shown && none.title === 'Nothing matches “nothing-like-this”', JSON.stringify(none));
    await shot(m, 'no-match');
    const esc = await run(m, `const s = doc().getElementById('search'); s.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await wait(200); return { v: s.value, n: rows().length, shown: !doc().getElementById('empty').hidden };`);
    check('Escape clears the search and everything is back', esc.v === '' && esc.n >= 4 && !esc.shown, JSON.stringify(esc));

    // A paused download stays when the list is cleared; the finished ones go.
    await run(m, START + `await startDownload('/slow-keep.zip', 'keep-me.zip');`);
    await sleep(1500);
    await run(m, `click(row('keep-me.zip'), 'Pause'); await wait(500);`);
    const visit = await call(m, `const { PlacesUtils } = ChromeUtils.importESModule('resource://gre/modules/PlacesUtils.sys.mjs'); return !!(await PlacesUtils.history.fetch(${JSON.stringify(ORIGIN + '/fast-file.txt')}));`);
    await run(m, `doc().getElementById('clear').click();`);
    const cleared = await run(m, `await wait(800); return rows().map((r) => r.querySelector('.dl-name').textContent);`);
    check('Clear list takes off every download that is finished, failed, canceled or blocked, and keeps the one being downloaded', cleared.join() === 'keep-me.zip', cleared.join());
    const visitAfter = await call(m, `const { PlacesUtils } = ChromeUtils.importESModule('resource://gre/modules/PlacesUtils.sys.mjs'); return !!(await PlacesUtils.history.fetch(${JSON.stringify(ORIGIN + '/fast-file.txt')}));`);
    check('and out of the history of downloads, with the files kept', (!visit || visitAfter === false) && fs.existsSync(path.join(HERE, 'fast-file.txt')), `before ${visit} after ${visitAfter}`);
    check('Clear list is off again', await run(m, `return doc().getElementById('clear').disabled;`));
    await run(m, `click(row('keep-me.zip'), 'Cancel'); await wait(500);`);
    await run(m, `click(row('keep-me.zip'), 'Remove'); await wait(300);`);

    // A private window: its own page, its own downloads.
    await run(m, START + `await startDownload('/fast-file.txt', 'public-one.txt'); await until(() => row('public-one.txt') && row('public-one.txt').dataset.state === '1');`);
    const priv = await call(m, `
      const pw = OpenBrowserWindow({ private: true });
      await new Promise((r) => { const f = (s) => { if (s === pw) { Services.obs.removeObserver(f, 'browser-delayed-startup-finished'); r(); } }; Services.obs.addObserver(f, 'browser-delayed-startup-finished'); });
      for (let i = 0; i < 100 && !pw.nimbusDownloadsHooked; i++) await new Promise((r) => setTimeout(r, 100));
      pw.BrowserCommands.downloadsUI();
      for (let i = 0; i < 80 && !pw.gBrowser.selectedBrowser.contentDocument?.getElementById('private-note'); i++) await new Promise((r) => setTimeout(r, 100));
      await new Promise((r) => setTimeout(r, 1200));
      const doc = pw.gBrowser.selectedBrowser.contentDocument;
      const { PrivateBrowsingUtils } = ChromeUtils.importESModule('resource://gre/modules/PrivateBrowsingUtils.sys.mjs');
      return { spec: pw.gBrowser.selectedBrowser.currentURI.spec, isPrivate: PrivateBrowsingUtils.isWindowPrivate(pw), rows: doc.querySelectorAll('.dl').length, note: !doc.getElementById('private-note').hidden, empty: !doc.getElementById('empty').hidden, library: !!Services.wm.getMostRecentWindow('Places:Organizer') };`);
    check('a private window opens the page in a tab of its own, empty, with the note about files staying on the device', priv.spec === PAGE && priv.isPrivate && priv.rows === 0 && priv.note && priv.empty && !priv.library, JSON.stringify(priv));
    await call(m, `
      const pw = [...Services.wm.getEnumerator('navigator:browser')].find((w) => w !== window);
      const { Downloads } = ChromeUtils.importESModule('resource://gre/modules/Downloads.sys.mjs');
      const list = await Downloads.getList(Downloads.PRIVATE);
      const dl = await Downloads.createDownload({ source: { url: ${JSON.stringify(ORIGIN + '/fast-file.txt')}, isPrivate: true }, target: ${JSON.stringify(seen('private-one.txt'))} });
      await list.add(dl); await dl.start();
      await new Promise((r) => setTimeout(r, 800));`);
    const privRows = await call(m, `
      const pw = [...Services.wm.getEnumerator('navigator:browser')].find((w) => w !== window);
      const doc = pw.gBrowser.selectedBrowser.contentDocument;
      return { private: [...doc.querySelectorAll('.dl-name')].map((n) => n.textContent), tabs: pw.gBrowser.tabs.length };`);
    const pubRows = await run(m, `return rows().map((r) => r.querySelector('.dl-name').textContent);`);
    check("the private page lists only private downloads, and the other window's page only its own", privRows.private.join() === 'private-one.txt' && pubRows.includes('public-one.txt') && !pubRows.includes('private-one.txt'), `${privRows.private} / ${pubRows}`);
    await call(m, `
      const pw = [...Services.wm.getEnumerator('navigator:browser')].find((w) => w !== window);
      pw.gBrowser.selectedBrowser.contentDocument.getElementById('clear').click();
      await new Promise((r) => setTimeout(r, 800));`);
    const afterPrivClear = await run(m, `return rows().map((r) => r.querySelector('.dl-name').textContent);`);
    check("clearing the private page leaves the normal window's downloads", afterPrivClear.includes('public-one.txt'), afterPrivClear.join());
    await call(m, `
      const pw = [...Services.wm.getEnumerator('navigator:browser')].find((w) => w !== window);
      pw.BrowserCommands.downloadsUI(); await new Promise((r) => setTimeout(r, 400));
      const n = pw.gBrowser.tabs.filter((t) => t.linkedBrowser.currentURI.spec === ${JSON.stringify(PAGE)}).length;
      window.__privTabs = n; pw.close();`);
    check('and asking again in the private window reuses its tab', (await call(m, `return window.__privTabs;`)) === 1);

    // History from an earlier run: a file deleted outside the browser, and Clear list afterwards.
    const keep = await run(m, `return rows().map((r) => r.querySelector('.dl-name').textContent);`);
    fs.rmSync(path.join(HERE, 'public-one.txt'));
    await call(m, `Services.startup.quit(Ci.nsIAppStartup.eAttemptQuit);`);
    await new Promise((resolve) => (m.proc.exitCode !== null ? resolve() : m.proc.once('exit', resolve)));
    m = null;
    await sleep(1000);
    m2 = await launch({ profile: profile('main'), fresh: false, prefs, port: PORT });
    await sleep(3500);
    await call(m2, `
      const { DownloadsCommon } = ChromeUtils.importESModule('moz-src:///browser/components/downloads/DownloadsCommon.sys.mjs');
      window.__rec = { open: [], show: [] };
      DownloadsCommon.openDownload = async (dl, opts) => { window.__rec.open.push(dl.target.path); };`);
    await call(m2, `BrowserCommands.downloadsUI(); await new Promise((r) => setTimeout(r, 2500));`);
    const hist = await run(m2, `await wait(1000); return rows().map((r) => ({ ...text(r) }));`);
    const gone = hist.find((r) => r.name === 'public-one.txt');
    check('after a restart the downloads of the earlier run are listed (from history), and a file deleted meanwhile says so', keep.includes('public-one.txt') && gone && /^File moved or missing · /.test(gone.meta) && !gone.buttons.includes('Open'), JSON.stringify(gone) + ' of ' + keep.join());
    await shot(m2, 'history');
    await run(m2, `doc().getElementById('clear').click(); await wait(800);`);
    check('Clear list empties the history too', (await run(m2, `return rows().length;`)) === 0);
    await shot(m2, 'cleared');

    const errs = await call(m2, `return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /nimbus|downloads/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage + ' @ ' + x.sourceName.split('/').pop() + ':' + x.lineNumber);`);
    check('no errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  } catch (e) {
    check('no exceptions', false, e.stack);
  } finally {
    console.log(results.join('\n'));
    console.log(`${results.filter((r) => r.startsWith('PASS')).length} passed, ${results.filter((r) => r.startsWith('FAIL')).length} failed`);
    for (const x of [m, m2]) {
      if (x) {
        await x.quit();
      }
    }
    server.closeAllConnections();
    process.exitCode = results.every((r) => r.startsWith('PASS')) ? 0 : 1;
    server.close();
  }
}

if (require.main === module) {
  main();
}
module.exports = { startServer, ORIGIN };
