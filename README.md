# Primnox's Nimbus

A web browser for Windows. Tabs run across the top or down a
glass sidebar, over a watercolor painting that changes with the theme.

- Workspaces: separate sets of tabs, each with its own painting
- Tab search: Ctrl+Shift+A finds any open tab, in every workspace and window
- Pinned apps beside the page, like WhatsApp and Telegram
- Link peek: Alt+click a link to open it in a floating card
- A notebook for pages to read later and quick notes
- Split view, tab groups and built-in ad blocking
- One player for whatever is playing, in a tab or in another app
- Tabs you haven't used for an hour go to sleep and give their memory back
- A memory limit, if you set one, and less motion while a laptop runs on battery
- Tabs of the same site share memory, and Settings shows what each site and tab
  uses
- A warning before scam and virus sites open, from free lists checked on your PC
- Backup in one file, with a password if you like, to keep or to open on
  another PC

## Download

Get the newest installer from [Releases](https://github.com/Primnox/nimbus/releases).
Nimbus checks for a newer version once a day and offers it in Settings, Updates.
Nothing installs until you say so.

The installer isn't code-signed yet, so Windows may say it's from an unknown
publisher.

## Removing Nimbus completely

Uninstalling Nimbus from Windows Settings keeps your history, passwords, tabs
and settings, so installing it again picks up where you left off. To remove
Nimbus and everything it keeps, open PowerShell and run:

```powershell
powershell -Command "irm https://raw.githubusercontent.com/Primnox/nimbus/main/remove-nimbus.ps1 -OutFile remove-nimbus.ps1"
powershell -ExecutionPolicy Bypass -File remove-nimbus.ps1
```

Windows asks for permission to uninstall. Add `-DryRun` to see what would be
removed without removing anything, or `-DataOnly` to keep Nimbus installed and
only start over with fresh data. If Firefox is also on the PC, its profiles
are left alone.

## What's in this repository

- `firefox/browser/nimbus/` Nimbus's own code: the window, new tab, settings,
  intro, workspaces, link peek, notebook, site tweaks, gestures, updates,
  media player, pinned apps, ad blocking and memory by site
- `firefox/browser/branding/nimbus/` names, icons and default settings
- `firefox/mozconfig` the build configuration
- `patches/firefox.patch` the changes to Firefox's own files, against the
  Firefox commit in `patches/BASE`: the app's name and vendor, the installer's
  names, exe details, and English text (`tools/rebrand-strings.py` makes the
  text changes again on a new base)
- the rest of `firefox/` Nimbus's logo in place of Firefox's drawings
  (`tools/rebrand-art.py` writes them; `tools/list-art.py` shows every picture
  in a build)
- `setup/` Nimbus Setup, the installer window (Rust and WebView2)
- `tools/` tests, the name check and the release scripts
- `brand/` the logo
- `notes/` how tabs share memory, with the research and measurements
- `docs/` the website
- `mach.ps1` runs mach inside MozillaBuild

## Building

You need Windows, about 100 GB of free disk and Git. On an 8-core PC the first
build takes about 40 minutes; after that, `mach build faster` rebuilds
Nimbus's own files in seconds.

The scripts expect the Firefox checkout in `D:\nimbus-fx\firefox` and build
tools in `D:\mozbuild`; `mach.ps1` and `tools/release.ps1` take other folders
as parameters (`tools/build-setup.ps1` still looks for the compilers in
`D:\mozbuild\vs`).

1. Install [MozillaBuild](https://ftp.mozilla.org/pub/mozilla/libraries/win32/MozillaBuildSetup-Latest.exe)
   (it goes to `C:\mozilla-build`).
2. Get [Firefox's source](https://github.com/mozilla-firefox/firefox) at the
   commit in `patches/BASE`, into `D:\nimbus-fx\firefox`, with
   `core.autocrlf` off.
3. In that checkout, apply the patch with
   `git apply --binary <this repo>\patches\firefox.patch`, then copy this
   repository's `firefox\` folder over it.
4. Once: `mach.ps1 "./mach --no-interactive bootstrap --application-choice 'Firefox for Desktop'"`
   (compilers, Rust and the Windows SDK). Then `mach.ps1 "./mach build"`.
5. Try it: `mach.ps1 "./mach run"`.
6. For an installer, `tools/release.ps1` builds, runs `tools/check-names.js`,
   packages and wraps it in Nimbus Setup (needs Node and Rust).

Without Windows, `tools/build-on-linux.sh` makes the same installer on Linux.
What it needs is at the top of the script; the first build takes about an hour
and a half on 4 cores.

## Releasing

Write what people read about the version in `notes/releases/<version>.md`. On
GitHub, open Actions, Publish and press Run workflow. It takes the newest build
of "Newest Firefox" that passed on real Windows, updates from older releases
included, checks that it is the code on main, and publishes it. Every Nimbus
offers it within a day.

## Staying on the newest Firefox

Firefox's security fixes only reach people through a new Nimbus. Once a week
`.github/workflows/newest-firefox.yml` looks for a new Firefox. When there is
one it moves Nimbus to it with `tools/update-firefox.sh`, builds the installer,
tries it on a real Windows and leaves a draft release with the results. To
release it, merge the branch it names and publish the draft. If Firefox changed
something Nimbus changes too, it opens an issue instead. It follows stable
Firefox once that has caught up with the version Nimbus is on.

## Testing

The Node scripts in `tools/` drive the browser through `tools/marionette.js`.
They use the build at `D:/nimbus-fx/obj/dist/bin/nimbus.exe` unless the
`NIMBUS_EXE` environment variable names another. They open the browser with a
throwaway profile in the temp folder.

```
node tools/test-fullscreen.js
node tools/test-adblock.js
node tools/test-youtube-adblock.js
node tools/test-sleep.js
node tools/test-idle.js
node tools/test-tidy.js
node tools/test-saving.js
node tools/test-engine.js
node tools/test-quick-hands.js
node tools/test-crash.js
node tools/test-safety.js
node tools/test-backup.js
node tools/test-sites.js
node tools/test-sidebar-overflow.js
node tools/test-move-profiles.js
```

## Contributing

Issues and pull requests are welcome. Say what you changed, and which tests in
`tools/` you ran.

## License

Nimbus is built on Mozilla Firefox and is distributed under the
[Mozilla Public License 2.0](LICENSE). Other people's code and assets, and the
terms for the Nimbus name and logo, are in [THIRD-PARTY.md](THIRD-PARTY.md).
