// Medians from run.js's results: memory by setting and tab count, what one
// process per site saves, what each extra tab costs, and what closing the
// background tabs frees.
//   node analyze.js results.jsonl [blank.jsonl]
const fs = require('node:fs');

const read = (f) => (f && fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN;
};

function cells(rows) {
  const m = new Map();
  for (const r of rows) {
    const k = `${r.config}|${r.tabs}`;
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(r);
  }
  const out = {};
  for (const [k, rs] of m) {
    const pick = (phase, f) => Math.round(median(rs.map((r) => r[phase][f])));
    out[k] = { n: rs.length, loaded: pick('loaded', 'pssMB'), loadedUss: pick('loaded', 'ussMB'), renderers: pick('loaded', 'renderers'), freed: pick('freed', 'pssMB'), slept: pick('slept', 'pssMB'), rendererPss: pick('loaded', 'rendererPssMB'), spread: [Math.min(...rs.map((r) => r.loaded.pssMB)), Math.max(...rs.map((r) => r.loaded.pssMB))] };
  }
  return out;
}

function report(title, rows) {
  if (!rows.length) return;
  const c = cells(rows);
  const tabs = [...new Set(rows.map((r) => r.tabs))].sort((a, b) => a - b);
  console.log(`\n${title}  (PSS in MB, median of ${Math.max(...Object.values(c).map((x) => x.n))} runs)`);
  console.log('tabs | own process per tab: loaded, freed, renderers | one process per site: loaded, freed, renderers | saved by sharing (loaded) | after closing the background tabs: own, shared');
  for (const t of tabs) {
    const d = c[`default|${t}`];
    const s = c[`per-site|${t}`];
    if (!d || !s) continue;
    const saved = d.loaded - s.loaded;
    console.log(
      `${String(t).padStart(4)} | ${d.loaded} (${d.spread.join('-')}), ${d.freed}, ${d.renderers} | ${s.loaded} (${s.spread.join('-')}), ${s.freed}, ${s.renderers} | ${saved} MB (${Math.round((100 * saved) / d.loaded)}%) | ${d.slept}, ${s.slept}`
    );
  }
  const first = tabs[0];
  const last = tabs[tabs.length - 1];
  for (const cfg of ['default', 'per-site']) {
    const a = c[`${cfg}|${first}`];
    const b = c[`${cfg}|${last}`];
    if (a && b && last > first) {
      console.log(`each extra tab, ${cfg === 'default' ? 'own process' : 'shared process'}: ${Math.round((b.loaded - a.loaded) / (last - first))} MB loaded, ${Math.round((b.freed - a.freed) / (last - first))} MB after freeing`);
    }
  }
  const dl = c[`default|${last}`];
  const sl = c[`per-site|${last}`];
  if (dl && sl) {
    console.log(`closing ${last - 1} background tabs frees: own processes ${dl.freed - dl.slept} MB, shared process ${sl.freed - sl.slept} MB`);
  }
}

report('Heavy app page', read(process.argv[2] || 'results.jsonl'));
report('Near-empty page', read(process.argv[3]));
