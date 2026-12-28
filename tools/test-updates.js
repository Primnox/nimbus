// Nimbus updates against a stand-in release server on this machine: a newer
// release is found, shown, downloaded and checked; same version, a bad
// fingerprint, a release that leaves out its size or SHA-256 (nothing is even
// fetched) and a missing feed are handled. A copy run from a build folder
// sends you to the installer instead. The script that installs waits for
// every Nimbus process, clears Windows' internet mark, installs into the same
// folder and reopens this profile with fresh code, every step is logged where
// Settings > Updates shows it, and an update that did or didn't install says
// so. Nothing is installed.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { launch } = require('./marionette');

const results = [];
const check = (name, ok, info = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`);
const SHOTS = process.env.NIMBUS_SHOTS || os.tmpdir();

// This source's version, and the one after it.
const VERSION = /VERSION = "([0-9.]+)"/.exec(fs.readFileSync(path.join(__dirname, '../firefox/browser/nimbus/content/version.mjs'), 'utf8'))[1];
const NEXT = VERSION.split('.').map((n, i, a) => (i === a.length - 1 ? Number(n) + 1 : n)).join('.');

const PORT = 8765;
const BASE = `http://127.0.0.1:${PORT}`;
const installer = crypto.randomBytes(300 * 1024);
const digest = 'sha256:' + crypto.createHash('sha256').update(installer).digest('hex');
const release = (tag, asset = {}) => ({
  tag_name: tag,
  html_url: `${BASE}/release`,
  body: 'Notes',
  assets: [{ name: `Primnox-Nimbus-Setup-${NEXT}.exe`, browser_download_url: `${BASE}/setup.exe`, size: installer.length, digest, ...asset }],
});
const FEEDS = {
  '/newer.json': release(`v${NEXT}`),
  '/same.json': release(`v${VERSION}`),
  '/bad.json': release(`v${NEXT}`, { digest: 'sha256:' + '0'.repeat(64) }),
  // JSON leaves out a key whose value is undefined, as a feed that never had it would.
  '/nodigest.json': release(`v${NEXT}`, { digest: undefined }),
  '/nosize.json': release(`v${NEXT}`, { size: undefined }),
  '/sha512.json': release(`v${NEXT}`, { digest: 'sha512:' + '0'.repeat(128) }),
  '/shortdigest.json': release(`v${NEXT}`, { digest: 'sha256:abcd' }),
};
let downloads = 0;

const server = http.createServer((req, res) => {
  if (FEEDS[req.url]) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(FEEDS[req.url]));
  } else if (req.url === '/busy.json') {
    // What GitHub's API says when an address has asked too often.
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end('{"message":"API rate limit exceeded"}');
  } else if (req.url === '/setup.exe') {
    downloads++;
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': installer.length });
    res.end(installer);
  } else {
    res.writeHead(404);
    res.end();
  }
});

const rowWith = (pattern) => `const doc = gBrowser.selectedBrowser.contentDocument; const r = [...doc.querySelectorAll('.row')].find((x) => x.textContent.includes(${JSON.stringify(pattern)})); return r ? [r.querySelector('.row-label').textContent, r.querySelector('.row-hint').textContent, r.querySelector('button') && r.querySelector('button').textContent] : null;`;

