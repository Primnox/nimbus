# Generates a chat-app test page, all from this script: a UI framework, a
# markdown renderer, a code highlighter, translation tables and feature modules
# (~5 MB of script), a sidebar of 300 chats, an 80-message conversation with
# code blocks, and an answer streamed in at the end. chat.html?c=N shows
# conversation N, so tabs can show different chats of the same app.
#   python3 -I gen_chat.py <site-dir>
import os
import random
import sys

out = sys.argv[1]
rng = random.Random(99)
os.makedirs(out, exist_ok=True)
words = ("the a of to and in is it you that for on with as are this be at or have from an by not but what all were when we there "
         "can your which their said if will each about how up out them then she many some so these would other into has more her "
         "two like him see time could no make than first been its who now people my made over did down only way find use may water "
         "long little very after word called just where most know get through back much before go good new write our used me man too "
         "any day same right look think also around another came come work three must because does part even place well such here "
         "take why help put different away again off went old number great tell men say small every found still between name should "
         "home big give air line set own under read last never us left end along while might next sound below saw something thought "
         "both few those always show large often together asked house world going want school important until form food keep children").split()

def sentence(r, lo=6, hi=22):
    s = " ".join(r.choice(words) for _ in range(r.randrange(lo, hi)))
    return s[0].upper() + s[1:] + "."

js = ["'use strict';"]

# Translation tables: big apps ship every string in many languages.
js.append("const I18N = {")
for loc in range(30):
    js.append(f" l{loc}: {{")
    for k in range(1800):
        js.append(f"  k{k}: {sentence(rng, 3, 12)!r},")
    js.append(" },")
js.append("};")

# Highlighter keyword tables for 40 languages.
js.append("const LANGS = {")
for lang in range(40):
    kws = sorted({"".join(rng.choice("abcdefghijklmnopqrstuvwxyz") for _ in range(rng.randrange(2, 10))) for _ in range(320)})
    js.append(f" lang{lang}: new Set({kws!r}),")
js.append("};")
js.append("LANGS.js = new Set(['const','let','var','function','return','if','else','for','while','class','new','import','export','await','async','try','catch','throw']);")
js.append("LANGS.py = new Set(['def','return','if','elif','else','for','while','class','import','from','as','with','try','except','raise','yield','lambda','None','True','False']);")

# Feature modules: code that's shipped and compiled, mostly never run.
ops = ["+", "-", "*", "^", "|", "&"]
for i in range(7000):
    a, b = rng.choice(ops), rng.choice(ops)
    js.append(
        f"function feat{i}(x, y) {{ let s = {i}; for (let k = 0; k < {rng.randrange(3, 12)}; k++) {{ s = (s {a} (x + k)) {b} (y | {rng.randrange(1, 99)}); "
        f"if (s > {rng.randrange(1000, 99999)}) s = s % {rng.randrange(7, 997)}; }} return s; }}"
    )
js.append("const FEATURES = [" + ",".join(f"feat{i}" for i in range(7000)) + "];")

# Icon sprite as strings.
js.append("const ICONS = {")
for i in range(400):
    pts = " ".join(f"{rng.randrange(24)} {rng.randrange(24)}" for _ in range(rng.randrange(8, 30)))
    js.append(f" i{i}: 'M{pts}Z',")
js.append("};")

