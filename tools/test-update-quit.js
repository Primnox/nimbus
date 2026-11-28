// "Restart and update" closes Nimbus and an installer script runs once it's
// gone. The quit can be called off (a page asking you to stay), and a script
// already waiting would then install whenever Nimbus finally closed, hours
// later. So the script starts only when Firefox grants the quit, and not at
// all when something refuses it; and its wait for Nimbus to close has a limit.
//
// Nothing is installed and nothing is reopened: the script is the real one,
// but run with Start-Process and Unblock-File replaced by functions that only
// write down what they were asked to start. NIMBUS_EXE should be a copy of
// Nimbus, as for the other update tests; the browsers are the ones started
// here and are closed through Marionette.
//
//   A  a refused quit starts nothing, sets nothing pending and puts back the
//      session setting; a quit that comes later (the test's own) starts
//      nothing either
//   B  a granted quit starts the script while the windows are still open and
//      marks the update pending; the script waits for Nimbus to exit, then
//      "installs" and "reopens"
//   C  the script gives up on a Nimbus that stays open, without installing
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { launch } = require('./marionette');

const results = [];
const check = (name, ok, info = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const exe = process.env.NIMBUS_EXE;
if (!exe || /\\program files/i.test(path.resolve(exe))) {
  console.log('SKIP set NIMBUS_EXE to a copy of Nimbus in a folder you can write to, not the installed one');
  process.exit(0);
}
const VERSION = /VERSION = "([0-9.]+)"/.exec(fs.readFileSync(path.join(__dirname, '../firefox/browser/nimbus/content/version.mjs'), 'utf8'))[1];
const NEXT = VERSION.split('.').map((n, i, a) => (i === a.length - 1 ? Number(n) + 1 : n)).join('.');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'nimbus-quit-'));
const installer = path.join(work, 'Primnox-Nimbus-Setup-not-real.exe');
fs.writeFileSync(installer, 'not an installer');
const prefs = { 'nimbus.media.systemSessions': false, 'nimbus.update.auto': false };
const IMPORT = `const { NimbusUpdates } = ChromeUtils.importESModule('chrome://browser/content/nimbus/NimbusUpdates.sys.mjs');`;

// What replaces the commands that would install and reopen: it writes them down.
const shadow = (out) => `function Start-Process { [CmdletBinding()] param($FilePath, $ArgumentList, $Verb, [switch]$Wait, [switch]$PassThru) Add-Content -LiteralPath '${out}' ((Get-Date).ToUniversalTime().ToString('o') + ' START ' + $FilePath + ' ' + ($ArgumentList -join ' ') + ' verb=' + $Verb); if ($PassThru) { [pscustomobject]@{ ExitCode = 0 } } }; function Unblock-File { }; `;
// Appends text to a file straight away, so it lands even if the browser is going down.
const WRITE = `const write = (p, text) => { const f = Cc['@mozilla.org/file/local;1'].createInstance(Ci.nsIFile); f.initWithPath(p); const o = Cc['@mozilla.org/network/file-output-stream;1'].createInstance(Ci.nsIFileOutputStream); o.init(f, 0x02 | 0x08 | 0x10, 0o644, 0); o.write(text, text.length); o.close(); };`;
// A ready update, as if it had been downloaded and checked, on a copy that counts as installed.
const READY = `NimbusUpdates._installable = true; NimbusUpdates.set({ status: 'ready', file: ${JSON.stringify(installer)}, version: ${JSON.stringify(NEXT)} });`;
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const lines = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean) : []);
const events = (profile) => lines(path.join(profile, 'nimbus-updates.log')).map((l) => {
  try {
    return JSON.parse(l);
  } catch {
    return {};
  }
});
// A setting as Nimbus saved it when it closed, or null when it saved none.
const userPref = (profile, name) => {
  const file = path.join(profile, 'prefs.js');
  if (!fs.existsSync(file)) {
    return 'no prefs.js';
  }
  const found = new RegExp(`user_pref\\("${name.replace(/\./g, '\\.')}", (.*)\\);`).exec(fs.readFileSync(file, 'utf8'));
  return found ? found[1] : null;
};

