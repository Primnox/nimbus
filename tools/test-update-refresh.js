// After an update, Nimbus runs the new version. Every release sits on the same
// Firefox build, and Firefox keeps its compiled copy of the browser's code
// until its own version changes, so without help the old code kept running
// and the version never changed. This gives a copy newer files on a profile
// that already ran the old ones, and checks that Nimbus restarts itself once
// onto them and logs it.
//
// Then the case of an older Nimbus's updater, which reopens without fresh
// code: the installer has already marked the profile (through Firefox's
// install background task), so it starts on the new version straight away.
//
// It rewrites the copy's omni.ja, so NIMBUS_EXE must point at a copy in a
// folder you can write to (an unpacked installer, say), never the installed
// Nimbus. The version is put back afterwards.
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { launch, Marionette } = require('./marionette');

const exe = process.env.NIMBUS_EXE;
if (!exe || /\\program files/i.test(path.resolve(exe))) {
  console.log('SKIP set NIMBUS_EXE to a copy of Nimbus in a folder you can write to, not the installed one');
  process.exit(0);
}
const omni = path.join(path.dirname(exe), 'browser', 'omni.ja');
const omniVersion = (...v) => execFileSync('python', ['-I', path.join(__dirname, 'omni-version.py'), omni, ...v]).toString().trim();

