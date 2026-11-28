// Memory with several tabs of one site, and how much each process setting saves.
// For each setting, site and tab count it starts the browser on a fresh profile,
// opens the site in that many separate tabs (the way bookmarks open them),
// selects each tab once so every page loads, waits, and then records the memory
// of every process twice: first as it is, then after asking every process to
// free what it can. It prints the median of each case and writes every
// measurement to a JSON file.
//
//   node tools/test-memory.js [--configs defaults,per-site-1 | all] [--tabs 1,5,10]
//     [--runs 3] [--settle 30] [--sites url,url] [--out file.json] [--exe firefox.exe]
//
// The default run (2 settings x 3 sites x 3 tab counts x 3 runs) takes about an
// hour; `--configs all` takes several. Memory is what ChromeUtils.requestProcInfo()
// reports, the figure about:processes shows: commit size on Windows, resident
// memory on Linux and macOS. Live sites change between runs and show different
// ads, so read small differences as noise. Pass --exe to measure stock Firefox.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { launch } = require('./marionette');

// Nimbus's own default is one process per site (firefox-branding.js), so
// "defaults" and "per-site-1" are the same; per-site-4 is Firefox's.
const CONFIGS = {
  defaults: {},
  'per-site-1': { 'dom.ipc.processCount.webIsolated': 1 },
  'per-site-4': { 'dom.ipc.processCount.webIsolated': 4 },
  'per-site-2': { 'dom.ipc.processCount.webIsolated': 2 },
  'spares-1': { 'dom.ipc.processPrelaunch.fission.number': 1 },
  'trim-background': { 'dom.memory.memory_pressure_on_background': 1 },
};

const SITES = ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://github.com/mozilla-firefox/firefox', 'https://www.reddit.com/r/firefox/'];

// The same in every run: no video starts by itself, and Windows' media controls stay out of it.
const COMMON = { 'media.autoplay.default': 5, 'nimbus.media.systemSessions': false };

const MB = 1024 * 1024;

function parseArgs(argv) {
  const opts = { configs: ['defaults', 'per-site-1'], tabs: [1, 5, 10], runs: 3, settle: 30, sites: SITES, out: path.join(os.tmpdir(), 'nimbus-memory.json'), exe: undefined };
  for (let i = 0; i < argv.length; i++) {
    const [key, value] = [argv[i], argv[i + 1]];
    if (key === '--configs') opts.configs = value === 'all' ? Object.keys(CONFIGS) : value.split(',');
    else if (key === '--tabs') opts.tabs = value.split(',').map(Number);
    else if (key === '--runs') opts.runs = Number(value);
    else if (key === '--settle') opts.settle = Number(value);
    else if (key === '--sites') opts.sites = value.split(',');
    else if (key === '--out') opts.out = value;
    else if (key === '--exe') opts.exe = value;
    else throw new Error(`unknown option ${key}`);
    i++;
  }
  for (const c of opts.configs) if (!CONFIGS[c]) throw new Error(`unknown setting ${c}; known: ${Object.keys(CONFIGS).join(', ')}`);
  return opts;
}

