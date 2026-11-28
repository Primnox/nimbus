// Nimbus shows no Firefox or Mozilla names. This lists every place a user
// could meet one in a build: the en-US text of menus, pages and messages
// (.ftl, .properties, .dtd), the details Windows shows for each exe (file
// properties, Task Manager), file names, and application.ini. Then it compares
// the list with tools/names-baseline.txt: a name that isn't in the baseline
// fails the check, so a new Firefox base can't bring one back unnoticed. A name
// fixed since drops out; --update rewrites the baseline to what's left.
//   node tools/check-names.js [dist folder] [--update]
// The folder defaults to the build's D:/nimbus-fx/obj/dist/bin; an installed
// or unpacked copy works too, with its omni.ja files read in place.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { execFileSync } = require('node:child_process');

const args = process.argv.slice(2);
const update = args.includes('--update');
const dist = args.find((a) => !a.startsWith('--')) || 'D:/nimbus-fx/obj/dist/bin';
const BASELINE = path.join(__dirname, 'names-baseline.txt');
const NAME = /firefox|mozilla/i;

// Text files by their path inside the build, from the folder or its omni.ja files.
function* textFiles() {
  const wanted = (p) => /(^|\/)(en-US)(\/|$)/.test(p) && /\.(ftl|properties|dtd)$/.test(p);
  const walk = function* (dir, rel = '') {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) yield* walk(path.join(dir, e.name), r);
      else if (wanted(r)) yield [r, fs.readFileSync(path.join(dir, e.name), 'utf8')];
      else if (e.name === 'omni.ja') yield* zipEntries(path.join(dir, e.name), rel, wanted);
    }
  };
  yield* walk(dist);
}

// A plain reader for omni.ja (a zip, stored or deflated).
function* zipEntries(file, rel, wanted) {
  const buf = fs.readFileSync(file);
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) return;
  let p = buf.readUInt32LE(eocd + 16);
  const count = buf.readUInt16LE(eocd + 10);
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    const r = rel ? `${rel}/${name}` : name;
    if (!wanted(r)) continue;
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + size);
    yield [r, (method === 8 ? zlib.inflateRawSync(raw) : raw).toString('utf8')];
  }
}

// One line per name: where it is, which string, and the text.
// The part of a Fluent line a user reads: no message id or attribute name, no
// placeables ({ -brand-short-name } shows as Nimbus, { $var } as data), and no
// markup attributes such as data-l10n-name="...".
function visibleFtl(line) {
  return line
    .replace(/^\s*-?[A-Za-z][\w-]*\s*=/, '')
    .replace(/^\s*\.[\w-]+\s*=/, '')
    .replace(/\{[^{}]*\}/g, '')
    .replace(/\s[\w-]+=("[^"]*"|'[^']*')/g, '');
}

function namesInText(rel, text) {
  const out = [];
  let id = '';
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    if (rel.endsWith('.ftl')) {
      const m = /^(-?[A-Za-z][\w-]*)\s*=/.exec(line);
      if (m && !/^\s/.test(line)) id = m[1];
      const attr = /^\s+(\.[\w-]+)\s*=/.exec(line);
      if (NAME.test(visibleFtl(line))) out.push(`text  ${rel}  ${id}${attr ? attr[1] : ''}  ${t}`);
    } else if (rel.endsWith('.properties')) {
      const m = /^([^=:\s]+)\s*[=:]\s*(.*)$/.exec(t);
      if (m && NAME.test(m[2])) out.push(`text  ${rel}  ${m[1]}  ${m[2]}`);
    } else {
      for (const m of t.matchAll(/<!ENTITY\s+(\S+)\s+"([^"]*)"/g)) {
        if (NAME.test(m[2])) out.push(`text  ${rel}  ${m[1]}  ${m[2]}`);
      }
    }
  }
  return out;
}

// What Windows shows for each exe: its file properties and Task Manager name.
function exeDetails() {
  // Every exe and dll in the folder, but the test tools a build makes and the
  // installer doesn't ship.
  const exes = fs.readdirSync(dist).filter((f) => /\.(exe|dll)$/i.test(f) && !/^(xpcshell|logalloc-replay|certutil|pk12util)\.exe$/i.test(f));
  if (!exes.length) return [];
  const list = exes.map((e) => `'${path.join(dist, e).replace(/'/g, "''")}'`).join(',');
  const script = `foreach ($f in @(${list})) { $v = (Get-Item -LiteralPath $f).VersionInfo; foreach ($k in 'CompanyName','ProductName','FileDescription','LegalTrademarks','LegalCopyright','OriginalFilename','InternalName') { '{0}|{1}|{2}' -f (Split-Path $f -Leaf), $k, $v.$k } }`;
  const raw = execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' });
  return raw.split(/\r?\n/).filter((l) => l && NAME.test(l.split('|').slice(2).join('|'))).map((l) => {
    const [file, key, ...value] = l.split('|');
    return `exe   ${file}  ${key}  ${value.join('|')}`;
  });
}

function fileNames() {
  return fs.readdirSync(dist).filter((f) => NAME.test(f)).map((f) => `file  ${f}`);
}

function appIni() {
  const ini = path.join(dist, 'application.ini');
  if (!fs.existsSync(ini)) return [];
  return fs.readFileSync(ini, 'utf8').split(/\r?\n/).filter((l) => /^(Vendor|Name|RemotingName)=/.test(l) && NAME.test(l)).map((l) => `ini   application.ini  ${l}`);
}

const found = [];
for (const [rel, text] of textFiles()) found.push(...namesInText(rel, text));
found.push(...exeDetails(), ...fileNames(), ...appIni());
const now = [...new Set(found)].sort();

if (update) {
  fs.writeFileSync(BASELINE, ['# Firefox and Mozilla names still in Nimbus, from tools/check-names.js --update.', '# Each fixed one comes off this list; nothing may be added to it.', ...now].join('\n') + '\n');
  console.log(`baseline: ${now.length} names`);
  process.exit(0);
}
const base = new Set(fs.existsSync(BASELINE) ? fs.readFileSync(BASELINE, 'utf8').split(/\r?\n/).filter((l) => l && !l.startsWith('#')) : []);
const added = now.filter((l) => !base.has(l));
const gone = [...base].filter((l) => !now.includes(l));
console.log(`${now.length} Firefox or Mozilla names in ${dist}; ${base.size} in the baseline.`);
if (gone.length) console.log(`${gone.length} fixed since the baseline; run with --update to take them off it.`);
if (added.length) {
  console.log(`\nFAIL: ${added.length} new:`);
  for (const l of added) console.log(`  ${l}`);
  process.exitCode = 1;
} else {
  console.log('PASS: no new names.');
}