js.append(r"""
// --- a small virtual-DOM framework ---
function h(tag, props, ...kids) { return { tag, props: props || {}, kids: kids.flat(Infinity).filter((k) => k != null && k !== false) }; }
function create(v) {
  if (typeof v === 'string' || typeof v === 'number') return document.createTextNode(String(v));
  const el = document.createElement(v.tag);
  for (const [k, val] of Object.entries(v.props)) { if (k === 'class') el.className = val; else if (k.startsWith('on')) el.addEventListener(k.slice(2), val); else el.setAttribute(k, val); }
  for (const k of v.kids) el.append(create(k));
  v.el = el;
  return el;
}
function patch(parent, oldV, newV, index = 0) {
  const node = parent.childNodes[index];
  if (!node) { parent.append(create(newV)); return; }
  if (typeof oldV !== typeof newV || (typeof newV === 'string' ? oldV !== newV : oldV.tag !== newV.tag)) { parent.replaceChild(create(newV), node); return; }
  if (typeof newV === 'string') return;
  newV.el = node;
  const o = oldV.kids;
  const k = newV.kids;
  const common = Math.min(o.length, k.length);
  for (let i = 0; i < common; i++) patch(node, o[i], k[i], i);
  for (let i = common; i < k.length; i++) node.append(create(k[i]));
  for (let i = o.length - 1; i >= k.length; i--) node.childNodes[i] && node.childNodes[i].remove();
}

// --- markdown ---
function highlight(code, lang) {
  const kws = LANGS[lang] || LANGS.js;
  return code.split(/(\s+|[()[\]{};,.=+\-*/<>"'])/).map((t) => (kws.has(t) ? h('span', { class: 'kw' }, t) : /^\d+$/.test(t) ? h('span', { class: 'num' }, t) : /^["']/.test(t) ? h('span', { class: 'str' }, t) : t));
}
function inline(text) {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*)/).map((p) => (p.startsWith('`') ? h('code', null, p.slice(1, -1)) : p.startsWith('**') ? h('strong', null, p.slice(2, -2)) : p));
}
function markdown(src) {
  const out = [];
  const lines = src.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.startsWith('```')) {
      const lang = l.slice(3) || 'js';
      const code = [];
      while (++i < lines.length && !lines[i].startsWith('```')) code.push(lines[i]);
      out.push(h('pre', null, h('code', { class: 'lang-' + lang }, code.map((c) => [highlight(c, lang), '\n']))));
    } else if (l.startsWith('- ')) {
      const items = [];
      while (i < lines.length && lines[i].startsWith('- ')) items.push(h('li', null, inline(lines[i++].slice(2))));
      i--;
      out.push(h('ul', null, items));
    } else if (l.startsWith('|')) {
      const rows = [];
      while (i < lines.length && lines[i].startsWith('|')) rows.push(h('tr', null, lines[i++].split('|').slice(1, -1).map((c) => h('td', null, inline(c.trim())))));
      i--;
      out.push(h('table', null, rows));
    } else if (l.startsWith('## ')) out.push(h('h2', null, l.slice(3)));
    else if (l.trim()) out.push(h('p', null, inline(l)));
  }
  return out;
}

// --- the conversation, made from a seed so each chat is different ---
function rand(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
const W = WORDS;
function sent(r, lo, hi) { const n = lo + Math.floor(r() * (hi - lo)); const a = []; for (let i = 0; i < n; i++) a.push(W[Math.floor(r() * W.length)]); const s = a.join(' '); return s[0].toUpperCase() + s.slice(1) + '.'; }
function codeBlock(r) {
  const lang = r() < 0.5 ? 'js' : 'py';
  const lines = [];
  const n = 15 + Math.floor(r() * 40);
  for (let i = 0; i < n; i++) lines.push(lang === 'js' ? `  const v${i} = await fetch("/api/${W[i % W.length]}").then((x) => x.json()); if (v${i} > ${i}) return v${i};` : `    if value_${i} > ${i}: return compute("${W[i % W.length]}", value_${i})`);
  return '```' + lang + '\n' + lines.join('\n') + '\n```';
}
function answer(r) {
  const parts = ['## ' + sent(r, 3, 7)];
  for (let p = 0; p < 3 + Math.floor(r() * 4); p++) parts.push(sent(r, 12, 40) + ' Use `' + W[Math.floor(r() * W.length)] + '()` and **' + W[Math.floor(r() * W.length)] + '** here.');
  if (r() < 0.7) parts.push(codeBlock(r));
  if (r() < 0.5) parts.push(['- ' + sent(r, 4, 10), '- ' + sent(r, 4, 10), '- ' + sent(r, 4, 10)].join('\n'));
  if (r() < 0.3) parts.push(['| a | b | c |', '| ' + W[1] + ' | ' + W[2] + ' | ' + W[3] + ' |', '| ' + W[4] + ' | ' + W[5] + ' | ' + W[6] + ' |'].join('\n'));
  return parts.join('\n');
}

const chatId = Number(new URLSearchParams(location.search).get('c') || 1);
const r = rand(chatId * 7919);
const messages = [];
for (let i = 0; i < 80; i++) messages.push(i % 2 ? { role: 'assistant', text: answer(r) } : { role: 'user', text: sent(r, 6, 30) });
const chats = [];
for (let i = 0; i < 300; i++) chats.push({ id: i, title: sent(rand(i + 1), 3, 7) });

function msgView(m) {
  return h('article', { class: 'msg ' + m.role }, h('div', { class: 'who' }, m.role === 'user' ? 'You' : 'Assistant'), m.role === 'user' ? h('p', null, m.text) : markdown(m.text));
}
function view() {
  return h('div', { class: 'app' },
    h('nav', { class: 'side' }, h('button', { class: 'new' }, I18N.l0.k1), chats.map((c) => h('a', { class: c.id === chatId ? 'chat on' : 'chat', href: '?c=' + c.id }, h('svg', { viewBox: '0 0 24 24' }), c.title))),
    h('main', { class: 'thread' }, messages.map(msgView), h('div', { class: 'stream' }), h('form', { class: 'composer' }, h('textarea', { placeholder: I18N.l0.k2 }), h('button', null, I18N.l0.k3))));
}

const root = document.getElementById('root');
root.append(create(view()));
const stream = root.querySelector('.stream');

// Stream an answer in, re-rendering its markdown at each step as chat apps do.
const full = answer(rand(chatId * 31 + 5)) + '\n' + answer(rand(chatId * 31 + 6)) + '\n' + codeBlock(rand(chatId));
let pos = 0;
let cur = null;
function step() {
  pos = Math.min(full.length, pos + 24);
  const next = h('article', { class: 'msg assistant streaming' }, markdown(full.slice(0, pos)));
  if (cur) patch(stream, cur, next, 0); else stream.append(create(next));
  cur = next;
  if (pos < full.length) setTimeout(step, 4);
  else {
    const m = { role: 'assistant', text: full };
    messages.push(m);
    stream.replaceChildren(create(msgView(m)));
    let x = 0;
    for (let i = 0; i < FEATURES.length; i += 9) x += FEATURES[i](i, chatId) | 0;
    window.chatState = { messages, chats, x };
    requestAnimationFrame(() => requestAnimationFrame(() => { window.__ready = true; }));
  }
}
step();
""")