(async () => {
  // ---- A: a refused quit, then a quit that isn't ours
  const markerA = path.join(work, 'started-A.txt');
  const profileA = path.join(work, 'profile-A');
  let m = await launch({ profile: profileA, prefs, port: 2961 });
  let pid;
  try {
    await m.wait(4000);
    pid = await m.run(`return Services.appinfo.processID;`);
    const setup = await m.run(`${IMPORT} ${WRITE} ${READY}
      NimbusUpdates.startScript = () => write(${JSON.stringify(markerA)}, 'started\\n');
      window.CanCloseWindow = () => false;
      return [typeof window.CanCloseWindow, [...Services.obs.enumerateObservers('quit-application-granted')].length];`);
    const refused = await m.runAsync(`const done = arguments[arguments.length - 1]; ${IMPORT}
      (async () => {
        const result = await NimbusUpdates.install();
        const e = NimbusUpdates.entries.at(-1);
        return [result, NimbusUpdates.state.status, NimbusUpdates.state.notice, NimbusUpdates.installing,
          Services.prefs.prefHasUserValue('nimbus.update.pending'), Services.prefs.prefHasUserValue('browser.sessionstore.resume_session_once'),
          [...Services.obs.enumerateObservers('quit-application-granted')].length, e.event, e.level, e.text];
      })().then(done, (e) => done('ERR ' + e));`);
    check('a refused quit makes install() return false', refused[0] === false, JSON.stringify(refused));
    check('and the script is not started', !fs.existsSync(markerA));
    check('and nothing is marked pending', refused[4] === false, String(refused[4]));
    check('and the session setting is put back as it was', refused[5] === false, String(refused[5]));
    check('and it no longer listens for a quit', refused[6] === setup[1], `${refused[6]} listening, ${setup[1]} before`);
    check('and the state says so, and still offers the update', refused[1] === 'ready' && /didn't close/.test(refused[2] || '') && refused[3] === false, JSON.stringify(refused.slice(1, 4)));
    check('and the log says so, as a problem', refused[7] === 'install-cancelled' && refused[8] === 'problem' && /did not start|was not started/.test(refused[9]), refused.slice(7).join(' | '));

    // Clicking it again once the page lets go works the same way.
    await m.run(`window.CanCloseWindow = () => true; return 1;`);

    // ---- C (in the browser that is still open): the script gives up on a Nimbus that stays open
    const text = await m.run(`${IMPORT} return [NimbusUpdates.installScript(${JSON.stringify(installer)}), NimbusUpdates.installScript(${JSON.stringify(installer)}, 3), NimbusUpdates.logPath()];`);
    const [normal, short] = text;
    check('the script waits for Nimbus for two minutes, not for ever', normal.includes('WaitForExit(120000)') && !normal.includes('Wait-Process'), (normal.match(/\$main[^;]*;[^;]*/g) || []).join(' ; ').slice(0, 160));
    const out = path.join(work, 'shadow-C.txt');
    const encoded = Buffer.from(shadow(out) + short, 'utf16le').toString('base64');
    const started = Date.now();
    const printed = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { encoding: 'utf8', timeout: 60000, stdio: ['ignore', 'pipe', 'ignore'] });
    const took = (Date.now() - started) / 1000;
    const logged = events(profileA).filter((e) => e.by === 'script');
    check('a Nimbus that stays open is waited for only as long as the limit', took >= 2.5 && took < 25, `${took.toFixed(1)} s for a 3 s limit`);
    check('then the script logs the timeout as a problem', logged.some((e) => e.event === 'timeout' && e.level === 'problem' && /still open 3 seconds/.test(e.text)), JSON.stringify(logged.map((e) => e.event)));
    check('and installs nothing and reopens nothing', !fs.existsSync(out) && !logged.some((e) => ['installing', 'installed', 'reopening'].includes(e.event)) && printed.trim() === '', `${fs.existsSync(out) ? lines(out).join(' / ') : 'nothing started'}${printed.trim() ? ' printed: ' + printed.trim() : ''}`);
  } catch (e) {
    check('no exceptions (A, C)', false, e.stack);
  } finally {
    // The test's own quit is granted too, and must not start the script.
    await m.quit();
    for (let i = 0; i < 60 && alive(pid); i++) {
      await wait(500);
    }
  }
  check('a quit that comes later, from somewhere else, starts nothing', !alive(pid) && !fs.existsSync(markerA), alive(pid) ? 'still running' : fs.existsSync(markerA) ? 'started!' : 'closed, nothing started');
  check('and nothing is marked pending in the saved settings', userPref(profileA, 'nimbus.update.pending') === null, String(userPref(profileA, 'nimbus.update.pending')));

  // ---- B: a granted quit
  await wait(3000);
  const markerB = path.join(work, 'started-B.json');
  const shadowB = path.join(work, 'shadow-B.txt');
  const profileB = path.join(work, 'profile-B');
  m = await launch({ profile: profileB, prefs, port: 2963 });
  let pidB;
  let exitedAt = null;
  try {
    await m.wait(4000);
    pidB = await m.run(`return Services.appinfo.processID;`);
    const text = await m.run(`${IMPORT} return NimbusUpdates.installScript(${JSON.stringify(installer)});`);
    await m.run(`${IMPORT} ${WRITE} ${READY}
      const real = NimbusUpdates.startScript.bind(NimbusUpdates);
      NimbusUpdates.startScript = (script) => {
        write(${JSON.stringify(markerB)}, JSON.stringify({
          attemptingQuit: Services.startup.attemptingQuit,
          windows: [...Services.wm.getEnumerator('navigator:browser')].length,
          pending: Services.prefs.getStringPref('nimbus.update.pending', ''),
          resume: Services.prefs.getBoolPref('browser.sessionstore.resume_session_once'),
        }) + '\\n');
        real(${JSON.stringify(shadow(shadowB))} + script);
      };
      window.setTimeout(() => NimbusUpdates.install(), 0);
      return 1;`);
    // Nimbus closes by itself now. The script is waiting for it.
    for (let i = 0; i < 180 && alive(pidB); i++) {
      await wait(500);
    }
    exitedAt = Date.now();
    check('a granted quit closes Nimbus', !alive(pidB), alive(pidB) ? 'still running after 90 s' : 'closed');
    for (let i = 0; i < 180 && !lines(shadowB).some((l) => /-purgecaches/.test(l)); i++) {
      await wait(500);
    }
    const mark = lines(markerB).map((l) => JSON.parse(l));
    check('the script is started once, at the moment the quit is granted, with the windows still open', mark.length === 1 && mark[0].attemptingQuit === true && mark[0].windows >= 1, JSON.stringify(mark));
    check('and the update is marked pending and the session kept, by then', mark.length === 1 && mark[0].pending === NEXT && mark[0].resume === true, JSON.stringify(mark));
    check('and both are saved for the next start', userPref(profileB, 'nimbus.update.pending') === JSON.stringify(NEXT) && userPref(profileB, 'browser.sessionstore.resume_session_once') === 'true', `${userPref(profileB, 'nimbus.update.pending')} ${userPref(profileB, 'browser.sessionstore.resume_session_once')}`);
    const shadowed = lines(shadowB);
    const when = (l) => Date.parse(l.split(' ')[0]);
    check('the installer is started only after Nimbus has exited', shadowed.length >= 1 && /START .*not-real\.exe \/S \/D=.* verb=RunAs/.test(shadowed[0]) && when(shadowed[0]) >= exitedAt - 1500, `${shadowed[0] && (when(shadowed[0]) - exitedAt)} ms after the exit was noticed`);
    check('and then Nimbus is reopened on the same profile with fresh code', shadowed.length === 2 && /START .*firefox\.exe -profile "?.*profile-B"? -purgecaches/.test(shadowed[1]), shadowed[1]);
    const steps = events(profileB).filter((e) => e.by === 'script').map((e) => e.event);
    check('and every step is in the update log, in order', ['waiting', 'installing', 'installed', 'reopening'].every((k, i) => steps[i] === k) && !steps.includes('timeout'), steps.join(', '));
  } catch (e) {
    check('no exceptions (B)', false, e.stack);
  } finally {
    if (pidB && alive(pidB)) {
      await m.quit();
    }
    fs.rmSync(work, { recursive: true, force: true });
    console.log(results.join('\n'));
  }
})();