const PORT = 2829;
const profile = path.join(os.tmpdir(), 'nimbus-refresh-profile');
const prefs = { 'nimbus.media.systemSessions': false, 'nimbus.update.auto': false };
const results = [];
const check = (name, ok, info = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// A Marionette reply never comes when the browser restarts mid-request, and
// with nothing else pending Node would just exit, so every wait has a limit.
const within = (ms, promise) => Promise.race([promise, wait(ms).then(() => Promise.reject(new Error(`no answer in ${ms} ms`)))]);
const IMPORT = `const { NimbusUpdates, VERSION } = ChromeUtils.importESModule('chrome://browser/content/nimbus/NimbusUpdates.sys.mjs');`;
const call = (m, body) => m.runAsync(`const done = arguments[arguments.length - 1]; (async () => { ${IMPORT} ${body} })().then(done, (e) => done('ERR ' + e));`);

// A session from reconnect() has no quit() of its own.
async function quit(m) {
  if (m.quit) {
    return m.quit();
  }
  try {
    await m.send('Marionette:Quit', { flags: ['eForceQuit'] });
  } catch {
    // Already gone.
  }
  m.sock.destroy();
}

// Firefox restarts itself with the same arguments, so Marionette comes back
// on the same port.
async function reconnect() {
  for (let i = 0; i < 120; i++) {
    const sock = await new Promise((resolve) => {
      const s = net.connect(PORT, '127.0.0.1', () => resolve(s));
      s.on('error', () => resolve(null));
    });
    if (sock) {
      const m = new Marionette(sock);
      await m.ready;
      await m.send('WebDriver:NewSession', { capabilities: {} });
      return m;
    }
    await wait(500);
  }
  throw new Error('Nimbus did not come back after restarting');
}

(async () => {
  const original = omniVersion();
  const next = original.split('.').map((n, i, a) => (i === a.length - 1 ? Number(n) + 1 : n)).join('.');
  let m = await launch({ profile, prefs, port: PORT });
  try {
    await m.wait(4000);
    check('the copy runs its own version first', (await call(m, `return VERSION;`)) === original, original);
  } finally {
    await m.quit();
  }
  await wait(5000);

  omniVersion(next);
  m = null;
  try {
    // The restart can land before Marionette first answers, so don't hold
    // a session: ask the copy what it runs until the restarted one answers.
    try {
      (await within(30000, launch({ profile, prefs, port: PORT, fresh: false }))).sock.destroy();
    } catch {
      // It restarted while Marionette was starting.
    }
    const ask = `return [VERSION, NimbusUpdates.state.files, NimbusUpdates.entries.map((e) => e.event), Services.prefs.prefHasUserValue('nimbus.update.refreshedFor')];`;
    let after = null;
    for (let i = 0; i < 20 && !(after && after[0] === next && after[2].includes('updated')); i++) {
      await wait(2000);
      try {
        if (m) {
          m.sock.destroy();
        }
        m = await within(10000, reconnect());
        after = await within(10000, call(m, ask));
      } catch {
        // Between the two processes.
      }
    }
    after = after || [null, null, [], null];
    check('it restarts itself when its files are newer than its code', after[2].includes('refresh'), after[2].join(', '));
    check(`and then runs ${next}`, after[0] === next && after[1] === next, JSON.stringify(after.slice(0, 2)));
    check('the log says why it restarted, and that it worked', after[2].includes('refresh') && after[2].indexOf('updated') > after[2].indexOf('refresh'), after[2].join(', '));
    check('and it only restarts once', after[3] === false, String(after[3]));
    await within(10000, m.run(`gNimbus.openSettings('updates');`));
    await wait(2500);
    const shown = await within(10000, m.run(`const doc = gBrowser.selectedBrowser.contentDocument; return [...doc.querySelectorAll('.update-facts dd')].slice(0, 2).map((x) => x.textContent).concat(doc.querySelector('.update-log li span').textContent);`));
    check('Settings shows the running and installed version, and the restart', shown[0] === `Nimbus ${next}` && shown[1] === `Nimbus ${next}` && /Now running/.test(shown[2]), JSON.stringify(shown));
  } catch (e) {
    check('no exceptions', false, e.stack);
  } finally {
    if (m) {
      await Promise.race([quit(m), wait(5000)]);
    }
    await wait(5000);
    omniVersion(original);
  }

  // An older updater installed the next version and reopened this profile
  // without -purgecaches; the installer marked it first.
  const older = path.join(os.tmpdir(), 'nimbus-refresh-older');
  const root = path.join(os.tmpdir(), 'nimbus-refresh-root');
  try {
    m = await launch({ profile: older, prefs, port: PORT });
    await m.wait(4000);
    await m.quit();
    await wait(5000);
    omniVersion(next);
    // What the installer's background task does, pointed at this profile.
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(path.join(root, 'profiles.ini'), `[Profile0]\r\nName=test\r\nIsRelative=0\r\nPath=${older}\r\n`);
    m = await launch({ profile: path.join(os.tmpdir(), 'nimbus-refresh-installer'), prefs, port: PORT });
    await m.wait(3000);
    const appDir = path.join(path.dirname(exe), 'browser');
    const marked = await within(10000, call(m, `return await NimbusUpdates.refreshProfiles({ root: ${JSON.stringify(root)}, appDir: ${JSON.stringify(appDir)} });`));
    await m.quit();
    await wait(5000);
    check('the installer marks the profile that last ran this copy', Array.isArray(marked) && marked.length === 1 && /InvalidateCaches=1/.test(fs.readFileSync(path.join(older, 'compatibility.ini'), 'utf8')), JSON.stringify(marked));

    m = await within(30000, launch({ profile: older, prefs: { ...prefs, 'nimbus.update.pending': next }, port: PORT, fresh: false }));
    let restarted = false;
    m.sock.on('close', () => (restarted = true));
    await wait(8000);
    const after = await within(10000, call(m, `return [VERSION, NimbusUpdates.state.files, NimbusUpdates.entries.map((e) => e.event)];`));
    check(`it opens on ${next} without the old updater's help`, after[0] === next && after[1] === next && !restarted && !after[2].includes('refresh'), JSON.stringify(after.slice(0, 2)) + (restarted ? ' (restarted)' : ''));
    check("the log has the installer's line, then the version it now runs", after[2].indexOf('refresh-set') !== -1 && after[2].indexOf('updated') > after[2].indexOf('refresh-set'), after[2].join(', '));
  } catch (e) {
    check('no exceptions (older updater)', false, e.stack);
  } finally {
    if (m) {
      await Promise.race([quit(m), wait(5000)]);
    }
    await wait(5000);
    omniVersion(original);
    console.log(results.join('\n'));
  }
})();