(async () => {
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  const prefs = { 'nimbus.media.systemSessions': false, 'nimbus.update.auto': false, 'nimbus.update.allowInsecure': true, 'nimbus.update.feed': `${BASE}/newer.json` };
  let m = await launch({ prefs });
  const IMPORT = `const { NimbusUpdates, isNewer, isInstalledCopy, VERSION } = ChromeUtils.importESModule('chrome://browser/content/nimbus/NimbusUpdates.sys.mjs');`;
  const call = (body) => m.runAsync(`const done = arguments[arguments.length - 1]; (async () => { ${IMPORT} ${body} })().then(done, (e) => done('ERR ' + e));`);
  try {
    await m.wait(4000);
    const order = await call(`return [VERSION, isNewer('1.10.0', '1.9.9'), isNewer('1.0', '1.0.0'), isNewer('1.0.0', '1.0.1')];`);
    check('version numbers compare as numbers', order[0] === VERSION && order[1] === true && order[2] === false && order[3] === false, JSON.stringify(order));

    // This copy runs from the build folder, which the installer can't update.
    const here = await call(`const st = await NimbusUpdates.check(); const after = await NimbusUpdates.download(); return [isInstalledCopy(), st.status, st.installable, after.status, after.file || null];`);
    check('a build-folder copy knows it is not installed', here[0] === false && here[1] === 'available' && here[2] === false, JSON.stringify(here));
    check('so it downloads nothing', here[3] === 'available' && here[4] === null, JSON.stringify(here));
    await m.run(`gNimbus.openSettings('updates');`);
    await m.wait(2500);
    const sendOff = await m.run(rowWith(`${NEXT} is out`));
    check('Settings sends it to the installer instead', !!sendOff && /isn't installed/.test(sendOff[1]) && sendOff[2] === 'Get the installer', JSON.stringify(sendOff));

    // From here on, as the installed copy would.
    const found = await call(`NimbusUpdates._installable = true; const st = await NimbusUpdates.check(); return [st.status, st.version, st.asset && st.asset.size, st.installable];`);
    check('a newer release is found', found[0] === 'available' && found[1] === NEXT && found[3] === true, JSON.stringify(found));

    // Settings and the new tab both say so.
    await m.run(`gNimbus.openSettings('updates');`);
    await m.wait(2500);
    const row = await m.run(rowWith(`${NEXT} is out`));
    check('Settings offers the download', !!row && row[2] === 'Download', JSON.stringify(row));
    const at = await m.run(`const doc = gBrowser.selectedBrowser.contentDocument; return [Math.round(doc.getElementById('pane-updates').getBoundingClientRect().top), doc.defaultView.innerHeight];`);
    check('Settings opens at Updates', at[0] < at[1], `${at[0]} of ${at[1]}`);
    const ver = await m.run(`const doc = gBrowser.selectedBrowser.contentDocument; return [...doc.querySelectorAll('.row-hint')].map((x) => x.textContent).find((t) => /^Version /.test(t));`);
    check(`About shows Nimbus ${VERSION} and its engine`, (ver || '').startsWith(`Version ${VERSION}, with the Gecko engine `), ver);
    const facts = await m.run(`const doc = gBrowser.selectedBrowser.contentDocument; return Object.fromEntries([...doc.querySelectorAll('.update-facts dt')].map((dt) => [dt.textContent, dt.nextElementSibling.textContent]));`);
    check('Updates shows what runs and what is installed', facts.Running === `Nimbus ${VERSION}` && facts['Installed files'] === `Nimbus ${VERSION}` && /^Gecko .+, build \d+$/.test(facts.Engine) && /^Yes,/.test(facts['Updates itself']), JSON.stringify(facts));
    const lines = await m.run(`const doc = gBrowser.selectedBrowser.contentDocument; return [...doc.querySelectorAll('.update-log li')].map((li) => li.className + ' ' + li.textContent);`);
    check('the log lists the checks, newest first', lines.length >= 2 && new RegExp(`${NEXT} is out`).test(lines[0]), lines.slice(0, 3).join(' | '));
    await m.screenshot(path.join(SHOTS, 'update-settings.png'));
    await m.run(`BrowserCommands.openTab();`);
    await m.wait(2500);
    const notice = await m.run(`const doc = gBrowser.selectedBrowser.contentDocument; const n = doc.querySelector('.update-notice'); return n && !n.hidden ? n.textContent : null;`);
    check('the new tab mentions it', (notice || '').includes(`${NEXT} is out`), notice);

    const got = await call(`const st = await NimbusUpdates.download(); const size = st.file ? (await IOUtils.stat(st.file)).size : 0; return [st.status, size, st.error || null];`);
    check('download is fetched and checked', got[0] === 'ready' && got[1] === installer.length, JSON.stringify(got));
    const logged = await call(`const e = NimbusUpdates.entries.at(-1); return [e.event, e.level, e.text];`);
    check('the log says the size and SHA-256 matched', logged[0] === 'downloaded' && logged[1] === 'ok' && /size and SHA-256 match/.test(logged[2]), logged.join(' | '));

    // What runs after Nimbus closes.
    const s = await call(`return [NimbusUpdates.installScript('C:\\\\Temp\\\\setup.exe'), Services.dirsvc.get('ProfD', Ci.nsIFile).path, Services.dirsvc.get('XREExeF', Ci.nsIFile).parent.path, NimbusUpdates.logPath(), Services.dirsvc.get('XREExeF', Ci.nsIFile).path];`);
    const [script, profile, dir, logPath, exe] = s;
    const steps = script.split('; ');
    check('it waits for every Nimbus process, not only the window', script.includes('while ((Get-Process') && script.includes(dir.replace(/'/g, "''")), steps.find((x) => x.startsWith('while')));
    check('it gives up on a Nimbus that will not close, instead of waiting for ever', script.includes('.WaitForExit(120000)') && !script.includes('Wait-Process') && /if \(\$main -and -not \$main\.WaitForExit\(120000\)\) \{ Say 'timeout' .* 'problem'; exit \}/.test(script), steps.find((x) => x.startsWith('if ($main')));
    check("it clears Windows' internet mark on the checked download", script.includes("Unblock-File -LiteralPath 'C:\\Temp\\setup.exe'"));
    check('it installs into this copy\'s own folder', script.includes(`-ArgumentList '/S', '/D=${dir}'`), steps.find((x) => x.startsWith('try')));
    check('it reopens Nimbus on this profile with fresh code, even if Windows says no', steps.at(-1) === `Start-Process -FilePath '${exe.replace(/'/g, "''")}' -ArgumentList '-profile', '"${profile}"', '-purgecaches'` && /try \{ \$p = Start-Process .*-Verb RunAs -Wait -PassThru -ErrorAction Stop;.*\} catch \{ Say 'install-failed'/.test(script), steps.at(-1));
    check('it logs every step, the installer\'s exit code included', script.includes(logPath.replace(/'/g, "''")) && ['waiting', 'timeout', 'busy', 'installing', 'installed', 'install-failed', 'reopening'].every((k) => script.includes(`Say '${k}'`)) && script.includes('$p.ExitCode'));
    if (process.platform === 'win32') {
      const parsed = execFileSync('powershell.exe', ['-NoProfile', '-Command', '$e = $null; [void][System.Management.Automation.Language.Parser]::ParseInput(($input | Out-String), [ref]$null, [ref]$e); $e.Count'], { input: script }).toString().trim();
      check('the script is valid PowerShell', parsed === '0', parsed);
      // Its log lines, written by PowerShell itself, read back by Nimbus.
      const sayFunction = script.slice(0, script.indexOf("; Say 'waiting'"));
      execFileSync('powershell.exe', ['-NoProfile', '-Command', `${sayFunction}; Say 'probe' 'A line from the installer script, with a quote: ''ok''.' 'info'`]);
      const back = await call(`const all = await NimbusUpdates.readLog(); const e = all.at(-1); return [all.length, e.event, e.text, e.by];`);
      check("Nimbus reads the script's log lines", back[1] === 'probe' && back[2] === "A line from the installer script, with a quote: 'ok'." && back[3] === 'script', JSON.stringify(back));
    } else console.log('no PowerShell here: the installer script itself is not run');

    await call(`Services.prefs.setStringPref('nimbus.update.feed', ${JSON.stringify(BASE + '/bad.json')}); await NimbusUpdates.check(); await NimbusUpdates.download();`);
    const bad = await call(`return [NimbusUpdates.state.status, NimbusUpdates.state.error, NimbusUpdates.entries.at(-1).level];`);
    check('a wrong fingerprint is refused, and logged as a problem', bad[0] === 'error' && /fingerprint/.test(bad[1]) && bad[2] === 'problem', bad.join(': '));

    // A release has to give the installer's size and a SHA-256 to check it against; without them
    // (or with another kind of fingerprint) nothing is downloaded, let alone installed.
    const fetched = downloads;
    for (const [feed, what, wording] of [
      ['nodigest', 'no SHA-256', /SHA-256, so it can't be checked/],
      ['nosize', 'no size', /size, so it can't be checked/],
      ['sha512', 'a SHA-512 instead', /sha512, not SHA-256/],
      ['shortdigest', 'a malformed SHA-256', /SHA-256 isn't valid/],
    ]) {
      const refused = await call(`Services.prefs.setStringPref('nimbus.update.feed', ${JSON.stringify(`${BASE}/${feed}.json`)}); NimbusUpdates.set({ file: null }); const st = await NimbusUpdates.check(); const found = st.status; const after = await NimbusUpdates.download(); const e = NimbusUpdates.entries.at(-1); return [found, after.status, after.error, after.file || null, e.event, e.level, e.text];`);
      check(`a release with ${what} is still offered`, refused[0] === 'available', refused[0]);
      check(`but its download is refused: ${what}`, refused[1] === 'error' && wording.test(refused[2]) && refused[3] === null, refused.slice(1, 4).join(' | '));
      check(`and the refusal is logged as a problem: ${what}`, refused[4] === 'download-failed' && refused[5] === 'problem' && /^Refused to download .*\.exe: /.test(refused[6]) && wording.test(refused[6]), refused.slice(4).join(' | '));
    }
    check('none of them fetched anything from the server', downloads === fetched, `${downloads - fetched} requests`);

    const same = await call(`Services.prefs.setStringPref('nimbus.update.feed', ${JSON.stringify(BASE + '/same.json')}); const st = await NimbusUpdates.check(); return st.status;`);
    check('the same version is not offered', same === 'none', same);

    // GitHub too busy for this network: the other address is asked, and when none
    // answers, the next try is soon, not a day later.
    const other = await call(`Services.prefs.setStringPref('nimbus.update.feed', ${JSON.stringify(`${BASE}/busy.json ${BASE}/newer.json`)}); const st = await NimbusUpdates.check(); return [st.status, st.version];`);
    check('when one address is busy, the next one answers', other.join() === `available,${NEXT}`, other.join(': '));
    const tries = await call(`Services.prefs.setStringPref('nimbus.update.feed', ${JSON.stringify(`${BASE}/nothing.json ${BASE}/busy.json`)}); Services.prefs.setIntPref('nimbus.update.lastCheck', 1000); const out = [];
      for (let i = 0; i < 4; i++) { const st = await NimbusUpdates.check(); out.push(Math.round((NimbusUpdates.notBefore - Date.now()) / 60000)); if (!i) out.push(st.error); }
      const log = NimbusUpdates.entries.at(-1).text; const last = Services.prefs.getIntPref('nimbus.update.lastCheck'); let asked = 0; const { check } = NimbusUpdates; NimbusUpdates.check = async () => { asked++; }; Services.prefs.setBoolPref('nimbus.update.auto', true);
      NimbusUpdates.maybeCheck(); const early = asked; NimbusUpdates.notBefore = Date.now() - 1; NimbusUpdates.maybeCheck(); delete NimbusUpdates.check; Services.prefs.setBoolPref('nimbus.update.auto', false);
      Services.prefs.setStringPref('nimbus.update.feed', ${JSON.stringify(BASE + '/same.json')}); await NimbusUpdates.check(); return { out, log, last, early, asked, after: [NimbusUpdates.failures, NimbusUpdates.notBefore, Services.prefs.getIntPref('nimbus.update.lastCheck') > 1000] };`);
    check('a check without an answer is tried again after 15 minutes, an hour, then every 4 hours', tries.out?.filter(Number.isFinite).join() === '15,60,240,240' && /403: too many questions/.test(tries.out[1]), JSON.stringify(tries));
    check('it does not count as the check of the day', tries.last === 1000 && tries.early === 0 && tries.asked === 1, JSON.stringify(tries));
    check('and an answer puts everything back', JSON.stringify(tries.after) === '[0,0,true]', JSON.stringify(tries.after));

    const missing = await call(`Services.prefs.setStringPref('nimbus.update.feed', ${JSON.stringify(BASE + '/nothing.json')}); const st = await NimbusUpdates.check(); return [st.status, st.error];`);
    check('no releases yet is said plainly', missing[0] === 'error' && /no releases yet/.test(missing[1]), missing.join(': '));

    const insecure = await call(`Services.prefs.setBoolPref('nimbus.update.allowInsecure', false); Services.prefs.setStringPref('nimbus.update.feed', ${JSON.stringify(BASE + '/newer.json')}); await NimbusUpdates.check(); const st = await NimbusUpdates.download(); return [st.status, st.error];`);
    check('an insecure installer address is refused', insecure[0] === 'error' && /secure/.test(insecure[1]), insecure.join(': '));

    // The real installed copy on this PC, if there is one, counts as installed.
    const installed = await call(`
      const READ = Ci.nsIWindowsRegKey.ACCESS_READ | Ci.nsIWindowsRegKey.WOW64_64; let where = null;
      for (const root of [Ci.nsIWindowsRegKey.ROOT_KEY_LOCAL_MACHINE, Ci.nsIWindowsRegKey.ROOT_KEY_CURRENT_USER]) {
        const key = Cc['@mozilla.org/windows-registry-key;1'].createInstance(Ci.nsIWindowsRegKey);
        try { key.open(root, 'Software\\\\Microsoft\\\\Windows\\\\CurrentVersion\\\\Uninstall', READ); } catch { continue; }
        for (let i = 0; i < key.childCount && !where; i++) {
          const c = key.openChild(key.getChildName(i), READ);
          try { if (c.hasValue('DisplayName') && /Primnox Nimbus/.test(c.readStringValue('DisplayName')) && c.hasValue('InstallLocation')) where = c.readStringValue('InstallLocation'); } catch {}
          c.close();
        }
        key.close();
        if (where) break;
      }
      if (!where) return [null, null];
      const exe = Cc['@mozilla.org/file/local;1'].createInstance(Ci.nsIFile); exe.initWithPath(where); exe.append('firefox.exe');
      const ds = Services.dirsvc.QueryInterface(Ci.nsIProperties); try { ds.undefine('XREExeF'); } catch {} ds.set('XREExeF', exe);
      return [where, isInstalledCopy()];`);
    check('the installed copy counts as installed', installed[0] === null || installed[1] === true, installed[0] === null ? 'none on this PC, skipped' : JSON.stringify(installed));

    const errs = await m.run(`return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /nimbus/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage + ' @ ' + x.sourceName.split('/').pop() + ':' + x.lineNumber);`);
    check('no errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  } catch (e) {
    check('no exceptions', false, e.stack);
  } finally {
    await m.quit();
  }

  // Nimbus opening again on the old version after an update says so.
  await new Promise((r) => setTimeout(r, 4000));
  m = await launch({ prefs: { ...prefs, 'nimbus.update.pending': NEXT } });
  try {
    await m.wait(4000);
    await m.run(`gNimbus.openSettings('updates');`);
    await m.wait(2500);
    const row = await m.run(rowWith("didn't install"));
    check('an update that did not install is reported', !!row && row[1].includes(`Nimbus ${NEXT} didn't install`) && row[2] === 'Try again', JSON.stringify(row));
    const cleared = await m.run(`return Services.prefs.prefHasUserValue('nimbus.update.pending');`);
    check('and only once', cleared === false, String(cleared));
  } catch (e) {
    check('no exceptions (after an update)', false, e.stack);
  } finally {
    await m.quit();
  }

  // And opening on the new one says that.
  await new Promise((r) => setTimeout(r, 4000));
  m = await launch({ prefs: { ...prefs, 'nimbus.update.pending': VERSION } });
  try {
    await m.wait(4000);
    const done = await m.runAsync(`const done = arguments[arguments.length - 1]; const { NimbusUpdates } = ChromeUtils.importESModule('chrome://browser/content/nimbus/NimbusUpdates.sys.mjs'); const e = NimbusUpdates.entries.at(-1); done([NimbusUpdates.state.status, e && e.event, e && e.text]);`);
    check('an update that installed is logged', done[0] !== 'error' && done[1] === 'updated' && done[2] === `Now running Nimbus ${VERSION}.`, JSON.stringify(done));
  } catch (e) {
    check('no exceptions (after a good update)', false, e.stack);
  } finally {
    console.log(results.join('\n'));
    process.exitCode = results.every((r) => r.startsWith('PASS')) ? 0 : 1;
    await m.quit();
    server.close();
  }
})();
