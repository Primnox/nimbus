// Nobody loses anything in an update. Installs an older Nimbus, uses it the way
// a person would (bookmarks, passwords, open tabs in two workspaces, a note, a
// wallpaper, an add-on, settings and more), lets that Nimbus update itself to
// the new installer with its own updater, and then looks for every one of
// those things in the new one.
//   node tools/test-upgrade.js <old Nimbus Setup.exe> <new Nimbus Setup.exe>
// It installs into Windows' usual folder and uses this account's own Nimbus
// data, so it only runs on a throwaway PC (CI), or with NIMBUS_WINE set to a
// script that runs a Windows program under Wine: there is no PowerShell there,
// so the installer is started the way the updater's script would.
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { launch } = require('./marionette');

const WINE = process.env.NIMBUS_WINE;
if (!process.env.CI && !WINE) {
  console.log('This would use your own Nimbus. It runs on CI or under Wine only.');
  process.exit(2);
}
const [OLD, NEW] = process.argv.slice(2, 4).map((p) => path.resolve(p));
const DIR = 'C:\\Program Files\\Primnox\\Nimbus';
// The install folder as this script sees it.
const HERE = WINE ? path.join(process.env.WINEPREFIX, 'drive_c/Program Files/Primnox/Nimbus') : DIR;
const versionOf = (file) => /(\d+\.\d+\.\d+)\.exe$/.exec(file)[1];
const FROM = versionOf(OLD);
const TO = versionOf(NEW);

const results = [];
const check = (name, ok, info = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + String(info).slice(0, 500) + ')' : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 60_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(500)) {
    const v = await f();
    if (v) return v;
  }
  return null;
};

// ---- the web, and the update feed ----

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/feed') {
    const data = fs.readFileSync(NEW);
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ tag_name: `v${TO}`, name: `Nimbus ${TO}`, body: '', assets: [{ name: path.basename(NEW), size: data.length, digest: 'sha256:' + crypto.createHash('sha256').update(data).digest('hex'), browser_download_url: `${origin()}/setup/${path.basename(NEW)}` }] }));
  }
  if (url.pathname.startsWith('/setup/')) {
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': fs.statSync(NEW).size });
    return fs.createReadStream(NEW).pipe(res);
  }
  if (url.pathname === '/file.txt') {
    res.writeHead(200, { 'content-type': 'text/plain' });
    return res.end('a file');
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'set-cookie': 'signed-in=yes-it-is; Max-Age=8640000; Path=/' });
  res.end(`<!doctype html><meta charset=utf-8><title>${decodeURIComponent(url.pathname.slice(1))}</title><h1>${url.pathname}</h1>`);
});
const origin = () => `http://127.0.0.1:${server.address().port}`;

// ---- Nimbus on this PC ----

const windows = (exe, args) => (WINE ? spawnSync(WINE, [exe, ...args], { stdio: 'ignore', timeout: 240_000 }) : spawnSync(exe, args, { stdio: 'ignore', timeout: 300_000 }));
const seen = (file) => (WINE ? 'Z:' + file.replaceAll('/', '\\') : file);
const exe = () => ['nimbus.exe', 'firefox.exe'].find((n) => fs.existsSync(path.join(HERE, n)));
const afterInstall = () => process.env.NIMBUS_AFTER_INSTALL && execFileSync(process.env.NIMBUS_AFTER_INSTALL, [HERE], { stdio: 'inherit' });
const buildOf = () => /BuildID=(\d+)/.exec(fs.readFileSync(path.join(HERE, 'application.ini'), 'utf8'))?.[1];
// Started as from the Start menu: without a profile, so Nimbus finds its own.
const open = () => launch({ exe: WINE || path.join(HERE, exe()), args: WINE ? [`${DIR}\\${exe()}`] : [], profile: null, port: 2828 });
const running = () => (WINE ? '' : spawnSync('tasklist', ['/FI', `IMAGENAME eq ${exe()}`, '/NH'], { encoding: 'utf8' }).stdout).includes(exe());
async function close(m) {
  await m.run(`Services.startup.quit(Ci.nsIAppStartup.eAttemptQuit);`).catch(() => {});
  await until(() => m.proc.exitCode !== null && !running(), 45_000);
  await sleep(2500);
}

