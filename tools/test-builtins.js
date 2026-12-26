// Firefox's own features inside Nimbus's layouts: tab groups, containers,
// sidebars, page translation, reader view, screenshots and profiles, and that
// Firefox's AI features are gone. Mostly that each one appears where it
// should, plus screenshots to look at.
const http = require('node:http');
const { launch } = require('./marionette');

const results = [];
const check = (name, ok, info = '') => {
  const line = `${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`;
  results.push(line);
  console.error('  ' + line);
};
const PORT = 8771;
const BASE = `http://127.0.0.1:${PORT}`;
const para = 'Watercolor painting is a method in which the paints are made of pigments suspended in a water-based solution. The traditional and most common support is paper. ';
const PAGES = {
  '/fr.html': `<html lang="fr"><title>Une page</title><body style="font:18px serif;margin:40px">${'Bonjour, ceci est une page en français. Le ciel est bleu et la mer est calme aujourd\'hui. '.repeat(12)}</body></html>`,
  '/article.html': `<html lang="en"><title>Watercolor painting</title><body><article><h1>Watercolor painting</h1>${('<p>' + para.repeat(4) + '</p>').repeat(8)}</article></body></html>`,
  '/plain.html': '<title>Plain</title><body style="font:18px sans-serif;margin:40px">A plain page.</body>',
};
const server = http.createServer((req, res) => {
  res.writeHead(PAGES[req.url] ? 200 : 404, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(PAGES[req.url] || '');
});
const visible = (sel) => `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; const r = el.getBoundingClientRect(); return !el.hidden && r.width > 0 && r.height > 0; })()`;

(async () => {
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  // The test harness points Firefox's settings server at a dummy address, which
  // turns translation off; the real one is used here.
  const m = await launch({ prefs: { 'nimbus.media.systemSessions': false, 'remote.prefs.recommended': false } });
  const load = async (path, opts = '{}') => {
    await m.run(`gBrowser.selectedTab = gBrowser.addTab(arguments[0], { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(), ...${opts} });`, [`${BASE}${path}`]);
    await m.wait(2200);
  };
  const layout = async (l) => {
    await m.run(`Services.prefs.setStringPref('nimbus.layout', arguments[0]);`, [l]);
    await m.wait(1500);
  };
  try {
    await m.wait(4500);

    // Tab groups, across the top and down the sidebar.
    await load('/plain.html');
    await load('/plain.html');
    await m.run(`gBrowser.addTabGroup(gBrowser.tabs.slice(-2), { label: 'Research', color: 'blue' });`);
    await m.wait(1000);
    for (const l of ['top', 'sidebar']) {
      await layout(l);
      const g = await m.run(`const label = document.querySelector('tab-group .tab-group-label'); const r = label && label.getBoundingClientRect(); return { label: label && label.textContent, w: r && Math.round(r.width), h: r && Math.round(r.height), tabs: [...document.querySelectorAll('tab-group tab')].filter((t) => t.getBoundingClientRect().height > 0).length };`);
      check(`tab groups show ${l === 'top' ? 'across the top' : 'in the sidebar'}`, g.label === 'Research' && g.w > 10 && g.h > 10 && g.tabs === 2, JSON.stringify(g));
      await m.screenshot(`D:/nimbus-fx/shots/builtin-groups-${l}.png`);
    }
    await m.run(`const g = document.querySelector('tab-group'); g.collapsed = true;`);
    await m.wait(600);
    const collapsed = await m.run(`return [...document.querySelectorAll('tab-group tab')].filter((t) => t.getBoundingClientRect().height > 0 && !t.selected).length;`);
    check('a collapsed group hides its tabs', collapsed === 0, String(collapsed));
    await m.run(`document.querySelector('tab-group').collapsed = false;`);

    // Containers: a tab in the Work container is marked.
    await load('/plain.html', '{ userContextId: 2 }');
    for (const l of ['sidebar', 'top']) {
      await layout(l);
      const c = await m.run(`const t = gBrowser.selectedTab; const line = t.querySelector('.tab-context-line'); const r = line && line.getBoundingClientRect(); return { id: t.getAttribute('usercontextid'), color: line && getComputedStyle(line).backgroundColor, w: r && Math.round(r.width), h: r && Math.round(r.height) };`);
      check(`a container tab is marked ${l === 'top' ? 'across the top' : 'in the sidebar'}`, c.id === '2' && c.w > 0 && c.h > 0 && c.color !== 'rgba(0, 0, 0, 0)', JSON.stringify(c));
      await m.screenshot(`D:/nimbus-fx/shots/builtin-container-${l}.png`);
    }

    // No AI: every AI switch is off, also one a new Firefox brings, the chatbot sidebar won't open (from code
    // or from what its shortcut runs), and selected text has no "Ask an AI
    // chatbot" item.
    const ai = await m.run(`const p = Services.prefs; return { chat: p.getBoolPref('browser.ml.chat.enabled'), chatbot: p.getStringPref('browser.ai.control.sidebarChatbot'), smartWindow: p.getStringPref('browser.ai.control.smartWindow'), preview: p.getBoolPref('browser.ml.linkPreview.enabled'), smartGroups: p.getBoolPref('browser.tabs.groups.smart.enabled'), widgets: p.getBoolPref('extensions.widgets.generated.enabled'), toolbar: p.getBoolPref('browser.smartwindow.actionsToolbar.enabled'), open: p.getChildList('browser.ai.control.').filter((n) => !/\\.(default|translations)$/.test(n) && p.getStringPref(n) !== 'blocked') };`);
    check('every AI feature is switched off', !ai.chat && ai.chatbot === 'blocked' && ai.smartWindow === 'blocked' && !ai.preview && !ai.smartGroups && !ai.widgets && !ai.toolbar && ai.open.length === 0, JSON.stringify(ai));
    await m.runAsync(`const done = arguments[arguments.length - 1]; SidebarController.show('viewGenaiChatSidebar').then(() => done(true), () => done(false));`);
    await m.wait(800);
    await m.run(`try { SidebarController.toggle('viewGenaiChatSidebar'); } catch {}`);
    await m.wait(1500);
    const chatbot = await m.run(`return [SidebarController.isOpen, SidebarController.currentID];`);
    check('the AI chatbot sidebar does not open', !(chatbot[0] && chatbot[1] === 'viewGenaiChatSidebar'), chatbot.join(' '));
    await m.run(`SidebarController.hide();`);
    await load('/article.html');
    // The test robot's page access stays on the first tab unless told otherwise.
    await m.context('content');
    const handles = await m.send('WebDriver:GetWindowHandles');
    const list = handles.value || handles;
    await m.send('WebDriver:SwitchToWindow', { handle: list[list.length - 1] });
    await m.send('WebDriver:ExecuteScript', { script: `const r = document.createRange(); r.selectNodeContents(document.querySelector('h1')); getSelection().removeAllRanges(); getSelection().addRange(r); return true;`, args: [] });
    const h1 = await m.send('WebDriver:FindElement', { using: 'css selector', value: 'h1' });
    await m.send('WebDriver:PerformActions', { actions: [{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions: [{ type: 'pointerMove', origin: h1.value || h1, x: 0, y: 0 }, { type: 'pointerDown', button: 2 }, { type: 'pointerUp', button: 2 }] }] });
    await m.send('WebDriver:ReleaseActions');
    await m.context('chrome');
    await m.wait(900);
    const ask = await m.run(`const menu = document.getElementById('contentAreaContextMenu'); const item = document.getElementById('context-ask-chat'); const out = [menu.state, !item || item.hidden]; menu.hidePopup(); return out;`);
    check('selected text has no Ask an AI chatbot item', ask[0] === 'open' && ask[1] === true, ask.join(' '));

    // Firefox's other sidebars still open beside the page, in Nimbus's colors.
    for (const l of ['top', 'sidebar']) {
      await layout(l);
      await m.runAsync(`const done = arguments[arguments.length - 1]; SidebarController.show('viewHistorySidebar').then(() => done(true), (e) => done(String(e)));`);
      await m.wait(2000);
      const s = await m.run(`const box = document.getElementById('sidebar-box'); const r = box.getBoundingClientRect(); const page = gBrowser.selectedBrowser.getBoundingClientRect(); const doc = document.getElementById('sidebar').contentDocument; return { open: SidebarController.isOpen, current: SidebarController.currentID, w: Math.round(r.width), overlapsPage: r.right > page.left + 4 && r.left < page.right - 4, tone: doc.documentElement.style.getPropertyValue('color-scheme') };`);
      check(`the History sidebar opens ${l === 'top' ? 'with top tabs' : 'beside the Nimbus sidebar'}`, s.open && s.current === 'viewHistorySidebar' && s.w > 200 && !s.overlapsPage && s.tone === 'light', JSON.stringify(s));
      await m.screenshot(`D:/nimbus-fx/shots/builtin-history-${l}.png`);
      await m.run(`SidebarController.hide();`);
      await m.wait(800);
    }
    await layout('top');

    // Translation: a French page offers it in the address bar.
    await load('/fr.html');
    let offered = false;
    for (let i = 0; i < 15 && !offered; i++) {
      await m.wait(1000);
      offered = await m.run(`return ${visible('#translations-button')};`);
    }
    check('a page in another language offers translation', offered);
    await m.screenshot('D:/nimbus-fx/shots/builtin-translate.png');

    // Reader view.
    await load('/article.html');
    await m.wait(1500);
    const readerButton = await m.run(`return ${visible('#reader-mode-button')};`);
    check('an article offers reader view', readerButton);
    await m.run(`gBrowser.selectedBrowser.fixupAndLoadURIString('about:reader?url=' + encodeURIComponent(arguments[0]), { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });`, [`${BASE}/article.html`]);
    await m.wait(3000);
    const reader = await m.run(`return [gBrowser.selectedBrowser.currentURI.spec.startsWith('about:reader'), gBrowser.selectedTab.label];`);
    check('reader view opens', reader[0] && /Watercolor/.test(reader[1]), reader.join(' | '));
    await m.screenshot('D:/nimbus-fx/shots/builtin-reader.png');

    // Screenshots.
    await load('/plain.html');
    await m.run(`ScreenshotsUtils.start(gBrowser.selectedBrowser, 'Shortcut');`);
    await m.wait(2000);
    const shot = await m.run(`return ScreenshotsUtils.browserToScreenshotsState.has(gBrowser.selectedBrowser) || !!gBrowser.selectedBrowser.ownerDocument.querySelector('screenshots-component, #screenshotsPagePanel');`);
    check('the screenshot tool starts', !!shot, String(shot));
    await m.screenshot('D:/nimbus-fx/shots/builtin-screenshots.png');
    await m.run(`ScreenshotsUtils.exit(gBrowser.selectedBrowser);`);
    await m.wait(500);

    // Profiles live in the main menu.
    const profiles = await m.run(`return !!document.getElementById('appMenu-profiles-button') || !!document.querySelector('#appMenu-profiles-button, [id*="profiles"]');`);
    check('profiles are in the menu', profiles);

    const errs = await m.run(`return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /nimbus/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage + ' @ ' + x.sourceName.split('/').pop() + ':' + x.lineNumber);`);
    check('no Nimbus errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  } catch (e) {
    check('no exceptions', false, e.stack);
  } finally {
    console.log(results.join('\n'));
    await m.quit();
    server.close();
  }
})();
