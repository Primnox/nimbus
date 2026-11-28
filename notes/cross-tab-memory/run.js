// Same-site tabs in Chromium: memory with one process per tab (the default)
// against one process per site, and what closing background tabs frees.
// Serves ./site on 127.0.0.1:8123 (the ad iframe comes from 127.0.0.2, another
// site), opens the app in N tabs, then reads every browser process's memory
// from /proc/<pid>/smaps_rollup: PSS (shared pages split between the processes
// that map them) and USS (pages only that process has).
//   node run.js [--tabs 1,3,5,10] [--runs 3] [--configs default,per-site] [--settle 15] [--out results.jsonl]
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright');

const CONFIGS = {
  default: [],
  'per-site': ['--process-per-site'],
  threshold: ['--enable-features=ProcessPerSiteUpToMainFrameThreshold'],
};
// No zygote: on Linux, renderers forked from the zygote share its pages, which
// Windows has no equivalent of. Starting each one fresh is closer to Windows.
const COMMON = ['--no-zygote', '--no-proxy-server'];
const URL_ = 'http://127.0.0.1:8123/' + (process.argv.includes('--page') ? process.argv[process.argv.indexOf('--page') + 1] : 'app.html');

const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const TABS = opt('--tabs', '1,3,5,10').split(',').map(Number);
const RUNS = Number(opt('--runs', '3'));
const NAMES = opt('--configs', 'default,per-site').split(',');
const SETTLE = Number(opt('--settle', '15')) * 1000;
const OUT = path.resolve(__dirname, opt('--out', 'results.jsonl'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function descendants(root) {
  const kids = new Map();
  for (const d of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue;
    try {
      const stat = fs.readFileSync(`/proc/${d}/stat`, 'utf8');
      const ppid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
      if (!kids.has(ppid)) kids.set(ppid, []);
      kids.get(ppid).push(Number(d));
    } catch {}
  }
  const all = [root];
  for (let i = 0; i < all.length; i++) all.push(...(kids.get(all[i]) || []));
  return all;
}

function memOf(pid) {
  try {
    const t = fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8');
    const kb = (k) => Number((t.match(new RegExp(`^${k}:\\s+(\\d+)`, 'm')) || [0, 0])[1]);
    // Chromium rewrites its process titles, so the flags may be joined by spaces.
    const cmd = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split(/[\0 ]+/);
    const typeArg = cmd.find((a) => a.startsWith('--type='));
    let type = typeArg ? typeArg.slice(7) : 'browser';
    if (type === 'utility') type = 'utility:' + ((cmd.find((a) => a.startsWith('--utility-sub-type=')) || '').split('.').pop() || '?');
    return { pid, type, rss: kb('Rss'), pss: kb('Pss'), uss: kb('Private_Clean') + kb('Private_Dirty') };
  } catch {
    return null;
  }
}

function measure(rootPid) {
  const procs = descendants(rootPid).map(memOf).filter(Boolean).filter((p) => p.rss > 0);
  const sum = (k, f = () => true) => Math.round(procs.filter(f).reduce((n, p) => n + p[k], 0) / 1024);
  const isR = (p) => p.type === 'renderer';
  return {
    pssMB: sum('pss'),
    ussMB: sum('uss'),
    rssMB: sum('rss'),
    renderers: procs.filter(isR).length,
    rendererPssMB: sum('pss', isR),
    rendererUssMB: sum('uss', isR),
    processes: procs.length,
    byType: procs.reduce((m, p) => ((m[p.type] = (m[p.type] || 0) + 1), m), {}),
  };
}

async function freeMemory(pages) {
  for (const p of pages) {
    const s = await p.context().newCDPSession(p);
    await s.send('HeapProfiler.collectGarbage');
    await s.send('Memory.simulatePressureNotification', { level: 'critical' });
    await s.detach();
  }
}

async function once(config, n) {
  // A browser server, because only it exposes the browser's process id.
  const server = await chromium.launchServer({ channel: 'chromium', args: [...COMMON, ...CONFIGS[config]] });
  const root = server.process().pid;
  const browser = await chromium.connect(server.wsEndpoint());
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const pages = [];
    for (let i = 0; i < n; i++) {
      const p = await ctx.newPage();
      // "{i}" in the page becomes the tab's number, so tabs can show different chats.
      await p.goto(URL_.replace('{i}', String(i + 1)), { waitUntil: 'load' });
      await p.waitForFunction('window.__ready === true', null, { timeout: 60000 });
      pages.push(p);
    }
    await pages[0].bringToFront();
    await sleep(SETTLE);
    const loaded = measure(root);
    await freeMemory(pages);
    await sleep(5000);
    const freed = measure(root);
    // Closing the background tabs stands in for putting them to sleep: their pages go away.
    for (const p of pages.slice(1)) await p.close();
    await sleep(3000);
    await freeMemory(pages.slice(0, 1));
    await sleep(5000);
    const slept = measure(root);
    return { loaded, freed, slept };
  } finally {
    await browser.close().catch(() => {});
    await server.close();
  }
}

(async () => {
  const server = spawn('python3', ['-I', '-m', 'http.server', '8123', '--bind', '0.0.0.0', '--directory', path.join(__dirname, 'site')], { stdio: 'ignore' });
  await sleep(1500);
  try {
    for (let run = 1; run <= RUNS; run++) {
      for (const n of TABS) {
        for (const config of NAMES) {
          try {
            const r = await once(config, n);
            const row = { config, page: URL_.split('/').pop(), tabs: n, run, ...r };
            fs.appendFileSync(OUT, JSON.stringify(row) + '\n');
            console.log(`${config.padEnd(9)} ${String(n).padStart(2)} tabs run ${run}: loaded PSS ${r.loaded.pssMB} MB (${r.loaded.renderers} renderers), freed ${r.freed.pssMB}, slept ${r.slept.pssMB}`);
          } catch (e) {
            console.log(`FAIL ${config} ${n} tabs run ${run}: ${e.message.split('\n')[0]}`);
          }
        }
      }
    }
  } finally {
    server.kill();
  }
})();
