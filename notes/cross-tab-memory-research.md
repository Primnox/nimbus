# Sharing memory across tabs and windows: research

Date: 2026-11-03
Subject: for the "cross-tab shared runtime" idea (browser-level, engine-level and website-level sharing): what Gecko already shares between tabs and windows, where it still keeps duplicate copies, what Mozilla, Chrome, Edge and Safari have learned, and what Nimbus can change.
Base: Firefox `161.0a1` (Nightly) at `cfa0508a` (`patches/BASE`). Every Gecko path below is at that commit: `https://github.com/mozilla-firefox/firefox/blob/cfa0508a3bcffb86d3f4a5dadf3f97199e025a6e/<path>`. Line numbers are at that commit.
Type: Gecko source reading, web research (section 13 lists the sources) and one experiment in Chromium (section 10). Nimbus itself wasn't built, run or measured. Its figures will come from `tools/test-memory.js` (section 9).

---

## 1. Summary

1. **Gecko already has most of the proposed architecture.** The "Website Instance Manager" exists. Every page gets a *remote type*, such as `webIsolated=https://youtube.com` plus the container and private-window ids. Each remote type has its own pool of content processes (`dom/ipc/ContentParent.cpp`). The "Shared Resource Layer" exists too. The HTTP cache and network connections live in the parent process. Video is decoded in one RDD process, and drawing happens in one GPU process. Inside each content process, every page shares the image, stylesheet, script and font caches.

