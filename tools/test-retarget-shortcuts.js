// The installer's fix for shortcuts left from 1.0.11, which ran as firefox.exe
// (NimbusUpdates.retargetShortcuts), on made-up shortcuts in the temp folder:
// one to the old firefox.exe points at nimbus.exe afterwards, icon included,
// and one to another program is left alone.
//   node tools/test-retarget-shortcuts.js
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { launch } = require('./marionette');

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'nimbus-lnk-test-'));
const install = path.join(base, 'Nimbus');
const pins = path.join(base, 'Pins');
fs.mkdirSync(install);
fs.mkdirSync(path.join(pins, 'Sub'), { recursive: true });
const ps = (script) => execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).trim();
const q = (s) => `'${s.replace(/'/g, "''")}'`;
const make = (lnk, target) => ps(`$l = (New-Object -ComObject WScript.Shell).CreateShortcut(${q(lnk)}); $l.TargetPath = ${q(target)}; $l.IconLocation = ${q(target + ',0')}; $l.Save()`);
const read = (lnk) => ps(`$l = (New-Object -ComObject WScript.Shell).CreateShortcut(${q(lnk)}); $l.TargetPath + '|' + $l.IconLocation`);

let failed = 0;
const check = (name, ok, extra = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? `  (${extra})` : ''}`);
};

(async () => {
  const oldExe = path.join(install, 'firefox.exe');
  const notepad = 'C:\\Windows\\notepad.exe';
  make(path.join(pins, 'Sub', "Primnox's Nimbus.lnk"), oldExe);
  make(path.join(pins, 'Notepad.lnk'), notepad);
  const m = await launch();
  try {
    await m.wait(2000);
    const r = await m.runAsync(`
      const done = arguments[arguments.length - 1];
      const { NimbusUpdates } = ChromeUtils.importESModule('chrome://browser/content/nimbus/NimbusUpdates.sys.mjs');
      NimbusUpdates.retargetShortcuts({ folders: [arguments[0]], installDir: arguments[1] }).then(done, (e) => done({ error: String(e) }));
    `, [pins, install]);
    if (r.error) throw new Error(r.error);
    const [target, icon] = read(path.join(pins, 'Sub', "Primnox's Nimbus.lnk")).split('|');
    check('one shortcut changed', r.changed.length === 1 && r.problems.length === 0, JSON.stringify(r));
    check('it opens nimbus.exe now', target.toLowerCase() === path.join(install, 'nimbus.exe').toLowerCase(), target);
    check('with nimbus.exe’s icon', icon.toLowerCase() === `${path.join(install, 'nimbus.exe').toLowerCase()},0`, icon);
    check('a shortcut to another program is left alone', read(path.join(pins, 'Notepad.lnk')).split('|')[0].toLowerCase() === notepad.toLowerCase());
  } finally {
    await m.quit();
    fs.rmSync(base, { recursive: true, force: true });
  }
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exitCode = failed ? 1 : 0;
})();