js.insert(1, "const WORDS = " + repr(words) + ";")
with open(f"{out}/chat.js", "w") as f:
    f.write("\n".join(js))

css = [
    "@font-face{font-family:ChatSans;src:url(fonts/DejaVuSans.ttf)}",
    "@font-face{font-family:ChatSans;font-weight:700;src:url(fonts/DejaVuSans-Bold.ttf)}",
    "@font-face{font-family:ChatMono;src:url(fonts/DejaVuSansMono.ttf)}",
    "body{margin:0;font:15px/1.5 ChatSans,sans-serif;background:#fff;color:#1d1d1f}",
    ".app{display:grid;grid-template-columns:260px 1fr;height:100vh}",
    ".side{overflow:auto;background:#f4f4f5;padding:8px}.chat{display:flex;gap:6px;padding:6px 8px;border-radius:8px;color:inherit;text-decoration:none;font-size:13px}.chat.on{background:#e4e4e7}.chat svg{width:14px;height:14px;flex:none}",
    ".thread{overflow:auto;padding:24px 15%}.msg{margin:0 0 24px}.msg.user p{background:#f4f4f5;border-radius:18px;padding:10px 16px;display:inline-block}",
    ".who{font-weight:700;font-size:13px;margin-bottom:4px}pre{background:#0d0d0d;color:#e6e6e6;border-radius:10px;padding:14px;overflow:auto;font:13px/1.45 ChatMono,monospace}",
    ".kw{color:#c792ea}.num{color:#f78c6c}.str{color:#c3e88d}code{font-family:ChatMono,monospace}table{border-collapse:collapse}td{border:1px solid #ddd;padding:4px 10px}",
    ".composer{position:sticky;bottom:0;display:flex;gap:8px;background:#fff;padding:12px 0}.composer textarea{flex:1;min-height:52px;border-radius:16px;border:1px solid #ddd;padding:12px}",
]
for i in range(2500):
    css.append(f".t{i} .u{i % 53}{{color:#{rng.randrange(0xFFFFFF):06x};margin:{rng.randrange(16)}px}}")
with open(f"{out}/chat.css", "w") as f:
    f.write("\n".join(css))

with open(f"{out}/chat.html", "w") as f:
    f.write("""<!doctype html><html><head><meta charset=utf-8><title>Test chat</title><link rel=stylesheet href=chat.css></head>
<body><div id=root></div><iframe src="http://127.0.0.2:8123/ad/ad.html" width=1 height=1 style="position:absolute;border:0;opacity:0" title="analytics"></iframe>
<script src=chat.js></script></body></html>""")

import shutil
if not os.path.exists(f"{out}/fonts/DejaVuSansMono.ttf"):
    os.makedirs(f"{out}/fonts", exist_ok=True)
    shutil.copy("/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf", f"{out}/fonts/DejaVuSansMono.ttf")
print(f"chat page written: chat.js {os.path.getsize(out + '/chat.js') / 1e6:.2f} MB, chat.css {os.path.getsize(out + '/chat.css') / 1e6:.2f} MB")
