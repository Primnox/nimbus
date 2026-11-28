// Import from every kind of browser, with stand-in data in a temporary folder
// (and this PC's real browsers for detection only):
// - Arc: Spaces, pinned tabs, nested folders, split views, Today tabs and the
//   Favorites row from StorableSidebar.json, in both of its known layouts,
//   and Arc's Local State found for its password key;
// - the extra Chromium browsers, through a stand-in Yandex Browser;
// - Firefox's family, through a stand-in Zen profile: bookmarks, history and
//   form entries.
// The stand-ins are imported into a throwaway test profile.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch } = require('./marionette');

const results = [];
const check = (name, ok, info = '') => {
  const line = `${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`;
  results.push(line);
  console.error('  ' + line);
};

const root = path.join(os.tmpdir(), 'nimbus-import-fixtures');
const local = path.join(root, 'Local');
const roaming = path.join(root, 'Roaming');
const write = (file, data) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data));
};

const tab = (id, parentID, url, savedTitle, title = null) => [id, { id, parentID, title, data: { tab: { savedURL: url, savedTitle } } }];
const arcSidebar = {
  sidebar: {
    containers: [
      { global: {} },
      {
        spaces: [
          's1', { id: 's1', title: 'Work', newContainerIDs: [{ pinned: {} }, 'c1p', { unpinned: { _0: { shared: {} } } }, 'c1t'] },
          's2', { id: 's2', title: '', containerIDs: ['pinned', 'c2p', 'unpinned', 'c2t'] },
        ],
        items: [
          'c1p', { id: 'c1p', childrenIds: ['t1', 'f1', 'sv1'], data: { itemContainer: { containerType: { spaceItems: { _0: 's1' } } } } },
          ...tab('t1', 'c1p', 'https://github.com/', 'GitHub'),
          'f1', { id: 'f1', parentID: 'c1p', title: 'Docs', childrenIds: ['t2', 'f2'], data: { list: {} } },
          ...tab('t2', 'f1', 'https://developer.mozilla.org/', 'MDN Web Docs', 'MDN'),
          'f2', { id: 'f2', parentID: 'f1', title: 'Deep', childrenIds: ['t3'], data: { list: {} } },
          ...tab('t3', 'f2', 'https://example.com/deep', 'Deep page'),
          'sv1', { id: 'sv1', parentID: 'c1p', childrenIds: ['t4', 't5'], data: { splitView: {} } },
          ...tab('t4', 'sv1', 'https://news.ycombinator.com/', 'Hacker News'),
          ...tab('t5', 'sv1', 'https://lobste.rs/', 'Lobsters'),
          'n1', { id: 'n1', parentID: 'c1p', title: 'A note', data: { easel: {} } },
          ...tab('j1', 'c1p', 'javascript:alert(1)', 'Bookmarklet'),
          'c1t', { id: 'c1t', childrenIds: ['t6'], data: { itemContainer: {} } },
          ...tab('t6', 'c1t', 'https://www.wikipedia.org/', 'Wikipedia'),
          'c2p', { id: 'c2p', childrenIds: ['t7'] },
          ...tab('t7', 'c2p', 'https://music.example/', 'Music'),
          'c2t', { id: 'c2t', childrenIds: [] },
          'fav', { id: 'fav', childrenIds: ['t8', 't9'], data: { itemContainer: { containerType: { topApps: { _0: { default: {} } } } } } },
          ...tab('t8', 'fav', 'https://mail.google.com/', 'Gmail'),
          ...tab('t9', 'fav', 'https://calendar.google.com/', 'Calendar'),
        ],
      },
    ],
  },
};
const arcSync = {
  sidebarSyncState: {
    spaceModels: [{ value: { id: 'h1', title: 'Home', newContainerIDs: [{ pinned: {} }, 'p1'] } }],
    items: [{ value: { id: 'p1', childrenIds: ['x1'] } }, { value: { id: 'x1', parentID: 'p1', data: { tab: { savedURL: 'https://example.net/', savedTitle: 'Example net' } } } }],
  },
};

