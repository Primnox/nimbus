// Nothing reported to Mozilla: on a fresh profile with Firefox's real
// services (not the test harness's dummy ones), record every server Nimbus
// contacts while it starts, browses and closes a tab, and check none of them
// is a reporting, studies or update server. Also checks Firefox's own
// updater and the default browser agent are gone, and the crash reporter
// won't send reports by itself.
const { launch } = require('./marionette');

const results = [];
const check = (name, ok, info = '') => {
  const line = `${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  (' + info + ')' : ''}`;
  results.push(line);
  console.error('  ' + line);
};
// Mozilla's reporting, studies, experiments and recommendation servers. Its
// update server also hands out media plugins (Widevine) and system add-on
// fixes, which are fine; only its Firefox update checks count.
const REPORTING = /(^|\.)(incoming\.telemetry\.mozilla\.org|telemetry\.mozilla\.org|normandy\.cdn\.mozilla\.net|normandy\.services\.mozilla\.com|classify-client\.services\.mozilla\.com|crash-reports\.mozilla\.com|crash-stats\.mozilla\.org|tiles\.services\.mozilla\.com|spocs\.getpocket\.com|merino\.services\.mozilla\.com|location\.services\.mozilla\.com)$/;
const isReporting = (url) => {
  try {
    const u = new URL(url);
    return REPORTING.test(u.hostname) || (u.hostname === 'aus5.mozilla.org' && !/^\/update\/3\/(GMP|SystemAddons)\//.test(u.pathname));
  } catch {
    return false;
  }
};

(async () => {
  const m = await launch({ prefs: { 'nimbus.media.systemSessions': false, 'remote.prefs.recommended': false } });
  try {
    // Watch every request from the moment the test can.
    await m.run(`window.nimbusHosts = new Map(); const obs = { observe(subject) { try { const ch = subject.QueryInterface(Ci.nsIHttpChannel); const key = ch.URI.prePath + ch.URI.filePath.slice(0, 40); window.nimbusHosts.set(key, (window.nimbusHosts.get(key) || 0) + 1); } catch {} } }; Services.obs.addObserver(obs, 'http-on-modify-request'); window.nimbusObs = obs;`);
    await m.wait(4000);
    await m.run(`gBrowser.selectedBrowser.fixupAndLoadURIString('https://example.com/', { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });`);
    await m.wait(6000);
    await m.run(`gBrowser.selectedTab = gBrowser.addTab('https://www.wikipedia.org/', { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });`);
    await m.wait(8000);
    await m.run(`gBrowser.removeTab(gBrowser.selectedTab, { animate: false });`);
    // Telemetry and studies usually send within the first minute.
    await m.wait(45000);
    const hosts = await m.run(`return [...window.nimbusHosts.entries()].sort((a, b) => b[1] - a[1]);`);
    const bad = hosts.filter(([h]) => isReporting(h));
    check('no request reaches a Mozilla reporting, studies or update server', bad.length === 0, bad.length ? bad.map(([h, n]) => `${h} x${n}`).join(', ') : `${new Set(hosts.map(([h]) => new URL(h).hostname)).size} servers seen`);
    console.error('    servers: ' + [...new Set(hosts.map(([h]) => new URL(h).hostname))].join(' '));

    const state = await m.run(`const p = Services.prefs; let cr = null; try { const r = Services.appinfo.QueryInterface(Ci.nsICrashReporter); cr = { enabled: r.crashReporterEnabled, submit: r.crashReporterEnabled ? r.submitReports : null }; } catch (e) { cr = String(e); }
      return { updater: AppConstants.MOZ_UPDATER, agent: !!AppConstants.MOZ_DEFAULT_BROWSER_AGENT, upload: p.getBoolPref('datareporting.healthreport.uploadEnabled'), submission: p.getBoolPref('datareporting.policy.dataSubmissionEnabled'), studies: p.getBoolPref('app.shield.optoutstudies.enabled'), rollouts: p.getBoolPref('nimbus.rollouts.enabled'), crash: cr };`);
    check("Firefox's own updater is gone", state.updater === false, JSON.stringify(state));
    check('the default browser agent is gone', state.agent === false);
    check('usage reporting, studies and experiments are off', !state.upload && !state.submission && !state.studies && !state.rollouts);
    check('the crash reporter will not send reports by itself', state.crash && state.crash.submit === false, JSON.stringify(state.crash));

    // Nimbus's own updater still answers.
    const nimbus = await m.runAsync(`const done = arguments[arguments.length - 1]; const { NimbusUpdates } = ChromeUtils.importESModule('chrome://browser/content/nimbus/NimbusUpdates.sys.mjs'); NimbusUpdates.check().then((s) => done([s.status, s.error || '']), (e) => done(['ERR', String(e)]));`);
    check("Nimbus's own updater still checks", ['none', 'available'].includes(nimbus[0]) || (nimbus[0] === 'error' && /no releases yet/.test(nimbus[1])), nimbus.join(': '));

    const errs = await m.run(`return Services.console.getMessageArray().filter((x) => x instanceof Ci.nsIScriptError && x.flags === 0 && /nimbus/i.test(x.sourceName + ' ' + x.errorMessage)).map((x) => x.errorMessage + ' @ ' + x.sourceName.split('/').pop() + ':' + x.lineNumber);`);
    check('no Nimbus errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  } catch (e) {
    check('no exceptions', false, e.stack);
  } finally {
    console.log(results.join('\n'));
    await m.quit();
  }
})();