const HELP = `
  const load = (...urls) => { for (const u of urls) { try { return ChromeUtils.importESModule(u); } catch {} } return {}; };
  const nb = (file, name) => load('chrome://browser/content/nimbus/' + file + '.sys.mjs')[name];
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const { PlacesUtils } = load('resource://gre/modules/PlacesUtils.sys.mjs');
  const { FormHistory } = load('resource://gre/modules/FormHistory.sys.mjs');
  const { ContextualIdentityService } = load('moz-src:///toolkit/components/contextualidentity/ContextualIdentityService.sys.mjs', 'resource://gre/modules/ContextualIdentityService.sys.mjs');
  const { AddonManager } = load('resource://gre/modules/AddonManager.sys.mjs');
  const { Downloads } = load('resource://gre/modules/Downloads.sys.mjs');
  const { DownloadHistory } = load('resource://gre/modules/DownloadHistory.sys.mjs');
  const { SearchService } = load('moz-src:///toolkit/components/search/SearchService.sys.mjs');
  const search = SearchService?.getDefault ? SearchService : Services.search;`;
const go = async (m, body, ...args) => {
  const r = await m.runAsync(`const done = arguments[arguments.length - 1]; const a = [...arguments].slice(0, -1); ${HELP} (async () => { ${body} })().then(done, (e) => done({ failed: e + ' ' + e.stack }));`, args);
  if (r?.failed) throw new Error(r.failed);
  return r;
};

// Months of use, in a minute. What couldn't be set up comes back by name.
const SEED = `
  const web = a[0], skipped = [];
  const step = async (name, f) => { try { await f(); } catch (e) { skipped.push(name + ': ' + e); } };
  const system = { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() };
  await step('bookmarks', async () => {
    const folder = await PlacesUtils.bookmarks.insert({ parentGuid: PlacesUtils.bookmarks.toolbarGuid, type: PlacesUtils.bookmarks.TYPE_FOLDER, title: 'Recipes' });
    for (const [title, url] of [['Bread', 'https://bread.example/'], ['Süß & sauer', 'https://soup.example/a?b=c']]) await PlacesUtils.bookmarks.insert({ parentGuid: folder.guid, title, url });
    PlacesUtils.tagging.tagURI(Services.io.newURI('https://bread.example/'), ['baking']);
  });
  await step('history', () => PlacesUtils.history.insertMany([1, 2, 3].map((n) => ({ url: 'https://visited.example/' + n, title: 'Visited ' + n, visits: [{ date: new Date(Date.now() - n * 9 * 86400e3) }] }))));
  await step('passwords', async () => { for (const [site, user, pass] of [['https://bank.example', 'me', 'p4ss w\\u00f6rd'], ['https://mail.example', 'me@mail.example', 'hunter2']]) { const l = Cc['@mozilla.org/login-manager/loginInfo;1'].createInstance(Ci.nsILoginInfo); l.init(site, site, null, user, pass, '', ''); await Services.logins.addLoginAsync(l); } });
  await step('permission', () => Services.perms.addFromPrincipal(Services.scriptSecurityManager.createContentPrincipalFromOrigin('https://chat.example'), 'desktop-notification', Services.perms.ALLOW_ACTION));
  await step('forms', () => FormHistory.update({ op: 'add', fieldname: 'email', value: 'me@mail.example' }));
  await step('container', () => ContextualIdentityService.create('Work stuff', 'briefcase', 'blue'));
  await step('search', async () => { const e = await search.getEngineByName('DuckDuckGo'); await search.setDefault(e, search.CHANGE_REASON?.USER ?? 1); });
  await step('download', async () => { const list = await Downloads.getList(Downloads.PUBLIC); const ref = Cc['@mozilla.org/referrer-info;1'].createInstance(Ci.nsIReferrerInfo); ref.init(Ci.nsIReferrerInfo.EMPTY, true, Services.io.newURI(web + '/')); const dl = await Downloads.createDownload({ source: { url: web + '/file.txt', referrerInfo: ref }, target: PathUtils.join(PathUtils.profileDir, 'a file I downloaded.txt') }); await list.add(dl); await dl.start(); });
  await step('add-on', async () => { const i = await AddonManager.getInstallForURL('https://addons.mozilla.org/firefox/downloads/latest/ublock-origin/latest.xpi', { telemetryInfo: { source: 'test' } }); await Promise.race([i.install(), wait(40000).then(() => { throw new Error('no answer from the store'); })]); });
  await step('note', async () => { const book = nb('NimbusNotebook', 'NimbusNotebook'); await book.addNote('Buy flour\\nand salt'); await book.addLater({ url: 'https://later.example/', title: 'Read me later', icon: null }); await book.save?.(); });
  await step('app', () => nb('NimbusApps', 'NimbusApps').add('https://app.example/', 'My app'));
  await step('hidden parts', () => nb('NimbusTweaks', 'NimbusTweaks').addHide('noisy.example', '.banner'));
  await step('ads allowed', () => nb('NimbusAdblock', 'NimbusAdblock').setAllowed('friend.example', true));
  await step('wallpaper', async () => { const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC'), (c) => c.charCodeAt(0)); await nb('NimbusWallpapers', 'NimbusWallpapers').set('dusk', png.buffer, 'image/png', { tone: 'dark', accent: '#c9adff' }); });
  // Settings: Nimbus's own and Firefox's.
  const set = { 'nimbus.scene': 'tide', 'nimbus.layout': 'top', 'nimbus.motion': false, 'nimbus.newtab.clock': true, 'nimbus.newtab.clock.style': 'words', 'nimbus.tabs.cleanupHours': 72, 'browser.startup.page': 3, 'browser.tabs.warnOnClose': true, 'privacy.globalprivacycontrol.enabled': false, 'font.minimum-size.x-western': 13, 'general.smoothScroll': false, 'signon.generation.enabled': false };
  for (const [k, v] of Object.entries(set)) { if (typeof v === 'string') Services.prefs.setStringPref(k, v); else if (typeof v === 'number') Services.prefs.setIntPref(k, v); else Services.prefs.setBoolPref(k, v); }
  // Tabs in two workspaces, one of them pinned.
  await step('workspaces', async () => {
    const ws = gNimbus.workspaces; const home = ws.list[0].id; const open = async (n, o = {}) => { const t = gBrowser.addTab(web + '/' + n, { ...system, ...o }); for (let i = 0; i < 100 && (t.hasAttribute('busy') || t.linkedBrowser.currentURI.spec === 'about:blank'); i++) await wait(100); return t; };
    const pinned = await open('pinned'); gBrowser.pinTab(pinned); const first = await open('home-tab'); gBrowser.selectedTab = first;
    ws.create(); await wait(400); const second = ws.list.find((w) => w.id !== home); const study = await open('study-tab'); const more = await open('study-more'); for (const t of [study, more]) ws.moveTab(t, second.id);
    // 'pine' is Forest, a theme that is gone now.
    const all = JSON.parse(Services.prefs.getStringPref('nimbus.workspaces')); const w = (Array.isArray(all) ? all : all.list).find((x) => x.id === second.id); w.name = 'Study'; w.scene = 'pine'; Services.prefs.setStringPref('nimbus.workspaces', JSON.stringify(all)); await wait(400);
  });
  await wait(2500);
  return { skipped, set };`;