function makeFixtures() {
  fs.rmSync(root, { recursive: true, force: true });
  const arc = path.join(local, 'Packages', 'TheBrowserCompany.Arc_ttt1ap7aakyb4', 'LocalCache', 'Local', 'Arc');
  write(path.join(arc, 'User Data', 'Local State'), { profile: { info_cache: { Default: { name: 'Personal' } } } });
  write(path.join(arc, 'User Data', 'Default', 'Bookmarks'), { version: 1, roots: { bookmark_bar: { type: 'folder', children: [] }, other: { type: 'folder', children: [] }, synced: { type: 'folder', children: [] } } });
  write(path.join(arc, 'StorableSidebar.json'), arcSidebar);
  const yandex = path.join(local, 'Yandex', 'YandexBrowser', 'User Data');
  write(path.join(yandex, 'Local State'), { profile: { info_cache: { Default: { name: 'Me' } } } });
  write(path.join(yandex, 'Default', 'Bookmarks'), { version: 1, roots: { bookmark_bar: { type: 'folder', children: [{ type: 'url', name: 'Yandex test', url: 'https://ya.ru/' }] }, other: { type: 'folder', children: [] }, synced: { type: 'folder', children: [] } } });
  write(path.join(roaming, 'zen', 'profiles.ini'), '[General]\nStartWithLastProfile=1\n\n[Profile0]\nName=Default (release)\nIsRelative=1\nPath=Profiles/abc.default-release\n');
  fs.mkdirSync(path.join(roaming, 'zen', 'Profiles', 'abc.default-release'), { recursive: true });
}