2. **The biggest lever is one pref: how many processes one site's tabs may use.** `dom.ipc.processCount.webIsolated` is 4 on desktop (`modules/libpref/init/all.js:1873-1878`). A new tab joins an existing process for its site only when every process the site has already holds a tab and the site has used all 4. So five YouTube tabs run in four processes, and each process builds its own copy of everything in section 3 that's shared only within a process.
   - **At 1, all five share one process,** and the website-level table from the proposal comes true. Script source text and bytecode, images, stylesheets and fonts are then held once for the site. Each tab still keeps its own JS zone: its DOM, its JS objects and its JIT code (section 3).
   - **Isolation stays intact.** Fission's boundary is the site, so other sites still get their own processes. Container and private tabs stay apart because those ids are part of the key.
   - **Mozilla chose 4 on purpose.** It came after a Nightly experiment that compared 1 with 4, in [bug 1727158](https://bugzilla.mozilla.org/show_bug.cgi?id=1727158). Mozilla's own description ([bug 1742892](https://bugzilla.mozilla.org/show_bug.cgi?id=1742892)) is that 1 uses fewer processes at some cost to responsiveness.
   - **Chrome ran the same trade** as its ["process sharing" experiment](https://developer.chrome.com/blog/process-sharing-experiment).

3. **An empty process is cheap; the site's data in it is what's duplicated.** In 2020, Mozilla's MemShrink engineer measured an empty content process at 11.5 MB on Windows, down from 21.5 MB in 2018 ([MemShrink post](https://paul.bone.id.au/blog/2020/09/25/memshrink/)). So three fewer processes save little in base cost. The real saving is what each process builds for the site: parsed scripts, decoded images, stylesheets and fonts. The Chromium experiment (section 10) agrees. A process cost about 23 MB on its own, but each extra tab of a heavy page cost 103 MB in its own process against 54 MB in a shared one.

4. **Putting idle tabs to sleep is the proven big lever elsewhere.**
   - Chrome says Memory Saver cuts its memory use by up to 30% ([9to5Google](https://9to5google.com/2022/12/08/google-chrome-memory-energy-saver/)).
   - At launch, Microsoft said Edge's sleeping tabs cut memory use by 32% on average ([Edge blog](https://blogs.windows.com/msedgedev/?p=24627)).
   - Nimbus's `NimbusTabCleanup` closes idle tabs instead.
   - On Windows, Firefox unloads tabs only when Windows reports low memory *and* less than 200 MB of commit space is left (`browser.low_commit_space_threshold_mb`, `StaticPrefList.yaml:1832`). That's a crash guard, not a saving.
   - Firefox 140 added "Unload Tab" to the tab menu ([support article](https://support.mozilla.org/hsb/kb/unload-tabs-reduce-memory-usage-firefox)). It's on at this base (`browser.tabs.unloadTabInContextMenu`), but only by hand.

5. **Engine-level work (level B) can't be done in the current build.** `firefox/mozconfig` has `--enable-artifact-builds`. That means `xul.dll` and the rest of Gecko, SpiderMonkey, networking and WebRender are Mozilla's prebuilt Nightly binaries (see `browser-update-audit.md` §1.6). Nimbus can change prefs and privileged JavaScript, but nothing written in C++ or Rust. Any change to SpiderMonkey or to how processes are picked needs a full compiled build first.

6. **Sharing compiled JavaScript across processes saves CPU time, not RAM.** Gecko already reuses compiled JS bytecode and compiled WebAssembly across tabs and processes by storing them in the HTTP cache on disk. Each process still loads its own copy into memory. Only Gecko's own built-in ("self-hosted") JavaScript is held once in shared memory for every process. Chrome works the same way: its code cache is on disk, keyed by the script's URL and the top-level site ([V8 blog](https://v8.dev/blog/code-caching-for-devs), [Chromium source](https://chromium.googlesource.com/chromium/src/+/HEAD/content/browser/code_cache/generated_code_cache.cc)).

7. **Nimbus's "Pages that can run at once" setting doesn't do what its label says.** It writes `dom.ipc.processCount` (`firefox/browser/nimbus/content/settings-browsing.mjs:160-167`). With Fission on, that pref only sizes the shared `web` pool, which is used when a page's site can't be worked out. Site processes read `dom.ipc.processCount.webIsolated` instead (`ContentParent.cpp:736-755`). Mozilla filed [bug 1742892](https://bugzilla.mozilla.org/show_bug.cgi?id=1742892) to replace the same "Content process limit" control for this reason.

8. **Nobody publishes the number Nimbus needs, so I measured it in Chromium** (section 10). Searches of Mozilla's bugs, Chrome's experiment post and community tuning guides found no controlled measurement. Mozilla's own description of the trade is qualitative: fewer processes, some cost to responsiveness. The experiment used ten tabs of a heavy test page in Chromium 153:
   - One process for the site used 31% less memory than a process per tab: 969 MB against 1,414 MB.
   - Closing nine of the ten tabs, a stand-in for sleeping them, cut it by 67%, to 462 MB.
   - On a chat-app test page, the second chat tab cost 44% less when it shared the first one's process (83 MB against 147 MB). That held whether the tabs showed the same conversation or different ones.
   - Gecko keeps each tab's JS heap apart even in a shared process, so Nimbus will likely save less than 31% from sharing. `tools/test-memory.js` gives Nimbus's own figure.

9. **Don't add OS-level memory deduplication.** Merging identical pages between processes gives web pages a timing side channel. The "Dedup Est Machina" research used it to take over Microsoft Edge from JavaScript ([VUSec](https://vusec.net/projects/dedup-est-machina)). Gecko shares memory only by having the parent write the data once and hand it out read-only. That's the pattern to copy.

## 2. How Gecko places a tab in a process

```
open a tab at https://www.youtube.com/watch?v=...
  |
  |- dom/ipc/ProcessIsolation.cpp   IsolationOptionsForNavigation()
  |    fission.webContentIsolationStrategy = 1  (isolate every site)
  |    remote type = webIsolated=https://youtube.com
  |                  + userContextId (container) + privateBrowsingId
  |    If a frame in the same browsing-context group already shows this
  |    site, use its process (pages and their openers and iframes stay together).
  |
  `- dom/ipc/ContentParent.cpp      GetUsedBrowserProcess() -> MinTabSelect()
       pool = processes already running this remote type
       max  = dom.ipc.processCount.webIsolated            (4 on desktop)
       tab:    if every process in the pool already hosts a tab, and pool < max
                 -> start a new one (or take one of the 3 prelaunched spares)
               else -> use the process with the fewest tabs
       iframe: use an existing process if the site has one
               (browser.tabs.remote.subframesPreferUsed = true)
```

Five YouTube tabs opened from the address bar or from bookmarks (each tab is its own browsing-context group):

| Tab | `webIsolated` = 4 (today) | `webIsolated` = 1 |
|---|---|---|
| 1 | process A | process A |
| 2 | process B (new) | A |
| 3 | process C (new) | A |
| 4 | process D (new) | A |
| 5 | A (fewest tabs) | A |

Notes from the code:

- **Links opened with an opener** stay in their opener's process either way (`ProcessIsolation.cpp:888-950`). Links opened with `noopener`, as most `target=_blank` links now are, go through the table above.
- **Iframes already prefer an existing process.** This is `browser.tabs.remote.subframesPreferUsed` = true (`StaticPrefList.yaml:2267`; `docshell/base/CanonicalBrowsingContext.cpp:2886-2894`). A cross-site iframe, such as an ad or an embed, joins any process its site already has, and starts one only when there's none. Mozilla designed it this way in [bug 1726865](https://bugzilla.mozilla.org/show_bug.cgi?id=1726865): new top-level sites prefer a new process for responsiveness, and new iframes prefer an existing one to save memory. So the per-site limit mostly matters for tabs.
- **Service and shared workers join a process the site already has.** `RemoteWorkerManager::LaunchNewContentProcess` asks for a process with `aPreferUsed = true` (`dom/workers/remoteworkers/RemoteWorkerManager.cpp:466-489`). So a site's service worker doesn't add a process when one of its tabs is open.
- **The pref is read every time a tab is placed.** `GetMaxProcessCount` calls `Preferences::GetInt` and doesn't use a mirrored static pref (`ContentParent.cpp:746-749`). So changing it while Nimbus runs affects the next tab, with no restart. Tabs that are already open stay where they are.
- **Spare processes.** Gecko keeps 3 spare processes started in advance (`dom.ipc.processPrelaunch.fission.number`, `StaticPrefList.yaml:3761`), and fewer on machines with under 4096 MB of memory (`dom.ipc.processPrelaunch.lowmem_mb`). Each spare costs a process's base memory before any page loads in it.
- **Pages that never mix.** Sites with the JIT turned off get their own remote type (`ProcessIsolation.cpp:954`). COOP+COEP pages get `webCOOP+COEP=` processes. Neither mixes with ordinary pages of the same site.
- **The keys include containers and private windows.** A remote type carries `userContextId` and `privateBrowsingId` (`dom/ipc/RemoteType.cpp:30-37`), and pools are keyed by the whole remote type. YouTube in a "Work" container and YouTube in a private window never share a process with ordinary YouTube tabs.

## 3. What Gecko already shares

| Resource | Where it lives | Shared between | Kept apart by | Source / default |
|---|---|---|---|---|
| HTTP cache (memory and disk) | parent process | all tabs, all processes | top-level site (network partitioning); private windows | `browser.cache.memory.capacity` = -1, sized automatically (`StaticPrefList.yaml:1167`) |
| Connections, DNS | parent / socket process | all tabs | top-level site; private windows | `privacy.partition.network_state.*` |
| Compiled JS bytecode | stored with the script's HTTP cache entry, on disk | all processes. A script is saved after it has been loaded several times (strategy 0 = 4 loads) | same as the HTTP cache | `dom.script_loader.bytecode_cache.enabled` = true, `.strategy` = 0 (`StaticPrefList.yaml:4874-4899`); `dom/script/ScriptLoader.cpp:843` |
| Compiled WebAssembly | stored with the module's HTTP cache entry, tagged `wasm-<build id>` | all processes | same as the HTTP cache | `javascript.options.wasm_caching` = true (`StaticPrefList.yaml:10134`); `dom/fetch/FetchUtil.cpp:676-694` |
| Parsed scripts in memory (stencils) | each content process (`SharedScriptCache`) | pages in the same process | URL + partition principal + loader principal + CORS mode + referrer policy | `dom.script_loader.experimental.navigation_cache` = on in Nightly builds (`StaticPrefList.yaml:4972`). Mozilla enabled it outside Nightly behind a pref in Firefox 151 ([bug 2024970](https://bugzilla.mozilla.org/show_bug.cgi?id=2024970)); `dom/script/SharedScriptCache.cpp:32-49` |
| Gecko's built-in JS (self-hosted) | read-only shared memory that the parent creates | all content processes | read-only | `javascript.options.self_hosted.use_shared_memory` = true (`StaticPrefList.yaml:10201`); `js/xpconnect/src/XPCSelfHostedShmem.cpp:40-60` |
| JS engine: runtime, atoms, script source text and bytecode | one per content process. Source text is in a process-wide `SharedImmutableStringsCache`. Bytecode (`SharedImmutableScriptData`) sits in a runtime-wide table, reference-counted per script that uses it | every page in that process | | `js/src/vm/SharedImmutableStringsCache.h`; `js/src/vm/SharedStencil.h:635-644`; `js/src/vm/Runtime.h:908` |
| JS zone: GC heap, objects, shapes, JIT code | one zone per top-level page. Iframes in the same process join their in-process ancestor's zone | not shared between tabs, even same-site tabs in one process | | `SelectZone`, `dom/base/nsGlobalWindowOuter.cpp:2015-2051`. JIT code: each `JitZone` has its own executable allocator (`js/src/jit/JitZone.h:69-92`) |
| Stylesheets | each content process (`SharedStyleSheetCache`) | pages in the same process | URL + principal + partition | `layout/style/SharedStyleSheetCache.cpp` |
| The browser's own built-in stylesheets | read-only shared memory | all processes | read-only | `layout.css.shared-memory-ua-sheets.enabled` = true (`StaticPrefList.yaml:12075`) |
| Images: downloaded files and decoded frames | each content process: `imgLoader` (one for normal windows, one for private ones) plus `SurfaceCache` | pages in the same process | URL + partition principal. Private windows use their own loader | `image/imgLoader.cpp:1249-1277`. `image.cache.size` = 20 MB of unused files. Decoded frames are limited to 2024 MB or ¼ of RAM (`StaticPrefList.yaml:9389-9405`) |
| Decoded images on screen | memory shared between the content process and the GPU process | that content process and the GPU process | | `image.mem.shared.unmap.*` (`StaticPrefList.yaml:9359-9375`) |
| System font list | read-only shared memory that the parent creates | all processes | read-only | `gfx/thebes/SharedFontList.cpp` |
| Web fonts (`@font-face`) | each content process | pages in the same process | | The font files are also in the HTTP cache |
| Glyphs, textures, compositing | GPU process (WebRender) | all tabs, all windows | | `layers.gpu-process.enabled` = true on Windows (`StaticPrefList.yaml:10691`). `gfx.webrender.trim-paused-renderers.mode` = 2 frees render memory for paused windows (`:8326`) |
| Canvas 2D | GPU process | all tabs | | `gfx.canvas.remote` = true |
| Video decoding; audio decoding | RDD process; utility processes | all tabs | | `media.rdd-process.enabled`, `media.utility-process.enabled` = true |
| Media download cache | each content process. Files under 8 MB are kept in memory, up to 512 MB or 5% of RAM in all. Larger files go to a file-backed cache | each media element has its own stream, unless it's a clone | | `dom/media/MediaCache.cpp`; `StaticPrefList.yaml:12537-12554` |
| Back/forward pages (bfcache) | each tab | not shared | | `browser.sessionhistory.max_total_viewers` = -1, set from RAM (`all.js:174`) |
| Trimming a process when it goes to the background | each content process | | | `dom.memory.memory_pressure_on_background` = 0 (off). At 1 it frees the allocator's dirty pages; at 2 and 3 it also sends memory-pressure (`StaticPrefList.yaml:4049`; `dom/ipc/ContentChild.cpp:2929`) |

The pattern: anything shared **across processes** is either in the parent process (network, HTTP cache), in a service process (GPU, RDD, utility), on disk (bytecode, WebAssembly), or in read-only shared memory (built-in JS, built-in stylesheets, the font list). Everything else is shared only **within** one content process. That's why process placement decides how much a website's tabs can share. Chrome's V8 follows the same line: its read-only heap is shared by the isolates inside one process, not between processes ([V8 source](https://android.googlesource.com/platform/external/v8/+/6e1e26aaeffbc3b396c54fc4f3d2605b9d4cab67/src/heap/read-only-heap.cc)).

## 4. Where memory is still duplicated

Ranked by how likely it is to matter, before measuring:

1. **Caches built again in each process.** These are parsed scripts, decoded images (thumbnails, avatars, icons), parsed CSS and web fonts. Same-site tabs in different processes each read the same bytes from the shared HTTP cache, then each decodes and parses its own copy.
2. **Each page's own JS zone.** This is real per-tab state, such as YouTube's app objects, player and feed, plus the JIT code compiled for them. Gecko gives every top-level page its own zone even when same-site tabs share a process, so it isn't shared and can't be shared safely. It can only shrink when the tab is unloaded. On single-page apps it's often the largest part. That's why sleeping tabs saves so much: Microsoft reports a sleeping tab gives back about 83 to 85% of its memory ([Edge blog](https://blogs.windows.com/msedgedev/?p=24627), [update](https://blogs.windows.com/msedgedev/?p=25059)).
3. **Base cost of each process.** This is about 11.5 MB on Windows in 2020, per section 1. Five tabs of one site pay it four times today, and three spare processes pay it on top. That's small next to items 1 and 2, but it adds up across sites.
4. **Back/forward pages.** Each tab can keep earlier pages alive.
5. **Media buffers.** Each playing tab buffers its own stream. Decoding already runs in the shared RDD process.

One cost is already avoided. After a restart, restored tabs don't load until you select them (`browser.sessionstore.restore_on_demand` = true, `firefox.js:1612`). So many restored tabs cost little until they're visited.

Two things aren't worth chasing:

- **Sharing JIT code or JS heaps across processes.** JIT code holds pointers into its own process's heap, and sharing writable memory between processes would undo process isolation.
- **A second cross-tab cache layer for network resources.** The parent's HTTP cache already serves every process.

## 5. What other browsers, and Mozilla's own history, show

| Browser | Same-site tabs | Measured cost or saving | Source |
|---|---|---|---|
| Firefox (Fission, since 95/96) | Up to 4 processes per site for tabs; iframes reuse | Empty process: 21.5 MB (2018), then 14.8 MB (2019), then 11.5 MB (Sept 2020) on Windows. The 2018 goal was about 7 to 10 MB, so 100 or more processes could run | [MemShrink post](https://paul.bone.id.au/blog/2020/09/25/memshrink/), [Sophos 2018](https://news.sophos.com/en-us/2018/08/01/mozilla-still-working-on-firefoxs-site-isolation-security-revamp), [Fission wiki](https://wiki.mozilla.org/Project_Fission) |
| Firefox, the choice of 4 | The 1 vs 4 Nightly experiment led to 4 for responsiveness. It was tracked as a warm-load and tp5o responsiveness regression in the Fission bug list | No public memory figure found | [bug 1727158](https://bugzilla.mozilla.org/show_bug.cgi?id=1727158), [bug 1726865](https://bugzilla.mozilla.org/show_bug.cgi?id=1726865), [Fission bug list](https://m.wiki.mozilla.org/Project_Fission/Bugs/Team) |
| Firefox tab unloading (93) | Unloads least-recently-used tabs when Windows commit space is critically low | Fewer browser and content crashes in Nightly; average memory use went up, which Mozilla puts down to sessions that would have crashed now surviving | [Mozilla Hacks](https://hacks.mozilla.org/2021/10/tab-unloading-in-firefox-93/) |
| Chrome | One process per site instance, so per tab by default. The `--process-per-site` flag groups all of a site's tabs. A "process sharing" experiment let same-site tabs share a renderer up to a main-frame threshold | Site Isolation added 10 to 13% total memory in real use (2018). Purge+Suspend on Android freed 17 MB per background tab at the median and 43 MB at p75. Memory Saver: up to 30% | [process models](https://chromium.googlesource.com/playground/chromium-org-site/+/refs/heads/main/developers/design-documents/process-models.md), [process sharing](https://developer.chrome.com/blog/process-sharing-experiment), [threshold issue](https://issues.chromium.org/issues/40259123), [PCWorld 2018](https://www.pcworld.com/article/402272/chrome-more-ram-google-site-isolation-spectre-cpu-flaws.html), [memory achievements](https://chromium.googlesource.com/chromium/src.git/+show/fafff21/docs/memory/achievements.md), [9to5Google](https://9to5google.com/2022/12/08/google-chrome-memory-energy-saver/) |
| Chrome, process limit | A soft limit on renderer processes, set from installed RAM. A 2018 description: it assumes half of RAM may go to renderers at about 60 MB each, so a 16 GB machine allows 136. Past the limit, same-site processes are reused | | [Scott Logic 2018](https://blog.scottlogic.com/2018/02/07/another-reason-to-use-noopener.html), [process internals](https://chromium.googlesource.com/chromium/src.git/+/HEAD/content/browser/resources/process/process_internals.html) |
| Edge | Chrome's process model, plus sleeping tabs | 32% less memory on average at launch (2020); a sleeping tab saves about 83 to 85% of its memory | [Edge blog 2020](https://blogs.windows.com/msedgedev/?p=24627), [Edge blog update](https://blogs.windows.com/msedgedev/?p=25059) |
| Safari | One WebContent process per tab, usually; `window.open` pages can share their opener's process | One 2021 analysis saw about 150 MB per WebContent process, kept until the tab closes | [WebKit list](https://lists.webkit.org/pipermail/webkit-help/2021-April/004177.html), [Eclectic Light](https://eclecticlight.co/2021/11/12/how-safaris-tab-groups-consume-memory/) |

What this says for Nimbus:

- **Same-site process sharing is a known, accepted trade.** Chrome tested it and Firefox's pref allows it. Nobody publishes a clear memory figure for it, so Nimbus has to measure.
- **Chrome sizes its process limit from installed RAM, then reuses same-site processes past it.** That's the model for Nimbus's adaptive process count (Phase 2), done with a pref Gecko already reads at each placement.
- **Sleeping idle tabs is where every browser found its biggest numbers.** Nimbus can do it today in privileged JS.
- **Trimming background processes paid off in Chrome** (Purge+Suspend). Gecko has the same switch, off by default: `dom.memory.memory_pressure_on_background`.

## 6. The four proposed subsystems, mapped to Gecko

| Proposed | What Gecko already has | What Nimbus could add | Needs C++? |
|---|---|---|---|
| Website Instance Manager | Remote types and process pools (`ContentParent`), browsing-context groups. From privileged JS: `gBrowser.tabs`, `tab.linkedBrowser.remoteType`, `browsingContext.currentWindowGlobal.osPid` | A registry in a `.sys.mjs` that groups tabs by site and process from those values. It reads them; it keeps no separate state | No |
| Shared Resource Manager | Per-process caches, the HTTP cache, the GPU and RDD processes | Nothing new to build. Its job is done by putting same-site tabs in one process | No (prefs) |
| Shared Runtime Manager | One JS runtime per process; the bytecode and WebAssembly caches; built-in JS in shared memory | Fewer processes per site; a different bytecode cache strategy | Prefs: no. New kinds of sharing: yes |
| Memory Optimizer | `TabUnloader` (unloads tabs when memory is low, and prefers tabs that are alone in their process: `browser/components/tabbrowser/TabUnloader.sys.mjs:209-236`), memory-pressure notifications, `ChromeUtils.requestProcInfo()`, about:memory reporters | Setting the process count from available memory, putting idle tabs to sleep instead of closing them, trimming background processes, a per-site memory view | No |

## 7. Security lines to keep

- **Never put two sites in one process.** The site (scheme plus registrable domain) is Fission's defence against Spectre-style reads of other sites' memory. SpiderMonkey even turns some Spectre mitigations off in isolated processes because of it (`javascript.options.spectre.disable_for_isolated_content` = true, `StaticPrefList.yaml:10522`).
- **Keep containers and private windows in their own processes.** The remote type already carries both ids; don't strip them.
- **Keep the partition in every cache key.** The script, stylesheet and image caches key on the partition principal, and the HTTP cache keys on the top-level site. Chrome partitions its code cache by top-level site in the same way ([Chromium source](https://chromium.googlesource.com/chromium/src/+/HEAD/content/browser/code_cache/generated_code_cache.cc)). A cross-tab cache that dropped the partition would bring back cross-site tracking.
- **Share only read-only memory between processes, and never merge pages behind their owners' backs.**
  - Gecko freezes everything it shares between processes: built-in JS, built-in stylesheets and the font list.
  - OS-level deduplication, such as Windows page combining or Linux KSM, merges identical pages copy-on-write. A write to a merged page is measurably slower, and that delay tells a web page what other memory holds.
  - Dedup Est Machina (VU Amsterdam, IEEE S&P 2016) combined that with Rowhammer to take over Edge on Windows 10 from JavaScript. The researchers report that Microsoft turned deduplication off by default in response (CVE-2016-3272) ([VUSec](https://vusec.net/projects/dedup-est-machina), [The Register](https://www.theregister.com/2016/05/27/memory_deduplication_manipulation/)).
  - So "deduplicate decoded images across processes" must never mean asking the OS to merge pages. Windows still offers page combining through `Enable-MMAgent -PageCombining` ([Microsoft docs](https://github.com/MicrosoftDocs/windows-powershell-docs/blob/main/docset/winserver2022-ps/mmagent/Enable-MMAgent.md)). Nimbus shouldn't turn it on or recommend it.
- **Keep COOP+COEP processes separate.** Those pages can use `SharedArrayBuffer` and high-resolution timers.

Lowering `dom.ipc.processCount.webIsolated`, sleeping tabs and trimming background processes all stay inside these lines.

## 8. What to build, in order

### Phase 0: measure

This works with the current artifact build. Run `tools/test-memory.js` (section 9) on the Windows build, for both the defaults and `per-site-1`, and then for `--configs all`.

### Built so far (2026-11-03)

These shipped in the source but haven't been seen working in a build yet. `tools/test-sites.js` checks them on the Windows build. [docs/memory-sharing.md](../docs/memory-sharing.md) describes the feature.

- **Tabs of one site share one process by default:** `dom.ipc.processCount.webIsolated` = 1 in `firefox-branding.js`.
- **A Settings switch that works.** Settings, Tabs, Memory and speed has "Tabs of the same site share memory", which sets the pref to 1, or to 4 when off. It replaces "Pages that can run at once", which set a pref that doesn't control site processes.
- **Memory by site** (`NimbusSites.sys.mjs`, a card in Settings, Tabs):
  - each open site with its tabs, the processes they use, and those processes' memory, refreshed every 5 seconds;
  - a Sleep button that puts the site's background tabs to sleep, with the same exceptions as tab cleanup;
  - private windows aren't listed.

### Phase 1: prefs in `firefox-branding.js`

Ship only what the benchmark supports.

- `dom.ipc.processCount.webIsolated`: try 1 and 2 against 4. Expected gain: less memory for same-site tabs. Costs:
  - Tabs of one site share one main thread, so a busy tab can slow the others from that site.
  - A crash takes down every tab of that site.
  - The process priority manager can't lower the priority of a background tab that shares a process with the selected one.
- `dom.memory.memory_pressure_on_background`: try 1, which frees the allocator's dirty pages when a process goes to the background. Then try 2, which also sends memory-pressure (heap-minimize).
  - This works against the previous item: a shared process counts as background only when none of its tabs is selected. Measure the two together.
- `browser.low_commit_space_threshold_mb`: try 1024 against 200, so `TabUnloader` steps in before Windows runs out of commit space.
  - It still waits for Windows' own low-memory signal (the two conditions are joined, per the pref's comment).
  - It's read live (`RelaxedAtomicUint32`, mirror always), so Nimbus could also set it from installed RAM.
- `dom.ipc.processPrelaunch.fission.number`: try 1 against 3. The cost is a slower first load of a new site.
- `browser.sessionhistory.max_total_viewers`: try 2 to 4 against automatic.
- Leave the image, GC and JIT prefs alone until the numbers say otherwise.
- Fix "Pages that can run at once": point it at `dom.ipc.processCount.webIsolated` and relabel it ("Processes per site"), or remove it.

### Phase 2: a Nimbus memory manager in privileged JS

1. **Site registry.** Group `gBrowser.tabs` across all windows by site and by `osPid`, and join `ChromeUtils.requestProcInfo()` for memory per process. That gives "youtube.com: 5 tabs, 1 process, N MB" for Settings or the new tab page, and it gives the other parts their data.
2. **Sleep instead of close.** This is the biggest proven saving (section 5). `NimbusTabCleanup` closes idle tabs. Offer "put to sleep after N minutes" as well: `gBrowser.discardBrowser(tab)` (what `TabUnloader` calls, `TabUnloader.sys.mjs:336`) keeps the tab and frees its page.
   - Use the same exceptions as the cleanup: pinned, playing, split and private tabs, and tabs with unsaved input.
   - When a site's tabs share a process, sleeping one tab frees only its own heap, not the process. `TabUnloader` already accounts for that.
3. **Adaptive process count.** Set `dom.ipc.processCount.webIsolated` from available memory, for example 1 when memory is low and more on large machines. Because the pref is read at each placement, this takes effect for the next tab. It doesn't move tabs that are already open: moving a live page to another process means reloading it.
4. **Respond earlier to memory pressure.** On Windows, `browser.tabs.unloadOnLowMemory` is already on, but it waits until memory is critically low. Nimbus could unload by its own rule, for example tabs idle for over N minutes whose site has other tabs open.

### Phase 3: engine changes (needs a full build)

Do these only if phases 0 to 2 show they're worth it.

- **Site-aware process placement.** Change `MinTabSelect` (`ContentParent.cpp:801-846`, about 40 lines) to fill an existing same-site process up to a tab count or memory budget before starting another, as Chrome's main-frame threshold did. Or connect the existing `aPreferUsed` path (`:863`, the one iframes use) to memory pressure for tabs too.
- **Sharing read-only stencils between same-site processes** by copying the self-hosted shared-memory pattern. This is large and research-grade work. The bytecode cache already covers the CPU side.
- **Send changes upstream to Mozilla** rather than carrying C++ patches on a moving Nightly base.

Leaving artifact builds means a full Windows build toolchain, hours per clean build and tens of GB of disk. It also means signing Nimbus's own binaries, which the update audit asks for anyway.

## 9. The benchmark: `tools/test-memory.js`

```
node tools/test-memory.js                                   # defaults vs per-site-1, about an hour
node tools/test-memory.js --configs all --tabs 1,3,5,10     # every setting, several hours
node tools/test-memory.js --exe "C:/Program Files/Firefox Nightly/firefox.exe"   # stock Firefox
```

- **Settings.** `defaults`, `per-site-1`, `per-site-2`, `spares-1` (one spare process), and `trim-background` (`dom.memory.memory_pressure_on_background` = 1).
- **Sites.** A YouTube watch page, a GitHub repository and a Reddit forum. `--sites` takes others.
- **Tab counts.** 1, 5 and 10 by default.
- **Runs.** 3 per case; the settings take turns within each run.
- **Each run:**
  1. Start on a fresh profile, with autoplay blocked so no video plays.
  2. Open the site in N separate tabs, the way bookmarks open them.
  3. Select each tab until it has loaded, then select the first one again.
  4. Wait 30 seconds and record every process ("as is").
  5. Ask every process to free what it can (`minimizeMemoryUsage`, about:memory's "Minimize memory usage"). Wait 10 seconds and record again ("freed").
- **What it records.** Memory per process from `ChromeUtils.requestProcInfo()`, the figure about:processes shows. On Windows that's commit size.
  - Memory shared between processes isn't charged to any one of them: decoded images shared with the GPU process, the font list and the built-in JS. Both settings are measured the same way, so the difference between them still holds.
  - Windows compresses memory that sits idle, which lowers the RAM a background tab really uses but not its commit size. So commit size errs towards larger figures for background tabs. It prints the median total, plus the number and memory of the site's own processes. Every measurement goes to `%TEMP%/nimbus-memory.json`.
- **Stock Firefox.** Nimbus runs Mozilla's own Nightly binaries, so the matching Firefox Nightly differs only in front end and prefs. Pass it with `--exe` to compare.
- **What it doesn't do yet.**
  - It doesn't check responsiveness, such as tab switch time, or jank in one tab while another tab of the same site plays video. Check that by hand for the setting you pick.
  - It doesn't save a full about:memory dump. Use about:memory's "Measure and save" for the deciding cases to see which part moved: images, JS, style or something else.
- **Treat small differences as noise.** Live sites change between runs and show different ads.

## 10. Experiment: same-site tabs in Chromium

Firefox couldn't run in this session (section 11), so I measured the question with the Chromium 153 that comes with Playwright instead. The scripts and raw results are in [cross-tab-memory/](cross-tab-memory/).

**Setup:**
- **The test page** is generated from nothing by `gen_site.py`, so no outside code ran:
  - a 3 MB app script that builds a 30,000-item feed and runs its hot code until the JIT compiles it;
  - 120 distinct thumbnails;
  - about 6,000 CSS rules;
  - two web fonts;
  - a cross-site "ad" iframe.
- **Serving.** The page is served on `127.0.0.1` and opened N times as separate tabs.
- **Modes.**
  - Chromium's default: a process per tab.
  - `--process-per-site`: one process for the site.
- **Counting.** Memory is PSS from `/proc/<pid>/smaps_rollup`, summed over every browser process. PSS counts a page shared by several processes once in all, split between them. Renderers start without the Linux zygote, as on Windows.
- **Runs.** 3 per case, with the median shown. Runs differed by at most 11 MB.

| Tabs | A process per tab | One process for the site | Saved by sharing |
|---|---|---|---|
| 1 | 483 MB | 481 MB | none |
| 3 | 689 MB | 598 MB | 91 MB (13%) |
| 5 | 896 MB | 672 MB | 224 MB (25%) |
| 10 | 1,414 MB (13 renderers) | 969 MB (4 renderers) | 445 MB (31%) |

**What each extra tab cost:**

| Page | A process per tab | One process for the site |
|---|---|---|
| Heavy app page | 103 MB | 54 MB |
| Near-empty page | 26 MB | 3 MB |

**What freeing memory and closing tabs did, at 10 tabs:**

| | A process per tab | One process for the site |
|---|---|---|
| Loaded | 1,414 MB | 969 MB |
| After a GC and a critical memory-pressure signal in every tab | 1,135 MB | 739 MB |
| After also closing the 9 background tabs | 462 MB | 476 MB |
| Freed by closing the 9 tabs | 673 MB | 263 MB |

What it shows:

1. **Sharing a process halves what each extra same-site tab costs.** The near-empty page puts a process's own cost at about 23 MB. The heavy page saved about 49 MB per extra tab, so roughly half came from the process itself. The other half came from what the processes built twice: compiled scripts, decoded images, style data and engine state.
2. **Sleeping tabs is the bigger lever, by about two to one.** Closing nine of ten tabs cut memory by 67% (1,414 MB to 462 MB). One process per site cut it by 31%. Both settings ended at about the same figure once only one tab was left.
3. **Sharing and sleeping overlap.** In a shared process, each closed tab gave back 29 MB, against 75 MB when it had its own process. If Nimbus sleeps idle tabs, the per-site process count matters much less. The two savings don't add up.
4. **Trimming memory already saves a fifth.** A garbage collection plus a memory-pressure signal freed 20% (process per tab) and 24% (shared process) with every tab still open. This supports trying `dom.memory.memory_pressure_on_background` in Nimbus.
5. **Chrome's own experiment flag** (`ProcessPerSiteUpToMainFrameThreshold`) changed nothing in a 3-tab pilot: the same process count as the default, and about the same memory (715 MB against 699 MB). In this build, only `--process-per-site` shared the processes.

### A chat app, like two ChatGPT tabs

Two ChatGPT tabs in Nimbus were seen at about 480 MB each, for what looks like only text. ChatGPT is blocked from this session, so `gen_chat.py` builds a chat app to stand in for it:
- 3.8 MB of script: a UI framework, markdown, a code highlighter, translation tables and feature code;
- a 300-chat sidebar;
- an 80-message conversation with highlighted code;
- an answer streamed in at the end.

A tab ends with about 8,000 elements but only 120 KB of text. Each tab showed a different conversation, as with two real chats. Figures are the median of 3 runs.

| Chat tabs | A process per tab | One process for the site | Saved by sharing |
|---|---|---|---|
| 1 | 567 MB | 565 MB | none |
| 2 | 714 MB | 648 MB | 66 MB (9%) |
| 4 | 1,019 MB | 785 MB | 234 MB (23%) |
| 8 | 1,349 MB (11 renderers) | 857 MB (4 renderers) | 492 MB (36%) |

- **The second chat tab cost 147 MB in its own process and 83 MB sharing one, 44% less.** From 1 to 8 tabs, each extra tab cost 112 MB against 42 MB.
- **The conversation hardly matters.** With the same conversation in every tab, the figures were nearly the same:
  - 2 tabs: 745 MB against 662 MB, so 83 MB saved;
  - 8 tabs: 1,369 MB against 906 MB, so 463 MB saved (34%).

  What a second tab repeats is the app, not the text. That's why a chat tab costs hundreds of MB for a few hundred KB of words.
- **Sleeping still frees the most.** At 8 tabs, closing the 7 background tabs (standing in for sleeping them) freed 648 MB with a process per tab and 343 MB with one shared process. Both ended near 500 MB.
- **Trimming did less here.** A GC and a memory-pressure signal freed 15% with a process per tab (1,349 MB to 1,143 MB). The shared process gave back only 7 MB at 8 tabs, from an already lower figure.

**What doesn't carry over to Nimbus:**
- **Chromium shares more within a process than Gecko does.** Chromium's tabs in one renderer share one V8 heap. Gecko gives every tab its own JS zone, with its own heap and JIT code (section 3). So Nimbus will likely save less than 31% from one process per site. Process cost, images, styles, script source and bytecode should carry over.
- **Identical tabs are the best case for sharing.** Real use is different pages of one site: other videos and other thumbnails, but the same scripts and styles.
- **Other differences.** This ran on Linux, measured PSS, and was headless with almost no GPU work. Closing a tab frees a little more than sleeping it would, since a sleeping tab keeps its entry in the tab strip.
- **Responsiveness wasn't measured.**

## 11. Not covered

- **Nimbus and Firefox weren't measured.**
  - This session's permissions blocked running a downloaded Firefox, twice, including after it was asked for. A Windows build couldn't be made here.
  - The session's network blocks YouTube and Reddit.
  - `tools/test-memory.js` has been checked for syntax and for its summary code against made-up data. It hasn't driven a browser yet.
  - Section 10's Chromium figures stand in until it does. It can use the same generated test page (see [cross-tab-memory/README.md](cross-tab-memory/README.md)).
- **Some sources weren't read directly.** The session's network also blocks `bugzilla.mozilla.org`, `chromium.googlesource.com`, `paul.bone.id.au` and other Mozilla hosts. Facts from those pages come from web-search summaries of them. The Gecko source itself was read directly from GitHub at `patches/BASE`.
- **The responsiveness cost of `webIsolated` = 1** isn't measured, and Mozilla's experiment data wasn't reachable.
- **Linux and macOS behaviour** (GPU process off by default on X11; low-memory handling on macOS) wasn't followed further, because Nimbus ships for Windows.

## 12. Gecko files read

At `patches/BASE`:

- **Process placement:** `dom/ipc/ContentParent.cpp`, `ProcessIsolation.cpp`, `RemoteType.cpp`, `PreallocatedProcessManager.cpp` and `ContentChild.cpp`, plus `docshell/base/CanonicalBrowsingContext.cpp` and `dom/workers/remoteworkers/RemoteWorkerManager.cpp`.
- **JS engine:** `dom/base/nsGlobalWindowOuter.cpp` (`SelectZone`), `js/src/vm/Runtime.h`, `js/src/vm/SharedStencil.h`, `js/src/vm/SharedImmutableStringsCache.h` and `js/src/jit/JitZone.h`.
- **Caches:** `dom/script/SharedScriptCache.cpp`, `dom/script/ScriptLoader.cpp`, `dom/fetch/FetchUtil.cpp`, `layout/style/SharedStyleSheetCache.cpp`, `js/xpconnect/src/XPCSelfHostedShmem.cpp`, `gfx/thebes/SharedFontList.cpp`, `image/imgLoader.cpp`, `image/SurfaceCache.cpp`, `dom/media/MediaCache.cpp` and `netwerk/cache2/CacheObserver.cpp`.
- **Tab unloading and memory APIs:** `browser/components/tabbrowser/TabUnloader.sys.mjs`, `xpcom/base/AvailableMemoryWatcherWin.cpp`, `dom/chrome-webidl/ChromeUtils.webidl` and `xpcom/base/nsIMemoryReporter.idl`.
- **Pref defaults:** `modules/libpref/init/StaticPrefList.yaml`, `modules/libpref/init/all.js` and `browser/app/profile/firefox.js`.

## 13. Web sources

Mozilla
- Bug 1727158, raise `processCount.webIsolated` above 1: https://bugzilla.mozilla.org/show_bug.cgi?id=1727158
- Bug 1726865, new top-level sites prefer a new process and new iframes an existing one: https://bugzilla.mozilla.org/show_bug.cgi?id=1726865
- Bug 1742892, settings UI for `processCount.webIsolated` in place of "Content process limit": https://bugzilla.mozilla.org/show_bug.cgi?id=1742892
- Fission bug list, regressions from `webIsolated` = 4: https://m.wiki.mozilla.org/Project_Fission/Bugs/Team
- Project Fission: https://wiki.mozilla.org/Project_Fission
- Bug 2024970, the stencil navigation cache outside Nightly: https://bugzilla.mozilla.org/show_bug.cgi?id=2024970
- Fission MemShrink, base memory per content process: https://paul.bone.id.au/blog/2020/09/25/memshrink/
- Sophos (2018), the per-process memory goal for Fission: https://news.sophos.com/en-us/2018/08/01/mozilla-still-working-on-firefoxs-site-isolation-security-revamp
- Tab unloading in Firefox 93: https://hacks.mozilla.org/2021/10/tab-unloading-in-firefox-93/
- Unload Tab in the tab menu (Firefox 140): https://support.mozilla.org/hsb/kb/unload-tabs-reduce-memory-usage-firefox

Chrome and V8
- Process models: https://chromium.googlesource.com/playground/chromium-org-site/+/refs/heads/main/developers/design-documents/process-models.md
- Site Isolation design: https://chromium.org/developers/design-documents/site-isolation
- Process sharing experiment: https://developer.chrome.com/blog/process-sharing-experiment
- A threshold for limiting process reuse: https://issues.chromium.org/issues/40259123
- Site Isolation memory overhead (2018): https://www.pcworld.com/article/402272/chrome-more-ram-google-site-isolation-spectre-cpu-flaws.html
- Memory achievements, Purge+Suspend: https://chromium.googlesource.com/chromium/src.git/+show/fafff21/docs/memory/achievements.md
- Memory Saver: https://9to5google.com/2022/12/08/google-chrome-memory-energy-saver/
- Renderer process limit from RAM (2018): https://blog.scottlogic.com/2018/02/07/another-reason-to-use-noopener.html
- Process internals, the soft limit: https://chromium.googlesource.com/chromium/src.git/+/HEAD/content/browser/resources/process/process_internals.html
- Code caching: https://v8.dev/blog/code-caching-for-devs
- Generated code cache key: https://chromium.googlesource.com/chromium/src/+/HEAD/content/browser/code_cache/generated_code_cache.cc
- V8 read-only heap: https://android.googlesource.com/platform/external/v8/+/6e1e26aaeffbc3b396c54fc4f3d2605b9d4cab67/src/heap/read-only-heap.cc

Edge and Safari
- Sleeping tabs (2020): https://blogs.windows.com/msedgedev/?p=24627
- Sleeping tabs updates: https://blogs.windows.com/msedgedev/?p=25059
- WebKit process per tab: https://lists.webkit.org/pipermail/webkit-help/2021-April/004177.html
- Safari tab memory: https://eclecticlight.co/2021/11/12/how-safaris-tab-groups-consume-memory/

Memory deduplication attacks
- Dedup Est Machina: https://vusec.net/projects/dedup-est-machina
- The Register (2016): https://www.theregister.com/2016/05/27/memory_deduplication_manipulation/
- Windows page combining (`Enable-MMAgent`): https://github.com/MicrosoftDocs/windows-powershell-docs/blob/main/docset/winserver2022-ps/mmagent/Enable-MMAgent.md
