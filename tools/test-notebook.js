// The notebook: saving pages to read later (from the panel and a link's menu),
// opening and finishing them, notes saved as you type, the toolbar button and
// the shortcut, and the file it keeps in the profile.
const http = require('node:http');
const { launch } = require('./marionette');

const results = [];
const check = (name, ok, info = '') => {
  const line = `${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`;
  results.push(line);
  console.error('  ' + line);
};
const PORT = 8768;
const BASE = `http://127.0.0.1:${PORT}`;
const PAGES = {
  '/article.html': '<title>A long article</title><body style="font:18px sans-serif;margin:30px"><p>Words.</p><p><a id="l" href="/other.html">Another article</a></p></body>',
  '/other.html': '<title>Another article</title><body>More words.</body>',
};
const server = http.createServer((req, res) => {
  res.writeHead(PAGES[req.url] ? 200 : 404, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(PAGES[req.url] || '');
});

(async () => {
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  const m = await launch({ prefs: { 'nimbus.media.systemSessions': false } });
  const panel = (body) => m.run(`const p = gNimbus.notebook; const root = document.getElementById('nimbus-notebook'); ${body}`);
  const file = () => m.runAsync(`const done = arguments[arguments.length - 1]; IOUtils.readJSON(PathUtils.join(PathUtils.profileDir, 'nimbus-notebook.json')).then(done, () => done(null));`);
  try {
    await m.wait(4500);
    await m.run(`gBrowser.selectedBrowser.fixupAndLoadURIString(arguments[0], { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });`, [`${BASE}/article.html`]);
    await m.wait(2000);

    const button = await m.run(`const b = document.getElementById('nimbus-notebook-button'); return b && b.closest('#nav-bar') ? b.getAttribute('label') : null;`);
    check('a Notebook button sits in the toolbar', button === 'Notebook', String(button));

    await m.run(`document.getElementById('key_nimbusNotebook').dispatchEvent(new Event('command'));`);
    await m.wait(600);
    const opened = await panel(`const r = root.getBoundingClientRect(); const box = document.getElementById('tabbrowser-tabbox').getBoundingClientRect(); return { open: p.open, inside: r.right <= box.right && r.top >= box.top && r.width > 300, tab: root.querySelector('.nb-tab[aria-selected="true"]').textContent };`);
    check('Ctrl+Shift+L opens it inside the page area', opened.open && opened.inside && /Read later/.test(opened.tab), JSON.stringify(opened));

    await panel(`root.querySelector('.nb-action').click();`);
    await m.wait(500);
    const saved = await panel(`return { items: [...root.querySelectorAll('.nb-title')].map((x) => x.textContent), button: root.querySelector('.nb-action').textContent, disabled: root.querySelector('.nb-action').disabled };`);
    check('Save this page adds it to the list', saved.items[0] === 'A long article' && saved.disabled && /saved/.test(saved.button), JSON.stringify(saved));

    // A link from its right-click menu.
    await m.run(`const menu = document.getElementById('contentAreaContextMenu'); const item = document.getElementById('nimbus-context-later'); return item ? item.id : null;`);
    await m.run(`const { NimbusNotebook } = ChromeUtils.importESModule('chrome://browser/content/nimbus/NimbusNotebook.sys.mjs'); NimbusNotebook.addLater({ url: arguments[0], title: 'Another article' });`, [`${BASE}/other.html`]);
    await m.wait(500);
    const two = await panel(`return [...root.querySelectorAll('.nb-title')].map((x) => x.textContent);`);
    check('the newest saved page comes first', two.join(' | ') === 'Another article | A long article', two.join(' | '));
    await m.screenshot('D:/nimbus-fx/shots/notebook-later.png');

    await panel(`root.querySelector('.nb-open').click();`);
    await m.wait(1500);
    const tab = await m.run(`return [gBrowser.selectedBrowser.currentURI.spec, gBrowser.tabs.length];`);
    check('clicking one opens it in a new tab', tab[0] === `${BASE}/other.html` && tab[1] === 2, tab.join(', '));
    await panel(`root.querySelector('.nb-item .nb-icon').click();`);
    await m.wait(500);
    const left = await panel(`return [...root.querySelectorAll('.nb-title')].map((x) => x.textContent);`);
    check('the check mark finishes it', left.join() === 'A long article', left.join());

    // Notes.
    await panel(`root.querySelectorAll('.nb-tab')[1].click();`);
    await m.wait(300);
    await panel(`root.querySelector('.nb-action').click();`);
    await m.wait(600);
    const started = await panel(`const a = root.querySelector('.nb-note'); return [a.value, document.activeElement === a];`);
    check('a new note starts with the page you are on', /^Another article\n/.test(started[0]) && started[1], JSON.stringify(started[0]));
    await panel(`const a = root.querySelector('.nb-note'); a.value += 'Remember the second paragraph.'; a.dispatchEvent(new Event('input'));`);
    await m.wait(1200);
    const f = await file();
    check('notes and saved pages are kept in the profile', f && f.notes.length === 1 && /second paragraph/.test(f.notes[0].text) && f.later.length === 1, f ? `${f.notes.length} note, ${f.later.length} page` : 'no file');
    await m.screenshot('D:/nimbus-fx/shots/notebook-notes.png');

    // Another window shows the same.
    await m.run(`window.openDialog(AppConstants.BROWSER_CHROME_URL, '_blank', 'chrome,all,dialog=no', 'about:blank');`);
    await m.wait(4000);
    const other = await m.run(`const wins = [...Services.wm.getEnumerator('navigator:browser')]; const w = wins.find((x) => x !== window); w.gNimbus.notebook.show('notes'); const n = w.document.querySelectorAll('#nimbus-notebook .nb-note').length; w.close(); return n;`);
    check('every window shows the same notebook', other === 1, String(other));

    // The toolbar button keeps working in a window opened after the first.
    await m.run(`window.openDialog(AppConstants.BROWSER_CHROME_URL, '_blank', 'chrome,all,dialog=no', 'about:blank');`);
    await m.wait(4000);
    const anyWindow = await m.run(`const w = [...Services.wm.getEnumerator('navigator:browser')].find((x) => x !== window); const b = w.document.getElementById('nimbus-notebook-button'); b.doCommand(); const open = w.gNimbus.notebook.open; w.close(); return open;`);
    check('the toolbar button opens it in any window', anyWindow === true, String(anyWindow));

    await m.run(`document.getElementById('key_nimbusNotebook').dispatchEvent(new Event('command'));`);
    await m.wait(300);
    check('the shortcut closes it again', !(await panel(`return p.open;`)));
    const menuItem = await m.run(`const i = document.getElementById('nimbus-context-later'); return i ? i.previousElementSibling.id : null;`);
    check('pages and links have Read later in their menu', menuItem === 'context-savepage', String(menuItem));

    const errs = await m.run(`return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /nimbus|notebook/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage + ' @ ' + x.sourceName.split('/').pop() + ':' + x.lineNumber);`);
    check('no errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  } catch (e) {
    check('no exceptions', false, e.stack);
  } finally {
    console.log(results.join('\n'));
    await m.quit();
    server.close();
  }
})();
