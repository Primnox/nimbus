# Generates a heavy, video-site-like test page, all from this script:
# a ~3.5 MB app script that builds a feed and runs its hot paths, 120 distinct
# thumbnails, ~6000 CSS rules, two web fonts and one cross-site "ad" iframe.
#   python3 -I gen_site.py <out-dir>
import os
import random
import shutil
import sys

from PIL import Image, ImageDraw

out = sys.argv[1]
rng = random.Random(1234)
os.makedirs(f"{out}/img", exist_ok=True)
os.makedirs(f"{out}/ad", exist_ok=True)
os.makedirs(f"{out}/fonts", exist_ok=True)

# Thumbnails: distinct pictures, so no two decode to the same pixels.
for i in range(120):
    w, h = 480, 270
    im = Image.new("RGB", (w, h), (rng.randrange(256), rng.randrange(256), rng.randrange(256)))
    d = ImageDraw.Draw(im)
    for _ in range(40):
        x0, y0 = rng.randrange(w), rng.randrange(h)
        x1, y1 = x0 + rng.randrange(20, 200), y0 + rng.randrange(20, 150)
        col = (rng.randrange(256), rng.randrange(256), rng.randrange(256))
        (d.ellipse if rng.random() < 0.5 else d.rectangle)([x0, y0, x1, y1], fill=col)
    d.text((12, 12), f"video {i}", fill=(255, 255, 255))
    im.save(f"{out}/img/t{i}.jpg", quality=85)

ad = Image.new("RGB", (300, 250), (240, 200, 60))
ImageDraw.Draw(ad).text((20, 110), "an advert", fill=(0, 0, 0))
ad.save(f"{out}/ad/ad.jpg", quality=85)
with open(f"{out}/ad/ad.html", "w") as f:
    f.write("<!doctype html><meta charset=utf-8><body style='margin:0'><img src='ad.jpg' width=300 height=250>"
            "<script>let n=0;const junk=[];for(let i=0;i<20000;i++){junk.push({i,s:'ad'+i});n+=i%7}window.adState=junk;</script>")

for name in ("DejaVuSans.ttf", "DejaVuSans-Bold.ttf"):
    shutil.copy(f"/usr/share/fonts/truetype/dejavu/{name}", f"{out}/fonts/{name}")

# CSS: a framework's worth of rules.
props = ["color", "background-color", "border-color"]
css = [
    "@font-face{font-family:AppSans;src:url(fonts/DejaVuSans.ttf)}",
    "@font-face{font-family:AppSans;font-weight:700;src:url(fonts/DejaVuSans-Bold.ttf)}",
    "body{font-family:AppSans,sans-serif;margin:0;background:#f7f7f7}",
    ".grid{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;padding:12px}",
    ".card img{width:100%;aspect-ratio:16/9;display:block;border-radius:8px}",
    ".card h3{font-weight:700;font-size:14px;margin:6px 0}",
    ".comments li{padding:6px 12px;border-bottom:1px solid #ddd}",
]
for i in range(6000):
    css.append(f".c{i} .x{i % 97} > .y{i % 31}{{{rng.choice(props)}:#{rng.randrange(0xFFFFFF):06x};margin:{rng.randrange(20)}px {rng.randrange(20)}px;padding:{rng.randrange(12)}px}}")
with open(f"{out}/app.css", "w") as f:
    f.write("\n".join(css))

# The app script: data tables, many functions and classes, then start-up work
# that builds the feed, renders it and runs hot code until the JIT kicks in.
words = ["alpha", "bravo", "cloud", "delta", "echo", "field", "glide", "harbor", "index", "jungle", "kite", "lumen", "meadow", "nimbus", "orbit", "pixel", "quartz", "river", "stream", "tide"]
js = ["'use strict';", "const WORDS = ["]
for i in range(20000):
    js.append(" " + repr(" ".join(rng.choice(words) for _ in range(rng.randrange(4, 14)))) + ",")
js.append("];")
ops = ["+", "-", "*", "^", "|", "&"]
NF = 9000
for i in range(NF):
    a, b = rng.choice(ops), rng.choice(ops)
    js.append(
        f"function f{i}(x, y) {{ let s = {i}; for (let k = 0; k < {rng.randrange(3, 12)}; k++) {{ s = (s {a} (x + k)) {b} (y | {rng.randrange(1, 99)}); "
        f"if (s > {rng.randrange(1000, 99999)}) s = s % {rng.randrange(7, 997)}; }} return s + WORDS[(x + {i}) % WORDS.length].length; }}"
    )
for i in range(800):
    js.append(
        f"class Model{i} {{ constructor(id) {{ this.id = id; this.title = WORDS[id % WORDS.length]; this.tags = [id % 13, id % 7, {i}]; this.views = id * {i + 1}; }} "
        f"score() {{ return f{i % NF}(this.id, this.views) + this.tags.length; }} "
        f"label() {{ return this.title.slice(0, {rng.randrange(5, 30)}) + '#' + this.id; }} }}"
    )
js.append("const MODELS = [" + ",".join(f"Model{i}" for i in range(800)) + "];")
js.append("const FUNCS = [" + ",".join(f"f{i}" for i in range(NF)) + "];")
js.append("""
function start() {
  const feed = [];
  for (let i = 0; i < 30000; i++) {
    const M = MODELS[i % MODELS.length];
    const m = new M(i);
    m.related = [i + 1, i + 2, i + 3].map((r) => ({ r, w: WORDS[r % WORDS.length] }));
    feed.push(m);
  }
  let hot = 0;
  for (let round = 0; round < 60; round++) {
    for (let i = 0; i < FUNCS.length; i += 7) hot += FUNCS[i](round, i) | 0;
    for (let i = 0; i < 3000; i++) hot += feed[i].score() | 0;
  }
  const grid = document.querySelector('.grid');
  for (let i = 0; i < 120; i++) {
    const card = document.createElement('div');
    card.className = 'card c' + i;
    card.innerHTML = `<img src="img/t${i}.jpg" alt=""><h3>${feed[i].label()}</h3><p>${WORDS[i * 37 % WORDS.length]}</p>`;
    grid.append(card);
  }
  const list = document.querySelector('.comments');
  for (let i = 0; i < 1500; i++) {
    const li = document.createElement('li');
    li.className = 'c' + (i * 3 % 6000);
    li.textContent = WORDS[(i * 11) % WORDS.length] + ' ' + feed[i].label();
    list.append(li);
  }
  window.appState = { feed, hot };
  requestAnimationFrame(() => requestAnimationFrame(() => { window.__ready = true; }));
}
start();
""")
with open(f"{out}/app.js", "w") as f:
    f.write("\n".join(js))

with open(f"{out}/app.html", "w") as f:
    f.write("""<!doctype html><html><head><meta charset=utf-8><title>Test video site</title>
<link rel=stylesheet href=app.css></head><body>
<header style="padding:12px;font-weight:700">Test video site</header>
<main><div class=grid></div><iframe src="http://127.0.0.2:8123/ad/ad.html" width=300 height=250 style="border:0"></iframe>
<ul class=comments></ul></main>
<script src=app.js></script></body></html>""")

total = sum(os.path.getsize(os.path.join(dp, fn)) for dp, _, fns in os.walk(out) for fn in fns)
print(f"site written: {out}, {total / 1e6:.1f} MB, app.js {os.path.getsize(out + '/app.js') / 1e6:.2f} MB, app.css {os.path.getsize(out + '/app.css') / 1e6:.2f} MB")
