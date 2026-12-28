// Rebuilds the two files behind "Say no to cookie pop-ups" from DuckDuckGo's
// autoconsent (MPL 2.0), which gains rules for new pop-ups every few days:
//   consent.bundle.js    the code that recognises a pop-up and refuses it
//   consent-rules.json   its rules, without the parts only its own tests use
// Install the package anywhere outside the repo and point this at the folder:
//   npm install @duckduckgo/autoconsent esbuild@0.25.0
//   node tools/build-consent.js <that folder>
// Then run tools/test-consent.js, and put the new version in THIRD-PARTY.md.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const from = path.resolve(process.argv[2] || '.');
const pkg = path.join(from, 'node_modules/@duckduckgo/autoconsent');
const esbuild = require(path.join(from, 'node_modules/esbuild'));
const { version } = require(path.join(pkg, 'package.json'));
const out = path.join(__dirname, '../firefox/browser/nimbus/content');

// What the page script (consent.js) needs from the library.
const ENTRY = `export { default as AutoConsent, filterCompactRules } from "./lib/web";
export { DomActions } from "./lib/dom-actions";
export { classifyButtonTextRegex, hasHeuristicPatterns } from "./lib/heuristic-classify";`;

const bundle = esbuild.buildSync({
  stdin: { contents: ENTRY, resolveDir: pkg, loader: 'ts' },
  bundle: true,
  format: 'iife',
  globalName: 'autoconsent',
  target: 'firefox140',
  minify: true,
  legalComments: 'inline',
  write: false,
});
const header = `/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// @duckduckgo/autoconsent ${version}, bundled by tools/build-consent.js.
// Source: https://github.com/duckduckgo/autoconsent
`;
// Plain ASCII takes half the memory of other text while it's being read.
const ascii = (text) => text.replace(/[^\x00-\x7f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
fs.writeFileSync(path.join(out, 'consent.bundle.js'), header + ascii(bundle.outputFiles[0].text));

const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nimbus-consent-')), 'encoding.js');
esbuild.buildSync({ entryPoints: [path.join(pkg, 'lib/encoding.ts')], bundle: true, format: 'cjs', platform: 'node', outfile: tmp });
const { encodeRules } = require(tmp);
const { autoconsent } = require(path.join(pkg, 'rules/rules.json'));
fs.writeFileSync(path.join(out, 'consent-rules.json'), ascii(JSON.stringify(encodeRules(autoconsent, null, { selfTests: false }))));
fs.rmSync(path.dirname(tmp), { recursive: true });

for (const f of ['consent.bundle.js', 'consent-rules.json']) {
  console.log(f, Math.round(fs.statSync(path.join(out, f)).size / 1024), 'KB');
}
console.log(autoconsent.length, 'rules, version', version);
