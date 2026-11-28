# Same-site tabs: a memory experiment

Scripts for [cross-tab-memory-research.md](../cross-tab-memory-research.md). They measure what tabs of one site cost with one process per tab against one process for the whole site, and what closing the background tabs frees. The browser is the Chromium that came with Playwright, on Linux. Nimbus couldn't be built or run where the experiment ran (section 11 of the report). The results are in section 10.

- `gen_site.py` writes the test site from nothing, so no outside code runs:
  - a 3 MB app script that builds a 30,000-item feed and runs its hot code until the JIT compiles it;
  - 120 distinct 480×270 thumbnails;
  - about 6,000 CSS rules;
  - two DejaVu web fonts;
  - an "ad" iframe from another site (`127.0.0.2`).
  It's about 6.7 MB in all.
- `gen_chat.py` adds a chat app to the same site (`chat.html?c=N`), again written from nothing. `N` picks the conversation, so tabs can show different chats of one app. It has:
  - 3.8 MB of script: a small UI framework, a markdown renderer, a code highlighter, translation tables for 30 languages and 7,000 feature functions;
  - a sidebar of 300 chats;
  - an 80-message conversation with about 30 highlighted code blocks;
  - an answer streamed in at the end, re-rendering its markdown at each step;
  - a hidden analytics iframe from another site.
  A tab ends with about 8,000 elements and 120 KB of text.
- `run.js` serves the site on `127.0.0.1:8123` and opens it in N tabs. A `{i}` in `--page` becomes the tab's number. It records every browser process's memory three times:
  - "loaded": 15 seconds after the last tab is ready;
  - "freed": after a garbage collection and a critical memory-pressure signal in every tab;
  - "slept": after closing every tab but the first, a stand-in for putting them to sleep.
- **How memory is counted.** Memory comes from `/proc/<pid>/smaps_rollup`. PSS counts a page shared by several processes once in all, split between them. USS counts only pages no other process has.
- **No zygote.** Chromium runs with `--no-zygote`, so each renderer starts fresh, as on Windows, rather than sharing pages forked from a zygote.
- `analyze.js` prints the medians.

```
python3 -I gen_site.py site
node run.js --tabs 1,3,5,10 --runs 3 --configs default,per-site --out results.jsonl
node run.js --page blank.html --tabs 1,10 --runs 3 --configs default,per-site --settle 10 --out blank.jsonl
node analyze.js results.jsonl blank.jsonl
python3 -I gen_chat.py site
node run.js --page 'chat.html?c={i}' --tabs 1,2,4,8 --runs 3 --configs default,per-site --out chat-diff.jsonl
node run.js --page 'chat.html?c=1' --tabs 2,8 --runs 3 --configs default,per-site --out chat-same.jsonl
node analyze.js chat-diff.jsonl
node analyze.js chat-same.jsonl
```

`blank.html` is a one-line page; put it in `site/` first:

```
<!doctype html><meta charset=utf-8><title>blank</title><p>blank</p><script>window.__ready = true</script>
```

The same site works for Nimbus on Windows. Serve it with `python -m http.server 8123 --bind 0.0.0.0 --directory site`, then run:

```
node tools/test-memory.js --sites http://127.0.0.1:8123/app.html
```

Windows sends all of `127.0.0.0/8` to loopback, so the ad iframe on `127.0.0.2` works there too.

`results.jsonl` (heavy page), `blank.jsonl` (near-empty page), `chat-diff.jsonl` (chat app, a different conversation per tab) and `chat-same.jsonl` (the same conversation in every tab) are the raw measurements from 2026-11-03: Chromium 153.0.8010.12 on a 4-CPU, 16 GB Linux container.