// Everything that person has.
const LOOK = `
  const flat = (n) => (n.children || []).flatMap((c) => (c.uri ? [c.title + ' ' + c.uri + (c.tags ? ' #' + c.tags : '')] : [c.title + '/', ...flat(c)]));
  const files = async (dir) => { try { return (await IOUtils.getChildren(dir)).map((p) => PathUtils.filename(p)).sort(); } catch { return []; } };
  const read = async (name) => { try { return await IOUtils.readJSON(PathUtils.join(PathUtils.profileDir, name)); } catch { return null; } };
  const attempt = async (f) => { try { return await f(); } catch (e) { return 'could not look: ' + e; } };
  const pref = (k) => { const P = Services.prefs; const t = P.getPrefType(k); return t === P.PREF_BOOL ? P.getBoolPref(k) : t === P.PREF_INT ? P.getIntPref(k) : t === P.PREF_STRING ? P.getStringPref(k) : null; };
  const tabs = [...Services.wm.getEnumerator('navigator:browser')].flatMap((w) => w.gBrowser.tabs.map((t) => { const s = JSON.parse(w.SessionStore.getTabState(t)); const e = (s.entries || [])[(s.index || 1) - 1]; return { url: e?.url || t.linkedBrowser.currentURI.spec, pinned: t.pinned, workspace: w.gNimbus.workspaces.list.find((x) => x.id === w.gNimbus.workspaces.of(t))?.name }; }));
  return {
    version: (await (await fetch('chrome://browser/content/nimbus/version.mjs')).text()).match(/VERSION = "([^"]+)"/)[1], engine: Services.appinfo.version, profile: PathUtils.profileDir,
    bookmarks: flat(await PlacesUtils.promiseBookmarksTree(PlacesUtils.bookmarks.rootGuid)),
    history: await attempt(async () => { const db = await PlacesUtils.promiseDBConnection(); return (await db.execute("SELECT url, visit_count FROM moz_places WHERE visit_count > 0 ORDER BY url")).map((r) => r.getResultByIndex(0) + ' ' + r.getResultByIndex(1)).filter((x) => x.startsWith('https://visited.example/')); }),
    passwords: await attempt(async () => (await Services.logins.getAllLogins()).map((l) => [l.origin, l.username, l.password].join(' ')).sort()),
    cookies: Services.cookies.cookies.filter((c) => c.host === '127.0.0.1').map((c) => c.name + '=' + c.value),
    permissions: Services.perms.all.filter((p) => /chat\\.example/.test(p.principal.origin)).map((p) => p.principal.origin + ' ' + p.type + ' ' + p.capability),
    forms: await attempt(async () => (await FormHistory.search(['value'], { fieldname: 'email' })).map((x) => x.value)),
    containers: ContextualIdentityService.getPublicIdentities().map((c) => c.name || c.l10nId || c.l10nID).filter((n) => n === 'Work stuff'),
    search: await attempt(async () => (await search.getDefault()).name),
    downloads: await attempt(async () => (await (await DownloadHistory.getList({ type: Downloads.PUBLIC })).getAll()).map((x) => PathUtils.filename(x.target.path))),
    addons: await attempt(async () => (await AddonManager.getAddonsByTypes(['extension'])).filter((x) => !x.isBuiltin && !x.isSystem && !/@(mozilla|search\\.mozilla)\\.org$/.test(x.id)).map((x) => x.id + (x.isActive ? ' on' : ' off')).sort()),
    notebook: await read('nimbus-notebook.json'), apps: await attempt(() => nb('NimbusApps', 'NimbusApps').list.map((x) => x.name + ' ' + x.url)), hidden: await attempt(() => JSON.stringify(nb('NimbusTweaks', 'NimbusTweaks').get('noisy.example'))),
    adsAllowed: pref('nimbus.adblock.allow'), wallpaper: pref('nimbus.wallpaper.dusk'), wallpapers: await files(PathUtils.join(PathUtils.profileDir, 'nimbus-wallpapers')),
    workspaces: gNimbus.workspaces.list.map((w) => ({ name: w.name, scene: w.scene })), tabs, prefs: Object.fromEntries(a[0].map((k) => [k, pref(k)])),
    theme: gNimbus.sceneId(), log: await attempt(async () => (await IOUtils.readUTF8(PathUtils.join(PathUtils.profileDir, 'nimbus-updates.log'))).trim().split('\\n').slice(-12).map((l) => { const x = JSON.parse(l); return x.event + ': ' + x.text; })),
  };`;

