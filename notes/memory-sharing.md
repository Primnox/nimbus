# Tabs of the same site share memory

Nimbus runs all tabs of one site in one process, so they share what the site's pages have in common. Settings shows each open site with its memory and can put its background tabs to sleep. This page covers what the feature does, how it works, what it costs and how to check it. The research behind it is in [cross-tab-memory-research.md](cross-tab-memory-research.md).

Status: in the source since 2026-11-03 (commit `497393a`). Memory for each tab, sleeping by itself and giving memory back while you're away came with 1.0.13.

## What you see

Settings, Tabs, **Memory and speed** has a new switch:

- **Tabs of the same site share memory.** It's on by default. Turning it off goes back to Firefox's behaviour, which gives a site up to 4 processes. The change applies to tabs opened afterwards; tabs already open stay in their processes until they're reopened or reloaded into a new one.
- It replaces "Pages that can run at once". That row set `dom.ipc.processCount`, which with Fission only sizes the shared process for pages whose site can't be worked out. It never controlled how many processes a site used.

- **Put tabs to sleep when you haven't used them for** an hour, or another time from 15 minutes to 12 hours, or never. Besides the tabs the Sleep buttons leave awake (below), tabs on a call or sharing the screen, tabs still loading, and sites allowed to send notifications stay awake: a sleeping mail or chat tab couldn't tell you anything.

- **Give memory back while you're in another app.** After two minutes with another program in front, or five without anyone touching the PC, Nimbus frees what it and its pages only keep to be quick: decoded images, caches, leftovers and the spare processes. No tab closes or reloads. It waits while something is playing or a call is on, and does it again every half hour you're away. Pressing Back afterwards may load the earlier page again.

Settings, Tabs, **Memory by site and tab** is a new card:

- **The first line** says how much memory Nimbus uses in all, and how much of it is the tabs'.
- **What each line shows.** Each open site has a line with its tabs, the processes they run in, how many tabs are asleep, and their memory. Under a site with several tabs, each tab has a line of its own. The list is sorted by memory, refreshed every 5 seconds while Settings is in view, and stops at 12 sites and 10 tabs of a site.
- **Where the figures come from.** Each tab's page is weighed in its own process: its scripts' data, its elements and its styles. What a process holds besides its pages, like the site's code and images, is split evenly between the tabs using it. So the tabs add up to what about:processes shows (commit size on Windows), and nothing is counted twice. A frame from another site, like an embedded video, counts for the tab it's in.
- **Pointing at a tab** shows its memory in the card that opens.
- **Sleep** puts one tab, a site's background tabs, or all of them to sleep. What's typed and how far the page is scrolled are saved first. They stay in the tab strip and load again when selected. These tabs stay awake:
  - the tab in view;
  - pinned tabs, split-view tabs and tabs playing sound or in picture-in-picture;
  - tabs that would ask before closing, such as a half-written form;
  - pages Firefox can't unload, like about: pages.
- **Private windows aren't listed**, so their sites never show in a normal window.

## How it works

**The pref.** `firefox/browser/branding/nimbus/pref/firefox-branding.js` sets `dom.ipc.processCount.webIsolated` to 1; Firefox's own default is 4.

**How Firefox places a tab.** When a tab opens, Gecko gives the page a remote type such as `webIsolated=https://chatgpt.com`. The container and private-window ids are part of it. Each remote type has its own pool of processes, and a new tab joins an existing process only when the pool has reached its limit (`ContentParent::MinTabSelect`). So with the limit at 4, two ChatGPT tabs get two processes, each building its own copy of the site's code, styles, fonts and images. With the limit at 1, they share one. Gecko reads the pref each time it places a tab, so the switch works without a restart.

**What the site's tabs share in one process, and what stays per tab:**

| Shared by the site's tabs | Kept for each tab |
|---|---|
| Script source text and bytecode | The page's DOM and layout |
| Parsed stylesheets | The tab's JS zone: its objects and JIT code |
| Downloaded and decoded images | Its own state (the conversation, the feed) |
| Web fonts | |
| The process itself and its JS engine | |

The HTTP cache, network connections, the GPU process and video decoding were already shared by every tab.

**What stays apart, as before:**

- **Other sites.** They always run in their own processes. The site is Fission's security boundary, and this change doesn't cross it.
- **Container tabs and private windows.** They have processes of their own, even for the same site, because those ids are part of the remote type.
- **Pages that isolate themselves** (COOP+COEP) and sites with the JIT turned off. They get processes of their own too.

**Memory by site and tab** is `firefox/browser/nimbus/content/NimbusSites.sys.mjs`:

- `usage()` groups every tab in normal windows by site (`Services.eTLD.getBaseDomain`; an IP address or `localhost` is its own site). It weighs each awake tab's pages with `nsIMemoryReporterManager.sizeOfTab`, through a small actor in the page's process (`NimbusMemoryChild`), and divides the processes' memory from `ChromeUtils.requestProcInfo()` between them. A page's weight is kept for 30 seconds, because weighing a big page takes a moment. A tab with no `linkedPanel` is asleep.
- `putToSleep(tab)` calls `gBrowser.prepareDiscardBrowser`, which saves the tab's state, and then `gBrowser.discardBrowser`, the way Firefox's own `TabUnloader` does. `sleep(site)` does that for each background tab that `canSleep` allows, and `NimbusTabCleanup.doze()` once a minute for the tabs that have gone unused long enough.
- `NimbusTabCleanup.keepUnder()` holds the limit in `nimbus.memory.limitMB` (0 is off, and then nothing is measured). Once a minute it asks for the total, which takes about 2 ms. Over the limit it frees caches, then puts the longest-unused tabs to sleep, one to four at a time, waiting for the total to stop falling in between, until it's a tenth below. Tabs used in the last five minutes stay. When nothing more may sleep it rests five minutes, and Settings says so.
- On battery (`gNimbus.saving()`), `doze()` uses a quarter of the time set, and `gNimbus.motion()` is off.
- `group()` and `canSleep()` are plain functions, so they can be checked without a browser.

The card is `sitesCard()` in `settings-browsing.mjs`, styled by `.memory-sites` and `.site-mem` in `settings.css`.

## What it costs

- **A busy tab can slow the site's other tabs.** They share one main thread. This is why Firefox picked 4 after a Nightly experiment comparing 1 with 4 ([bug 1727158](https://bugzilla.mozilla.org/show_bug.cgi?id=1727158)).
- **A crash takes down all of that site's tabs**, not just one.
- **Background tabs of a site lose some priority handling.** The process counts as in the foreground while any one of its tabs is selected, so Firefox can't lower the priority of the others.
- **Sleeping one tab frees only its own page** when its site shares a process; the process stays for the others. Sleeping several still gives nearly everything back (see below).

## What it saves

In Nimbus 1.0.13 itself, measured on Linux (resident memory, medians of 3 runs, `tools/test-memory.js` on the chat app from `gen_chat.py`):

| Tabs of the chat app | Up to 4 processes | One process for the site | Saved |
|---|---|---|---|
| 2 | 165 MB | 123 MB | 42 MB (25%) |
| 8 | 462 MB | 355 MB | 107 MB (23%) |

- **Sleeping 7 of 8 tabs** took the shared process from 455 MB to 83 MB within half a minute (2 runs).
- **Giving memory back while away**, with six different sites open and 90 seconds of quiet first: 829 MB to 710 MB for the whole browser (14%), 721 MB 40 seconds later, 785 MB after visiting every tab again. It took 0.2 seconds (4 runs with different settings, 707 to 712 MB).
- **A limit of 1 GB**, with 14 sites of 80 MB each open: 1,811 MB to 838 MB in half a minute, with 9 tabs asleep (1 run). Freeing caches alone gave 390 MB of it.

Commit size on Windows differs from resident memory on Linux, so expect other figures there.

The earlier figures below are from Chromium 153. Section 10 of the research report has the details.

| Test page | Tabs | A process per tab | One process for the site | Saved |
|---|---|---|---|---|
| Chat app, a different conversation per tab | 2 | 714 MB | 648 MB | 66 MB |
| Chat app, a different conversation per tab | 8 | 1,349 MB | 857 MB | 492 MB (36%) |
| Heavy video-site page | 10 | 1,414 MB | 969 MB | 445 MB (31%) |

- **The second chat tab cost 44% less:** 83 MB in a shared process against 147 MB in a process of its own.
- **It's the app that's duplicated, not the text.** The same conversation in every tab gave nearly the same figures.
- **Nimbus saves somewhat less than this**, as measured above. Chromium's tabs in one process share one JS heap, while Gecko keeps a separate JS zone for each tab.
- **Sleeping background tabs saves more still.** Closing 9 of 10 tabs (a stand-in for sleeping them) cut memory by 67%. Sharing and sleeping overlap: once the background tabs are asleep, the process setting matters little.

## Checking it

- `node tools/test-sites.js` drives the Windows build. It runs the browser from `NIMBUS_EXE`; `NIMBUS_PORT` and `NIMBUS_SITE_PORT` set its ports. It checks:
  - the default;
  - that three tabs of a local site land in one process;
  - that Memory by site counts the site once;
  - that Sleep sends the two background tabs to sleep;
  - the Settings rows;
  - that turning the switch off spreads new tabs over separate processes, and that turning it on again works.
- `node tools/test-tidy.js` checks that memory is given back only while you're away, that no page reloads, and that it waits while something is playing.
- `node tools/test-memory.js` measures memory with each process setting. To measure Nimbus on the same test pages as the Chromium figures:
  ```
  python -I notes/cross-tab-memory/gen_site.py site
  python -I notes/cross-tab-memory/gen_chat.py site
  python -m http.server 8123 --bind 0.0.0.0 --directory site
  node tools/test-memory.js --sites "http://127.0.0.1:8123/chat.html?c=1"
  ```
- **By hand:** open two tabs of one site, then open `about:processes`. They should be under one process. Then compare with Settings, Tabs, Memory by site.

## Next

These are from the research, in order:

1. **Tried and left out:**
   - `dom.memory.memory_pressure_on_background` at 1 and at 2 saved 1 to 2 MB of 829 MB with six sites open.
   - One spare process instead of three (`dom.ipc.processPrelaunch.fission.number`) saved 30 MB, but opening four new sites at once took 4.0 seconds instead of 2.8. That's one run each, so measure it again before relying on it.
2. **Set the per-site limit from installed RAM**, as Chrome does. For example, 1 on small machines and 2 on large ones.
