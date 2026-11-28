// Do the lists' scriptlets run on YouTube, early enough, without leaving traces
// the site can check, and does the video still play?
//   node tools/test-youtube-adblock.js [shots dir]
const path = require('node:path');
const { launch } = require('./marionette');
const shots = process.argv[2];

const VIDEOS = ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=jNQXAC9IVRw', 'https://www.youtube.com/watch?v=9bZkp7q19f0'];

(async () => {
  const m = await launch({ prefs: { 'media.autoplay.default': 0, 'media.autoplay.blocking_policy': 0, 'nimbus.media.systemSessions': false } });
  try {
    // Wait for the engine: the first run fetches and builds the lists.
    let ready = false;
    for (let i = 0; i < 90 && !ready; i++) {
      ready = await m.run(`return !!ChromeUtils.importESModule('chrome://browser/content/nimbus/NimbusAdblock.sys.mjs').NimbusAdblock.engine;`);
      if (!ready) await m.wait(1000);
    }
    console.log('engine ready:', ready);
    const count = await m.run(`const { NimbusAdblock } = ChromeUtils.importESModule('chrome://browser/content/nimbus/NimbusAdblock.sys.mjs');
      return typeof NimbusAdblock.scriptlets === 'function' ? NimbusAdblock.scriptlets({ url: arguments[0] }, null).split('(function () {').length - 1 : 'no scriptlets method';`, [VIDEOS[0]]);
    console.log('scriptlets for a watch page:', count);
    await m.run(`
      window.__nimbusErrors = [];
      Services.console.registerListener(window.__nimbusListener = { observe(msg) {
        const t = String(msg.message || msg);
        if (/Nimbus|scriptlet/i.test(t)) window.__nimbusErrors.push(t.slice(0, 300));
      } });`);
    for (const url of VIDEOS) {
      await m.run(`gBrowser.selectedBrowser.fixupAndLoadURIString(arguments[0], { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });`, [url]);
      await m.wait(10000);
      const page = await m.run(`
        const w = window.wrappedJSObject;
        const v = document.querySelector('video');
        const flags = w.ytcfg && w.ytcfg.data_ && w.ytcfg.data_.EXPERIMENT_FLAGS;
        return {
          title: (document.querySelector('h1.ytd-watch-metadata') || {}).textContent?.trim() || document.title,
          playing: !!v && !v.paused && v.currentTime > 0,
          time: v ? Math.round(v.currentTime) : null,
          adShowing: !!document.querySelector('.ad-showing, .ytp-ad-player-overlay, .ytp-ad-text, .ytp-ad-module *'),
          adBlockWarning: !!document.querySelector('ytd-enforcement-message-view-model, tp-yt-paper-dialog ytd-enforcement-message-view-model'),
          playerAds: !!(w.ytInitialPlayerResponse && (w.ytInitialPlayerResponse.adPlacements || w.ytInitialPlayerResponse.playerAds)),
          earlyFlag: flags ? flags.all_web_enable_network_machine : 'no ytcfg',
          jsonParseNative: String(w.JSON.parse).includes('[native code]'),
          leakedGlobals: ['scriptletGlobals', 'safeSelf'].filter((k) => k in w),
        };`, [], 'content');
      console.log(url, JSON.stringify(page));
      if (shots) await m.screenshot(path.join(shots, `yt-${url.slice(-11)}.png`));
    }
    console.log('Nimbus console messages:', JSON.stringify(await m.run(`Services.console.unregisterListener(window.__nimbusListener); return window.__nimbusErrors;`)));
    console.log('blocked requests:', await m.run(`return ChromeUtils.importESModule('chrome://browser/content/nimbus/NimbusAdblock.sys.mjs').NimbusAdblock.count;`));
  } finally {
    await m.quit();
  }
})();
