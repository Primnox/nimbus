// After a crash, Nimbus reports to nobody. Crashes the browser on purpose,
// starts it again and looks at what the crash reporter left behind: with
// reporting on, it makes up an ID to report under and keeps it on the disk;
// with reporting off, there's none. The crash reporter is a program of its own
// that can't see Nimbus's defaults, so the browser's own settings don't answer
// this.
//   node tools/test-crash.js
// Runs the browser from NIMBUS_EXE (see tools/marionette.js) on a fresh
// profile. NIMBUS_PORT changes Marionette's port. The crash reporter's window
// opens and can be closed. Fails on 1.0.12, which has reporting on.
const { launch } = require('./marionette');

const PORT = Number(process.env.NIMBUS_PORT) || 2850;
// The ID Glean, Mozilla's reporting library, uses when it's off.
const NOBODY = 'c0ffeec0-ffee-c0ff-eec0-ffeec0ffeec0';
const LEFT = `const done = arguments[arguments.length - 1];
  const dir = PathUtils.join(Services.dirsvc.get('UAppData', Ci.nsIFile).path, 'Crash Reports');
  (async () => { const id = PathUtils.join(dir, 'glean', 'client_id.txt'); const waiting = PathUtils.join(dir, 'glean', 'pending_pings'); const last = PathUtils.join(dir, 'LastCrash');
    return { id: (await IOUtils.exists(id)) ? (await IOUtils.readUTF8(id)).trim() : '', waiting: (await IOUtils.exists(waiting)) ? (await IOUtils.getChildren(waiting)).length : 0,
      ran: (await IOUtils.exists(last)) ? (await IOUtils.stat(last)).lastModified : 0 }; })().then(done, (e) => done({ error: String(e) }));`;

(async () => {
  const prefs = { 'nimbus.media.systemSessions': false };
  const m = await launch({ port: PORT, prefs });
  await m.wait(4000);
  const start = Date.now();
  let gone = false;
  m.run(`Cc['@mozilla.org/xpcom/debug;1'].getService(Ci.nsIDebug2).abort('test-crash.js', 1);`).catch(() => (gone = true));
  await m.wait(12000);
  const again = await launch({ port: PORT + 1, prefs, fresh: false });
  await again.wait(1000);
  const left = await again.runAsync(LEFT);
  await again.quit();
  const ran = left.ran > start - 2000;
  const quiet = !left.error && !left.waiting && (!left.id || left.id === NOBODY);
  console.log(`${gone && ran ? 'PASS' : 'FAIL'} the browser crashed and the crash reporter ran  (${JSON.stringify(left)})`);
  console.log(`${quiet ? 'PASS' : 'FAIL'} it has no ID to report under, and nothing waiting to be sent`);
  setTimeout(() => process.exit(gone && ran && quiet ? 0 : 1), 1500);
})().catch((e) => {
  console.log('ERROR', e.message);
  process.exit(1);
});
