// A small Marionette client: launch the built browser with a throwaway profile,
// run scripts in the browser UI ("chrome") or in pages ("content"), take screenshots.
const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');

const OBJ_BIN = 'D:/nimbus-fx/obj/dist/bin';
// NIMBUS_EXE points every test at another copy, such as an unpacked installer,
// and NIMBUS_PORT gives a test its own port, so several can run at once (with a
// TEMP or TMPDIR each, where the throwaway profile goes).

class Marionette {
  constructor(sock) {
    this.sock = sock;
    this.id = 0;
    this.buf = Buffer.alloc(0);
    this.waiting = new Map();
    this.ready = new Promise((resolve) => {
      this.onHello = resolve;
    });
    sock.on('data', (d) => this.onData(d));
    // A browser that quits may not answer what it was asked last.
    sock.on('close', () => {
      for (const { reject } of this.waiting.values()) reject(new Error('the browser closed the connection'));
      this.waiting.clear();
    });
  }

  onData(d) {
    this.buf = Buffer.concat([this.buf, d]);
    for (;;) {
      const colon = this.buf.indexOf(58);
      if (colon < 0) return;
      const len = Number(this.buf.slice(0, colon).toString());
      if (this.buf.length < colon + 1 + len) return;
      const msg = JSON.parse(this.buf.slice(colon + 1, colon + 1 + len).toString());
      this.buf = this.buf.slice(colon + 1 + len);
      if (!Array.isArray(msg)) {
        this.onHello(msg);
        continue;
      }
      const [, id, error, result] = msg;
      const w = this.waiting.get(id);
      if (!w) continue;
      this.waiting.delete(id);
      if (error) w.reject(new Error(`${error.error}: ${error.message}`));
      else w.resolve(result);
    }
  }

  send(name, params = {}) {
    const id = ++this.id;
    const body = Buffer.from(JSON.stringify([0, id, name, params]));
    this.sock.write(`${body.length}:`);
    this.sock.write(body);
    return new Promise((resolve, reject) => this.waiting.set(id, { resolve, reject }));
  }

  async context(ctx) {
    await this.send('Marionette:SetContext', { value: ctx });
  }

  // Runs a function body. `args` arrive as `arguments`.
  async run(script, args = [], ctx = 'chrome') {
    await this.context(ctx);
    const r = await this.send('WebDriver:ExecuteScript', { script, args, newSandbox: false, sandbox: ctx === 'chrome' ? 'system' : 'default' });
    return r && r.value;
  }

  async runAsync(script, args = [], ctx = 'chrome') {
    await this.context(ctx);
    const r = await this.send('WebDriver:ExecuteAsyncScript', { script, args, newSandbox: false, scriptTimeout: 60000 });
    return r && r.value;
  }

  async screenshot(file) {
    await this.context('chrome');
    const r = await this.send('WebDriver:TakeScreenshot', { full: false, hash: false });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from(r.value, 'base64'));
    return file;
  }
}

const BASE_PREFS = {
  // The setup intro only gets in the way of tests that aren't about it.
  'nimbus.intro.done': true,
  'marionette.port': 2828,
  'browser.shell.checkDefaultBrowser': false,
  'browser.aboutwelcome.enabled': false,
  'browser.startup.homepage_override.mstone': 'ignore',
  'datareporting.policy.dataSubmissionPolicyBypassNotification': true,
  'toolkit.telemetry.reportingpolicy.firstRun': false,
  'browser.tabs.warnOnClose': false,
  'browser.warnOnQuit': false,
  'app.update.disabledForTesting': true,
};

// Builds since 1.0.12 make nimbus.exe; older ones made firefox.exe.
const BUILT_EXE = ['nimbus.exe', 'firefox.exe'].map((f) => path.join(OBJ_BIN, f)).find((f) => fs.existsSync(f)) || path.join(OBJ_BIN, 'nimbus.exe');

async function launch({ exe = process.env.NIMBUS_EXE || BUILT_EXE, profile, prefs = {}, args = [], fresh = true, port = Number(process.env.NIMBUS_PORT) || 2828 } = {}) {
  // profile: null opens the profile Nimbus would open by itself, as it is
  // (Marionette is on port 2828 then).
  const own = profile === null;
  const dir = own ? null : profile || path.join(os.tmpdir(), 'nimbus-fx-profile');
  if (!own) {
    if (fresh) fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const all = { ...BASE_PREFS, 'marionette.port': port, ...prefs };
    fs.writeFileSync(path.join(dir, 'user.js'), Object.entries(all).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('\n') + '\n');
  }
  // System access lets tests script the browser UI itself, not only pages.
  const env = { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' };
  const proc = spawn(exe, own ? [...args, '-marionette'] : ['-no-remote', '-profile', dir, '-marionette', ...args], { stdio: 'ignore', env });
  let sock;
  for (let i = 0; i < 120 && !sock; i++) {
    sock = await new Promise((resolve) => {
      const s = net.connect(port, '127.0.0.1', () => resolve(s));
      s.on('error', () => resolve(null));
    });
    if (!sock) await new Promise((r) => setTimeout(r, 500));
  }
  if (!sock) throw new Error('could not connect to Marionette');
  const m = new Marionette(sock);
  await m.ready;
  await m.send('WebDriver:NewSession', { capabilities: {} });
  m.proc = proc;
  m.profile = dir;
  m.wait = (ms) => new Promise((r) => setTimeout(r, ms));
  m.quit = async () => {
    try {
      await m.send('Marionette:Quit', { flags: ['eForceQuit'] });
    } catch {}
    sock.destroy();
    setTimeout(() => {
      try {
        proc.kill();
      } catch {}
    }, 3000);
  };
  return m;
}

module.exports = { launch, Marionette };
