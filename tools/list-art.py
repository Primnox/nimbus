"""Lays out every picture in a build on web pages, to look for a fox or a
Firefox or Mozilla logo that tools/rebrand-art.py doesn't know. Pictures that
file replaces, and Nimbus's own, are left out.

    python -I tools/list-art.py <installed or packaged Nimbus> <output folder>
"""

import hashlib
import html
import sys
import zipfile
from pathlib import Path

KINDS = {"svg", "png", "webp", "avif", "gif", "jpg", "ico"}
APP, OUT = Path(sys.argv[1]), Path(sys.argv[2])
OUT.mkdir(parents=True, exist_ok=True)
REPO = Path(__file__).resolve().parent.parent
ours = {hashlib.sha256(p.read_bytes()).digest() for p in (REPO / "firefox").rglob("*") if p.is_file()}

found = []
for jar in ("omni.ja", "browser/omni.ja"):
    with zipfile.ZipFile(APP / jar) as z:
        for name in z.namelist():
            kind = name.rsplit(".", 1)[-1].lower()
            if kind not in KINDS:
                continue
            data = z.read(name)
            digest = hashlib.sha256(data).digest()
            if digest in ours:
                continue
            ours.add(digest)
            (OUT / f"{len(found):04d}.{kind}").write_bytes(data)
            found.append((f"{len(found):04d}.{kind}", name))

cells = "".join(f'<figure><img src="{f}" loading="lazy"><figcaption>{html.escape(n)}</figcaption></figure>' for f, n in found)
(OUT / "index.html").write_text(
    "<!doctype html><meta charset=utf-8><title>Pictures</title><style>body{background:#9ab;font:10px sans-serif;display:grid;grid-template-columns:repeat(auto-fill,150px);gap:6px}"
    "figure{margin:0;background:#dde;padding:4px;word-break:break-all}img{display:block;height:100px;width:140px;object-fit:contain}</style>" + cells,
    encoding="utf-8",
)
print(f"{len(found)} pictures in {OUT / 'index.html'}")