// The site part of a process's origin: "https://youtube.com^userContextId=1" -> "youtube.com".
const siteOf = (origin) => (origin || '').split('^')[0].replace(/^[a-z]+:\/\//, '');

// One measurement: every process, with the site's own processes picked out.
// Container and private tabs (an origin with a ^suffix) have processes of their own and don't count.
function summarize(procs, site) {
  const sum = (list) => list.reduce((n, p) => n + p.memory, 0);
  const own = procs.filter((p) => p.type === 'webIsolated' && !(p.origin || '').includes('^') && siteOf(p.origin) === site);
  const byType = {};
  for (const p of procs) {
    const t = (byType[p.type] ||= { count: 0, mb: 0 });
    t.count++;
    t.mb += p.memory / MB;
  }
  for (const t of Object.values(byType)) t.mb = Math.round(t.mb);
  return { totalMB: Math.round(sum(procs) / MB), processes: procs.length, siteProcesses: own.length, siteMB: Math.round(sum(own) / MB), byType };
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : Math.round((s[s.length / 2 - 1] + s[s.length / 2]) / 2);
};

// The median of each case, one line each.
function table(results) {
  const groups = new Map();
  for (const r of results) {
    const key = `${r.site}|${r.tabs}|${r.config}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  const lines = [];
  for (const [key, rs] of groups) {
    const [site, tabs, config] = key.split('|');
    const pick = (phase, field) => median(rs.map((r) => r[phase][field]));
    lines.push(
      `${site.padEnd(16)} ${String(tabs).padStart(2)} tabs  ${config.padEnd(16)} ` +
        `as is: ${String(pick('settled', 'totalMB')).padStart(6)} MB, site ${pick('settled', 'siteProcesses')} proc ${String(pick('settled', 'siteMB')).padStart(5)} MB   ` +
        `freed: ${String(pick('minimized', 'totalMB')).padStart(6)} MB, site ${String(pick('minimized', 'siteMB')).padStart(5)} MB   (${rs.length} runs)`
    );
  }
  return lines.join('\n');
}

const MEASURE = `const done = arguments[arguments.length - 1];
ChromeUtils.requestProcInfo().then(
  (info) => done([{ type: 'browser', origin: '', memory: info.memory }].concat(info.children.map((c) => ({ type: c.type, origin: c.origin, memory: c.memory })))),
  (e) => done({ error: String(e) })
);`;

const MINIMIZE = `const done = arguments[arguments.length - 1];
Cc['@mozilla.org/memory-reporter-manager;1'].getService(Ci.nsIMemoryReporterManager).minimizeMemoryUsage(() => done(true));`;

async function measure(m) {
  const procs = await m.runAsync(MEASURE);
  if (!Array.isArray(procs)) throw new Error(`requestProcInfo failed: ${procs && procs.error}`);
  return procs;
}

async function waitFor(m, fn, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if (await fn()) return true;
    } catch {}
    await m.wait(250);
  }
  return false;
}

async function once({ config, url, tabs, settle, exe }) {
  const m = await launch({ exe, prefs: { ...COMMON, ...CONFIGS[config] } });
  try {
    await m.wait(3000);
    // An IP address or "localhost" has no registrable domain, and is its own site.
    const site = await m.run(`const host = new URL(arguments[0]).hostname; try { return Services.eTLD.getBaseDomainFromHost(host); } catch { return host; }`, [url]);
    await m.run(
      `const [url, n] = arguments; const p = Services.scriptSecurityManager.getSystemPrincipal();
       window.nimbusMemoryTabs = Array.from({ length: n }, () => gBrowser.addTab(url, { triggeringPrincipal: p }));`,
      [url, tabs]
    );
    let loaded = 0;
    for (let i = 0; i < tabs; i++) {
      await m.run(`gBrowser.selectedTab = window.nimbusMemoryTabs[arguments[0]];`, [i]);
      const ok = await waitFor(m, () => m.run(`const t = window.nimbusMemoryTabs[arguments[0]]; return !t.hasAttribute('busy') && t.linkedBrowser.currentURI.spec != 'about:blank';`, [i]), 45000);
      if (ok) loaded++;
      await m.wait(2000);
    }
    // You're looking at one of the site's tabs; the others wait in the background.
    await m.run(`gBrowser.selectedTab = window.nimbusMemoryTabs[0];`);
    await m.wait(settle * 1000);
    const settled = summarize(await measure(m), site);
    await m.runAsync(MINIMIZE);
    // minimizeMemoryUsage doesn't wait for the other processes, which free memory on their own.
    await m.wait(10000);
    const minimized = summarize(await measure(m), site);
    return { site, loaded, settled, minimized };
  } finally {
    await m.quit();
    // Let the browser exit before the next run deletes its profile.
    await new Promise((r) => setTimeout(r, 6000));
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const results = [];
  for (const url of opts.sites) {
    for (const tabs of opts.tabs) {
      for (let run = 1; run <= opts.runs; run++) {
        // Settings take turns within each run, so a site's changes over time hit them all alike.
        for (const config of opts.configs) {
          try {
            const r = await once({ config, url, tabs, settle: opts.settle, exe: opts.exe });
            results.push({ config, url, tabs, run, ...r });
            console.log(`${r.site} ${tabs} tabs, ${config}, run ${run}: ${r.settled.totalMB} MB, site ${r.settled.siteProcesses} proc ${r.settled.siteMB} MB${r.loaded < tabs ? `  (only ${r.loaded} of ${tabs} tabs finished loading)` : ''}`);
          } catch (e) {
            console.log(`FAIL ${url} ${tabs} tabs, ${config}, run ${run}: ${e.message}`);
          }
          fs.writeFileSync(opts.out, JSON.stringify({ when: new Date().toISOString(), opts, results }, null, 2));
        }
      }
    }
  }
  console.log(`\n${table(results)}\n\nEvery measurement: ${opts.out}`);
}

if (require.main === module) main();

module.exports = { CONFIGS, parseArgs, siteOf, summarize, median, table };