(async () => {
  await new Promise((r) => server.listen(Number(process.env.NIMBUS_SITE_PORT) || 0, '127.0.0.1', r));
  let m;
  try {
    windows(WINE ? seen(OLD) : OLD, ['/S']);
    check(`Nimbus ${FROM} installs`, !!(await until(exe, 90_000)), HERE);
    // The installer opens nothing when silent, but may still be finishing.
    await sleep(6000);
    afterInstall();
    const before = buildOf();

    m = await open();
    await go(m, `for (let i = 0; i < 100 && !(window.gNimbus && gNimbus.workspaces); i++) await wait(200); await wait(3000);`);
    const seeded = await go(m, SEED, origin());
    if (seeded.skipped.length) console.log('not set up here: ' + seeded.skipped.join(' | '));
    const had = await go(m, LOOK, Object.keys(seeded.set));
    check(`the old one is ${FROM}, and in use`, had.version === FROM && had.bookmarks.length > 2 && had.passwords.length === 2 && had.tabs.length >= 4, `${had.version} on ${had.engine}, ${had.tabs.length} tabs, ${had.profile}`);

    // ---- the update ----
    if (WINE) {
      await close(m);
      windows(seen(NEW), ['/S', `/D=${DIR}`]);
    } else {
      await go(m, `Services.prefs.setStringPref('nimbus.update.feed', a[0] + '/feed'); Services.prefs.setBoolPref('nimbus.update.allowInsecure', true);`, origin());
      const offered = await go(m, `const u = nb('NimbusUpdates', 'NimbusUpdates'); await u.check(); return u.state.status + ' ' + (u.state.version || '');`);
      check(`${FROM} offers ${TO} by itself`, offered === `available ${TO}`, offered);
      const ready = await go(m, `const u = nb('NimbusUpdates', 'NimbusUpdates'); await u.download(); for (let i = 0; i < 600 && u.state.status === 'downloading'; i++) await wait(100); return u.state.status + ' ' + (u.state.error || '');`);
      check('it downloads the installer and its fingerprint is right', /^ready/.test(ready), ready);
      await m.run(`ChromeUtils.importESModule('chrome://browser/content/nimbus/NimbusUpdates.sys.mjs').NimbusUpdates.install();`).catch(() => {});
    }
    check('the new files are in place', !!(await until(() => { try { return exe() === 'nimbus.exe' && buildOf() !== before; } catch { return false; } }, 240_000)), `build ${before}, now ${buildOf()}`);
    if (!WINE) {
      // 1.0.11 and older ran as firefox.exe, which is gone, so they can't open the new one.
      const itself = await until(running, 60_000);
      check('Nimbus opens again by itself', !!itself || Number(FROM.split('.')[2]) < 12, itself ? 'yes' : 'no');
      await sleep(20_000);
      spawnSync('taskkill', ['/IM', 'nimbus.exe']);
      if (!(await until(() => !running(), 40_000))) spawnSync('taskkill', ['/F', '/IM', 'nimbus.exe']);
    }
    await sleep(6000);
    afterInstall();
    check('no fox came along', !fs.existsSync(path.join(HERE, 'firefox.exe')) && !fs.existsSync(path.join(HERE, 'browser/confused_fox.pdf')) && !fs.existsSync(path.join(HERE, 'desktop-launcher')));

    // ---- what's there now ----
    m = await open();
    await go(m, `for (let i = 0; i < 100 && !(window.gNimbus && gNimbus.workspaces); i++) await wait(200); await wait(6000);`);
    const has = await go(m, LOOK, Object.keys(seeded.set));
    // There has to have been something, and all of it has to be there still.
    const same = (name, what, some = (x) => x && Object.keys(x).length > 0) => {
      const [was, is] = [JSON.stringify(had[what]), JSON.stringify(has[what])];
      check(name, was === is && some(had[what]) && !/could not look/.test(was), was === is ? is : `${was} became ${is}`);
    };
    check(`the new one is ${TO}`, has.version === TO, `${has.version} on ${has.engine}`);
    const moved = Number(FROM.split('.')[2]) < 12;
    check('it opened your profile, not a new one', path.win32.basename(has.profile) === path.win32.basename(had.profile) && /\\Primnox\\Nimbus\\/.test(has.profile) && (moved || has.profile === had.profile), has.profile);
    same('bookmarks, folders and tags', 'bookmarks');
    same('history', 'history');
    same('saved passwords', 'passwords');
    same('sign-ins (cookies)', 'cookies');
    same('site permissions', 'permissions');
    same('what you typed in forms', 'forms');
    same('container tabs', 'containers');
    same('the search engine you picked', 'search');
    same('the list of downloads', 'downloads');
    if (seeded.skipped.some((s) => s.startsWith('add-on'))) console.log('add-ons: not looked at, the store could not be reached');
    else same('add-ons', 'addons');
    same('notes and pages to read later', 'notebook');
    same('pinned apps', 'apps');
    same('what you hid on sites', 'hidden');
    same('sites where ads are allowed', 'adsAllowed');
    same('your wallpaper', 'wallpaper');
    same('and its picture', 'wallpapers');
    same('every setting you changed', 'prefs');
    check('the theme', has.prefs['nimbus.scene'] === 'tide' && has.theme === (had.theme === 'pine' ? 'dusk' : had.theme), `${had.theme} became ${has.theme}`);
    check('both workspaces', has.workspaces.map((w) => w.name).join() === had.workspaces.map((w) => w.name).join() && has.workspaces.length === 2, JSON.stringify(has.workspaces));
    check('a workspace with a theme that is gone has its look-alike', had.workspaces.at(-1).scene === 'pine' && has.workspaces.at(-1).scene === 'dusk', `${had.workspaces.at(-1).scene} became ${has.workspaces.at(-1).scene}`);
    const pages = (s) => s.tabs.filter((t) => t.url.startsWith(origin())).map((t) => `${t.url.slice(origin().length)} in ${t.workspace}${t.pinned ? ', pinned' : ''}`).sort().join('; ');
    check('open tabs, each in its workspace, and the pinned one', pages(has) === pages(had) && pages(had).split('; ').length === 4, `${pages(had)} became ${pages(has)}`);
    if (!WINE) check('the update log says it went well', has.log.some?.((l) => l.startsWith('updated:')) || moved, JSON.stringify(has.log));
    const errors = await go(m, `return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /nimbus/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage + ' @ ' + x.sourceName.split('/').pop() + ':' + x.lineNumber);`);
    check('no errors in the new one', errors.length === 0, errors.slice(0, 3).join(' | '));
  } catch (e) {
    check('no exceptions', false, e.stack);
  } finally {
    console.log(`${results.filter(Boolean).length} of ${results.length} passed, ${FROM} to ${TO}`);
    process.exitCode = results.every(Boolean) ? 0 : 1;
    if (m) await m.quit().catch(() => {});
    server.closeAllConnections();
    server.close();
    setTimeout(() => process.exit(process.exitCode), 6000).unref();
  }
})();
