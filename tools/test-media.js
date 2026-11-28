// Media in the Firefox build: YouTube through the media controller, mini and full player.
const { launch } = require('./marionette');

const results = [];
const check = (name, ok, info = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`);

(async () => {
  const m = await launch({ prefs: { 'media.autoplay.default': 0, 'media.autoplay.blocking_policy': 0, 'nimbus.media.systemSessions': false } });
  const state = () => m.run(`return ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusMedia.sys.mjs").NimbusMedia.state();`);
  const waitFor = async (fn, ms = 20000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      try {
        if (await fn()) return true;
      } catch {}
      await m.wait(400);
    }
    return false;
  };
  const focus = async () => {
    const s = await state();
    return s.sessions.find((x) => x.id === s.focusId) || s.sessions[0];
  };
  try {
    await m.wait(3000);
    await m.run(`gBrowser.selectedBrowser.fixupAndLoadURIString('https://www.youtube.com/watch?v=dQw4w9WgXcQ', { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });`);
    check('YouTube shows up in the media state', await waitFor(async () => (await state()).sessions.length > 0, 40000));
    const s = await focus();
    check('title tidied', s && /Never Gonna Give You Up/.test(s.title) && !/Official/.test(s.title), s && s.title);
    check('artist', s && /Rick Astley/.test(s.artist), s && s.artist);
    check('artwork', s && !!s.artwork, s && String(s.artwork).slice(0, 60));
    check('playing', await waitFor(async () => (await focus()).playing));
    check('position known', await waitFor(async () => (await focus()).duration > 100), String((await focus()).duration));
    check('mini player shown', await m.run(`return !document.getElementById('nimbus-mini').hidden;`));
    await m.wait(2500);
    await m.screenshot('D:/nimbus-fx/shots/fx-yt-mini.png');
    await m.run(`gNimbus.showPlayer();`);
    await m.wait(2000);
    check('full player opens', await m.run(`return gNimbus.player.open;`));
    await m.screenshot('D:/nimbus-fx/shots/fx-yt-player.png');
    const id = (await focus()).id;
    await m.run(`ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusMedia.sys.mjs").NimbusMedia.command(arguments[0], 'pause');`, [id]);
    check('pause from the player', await waitFor(async () => !(await focus()).playing, 10000));
    await m.run(`ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusMedia.sys.mjs").NimbusMedia.command(arguments[0], 'seekto', 30);`, [id]);
    await m.wait(1500);
    const p = await focus();
    check('seek', p.position != null && Math.abs(p.position - 30) < 3, String(p.position));
    await m.run(`ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusMedia.sys.mjs").NimbusMedia.command(arguments[0], 'play');`, [id]);
    check('resume', await waitFor(async () => (await focus()).playing, 10000));
    check('scene tinted by the album colors', await waitFor(() => m.run(`return document.querySelectorAll('#nimbus-atmo .atmo-tint').length > 0;`), 8000));
    await m.run(`ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusMedia.sys.mjs").NimbusMedia.command(arguments[0], 'volume', 0.4);`, [id]);
    check('volume', await waitFor(async () => Math.abs(((await focus()).volume ?? 0) - 0.4) < 0.02, 6000), String((await focus()).volume));
    await m.run(`gNimbus.player.hide();`);
  } catch (e) {
    check('no exceptions', false, e.message);
  } finally {
    console.log(results.join('\n'));
    await m.quit();
  }
})();