(async () => {
  makeFixtures();
  const m = await launch({ prefs: { 'nimbus.media.systemSessions': false } });
  const run = (body) => m.runAsync(`const done = arguments[arguments.length - 1]; (async () => { ${body} })().then(done, (e) => done('ERR ' + e + ' ' + (e.stack || '').split('\\n')[0]));`);
  try {
    await m.wait(3000);

    // This PC's real browsers, before anything is stood in.
    const real = await run(`
      const { MigrationUtils } = ChromeUtils.importESModule('moz-src:///browser/components/migration/MigrationUtils.sys.mjs');
      const found = [];
      for (const key of MigrationUtils.availableMigratorKeys) { if (await MigrationUtils.getMigrator(key)) found.push(key); }
      return [MigrationUtils.availableMigratorKeys.length, found];`);
    check('the list knows many more browsers', real[0] >= 40, `${real[0]} importers`);
    check("this PC's browsers are still found", ['brave', 'chrome', 'chromium-edge', 'opera-gx'].every((k) => real[1].includes(k)), real[1].join(', '));

    // Arc's sidebar in both layouts, read directly.
    const shapes = await run(`
      const { arcSidebarBookmarks } = ChromeUtils.importESModule('moz-src:///browser/components/migration/ChromeProfileMigrator.sys.mjs');
      const show = (list) => list.map((b) => b.url ? b.title : b.type === 3 ? '---' : b.title + '[' + show(b.children) + ']').join(', ');
      return [show(arcSidebarBookmarks(${JSON.stringify(arcSidebar)})), show(arcSidebarBookmarks(${JSON.stringify(arcSync)})), arcSidebarBookmarks({ hello: 1 })];`);
    check('Arc: Favorites, then each Space with its pinned tabs, folders, split views and Today', shapes[0] === 'Gmail, Calendar, Work[GitHub, Docs[MDN, Deep[Deep page]], Hacker News, Lobsters, Today[Wikipedia]], Space 1[Music]', shapes[0]);
    check("Arc: the newer synced layout too", shapes[1] === 'Home[Example net]', shapes[1]);
    check('Arc: a file that is not Arc gives nothing', shapes[2] === null, String(shapes[2]));

    // Stand-in installs from here on.
    await m.run(`const set = (key, p) => { const f = Cc['@mozilla.org/file/local;1'].createInstance(Ci.nsIFile); f.initWithPath(p); const d = Services.dirsvc.QueryInterface(Ci.nsIProperties); try { d.undefine(key); } catch {} d.set(key, f); };
      set('LocalAppData', ${JSON.stringify(local)}); set('AppData', ${JSON.stringify(roaming)});`);
    // A small Zen profile, written with the same database code Firefox uses.
    await run(`
      const { Sqlite } = ChromeUtils.importESModule('resource://gre/modules/Sqlite.sys.mjs');
      const dir = ${JSON.stringify(path.join(roaming, 'zen', 'Profiles', 'abc.default-release'))};
      let db = await Sqlite.openConnection({ path: PathUtils.join(dir, 'places.sqlite') });
      await db.execute('CREATE TABLE moz_places (id INTEGER PRIMARY KEY, url TEXT, title TEXT)');
      await db.execute('CREATE TABLE moz_bookmarks (id INTEGER PRIMARY KEY, type INTEGER, fk INTEGER, parent INTEGER, position INTEGER, title TEXT, guid TEXT)');
      await db.execute('CREATE TABLE moz_historyvisits (id INTEGER PRIMARY KEY, place_id INTEGER, visit_date INTEGER, visit_type INTEGER)');
      await db.execute("INSERT INTO moz_places VALUES (1, 'https://zen-browser.app/', 'Zen'), (2, 'https://example.org/', 'Example org'), (3, 'place:sort=8', 'Recent')");
      await db.execute("INSERT INTO moz_bookmarks VALUES (1, 2, NULL, 0, 0, '', 'root________'), (2, 2, NULL, 1, 0, 'toolbar', 'toolbar_____'), (3, 2, NULL, 1, 1, 'menu', 'menu________'), (4, 2, NULL, 1, 2, 'unfiled', 'unfiled_____'), (5, 2, NULL, 1, 3, 'tags', 'tags________'), (10, 1, 1, 2, 0, 'Zen site', 'aaaaaaaaaaaa'), (11, 2, NULL, 2, 1, 'Folder Z', 'bbbbbbbbbbbb'), (12, 1, 2, 11, 0, 'Example org', 'cccccccccccc'), (13, 3, NULL, 11, 1, NULL, 'dddddddddddd'), (14, 1, 3, 3, 0, 'Recent', 'eeeeeeeeeeee'), (15, 2, NULL, 5, 0, 'mytag', 'ffffffffffff'), (16, 1, 2, 15, 0, NULL, 'gggggggggggg')");
      const now = Date.now() * 1000;
      await db.execute('INSERT INTO moz_historyvisits VALUES (1, 2, ' + (now - 86400e6) + ', 1), (2, 1, ' + (now - 3600e6) + ', 2)');
      await db.close();
      db = await Sqlite.openConnection({ path: PathUtils.join(dir, 'formhistory.sqlite') });
      await db.execute('CREATE TABLE moz_formhistory (id INTEGER PRIMARY KEY, fieldname TEXT, value TEXT, timesUsed INTEGER, firstUsed INTEGER, lastUsed INTEGER)');
      await db.execute("INSERT INTO moz_formhistory VALUES (1, 'email', 'zen-test@example.com', 3, " + now + ', ' + now + ')');
      await db.close();`);

    // Each stand-in imported for real into this test profile.
    const imported = await run(`
      const cpm = ChromeUtils.importESModule('moz-src:///browser/components/migration/ChromeProfileMigrator.sys.mjs');
      const { ChromeMigrationUtils } = ChromeUtils.importESModule('moz-src:///browser/components/migration/ChromeMigrationUtils.sys.mjs');
      const { ZenMigrator } = ChromeUtils.importESModule('chrome://browser/content/nimbus/NimbusFirefoxMigrators.sys.mjs');
      const { MigrationUtils } = ChromeUtils.importESModule('moz-src:///browser/components/migration/MigrationUtils.sys.mjs');
      const { PlacesUtils } = ChromeUtils.importESModule('resource://gre/modules/PlacesUtils.sys.mjs');
      const { FormHistory } = ChromeUtils.importESModule('resource://gre/modules/FormHistory.sys.mjs');
      const T = MigrationUtils.resourceTypes;
      const name = (t) => Object.keys(T).find((k) => T[k] === t);
      const migrateAll = async (mg, profile) => {
        const res = await mg.getResources(profile);
        for (const r of res) await new Promise((ok) => r.migrate(ok));
        return res.map((r) => name(r.type));
      };
      const out = {};
      const arc = new cpm.ArcProfileMigrator();
      out.arcData = await ChromeMigrationUtils.getDataPath('Arc');
      out.arcState = !!(await ChromeMigrationUtils.getLocalState('Arc')).profile;
      out.arcProfiles = (await arc.getSourceProfiles()).map((p) => p.name);
      out.arcTypes = await migrateAll(arc, (await arc.getSourceProfiles())[0]);
      const yandex = new cpm.YandexProfileMigrator();
      out.yandexProfiles = (await yandex.getSourceProfiles()).map((p) => p.name);
      out.yandexTypes = await migrateAll(yandex, (await yandex.getSourceProfiles())[0]);
      const zen = new ZenMigrator();
      const zenProfiles = await zen.getSourceProfiles();
      out.zenProfiles = zenProfiles.map((p) => p.name);
      out.zenTypes = zenProfiles.length ? await migrateAll(zen, zenProfiles[0]) : [];
      const tree = await PlacesUtils.promiseBookmarksTree(PlacesUtils.bookmarks.toolbarGuid);
      const show = (list) => (list || []).map((b) => b.uri ? b.title : b.type === PlacesUtils.TYPE_X_MOZ_PLACE_SEPARATOR ? '---' : b.title + '[' + show(b.children) + ']').join(', ');
      out.toolbar = show(tree.children);
      const menu = await PlacesUtils.promiseBookmarksTree(PlacesUtils.bookmarks.menuGuid);
      out.menu = show(menu.children);
      out.visited = await PlacesUtils.history.hasVisits('https://example.org/');
      out.form = (await FormHistory.search(['value'], { fieldname: 'email' })).map((x) => x.value);
      return out;`);
    console.error('  ' + JSON.stringify(imported));
    check('Arc is found inside its app package folder', /TheBrowserCompany\.Arc_ttt1ap7aakyb4[\\/]LocalCache[\\/]Local[\\/]Arc[\\/]User Data$/.test(imported.arcData || ''), imported.arcData);
    check("Arc's Local State is found, which its passwords need", imported.arcState === true);
    check('Arc offers its sidebar as bookmarks', (imported.arcTypes || []).includes('BOOKMARKS'), (imported.arcTypes || []).join(','));
    check('Arc lands on the toolbar: Favorites, then Spaces', (imported.toolbar || '').includes('Gmail, Calendar, Work[GitHub, Docs[MDN, Deep[Deep page]], Hacker News, Lobsters, Today[Wikipedia]], Space 1[Music]'), imported.toolbar);
    check('a stand-in Yandex Browser is found and imported', imported.yandexProfiles[0] === 'Me' && (imported.toolbar || '').includes('Yandex test'), JSON.stringify(imported.yandexProfiles));
    check('a stand-in Zen profile is found', imported.zenProfiles[0] === 'Default (release)', JSON.stringify(imported.zenProfiles));
    check('Zen offers bookmarks, history and form entries', ['BOOKMARKS', 'HISTORY', 'FORMDATA'].every((t) => imported.zenTypes.includes(t)), imported.zenTypes.join(','));
    check("Zen's bookmarks keep their folders and separators", (imported.toolbar || '').includes('Zen site, Folder Z[Example org, ---]'), imported.toolbar);
    check("Zen's saved searches and tags stay behind", !/Recent|mytag/.test((imported.menu || '') + (imported.toolbar || '')), imported.menu);
    check("Zen's history and form entries come across", imported.visited === true && imported.form.includes('zen-test@example.com'), JSON.stringify([imported.visited, imported.form]));

    const errs = await m.run(`return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /migrat|Nimbus/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage + ' @ ' + x.sourceName.split('/').pop() + ':' + x.lineNumber);`);
    check('no errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  } catch (e) {
    check('no exceptions', false, e.stack);
  } finally {
    console.log(results.join('\n'));
    await m.quit();
    setTimeout(() => fs.rmSync(root, { recursive: true, force: true }), 3000);
  }
})();
