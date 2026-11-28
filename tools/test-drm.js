// Protected video (Widevine, what Netflix and Spotify Web use) and the Sync
// sign-in page. The Widevine module is copied from the Nimbus profile into a
// throwaway one; nobody signs in to anything.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { launch } = require('./marionette');

const results = [];
const check = (name, ok, info = '') => {
  const line = `${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`;
  results.push(line);
  console.error('  ' + line);
};
const PORT = 8773;
const SOURCE = 'D:/nimbus-fx/profile';
const profile = path.join(os.tmpdir(), 'nimbus-fx-drm');
// Google's public Widevine test stream, played with Shaka Player.
const PAGE = `<!doctype html><title>DRM</title><body style="margin:0;background:#000">
<video id="v" muted autoplay style="width:100%;height:100vh"></video>
<script src="https://cdnjs.cloudflare.com/ajax/libs/shaka-player/4.3.6/shaka-player.compiled.js"></script>
<script>
  window.result = { stage: 'start' };
  (async () => {
    try {
      const access = await navigator.requestMediaKeySystemAccess('com.widevine.alpha', [{ initDataTypes: ['cenc'], videoCapabilities: [{ contentType: 'video/mp4; codecs="avc1.42E01E"' }] }]);
      await access.createMediaKeys();
      window.result = { stage: 'cdm' };
      shaka.polyfill.installAll();
      const player = new shaka.Player();
      await player.attach(document.getElementById('v'));
      player.configure({ drm: { servers: { 'com.widevine.alpha': 'https://cwip-shaka-proxy.appspot.com/no_auth' } } });
      player.addEventListener('error', (e) => (window.result = { stage: 'error', code: e.detail && e.detail.code }));
      await player.load('https://storage.googleapis.com/shaka-demo-assets/angel-one-widevine/dash.mpd');
      window.result = { stage: 'loaded' };
      await document.getElementById('v').play();
    } catch (e) {
      window.result = { stage: 'error', message: String(e && (e.message || e.code || e)) };
    }
  })();
</script></body>`;
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(PAGE);
});

(async () => {
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  fs.rmSync(profile, { recursive: true, force: true });
  fs.mkdirSync(profile, { recursive: true });
  fs.cpSync(path.join(SOURCE, 'gmp-widevinecdm'), path.join(profile, 'gmp-widevinecdm'), { recursive: true });
  const version = fs.readdirSync(path.join(profile, 'gmp-widevinecdm'))[0];
  const m = await launch({
    profile,
    fresh: false,
    prefs: {
      'nimbus.media.systemSessions': false,
      'remote.prefs.recommended': false,
      'media.gmp-widevinecdm.version': version,
      'media.gmp-widevinecdm.visible': true,
      'media.gmp-widevinecdm.enabled': true,
      'media.eme.enabled': true,
      'media.gmp-widevinecdm.abi': 'x86_64-msvc-x64',
    },
  });
  try {
    await m.wait(5000);
    await m.run(`gBrowser.selectedBrowser.fixupAndLoadURIString(arguments[0], { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });`, [`http://127.0.0.1:${PORT}/`]);
    let r = null;
    let time = 0;
    for (let i = 0; i < 30; i++) {
      await m.wait(1000);
      await m.context('content');
      const v = (await m.send('WebDriver:ExecuteScript', { script: `const v = document.getElementById('v'); return { result: window.result, time: v ? v.currentTime : 0, w: v ? v.videoWidth : 0 };`, args: [] })).value;
      await m.context('chrome');
      r = v;
      time = v.time;
      if (v.result.stage === 'error' || time > 3) {
        break;
      }
    }
    check('the Widevine module loads', r && r.result.stage !== 'start' && !(r.result.stage === 'error' && !r.result.code && /requestMediaKeySystemAccess|KeySystem|support/i.test(r.result.message || '')), JSON.stringify(r && r.result));
    check('protected video plays', time > 3 && r.w > 0, `${time.toFixed(1)}s played, ${r ? r.w : 0}px wide, ${JSON.stringify(r && r.result)}`);
    await m.screenshot('D:/nimbus-fx/shots/drm.png');

    // Sync: the account button opens Mozilla's sign-in page.
    const fxa = await m.run(`return !!document.getElementById('fxa-toolbar-menu-button');`);
    check('the account button is in the toolbar', fxa);
    await m.run(`gBrowser.selectedTab = gBrowser.addTab('https://accounts.firefox.com/', { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });`);
    await m.wait(6000);
    const page = await m.run(`return [gBrowser.selectedBrowser.currentURI.host, gBrowser.selectedTab.label];`);
    // A browser under test automation gets a bot check here instead of the
    // form, so this only shows the site answers; signing in is for a person.
    const challenged = /challenge/i.test(page[1] || '');
    check('the Mozilla account site answers', /accounts\.firefox\.com/.test(page[0]), page.join(' | ') + (challenged ? ', a bot check because the test browser is automated' : ''));
    await m.screenshot('D:/nimbus-fx/shots/sync.png');
  } catch (e) {
    check('no exceptions', false, e.stack);
  } finally {
    console.log(results.join('\n'));
    await m.quit();
    server.close();
  }
})();
