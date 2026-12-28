/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* eslint-env mozilla/browser-window */

"use strict";

// Nimbus: one glass sidebar holding navigation, tabs, pinned apps and the mini
// player, a watercolor painting behind the window, and a full player over the
// page. The sidebar can also be a compact rail, hide until the pointer reaches
// the window's edge, or give way to tabs across the top.
var gNimbus = {
  LAYOUTS: ["sidebar", "compact", "hidden", "top"],
  NEWTAB_URL: "chrome://browser/content/nimbus/newtab.html",
  SETTINGS_URL: "chrome://browser/content/nimbus/settings.html",
  INTRO_URL: "chrome://browser/content/nimbus/intro.html",
  DOWNLOADS_URL: "chrome://browser/content/nimbus/downloads.html",
  LICENSE_URL: "https://github.com/Primnox/nimbus/blob/main/LICENSE",
  // Firefox's links into its own settings name a section ("paneSearch",
  // "privacy-sitedata", "general-drm"), and every one of them opens Nimbus
  // Settings now. This says which section holds what the link promises. A
  // name left out opens Settings at the top, and so does one set to null:
  // those are the parts of Firefox's page Nimbus has no counterpart for
  // (Firefox account and Sync, AI features, Firefox Labs, "More from Mozilla",
  // recommendations and link previews). A name like "privacy-foo" that isn't
  // listed goes with the section for "privacy".
  SETTINGS_SECTIONS: {
    // General: startup, import and the default browser live in Search and startup.
    general: "search",
    "general-startup": "search",
    "general-defaultBrowser": "search",
    "general-migrate": "search",
    "general-migrate-autoclose": "search",
    "general-importBrowserData": "search",
    "general-tabs": "tabs",
    "general-performance": "tabs",
    "general-browsing": "accessibility",
    "general-zoom": "accessibility",
    "general-fonts": "accessibility",
    "general-colors": "accessibility",
    "general-language": "languages",
    "general-translations": "languages",
    "general-fxtranslations": "languages",
    "general-files": "downloads",
    "general-downloads": "downloads",
    "general-applications": "downloads",
    "general-drm": "media",
    "general-layout": "appearance",
    "general-netsettings": "privacy",
    "general-update-box-group": "updates",
    "general-update-state": "updates",
    "general-cfraddons": null,
    "general-cfrfeatures": null,
    "general-link-preview": null,
    "general-highlight-to-search": null,
    // The Nimbus new tab owns Home.
    home: "appearance",
    "home-weather": "appearance",
    customHomepage: "appearance",
    appearance: "appearance",
    "appearance-windowDensity": "appearance",
    tabsBrowsing: "tabs",
    containers: "tabs",
    search: "search",
    "search-locationBar": "search",
    "search-firefoxSuggest": "search",
    "search-results": null,
    downloads: "downloads",
    languages: "languages",
    translations: "languages",
    accessibility: "accessibility",
    privacy: "privacy",
    "privacy-trackingprotection": "privacy",
    "privacy-sitedata": "privacy",
    "privacy-history": "privacy",
    "privacy-doh": "privacy",
    "privacy-reports": "privacy",
    "privacy-vpn": "privacy",
    "privacy-vpnsiterules": "privacy",
    "privacy-privacy-segmentation": "privacy",
    // Names Firefox's page uses inside itself, which a few links borrow.
    etp: "privacy",
    etpCustomize: "privacy",
    connectionSecurity: "privacy",
    manageAddresses: "passwords",
    manageCreditCards: "passwords",
    permissionsData: "permissions",
    "privacy-permissions": "permissions",
    "privacy-permissions-block-popups": "permissions",
    passwordsAutofill: "passwords",
    "privacy-logins": "passwords",
    "privacy-payment-methods-autofill": "passwords",
    "privacy-credit-card-autofill": "passwords",
    "privacy-addresses-autofill": "passwords",
    "privacy-address-autofill": "passwords",
    about: "about",
    sync: null,
    ai: null,
    experimental: null,
    moreFromMozilla: null,
    profiles: null,
  },
  atmosphere: null,
  mini: null,
  player: null,
  apps: null,
  media: null,
  unsubscribe: null,
  palette: null,
  paletteFor: null,
  clockTimer: 0,
  peekTimer: 0,
  prefObserver: null,

  async init() {
    if (this.started) {
      return;
    }
    this.started = true;
    const root = document.documentElement;
    root.setAttribute("nimbus", "true");

    const [{ Atmosphere }, { effectiveScene, sceneOf, sceneSeed, inkOn, scenePreview, retire }, { MiniPlayer, FullPlayer }, { paletteFrom, icon }, { AppDock }, { Ambient }, { Workspaces }, { LinkPeek }, { NotebookPanel }, { VERSION }] = await Promise.all([
      import("chrome://browser/content/nimbus/atmosphere.mjs"),
      import("chrome://browser/content/nimbus/scenes.mjs"),
      import("chrome://browser/content/nimbus/player.mjs"),
      import("chrome://browser/content/nimbus/dom.mjs"),
      import("chrome://browser/content/nimbus/apps.mjs"),
      import("chrome://browser/content/nimbus/ambient.mjs"),
      import("chrome://browser/content/nimbus/workspaces.mjs"),
      import("chrome://browser/content/nimbus/linkpeek.mjs"),
      import("chrome://browser/content/nimbus/notebook.mjs"),
      import("chrome://browser/content/nimbus/version.mjs"),
    ]);
    // Closed before it was ready. What starts from here on would never stop.
    if (window.closed) {
      return;
    }
    this.effectiveScene = effectiveScene;
    this.sceneOf = sceneOf;
    this.sceneSeed = sceneSeed;
    this.inkOn = inkOn;
    this.scenePreview = scenePreview;
    this.paletteFrom = paletteFrom;
    this.icon = icon;
    const { NimbusMedia } = ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusMedia.sys.mjs");
    this.media = NimbusMedia;

    this.version = VERSION;
    this.atmosphere = new Atmosphere(document);
    // The painting kept at the last start is the same picture, so it goes up
    // at once and the start-up cover can leave before this one is repainted.
    this.atmosphere.placeholder = this.keptPainting();
    this.atmosphere.mount(document.getElementById("browser").parentNode);
    this.ambient = new Ambient(document);
    this.atmosphere.root.insertBefore(this.ambient.canvas, this.atmosphere.tint);
    document.getElementById("browser").parentNode.append(this.ambient.front);
    // The painting shifts a little with the pointer, the effects more.
    this.ambient.onShift = ([x, y]) => {
      this.atmosphere.root.style.setProperty("--nimbus-px", x.toFixed(3));
      this.atmosphere.root.style.setProperty("--nimbus-py", y.toFixed(3));
    };
    window.addEventListener("mousemove", (e) => this.ambient.lookAt((e.clientX / window.innerWidth) * 2 - 1, (e.clientY / window.innerHeight) * 2 - 1));
    this.themeSheet();
    retire();
    this.applyScene();
    this.clockTimer = setInterval(() => this.applyScene(), 60_000);

    this.layout();
    this.workspaces = new Workspaces(window, { onChange: () => this.applyScene() });
    this.workspaces.draw();
    this.workspaces.init().catch((e) => console.error("Nimbus: workspaces", e));
    this.newTabPage();
    this.quietNewTabs();
    this.maybeIntro();
    const { NimbusUpdates } = ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusUpdates.sys.mjs");
    NimbusUpdates.startAutomatic();
    const { NimbusTabCleanup } = ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusTabCleanup.sys.mjs");
    NimbusTabCleanup.start();

    this.apps = new AppDock(window);
    this.apps.mount(this.sidebarFoot, document.getElementById("tabbrowser-tabbox"));
    this.mini = new MiniPlayer(document, NimbusMedia, { onExpand: () => this.showPlayer() });
    this.sidebarFoot.append(this.mini.root);
    this.player = new FullPlayer(document, NimbusMedia, { onClose: () => this.player.hide() });
    this.peek = new LinkPeek(window);
    this.peek.mount(document.getElementById("browser").parentNode);
    this.peek.menu();
    this.notebook = new NotebookPanel(window);
    this.notebook.mount(document.getElementById("browser").parentNode);
    gBrowser.tabContainer.addEventListener("TabSelect", () => this.notebook.draw());
    document.getElementById("browser").parentNode.append(this.player.root);

    this.applyLayout();
    this.setupPeek();
    this.keys();
    this.tabSearchEntry();
    this.settingsEntry();
    this.aboutAddresses();
    this.aboutEntry();
    this.downloadsEntry();
    this.polish();
    this.tabPreviews();
    this.adblock();
    this.cleanLinks();
    this.privacy();
    this.wallpaperMenu();
    this.siteTweaks();
    this.gestures();
    // Firefox's own pages, prompts and dialogs take the window's look.
    ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusLook.sys.mjs").NimbusLook.start();
    this.sidebarPages();

    this.unsubscribe = NimbusMedia.subscribe((st) => this.onMedia(st));
    this.followBattery();

    this.prefObserver = {
      observe: (subject, topic, pref) => {
        if (pref === "nimbus.layout") {
          this.applyLayout();
          return;
        }
        this.followBattery();
        this.applyScene();
        if (this.lastMedia) {
          this.onMedia(this.lastMedia);
        }
      },
    };
    Services.prefs.addObserver("nimbus.", this.prefObserver);

    window.addEventListener("activate", () => {
      this.active = true;
      this.updateAmbient();
    });
    window.addEventListener("deactivate", () => {
      this.active = false;
      this.updateAmbient();
    });
    window.addEventListener("sizemodechange", () => this.updateAmbient());
    this.active = document.hasFocus();
    this.updateAmbient();
    // Each theme moves the page in its own way when you switch tabs.
    gBrowser.tabContainer.addEventListener("TabSelect", () => this.switchMotion());
    window.addEventListener("unload", () => this.uninit(), { once: true });

    // The start-up cover stays until the painting is in, but not forever.
    await Promise.race([this.atmosphere.ready, new Promise((r) => setTimeout(r, 3000))]);
    this.atmosphere.onPaint = () => this.rememberCover();
    this.rememberCover();
  },

  // Until delayed start-up has run and Nimbus has painted, Firefox shows the
  // window bare: black, with raw tab titles. From its first frame the window
  // gets the last painting and the outline of its layout instead, or the
  // intro the very first time. Popups only get the painting.
  cover() {
    document.addEventListener("DOMContentLoaded", () => this.drawCover(), { once: true });
  },

  drawCover() {
    const priv = PrivateBrowsingUtils.isWindowPrivate(window);
    // chromehidden isn't set this early, but the window's own bars are.
    const popup = !window.toolbar.visible;
    const first = !priv && !Services.prefs.getBoolPref("nimbus.intro.done", false);
    const kind = first ? "intro" : popup ? "plain" : "skeleton";
    const saved = priv || first ? null : this.savedCover();
    const html = (tag, attrs = {}, ...kids) => {
      const el = document.createElementNS("http://www.w3.org/1999/xhtml", tag);
      for (const [k, v] of Object.entries(attrs)) {
        el.setAttribute(k, v);
      }
      el.append(...kids);
      return el;
    };
    const sk = (cls, ...kids) => html("i", { class: `sk ${cls}` }, ...kids);
    const cover = html(
      "div",
      { id: "nimbus-cover", kind, layout: this.layoutMode(), page: this.coverPage(), tone: priv ? "dark" : saved?.tone || "light", "aria-hidden": "true" },
      html("div", { class: "cover-hills" }),
      html("div", { class: "cover-art" }),
      html(
        "div",
        { class: "cover-skeleton" },
        sk("pill strong ws"),
        sk("pill strong tab1"),
        sk("tab2"),
        sk("nav", html("i"), html("i"), html("i")),
        sk("pill url"),
        sk("rail"),
        sk("page", sk("pill search"), html("div", { class: "tiles" }, sk(""), sk(""), sk(""), sk("")), html("div", { class: "lines" }, sk(""), sk(""), sk(""), sk(""), sk("")))
      ),
      html("div", { class: "cover-intro" }, html("img", { src: "chrome://browser/content/nimbus/art/nimbus.svg", alt: "" }), html("span", {}, "Nimbus"), html("small", {}, "Getting things ready"))
    );
    cover.toggleAttribute("private", priv);
    cover.toggleAttribute("still", !this.motion());
    if (saved) {
      cover.style.setProperty("--cover-paper", saved.paper);
      (saved.hills || []).forEach((c, i) => cover.style.setProperty(`--cover-hill-${i + 1}`, c));
      if (saved.backdrop) {
        cover.setAttribute("paint", "glass");
        cover.style.setProperty("--cover-backdrop", saved.backdrop);
      }
      if (saved.image) {
        cover.style.setProperty("--cover-image", `url("${saved.image}")`);
      }
    }
    document.body.append(cover);
    // The intro plays through before the setup page takes over.
    this.coverUntil = performance.now() + (first ? 1800 : 0);
    // If start-up never finishes, the cover mustn't stay; the stylesheet also
    // fades it out on its own a little later than this.
    setTimeout(() => this.uncover(), 10_000);
  },

  savedCover() {
    try {
      const saved = JSON.parse(Services.prefs.getStringPref("nimbus.cover", "") || "null");
      return saved && typeof saved.paper === "string" ? saved : null;
    } catch (e) {
      console.warn("Nimbus: the saved start-up cover isn't readable", e);
      return null;
    }
  },

  // The painting the last start kept, or Sage's from the app for a profile
  // that has none yet; Sage is what a new profile starts on.
  keptPainting() {
    const saved = this.savedCover();
    if (saved?.image && saved.version === this.version) {
      return { key: saved.key, image: saved.image };
    }
    return { key: "meadow:7:", image: "chrome://browser/content/nimbus/art/cover-sage.jpg" };
  },

  // Whether the first tab will be a web page Firefox restores, or a new tab.
  coverPage() {
    const others = [...Services.wm.getEnumerator("navigator:browser")].some((w) => w !== window);
    if (others) {
      return "newtab";
    }
    try {
      const { SessionStartup } = ChromeUtils.importESModule("moz-src:///browser/components/sessionstore/SessionStartup.sys.mjs");
      return SessionStartup.willRestore() ? "web" : "newtab";
    } catch (e) {
      console.warn("Nimbus: the start-up cover couldn't ask whether the session comes back", e);
      return "newtab";
    }
  },

  uncover() {
    const cover = document.getElementById("nimbus-cover");
    if (!cover || this.uncovering) {
      return;
    }
    this.uncovering = true;
    const wait = Math.max(0, (this.coverUntil || 0) - performance.now());
    // The fade is an opacity transition, so it runs off the main thread and
    // starts with the frame that first paints the window with Nimbus's look.
    setTimeout(() => {
      cover.setAttribute("leaving", "true");
      setTimeout(() => cover.remove(), 700);
    }, wait);
  },

  // Keeps this window's painting in the profile so the next start opens on it.
  // One after another, or a quick change of theme and back could leave the
  // other theme's painting in the file under this one's name.
  rememberCover() {
    this.covering = Promise.resolve(this.covering)
      .catch(() => {})
      .then(() => this.keepCover());
    return this.covering;
  },

  async keepCover() {
    if (PrivateBrowsingUtils.isWindowPrivate(window) || !this.atmosphere) {
      return;
    }
    const atmo = this.atmosphere;
    // Another painting is on its way, and gets kept once it's there.
    if (atmo.painted !== atmo.sceneKey) {
      return;
    }
    const img = atmo.scenes.lastElementChild?.querySelector("img");
    const saved = this.savedCover() || {};
    const look = {
      key: atmo.sceneKey,
      version: this.version,
      tone: document.documentElement.getAttribute("nimbus-tone") || "light",
      paper: atmo.root.style.backgroundColor || "#f2ede3",
      hills: this.sceneOf(atmo.sceneId).washes.map((w) => w.c),
      // A glass theme's orbs, which stand in for the hills.
      backdrop: this.sceneOf(atmo.sceneId).paint === "glass" ? this.scenePreview(this.sceneOf(atmo.sceneId)) : null,
      image: saved.image || null,
    };
    try {
      // The kept painting itself needn't be written back.
      const fresh = img && img.parentNode !== atmo.placeholderLayer;
      if (fresh && (!saved.image || saved.key !== atmo.sceneKey || saved.version !== this.version)) {
        const file = PathUtils.join(PathUtils.profileDir, "nimbus-cover.jpg");
        const blob = await (await fetch(img.src)).blob();
        await IOUtils.write(file, new Uint8Array(await blob.arrayBuffer()));
        // A new address each time, so the picture isn't served from the cache.
        look.image = `${PathUtils.toFileURI(file)}?${Date.now()}`;
      }
      Services.prefs.setStringPref("nimbus.cover", JSON.stringify(look));
    } catch (e) {
      console.warn("Nimbus: couldn't keep the painting for the next start", e);
    }
  },

  uninit() {
    clearInterval(this.clockTimer);
    if (this.unsubscribe) {
      this.unsubscribe();
    }
    if (this.apps) {
      this.apps.uninit();
    }
    if (this.prefObserver) {
      Services.prefs.removeObserver("nimbus.", this.prefObserver);
    }
    this.followBattery(false);
  },

  // Whether Nimbus may move: your own setting, and never while saving the
  // battery.
  motion() {
    return Services.prefs.getBoolPref("nimbus.motion", true) && !this.saving();
  },

  // While a laptop runs on its battery, Nimbus holds still and unused tabs go
  // to sleep sooner (see NimbusTabCleanup). A PC without a battery always counts
  // as charging, so nothing changes there.
  saving() {
    return this.battery?.charging === false;
  },

  // Tests put a battery of their own here.
  askBattery: () => navigator.getBattery(),

  // With the setting off, nobody asks about the battery or listens to it.
  async followBattery(on = Services.prefs.getBoolPref("nimbus.battery.saver", true)) {
    if (on === !!this.following) {
      return;
    }
    this.following = on;
    this.onPower ||= () => this.applyScene();
    this.battery?.removeEventListener("chargingchange", this.onPower);
    this.battery = null;
    if (!on) {
      return;
    }
    try {
      const battery = await this.askBattery();
      if (!this.following) {
        return;
      }
      this.battery = battery;
      battery.addEventListener("chargingchange", this.onPower);
      if (this.saving()) {
        this.applyScene();
      }
    } catch (e) {
      console.warn("Nimbus: can't tell whether this PC is on battery", e);
    }
  },

  sceneId() {
    if (PrivateBrowsingUtils.isWindowPrivate(window)) {
      return "dusk";
    }
    // A workspace with a painting of its own wins over the theme.
    const ws = this.workspaces && this.workspaces.current();
    const chosen = ws && ws.scene ? ws.scene : Services.prefs.getStringPref("nimbus.scene", "meadow");
    // A page can ask before the window has finished starting.
    return this.effectiveScene ? this.effectiveScene(chosen) : chosen;
  },

  applyScene() {
    const id = this.sceneId();
    const scene = this.sceneOf(id);
    const root = document.documentElement;
    // Your own wallpaper, when set, decides light or dark and the accent.
    const { NimbusWallpapers } = ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusWallpapers.sys.mjs");
    const wallpaper = NimbusWallpapers.get(id);
    root.setAttribute("nimbus-tone", wallpaper ? wallpaper.tone : scene.tone);
    const accent = (wallpaper && wallpaper.accent) || scene.accent;
    root.style.setProperty("--nimbus-accent", accent);
    // The text that reads on it, for Firefox's own buttons and toggles.
    root.style.setProperty("--nimbus-on-accent", this.inkOn(accent));
    root.toggleAttribute("nimbus-wallpaper", !!wallpaper);
    // The theme's personality, for the styles in themes.css.
    root.setAttribute("nimbus-theme", id);
    root.setAttribute("nimbus-feel", scene.feel || "calm");
    root.setAttribute("nimbus-shape", scene.shape || "default");
    root.setAttribute("nimbus-type", scene.type || "default");
    root.toggleAttribute("nimbus-still", !this.motion());
    this.ambient.set(scene.ambient, scene);
    // Shuffle repaints with a new arrangement; a surprise theme also changes daily.
    const chosen = Services.prefs.getStringPref("nimbus.scene", "meadow");
    const surprise = chosen === "surprise" && !PrivateBrowsingUtils.isWindowPrivate(window);
    this.atmosphere.setScene(id, this.sceneSeed(scene, Services.prefs.getIntPref("nimbus.scene.shuffle", 0), surprise), wallpaper);
    this.updateAmbient();
    // Nimbus pages in this window match their look to it, and so do
    // Firefox's sidebar pages. This runs every minute for the time-of-day
    // theme, and a page redraws itself on the notice, so only send it when
    // the look really changed.
    const look = [id, wallpaper ? wallpaper.tone : scene.tone, (wallpaper && wallpaper.accent) || scene.accent, this.motion()].join("|");
    if (look !== this.lastLook) {
      this.lastLook = look;
      Services.obs.notifyObservers(window, "nimbus-scene-changed");
    }
    if (this.paintSidebarPage) {
      this.paintSidebarPage();
    }
  },

  themeSheet() {
    const link = document.createElementNS("http://www.w3.org/1999/xhtml", "link");
    link.rel = "stylesheet";
    link.href = "chrome://browser/content/nimbus/themes.css";
    document.head.append(link);
  },

  // The painting drifts and the theme's moving layer plays while the painting
  // is in view: on the new tab, with the window in front and not minimized, and
  // motion turned on. Any movement redraws the whole window every frame, so
  // behind a page, where only its edges show, both rest.
  updateAmbient() {
    if (!this.ambient) {
      return;
    }
    const root = document.documentElement;
    const visible = root.hasAttribute("nimbus-blank") && window.windowState !== window.STATE_MINIMIZED;
    const play = visible && this.active && this.motion();
    this.atmosphere.setStill(!play);
    this.ambient.run(play);
    this.ambient.showFront(visible);
    if (visible && !play) {
      this.ambient.still();
    }
  },

  switchMotion() {
    const panels = document.getElementById("tabbrowser-tabpanels");
    panels.removeAttribute("nimbus-switch");
    // Read layout so the animation starts over.
    void panels.offsetWidth;
    panels.setAttribute("nimbus-switch", "true");
    clearTimeout(this.switchTimer);
    this.switchTimer = setTimeout(() => panels.removeAttribute("nimbus-switch"), 900);
  },

  // Gathers the sidebar: navigation and address at the top, tabs in the middle,
  // pinned apps and the mini player at the bottom.
  layout() {
    const container = document.getElementById("sidebar-container");
    this.sidebarHead = document.createXULElement("vbox");
    this.sidebarHead.id = "nimbus-sidebar-head";
    this.sidebarFoot = document.createXULElement("vbox");
    this.sidebarFoot.id = "nimbus-sidebar-foot";
    container.prepend(this.sidebarHead);
    container.append(this.sidebarFoot);
    // Back, forward and reload lead the bar. Firefox's first-run move to vertical
    // tabs leaves the toolbar in a scrambled order, so Nimbus sets it once per
    // profile; the user can still rearrange it afterwards.
    if (Services.prefs.getIntPref("nimbus.navLayout", 0) < 1) {
      Services.prefs.setIntPref("nimbus.navLayout", 1);
      const lead = ["back-button", "forward-button", "stop-reload-button", "vertical-spacer", "urlbar-container"];
      CustomizableUI.beginBatchUpdate();
      try {
        lead.forEach((id, i) => {
          const where = CustomizableUI.getPlacementOfWidget(id);
          if (!where) {
            CustomizableUI.addWidgetToArea(id, CustomizableUI.AREA_NAVBAR, i);
          } else if (where.area === CustomizableUI.AREA_NAVBAR) {
            CustomizableUI.moveWidgetWithinArea(id, i);
          }
        });
        // The sidebar already lists every tab.
        if (CustomizableUI.getPlacementOfWidget("alltabs-button")) {
          CustomizableUI.removeWidgetFromArea("alltabs-button");
        }
      } finally {
        CustomizableUI.endBatchUpdate(true);
      }
    }
    const navbar = document.getElementById("nav-bar");
    // In the sidebar the bar wraps onto rows instead of overflowing. Firefox's
    // overflow measuring misreads the wrapped layout and shuffles the buttons.
    if (navbar.overflowable) {
      navbar.overflowable.uninit();
    }

    // A thin strip over the page column holds the sidebar toggle and the window
    // buttons, and lets the window be dragged.
    const strip = document.createXULElement("hbox");
    strip.id = "nimbus-strip";
    strip.setAttribute("align", "center");
    const toggle = document.createElementNS("http://www.w3.org/1999/xhtml", "button");
    toggle.id = "nimbus-strip-toggle";
    toggle.title = "Show or hide the sidebar (Ctrl+\\)";
    toggle.append(this.icon(document, "sidebar", 16));
    toggle.addEventListener("click", () => this.toggleHidden());
    const stripCenter = document.createXULElement("hbox");
    stripCenter.id = "nimbus-strip-center";
    stripCenter.setAttribute("flex", "1");
    strip.append(toggle, stripCenter);
    const buttons = navbar.querySelector(":scope > .titlebar-buttonbox-container");
    if (buttons) {
      strip.append(buttons);
    }
    document.getElementById("navigator-toolbox").append(strip);
    this.strip = strip;

    // In the compact rail the address field becomes this button.
    const search = document.createElementNS("http://www.w3.org/1999/xhtml", "button");
    search.id = "nimbus-rail-search";
    search.title = "Search or enter address (Ctrl+L)";
    search.append(this.icon(document, "search", 16));
    search.addEventListener("click", () => {
      gURLBar.focus();
      gURLBar.select();
    });
    navbar.insertBefore(search, document.getElementById("PanelUI-button"));

    // The sidebar's own tool buttons (bookmarks, history and so on) are a permanent
    // strip of icons; Nimbus keeps the sidebar to navigation, tabs and apps.
    const sidebarMain = document.querySelector("sidebar-main");
    if (sidebarMain) {
      const addStyles = () => {
        if (!sidebarMain.shadowRoot || sidebarMain.shadowRoot.querySelector("#nimbus-sidebar-style")) {
          return;
        }
        const link = document.createElementNS("http://www.w3.org/1999/xhtml", "link");
        link.id = "nimbus-sidebar-style";
        link.rel = "stylesheet";
        link.href = "chrome://browser/content/nimbus/sidebar-main.css";
        sidebarMain.shadowRoot.append(link);
      };
      addStyles();
      if (sidebarMain.updateComplete) {
        sidebarMain.updateComplete.then(addStyles);
      }
    }
  },

  layoutMode() {
    const mode = Services.prefs.getStringPref("nimbus.layout", "top");
    return this.LAYOUTS.includes(mode) ? mode : "top";
  },

  setLayout(mode) {
    Services.prefs.setStringPref("nimbus.layout", mode);
  },

  toggleCompact() {
    const mode = this.layoutMode();
    this.setLayout(mode === "compact" ? "sidebar" : "compact");
  },

  toggleHidden() {
    const mode = this.layoutMode();
    if (mode === "hidden") {
      this.setLayout(Services.prefs.getStringPref("nimbus.layout.shown", "sidebar"));
    } else if (mode !== "top") {
      Services.prefs.setStringPref("nimbus.layout.shown", mode);
      this.setLayout("hidden");
    }
  },

  // Tabs run down the sidebar in every layout but "top", where they run across
  // the window and the sidebar narrows to a rail of apps.
  applyLayout() {
    const mode = this.layoutMode();
    const root = document.documentElement;
    const vertical = mode !== "top";
    if (Services.prefs.getBoolPref("sidebar.verticalTabs", false) !== vertical) {
      Services.prefs.setBoolPref("sidebar.verticalTabs", vertical);
    }
    root.setAttribute("nimbus-layout", mode);
    this.setPeek(false);
    // Each step stands alone, so one going wrong can't leave the rest undone.
    try {
      const navbar = document.getElementById("nav-bar");
      const toolbox = document.getElementById("navigator-toolbox");
      if (vertical) {
        if (navbar.parentNode !== this.sidebarHead) {
          this.sidebarHead.prepend(navbar);
        }
      } else if (navbar.parentNode !== toolbox) {
        // Back where Firefox keeps it: above the bookmarks bar.
        const bookmarks = document.getElementById("PersonalToolbar");
        const before = bookmarks && bookmarks.parentNode === toolbox ? bookmarks : this.strip.parentNode === toolbox ? this.strip : null;
        toolbox.insertBefore(navbar, before);
      }
    } catch (e) {
      console.error("Nimbus: placing navigation", e);
    }
    this.placeMini();
    try {
      this.placeWorkspaces(vertical);
      // Firefox may finish moving the tabs after this runs.
      setTimeout(() => this.placeWorkspaces(this.layoutMode() !== "top"), 0);
    } catch (e) {
      console.error("Nimbus: placing workspaces", e);
    }
    try {
      if (window.SidebarController && SidebarController._state) {
        SidebarController._state.launcherExpanded = vertical && mode !== "compact";
        if (!SidebarController._state.launcherVisible) {
          SidebarController._state.userLauncherVisible = true;
        }
      }
    } catch (e) {
      console.error("Nimbus: sidebar state", e);
    }
    this.keepSidebarShown();
  },

  // The workspace switcher sits just above the tabs: at the bottom of the
  // sidebar's head, or at the start of the tab strip across the top.
  placeWorkspaces(vertical) {
    const bar = this.workspaces && this.workspaces.root;
    if (!bar) {
      return;
    }
    if (vertical) {
      if (bar.parentNode !== this.sidebarHead) {
        this.sidebarHead.append(bar);
      }
      return;
    }
    const tabs = document.getElementById("tabbrowser-tabs");
    if (tabs && tabs.parentNode && bar.nextSibling !== tabs) {
      tabs.parentNode.insertBefore(bar, tabs);
    }
  },

  // Across the top the mini player becomes a now-playing pill beside the
  // address bar; otherwise it sits at the foot of the sidebar. Checked again on
  // every media update, so it always ends up in the right place.
  placeMini() {
    if (!this.mini) {
      return;
    }
    const home = this.layoutMode() === "top" ? document.getElementById("nav-bar") : this.sidebarFoot;
    if (home && this.mini.root.parentNode !== home) {
      home.append(this.mini.root);
    }
  },

  // Firefox hides its sidebar when tabs run across the top and it has no tools
  // to show. The Nimbus sidebar holds navigation or apps in every layout (the
  // hidden layout slides it away instead), so it stays.
  keepSidebarShown() {
    const container = document.getElementById("sidebar-container");
    if (!container) {
      return;
    }
    container.hidden = false;
    if (!this.sidebarWatch) {
      this.sidebarWatch = new MutationObserver(() => {
        if (container.hidden) {
          container.hidden = false;
        }
      });
      this.sidebarWatch.observe(container, { attributes: true, attributeFilter: ["hidden"] });
    }
  },

  // In the hidden layout, the sidebar slides over the page while the pointer is
  // at the window's left edge or over the sidebar itself.
  setupPeek() {
    const edge = document.createXULElement("box");
    edge.id = "nimbus-edge";
    document.getElementById("browser").append(edge);
    let enter = 0;
    edge.addEventListener("mouseenter", () => {
      clearTimeout(enter);
      enter = setTimeout(() => this.setPeek(true), 80);
    });
    edge.addEventListener("mouseleave", () => clearTimeout(enter));
    const container = document.getElementById("sidebar-container");
    const leave = () => {
      clearTimeout(this.peekTimer);
      this.peekTimer = setTimeout(() => {
        const popupOpen = [...document.querySelectorAll("menupopup, panel")].some((p) => p.state === "open" || p.state === "showing");
        if (popupOpen || container.matches(":hover")) {
          leave();
          return;
        }
        this.setPeek(false);
      }, 420);
    };
    container.addEventListener("mouseleave", leave);
    container.addEventListener("mouseenter", () => clearTimeout(this.peekTimer));
  },

  setPeek(on) {
    document.documentElement.toggleAttribute("nimbus-peek", on && this.layoutMode() === "hidden");
  },

  keys() {
    const keyset = document.getElementById("mainKeyset");
    // Ctrl+Shift+B switches the compact sidebar, as in Nimbus elsewhere; the
    // bookmarks toolbar it used to toggle stays in the menu.
    const bookmarksKey = document.getElementById("viewBookmarksToolbarKb");
    if (bookmarksKey) {
      bookmarksKey.remove();
    }
    const add = (id, key, modifiers, fn) => {
      const el = document.createXULElement("key");
      el.id = id;
      el.setAttribute("key", key);
      el.setAttribute("modifiers", modifiers);
      el.setAttribute("reserved", "true");
      el.addEventListener("command", fn);
      keyset.append(el);
    };
    add("key_nimbusPlayer", "M", "accel,shift", () => (this.player.open ? this.player.hide() : this.showPlayer()));
    add("key_nimbusCompact", "B", "accel,shift", () => this.toggleCompact());
    add("key_nimbusHide", "\\", "accel", () => this.toggleHidden());
    add("key_nimbusNotebook", "L", "accel,shift", () => this.notebook.toggle());
    // Alt+1 to Alt+9 switch workspaces. Pages may still use these keys.
    for (let i = 1; i <= 9; i++) {
      add(`key_nimbusWorkspace${i}`, String(i), "alt", () => {
        const ws = this.workspaces && this.workspaces.list[i - 1];
        if (ws) {
          this.workspaces.switchTo(ws.id);
        }
      });
      document.getElementById(`key_nimbusWorkspace${i}`).removeAttribute("reserved");
    }
  },

  // Finds any open tab. Loaded and built the first time it's asked for.
  async searchTabs() {
    this.tabSearch ||= import("chrome://browser/content/nimbus/tabsearch.mjs").then(({ TabSearch }) => new TabSearch(window));
    (await this.tabSearch).toggle();
  },

  // Firefox already has a "Search tabs", on Ctrl+Shift+A, in the History menu
  // and in the list of all tabs: the address field, limited to open tabs. Each
  // of them opens Nimbus's tab search, and so do the tabs' right-click menus.
  // Firefox's add-ons page is on Ctrl+Shift+F and in the menus, as before.
  tabSearchEntry() {
    PlacesCommandHook.searchTabs = () => this.searchTabs();
    window.addEventListener(
      "command",
      (e) => {
        // The list's own code loads when the list first opens, so it can't be
        // changed before then.
        if (e.target.id === "allTabsMenu-searchTabs") {
          gTabsPanel.searchTabs = () => this.searchTabs();
        }
      },
      true
    );
    // Like Nimbus's other shortcuts, a page can't keep it for itself.
    document.getElementById("key_searchTabs")?.setAttribute("reserved", "true");
    const entry = (id, attrs = {}) => {
      const item = document.createXULElement("menuitem");
      for (const [k, v] of Object.entries({ id, label: "Search tabs", accesskey: "a", key: "key_searchTabs", ...attrs })) {
        item.setAttribute(k, v);
      }
      item.addEventListener("command", () => this.searchTabs());
      return item;
    };
    // At the end, where Firefox leaves room for other people's entries: it
    // puts the rest of a tab's menu in an order of its own.
    document.getElementById("tabContextMenu")?.append(entry("nimbus-search-tabs"));
    // The menu of the strip around the tabs; "tabbar" keeps it out of the
    // other toolbars' menus.
    document.getElementById("toolbar-context-undoCloseTab")?.after(entry("nimbus-search-tabs-strip", { contexttype: "tabbar" }));
  },

  // Every way into Firefox's settings opens Nimbus Settings, at the section the
  // link names: the menu, the gear in search, the links in panels, and the
  // addresses about:preferences and about:settings (see newTabPage).
  settingsEntry() {
    window.openPreferences = (pane) => this.openSettings(this.settingsSection(pane));
  },

  // An address typed in the address bar, and most links Firefox's code opens,
  // go through URILoadingHelper, which every window shares. From a tab on a web
  // page it loads Firefox's own pages straight into another process, where the
  // tab listener in newTabPage never sees the load start, so Firefox's page
  // showed. The address is swapped for Nimbus's here, before anything loads.
  // Only trusted loads are swapped: a page can't link to these anyway.
  aboutAddresses() {
    const { URILoadingHelper } = ChromeUtils.importESModule("resource:///modules/URILoadingHelper.sys.mjs");
    if (URILoadingHelper.nimbusRedirects) {
      return;
    }
    URILoadingHelper.nimbusRedirects = true;
    const { openLinkIn, switchToTabHavingURI } = URILoadingHelper;
    const nimbusOf = (win) => (win && win.gNimbus) || Services.wm.getMostRecentWindow("navigator:browser")?.gNimbus;
    URILoadingHelper.openLinkIn = function (win, url, where, params) {
      const trusted = !params || !params.triggeringPrincipal || params.triggeringPrincipal.isSystemPrincipal;
      const to = trusted && nimbusOf(win)?.aboutRedirect(url);
      return openLinkIn.call(this, win, to || url, where, params);
    };
    // Code that looks for an open settings or downloads tab finds Nimbus's.
    URILoadingHelper.switchToTabHavingURI = function (win, uri, openNew, openParams = {}, ...rest) {
      const nimbus = nimbusOf(win);
      const to = nimbus?.aboutRedirect(uri);
      if (!to || !(to.startsWith(nimbus.SETTINGS_URL) || to === nimbus.DOWNLOADS_URL)) {
        return switchToTabHavingURI.call(this, win, uri, openNew, openParams, ...rest);
      }
      const params = { ...openParams, ignoreFragment: "whenComparingAndReplace", triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() };
      return switchToTabHavingURI.call(this, win, to, openNew, params, ...rest);
    };
  },

  // Where Nimbus sends one of Firefox's own addresses, or null to leave it:
  // its settings page (about:preferences and about:settings, any spelling) to
  // Nimbus Settings at the section after the #; about:downloads to the Nimbus
  // downloads page; about:rights, Mozilla's terms of use, to the licence Nimbus
  // is under; and its start pages, with the Pocket pages Firefox no longer has
  // and which only ended in an error page, to the Nimbus new tab, unless that
  // is turned off.
  aboutRedirect(value) {
    let uri = value;
    if (typeof value === "string") {
      try {
        uri = Services.io.newURI(value.trim());
      } catch {
        return null;
      }
    }
    if (!uri || !uri.schemeIs || !uri.schemeIs("about")) {
      return null;
    }
    const name = uri.filePath.toLowerCase();
    if (name === "preferences" || name === "settings") {
      return this.settingsURL(uri.ref);
    }
    const pages = { downloads: this.DOWNLOADS_URL, rights: this.LICENSE_URL, credits: this.LICENSE_URL, mozilla: this.NEWTAB_URL, robots: this.NEWTAB_URL };
    if (Object.hasOwn(pages, name)) {
      return pages[name];
    }
    const start = ["home", "newtab", "welcome", "pocket-saved", "pocket-signup", "pocket-home"];
    return start.includes(name) && Services.prefs.getBoolPref("nimbus.newtab", true) ? this.NEWTAB_URL : null;
  },

  // The Nimbus section for a name Firefox's code passes to openPreferences or
  // puts after the # of about:preferences, or null for the top.
  settingsSection(pane) {
    if (!pane || typeof pane !== "string") {
      return null;
    }
    // "paneSearch" is "search", the spelling Firefox's own address uses.
    const name = pane.replace(/^pane(?=[A-Z])/, "").replace(/^[A-Z]/, (c) => c.toLowerCase());
    const sections = this.SETTINGS_SECTIONS;
    if (Object.hasOwn(sections, name)) {
      return sections[name];
    }
    const group = name.split("-")[0];
    return Object.hasOwn(sections, group) ? sections[group] : null;
  },

  settingsURL(name) {
    const section = this.settingsSection(name);
    return section ? `${this.SETTINGS_URL}#${section}` : this.SETTINGS_URL;
  },

  // About Nimbus in the Help menu and the hamburger opens Settings > About,
  // which has Nimbus's own version. Firefox's About window has Firefox's
  // version and Mozilla's text.
  aboutEntry() {
    window.openAboutDialog = () => this.openSettings("about");
  },

  // Ctrl+J, Tools > Downloads, "Show all downloads" and about:downloads open the
  // Nimbus downloads page in place of Firefox's Library. The rest is in
  // NimbusDownloads.sys.mjs.
  downloadsEntry() {
    const { NimbusDownloads } = ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusDownloads.sys.mjs");
    NimbusDownloads.hook(window);
  },

  openLicense() {
    // Everyone whose work is in Nimbus, with their licenses.
    switchToTabHavingURI("about:license", true, { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });
  },

  openSettings(section = null) {
    const url = section ? `${this.SETTINGS_URL}#${section}` : this.SETTINGS_URL;
    switchToTabHavingURI(url, true, { ignoreFragment: "whenComparingAndReplace", triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });
  },

  // Firefox's own sidebar pages (the AI chatbot, bookmarks, history) take the
  // Nimbus panel's colors and light or dark tone instead of the system's.
  sidebarPages() {
    const sidebar = document.getElementById("sidebar");
    if (!sidebar) {
      return;
    }
    this.paintSidebarPage = () => {
      const doc = sidebar.contentDocument;
      if (!doc || !doc.documentElement || doc.location.href === "about:blank") {
        return;
      }
      const cs = getComputedStyle(document.documentElement);
      const tone = document.documentElement.getAttribute("nimbus-tone") === "dark" ? "dark" : "light";
      // These pages forbid inline style sheets; setting the root's own style
      // from here is still allowed.
      const root = doc.documentElement.style;
      root.setProperty("color-scheme", tone, "important");
      root.setProperty("--sidebar-background-color", cs.getPropertyValue("--nimbus-panel").trim(), "important");
      root.setProperty("--sidebar-text-color", cs.getPropertyValue("--nimbus-fg").trim(), "important");
    };
    sidebar.addEventListener("load", () => this.paintSidebarPage(), true);
  },

  // Mouse gestures: hold the right button and draw. Off until turned on in
  // Settings; the page's process reads the path, this window acts on it.
  gestures() {
    try {
      ChromeUtils.registerWindowActor("NimbusGestures", {
        parent: { esModuleURI: "chrome://browser/content/nimbus/NimbusGesturesParent.sys.mjs" },
        child: {
          esModuleURI: "chrome://browser/content/nimbus/NimbusGesturesChild.sys.mjs",
          events: { mousedown: { capture: true }, mousemove: { capture: true }, mouseup: { capture: true }, contextmenu: { capture: true } },
        },
        matches: ["http://*/*", "https://*/*", "file:///*"],
        // Paths are only letters, checked against a fixed list by the parent.
        safeForUntrustedWebProcess: true,
      });
    } catch {
      // Already registered by an earlier window.
    }
    this.gestureLabel = document.createElementNS("http://www.w3.org/1999/xhtml", "div");
    this.gestureLabel.id = "nimbus-gesture";
    this.gestureLabel.hidden = true;
    document.getElementById("browser").parentNode.append(this.gestureLabel);
  },

  // Says which gesture ran, briefly, over the page.
  gestureShown(name) {
    const el = this.gestureLabel;
    el.textContent = name;
    el.hidden = false;
    el.removeAttribute("fading");
    void el.offsetWidth;
    el.setAttribute("fading", "true");
    clearTimeout(this.gestureTimer);
    this.gestureTimer = setTimeout(() => (el.hidden = true), 900);
  },

  // Right-click any part of a page to hide it on that site from now on, or to
  // bring back what was hidden there.
  siteTweaks() {
    const { NimbusTweaks } = ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusTweaks.sys.mjs");
    NimbusTweaks.init();
    const menu = document.getElementById("contentAreaContextMenu");
    const hide = document.createXULElement("menuitem");
    hide.id = "nimbus-context-hide";
    hide.setAttribute("accesskey", "H");
    const unhide = document.createXULElement("menuitem");
    unhide.id = "nimbus-context-unhide";
    const anchor = document.getElementById("context-sep-viewsource") || document.getElementById("inspect-separator");
    menu.insertBefore(hide, anchor);
    menu.insertBefore(unhide, anchor);
    const siteOf = () => {
      const ctx = window.gContextMenu;
      const p = ctx && ctx.principal;
      if (!p || !(p.schemeIs("http") || p.schemeIs("https")) || PrivateBrowsingUtils.isWindowPrivate(window)) {
        return null;
      }
      return p.host.replace(/^www\./, "");
    };
    const actor = () => {
      try {
        return window.gContextMenu.actor.manager.getActor("NimbusTweaks");
      } catch {
        return null;
      }
    };
    menu.addEventListener("popupshowing", (e) => {
      if (e.target !== menu) {
        return;
      }
      const site = siteOf();
      hide.hidden = !site;
      unhide.hidden = !site || !NimbusTweaks.get(site).hide.length;
      if (site) {
        hide.setAttribute("label", `Hide this on ${site}`);
        unhide.setAttribute("label", `Show hidden parts on ${site}`);
      }
    });
    hide.addEventListener("command", async () => {
      const a = actor();
      const r = a && (await a.sendQuery("Hide"));
      if (r && r.selector) {
        NimbusTweaks.addHide(r.site, r.selector);
      }
    });
    unhide.addEventListener("command", async () => {
      const site = siteOf();
      const a = actor();
      if (site) {
        await NimbusTweaks.clearHides(site);
        if (a) {
          a.sendQuery("Reapply");
        }
      }
    });
  },

  // Right-click any picture on the web to make it the current theme's wallpaper.
  wallpaperMenu() {
    const menu = document.getElementById("contentAreaContextMenu");
    if (!menu || PrivateBrowsingUtils.isWindowPrivate(window)) {
      return;
    }
    const item = document.createXULElement("menuitem");
    item.id = "nimbus-context-wallpaper";
    const anchor = document.getElementById("context-saveimage");
    if (anchor) {
      anchor.after(item);
    } else {
      menu.append(item);
    }
    // The theme in view: a workspace can have one of its own.
    const themeId = () => this.sceneId();
    menu.addEventListener("popupshowing", (e) => {
      if (e.target !== menu) {
        return;
      }
      const show = !!(window.gContextMenu && gContextMenu.onImage && gContextMenu.mediaURL);
      item.hidden = !show;
      if (show) {
        item.setAttribute("label", `Use as wallpaper for ${this.sceneOf(themeId()).name}`);
      }
    });
    item.addEventListener("command", async () => {
      const src = window.gContextMenu && gContextMenu.mediaURL;
      if (!src) {
        return;
      }
      try {
        await this.setWallpaperFrom(src, themeId());
      } catch (e) {
        console.error("Nimbus: couldn't use that picture", e);
      }
    });
  },

  async setWallpaperFrom(src, id) {
    const { NimbusWallpapers, measureImage } = ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusWallpapers.sys.mjs");
    const res = await fetch(src, { credentials: "omit" });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const blob = await res.blob();
    if (!blob.type.startsWith("image/")) {
      throw new Error(`Not an image: ${blob.type}`);
    }
    const look = await measureImage(document, blob);
    await NimbusWallpapers.set(id, await blob.arrayBuffer(), blob.type, look);
  },

  // Ad blocking and the answers to cookie pop-ups run once for the whole
  // browser; each window adds a way to leave the site in front of you alone.
  adblock() {
    const { NimbusAdblock } = ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusAdblock.sys.mjs");
    const { NimbusConsent } = ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusConsent.sys.mjs");
    NimbusAdblock.init();
    ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusSafety.sys.mjs").NimbusSafety.init();
    NimbusConsent.init();
    const menu = document.getElementById("contentAreaContextMenu");
    if (!menu) {
      return;
    }
    const item = document.createXULElement("menuitem");
    item.id = "nimbus-context-allow-ads";
    item.setAttribute("type", "checkbox");
    const sep = document.createXULElement("menuseparator");
    sep.id = "nimbus-context-allow-ads-sep";
    menu.append(sep, item);
    const hostOf = () => {
      const uri = gBrowser.selectedBrowser.currentURI;
      return uri && /^https?$/.test(uri.scheme) ? uri.host.replace(/^www\./, "") : "";
    };
    menu.addEventListener("popupshowing", (e) => {
      if (e.target !== menu) {
        return;
      }
      const host = hostOf();
      const show = !!host && (NimbusAdblock.enabled() || NimbusConsent.enabled()) && !(window.gContextMenu && (gContextMenu.isTextSelected || gContextMenu.onEditable));
      item.hidden = sep.hidden = !show;
      if (show) {
        item.setAttribute("label", NimbusAdblock.enabled() ? `Allow ads on ${host}` : `Show cookie pop-ups on ${host}`);
        item.toggleAttribute("checked", NimbusAdblock.isAllowed(host));
      }
    });
    item.addEventListener("command", () => {
      const host = hostOf();
      if (host) {
        NimbusAdblock.setAllowed(host, !NimbusAdblock.isAllowed(host), PrivateBrowsingUtils.isWindowPrivate(window));
        gBrowser.selectedBrowser.reload();
      }
    });
  },

  // Links are opened and copied without their tracking codes.
  cleanLinks() {
    const { NimbusLinks } = ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusLinks.sys.mjs");
    NimbusLinks.start();
    NimbusLinks.attach(window);
  },

  // Crash reports stay on this computer unless you choose to send one: the
  // crash reporter's send box starts unticked. Done once, so a later choice
  // to send them is kept.
  privacy() {
    if (Services.prefs.getBoolPref("nimbus.crashReports.optedOut", false)) {
      return;
    }
    try {
      const reporter = Services.appinfo.QueryInterface(Ci.nsICrashReporter);
      if (reporter.crashReporterEnabled) {
        reporter.submitReports = false;
      }
      Services.prefs.setBoolPref("nimbus.crashReports.optedOut", true);
    } catch (e) {
      console.error("Nimbus: crash report setting", e);
    }
  },

  // Firefox's tab hover card names a tab by its host, which for Nimbus's own
  // pages is "browser", and pictures it by capturing the page, which for the
  // see-through ones leaves out the painting. They're named Nimbus, and the
  // capture is drawn over the painting the way the page looks in the window.
  // Both live in modules every window shares, so they're changed once.
  tabPreviews() {
    const tabs = gBrowser.tabContainer;
    tabs.ensureTabPreviewPanelLoaded();
    const panel = tabs.previewPanel?.tabPanel;
    const card = panel && Object.getPrototypeOf(panel);
    if (card && !card.nimbusNamed) {
      card.nimbusNamed = true;
      const pretty = card.getPrettyURI;
      card.getPrettyURI = function (uri) {
        return String(uri).startsWith("chrome://browser/content/nimbus/") ? "Nimbus" : pretty.call(this, uri);
      };
    }
    this.previewMemory(tabs, document.querySelector("#tab-preview-panel .tab-preview-text-container"));
    const { PageThumbs } = ChromeUtils.importESModule("resource://gre/modules/PageThumbs.sys.mjs");
    if (!PageThumbs.nimbusPainted) {
      PageThumbs.nimbusPainted = true;
      const capture = PageThumbs.captureTabPreviewThumbnail;
      PageThumbs.captureTabPreviewThumbnail = function (browser, canvas) {
        try {
          browser.ownerDocument?.defaultView?.gNimbus?.paintBehind(browser, canvas);
        } catch (e) {
          console.warn("Nimbus: couldn't put the painting behind a tab's preview", e);
        }
        return capture.call(this, browser, canvas);
      };
    }
  },

  // Under the address, the card says how much memory the tab uses.
  previewMemory(tabs, text) {
    if (!text) {
      return;
    }
    const { NimbusSites, sizeText } = ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusSites.sys.mjs");
    const line = document.createElement("div");
    line.className = "tab-preview-memory";
    line.hidden = true;
    text.append(line);
    let shown = null;
    tabs.addEventListener("TabHoverStart", async (e) => {
      const tab = e.target;
      if (shown !== tab) {
        line.hidden = true;
      }
      shown = tab;
      const use = await NimbusSites.ofTab(tab);
      // The pointer may be on another tab by now.
      if (shown === tab) {
        line.textContent = use ? (use.asleep ? "Asleep" : `${sizeText(use.memory)} of memory`) : "";
        line.hidden = !use;
      }
    });
  },

  // Draws the part of the painting that sits behind the top of a see-through
  // page, at the canvas's shape, for the page's capture to land on.
  paintBehind(browser, canvas) {
    const img = browser.hasAttribute("transparent") && this.atmosphere?.scenes.lastElementChild?.querySelector("img");
    if (!img || !img.complete || !img.naturalWidth) {
      return;
    }
    // The painting covers the window like object-fit: cover.
    const scale = Math.max(window.innerWidth / img.naturalWidth, window.innerHeight / img.naturalHeight);
    const left = (window.innerWidth - img.naturalWidth * scale) / 2;
    const top = (window.innerHeight - img.naturalHeight * scale) / 2;
    const box = browser.getBoundingClientRect();
    const height = (box.width * canvas.height) / canvas.width;
    canvas.getContext("2d").drawImage(img, (box.left - left) / scale, (box.top - top) / scale, box.width / scale, height / scale, 0, 0, canvas.width, canvas.height);
  },

  // Small wording fixes so the chrome reads like the rest of Nimbus.
  polish() {
    const newTab = document.getElementById("tabs-newtab-button");
    if (newTab) {
      newTab.removeAttribute("data-l10n-id");
      newTab.setAttribute("label", "New tab");
      newTab.setAttribute("tooltiptext", "New tab (Ctrl+T)");
    }
  },

  // A new tab or window doesn't put the cursor in the address field; the page
  // gets the focus. The address field is a click or Ctrl+L away.
  quietNewTabs() {
    // Firefox marks a new tab's address field to be focused before it sends
    // TabOpen, and acts on the mark when the tab is selected.
    gBrowser.tabContainer.addEventListener("TabOpen", (e) => {
      if (e.target.linkedBrowser) {
        gURLBar.getBrowserState(e.target.linkedBrowser).urlbarFocused = false;
      }
    });
    // A new window has already focused it by the time Nimbus starts. Leave it
    // if something has been typed there since.
    const first = gBrowser.selectedBrowser;
    if (gURLBar.focused && !gURLBar.value && !gURLBar.view.isOpen && isBlankPageURL(first.currentURI.spec)) {
      gURLBar.getBrowserState(first).urlbarFocused = false;
      first.focus();
    }
  },

  // New tabs open the Nimbus page, which the address field treats as blank.
  newTabPage() {
    const url = this.NEWTAB_URL;
    // No Nimbus page shows its chrome:// address in the address field.
    for (const page of [url, this.SETTINGS_URL, this.INTRO_URL]) {
      if (!gInitialPages.includes(page)) {
        gInitialPages.push(page);
      }
    }
    // The first tab may have loaded before these were known as blank pages.
    if (!gURLBar.focused && [url, this.SETTINGS_URL, this.INTRO_URL].includes(gURLBar.value)) {
      gURLBar.handleRevert();
    }
    const { AboutNewTab } = ChromeUtils.importESModule("resource:///modules/AboutNewTab.sys.mjs");
    if (Services.prefs.getBoolPref("nimbus.newtab", true) && AboutNewTab.newTabURL !== url) {
      AboutNewTab.newTabURL = url;
    }
    const on = Services.prefs.getBoolPref("nimbus.newtab", true);
    const system = Services.scriptSecurityManager.getSystemPrincipal();
    const open = (browser, to = url) => browser.fixupAndLoadURIString(to, { triggeringPrincipal: system });
    // Firefox's own start pages, where they appear before Nimbus is ready. A
    // private window's first tab loads its page later, so that one is swapped
    // when it arrives, once per tab.
    const replace = ["about:home", "about:newtab", "about:privatebrowsing"];
    const isPrivate = PrivateBrowsingUtils.isWindowPrivate(window);
    const swapped = new WeakSet();
    for (const tab of gBrowser.tabs) {
      const spec = tab.linkedBrowser.currentURI.spec;
      if (on && replace.includes(spec) && (isPrivate || spec !== "about:privatebrowsing")) {
        swapped.add(tab.linkedBrowser);
        open(tab.linkedBrowser);
      }
    }

    // Firefox's pages that Nimbus replaces (see aboutRedirect) are replaced
    // every time they load, typed, linked or restored with a session, not only
    // in the tabs open at start. aboutAddresses catches most of them before
    // they load; this listener catches the rest.
    const redirectFor = (uri) => this.aboutRedirect(uri);
    const downloadsPage = this.DOWNLOADS_URL;

    // The new tab page and the intro are see-through so the painting shows
    // behind them, with no card around them; every other page keeps its normal
    // opaque background. Firefox resets the flag on each navigation, and this
    // listener runs after it.
    const blank = () => {
      const spec = gBrowser.selectedBrowser.currentURI.spec;
      document.documentElement.toggleAttribute("nimbus-blank", spec === url || spec === this.INTRO_URL);
      this.updateAmbient();
    };
    const sync = (browser, spec) => {
      // A # after Settings picks a section; the page is the same one.
      const page = spec.split("#")[0];
      browser.toggleAttribute("transparent", page === url || page === this.SETTINGS_URL || page === this.INTRO_URL);
      // Typed as one of Firefox's addresses, the page Nimbus sent it to would
      // keep that text in the address field; it shows what that page shows
      // (nothing, for Nimbus's own pages).
      if (browser.userTypedValue && redirectFor(browser.userTypedValue)?.split("#")[0] === page) {
        browser.userTypedValue = null;
        if (browser === gBrowser.selectedBrowser) {
          gURLBar.handleRevert();
        }
      }
      if (browser === gBrowser.selectedBrowser) {
        blank();
      }
    };
    gBrowser.addTabsProgressListener({
      // The load is stopped as it starts, before the page is shown or enters
      // the tab's history, so there is no stock page to flash or go back to.
      onStateChange(browser, webProgress, request, stateFlags) {
        const { STATE_START, STATE_IS_DOCUMENT } = Ci.nsIWebProgressListener;
        if (!webProgress.isTopLevel || !(stateFlags & STATE_START) || !(stateFlags & STATE_IS_DOCUMENT)) {
          return;
        }
        const target = redirectFor(request && request.URI);
        if (target) {
          request.cancel(Cr.NS_BINDING_ABORTED);
          Services.tm.dispatchToMainThread(() => browser.isConnected && open(browser, target));
        }
      },
      onLocationChange(browser, webProgress, request, location, flags) {
        if (!webProgress.isTopLevel) {
          return;
        }
        // An address that fails before any load starts, like about:pocket-saved
        // typed in the address bar, only shows up here, as an error page that
        // leaves nothing in the history.
        const target = flags & Ci.nsIWebProgressListener.LOCATION_CHANGE_ERROR_PAGE && redirectFor(location);
        if (target) {
          open(browser, target);
          return;
        }
        // A page reached some way that skipped both the address swap and the
        // start of the load (a restored tab, say) is replaced as soon as it
        // shows, in its place in history. NimbusDownloads does this for
        // about:downloads itself.
        const later = !(flags & Ci.nsIWebProgressListener.LOCATION_CHANGE_SAME_DOCUMENT) && redirectFor(location);
        if (later && later !== downloadsPage) {
          browser.fixupAndLoadURIString(later, { triggeringPrincipal: system, loadFlags: Ci.nsIWebNavigation.LOAD_FLAGS_REPLACE_HISTORY });
          return;
        }
        if (on && isPrivate && location.spec === "about:privatebrowsing" && !swapped.has(browser)) {
          swapped.add(browser);
          open(browser);
          return;
        }
        sync(browser, location.spec);
      },
    });
    gBrowser.tabContainer.addEventListener("TabSelect", blank);
    for (const tab of gBrowser.tabs) {
      sync(tab.linkedBrowser, tab.linkedBrowser.currentURI.spec);
      // A first tab that began on Firefox's settings address (from -preferences
      // or a restored session) started loading before this listener was added.
      const uri = tab.linkedBrowser.currentURI;
      if (uri.schemeIs("about") && /^(preferences|settings)$/i.test(uri.filePath)) {
        // In place of Firefox's page in the tab's history, not after it.
        tab.linkedBrowser.fixupAndLoadURIString(this.settingsURL(uri.ref), { triggeringPrincipal: system, loadFlags: Ci.nsIWebNavigation.LOAD_FLAGS_REPLACE_HISTORY });
      }
    }
  },

  // The first time Nimbus starts, the setup intro takes the first tab. It
  // shows once; Settings can run it again.
  maybeIntro() {
    if (Services.prefs.getBoolPref("nimbus.intro.done", false) || PrivateBrowsingUtils.isWindowPrivate(window)) {
      return;
    }
    Services.prefs.setBoolPref("nimbus.intro.done", true);
    const browser = gBrowser.selectedBrowser;
    const blankPages = [this.NEWTAB_URL, "about:home", "about:newtab", "about:blank"];
    if (blankPages.includes(browser.currentURI.spec)) {
      browser.fixupAndLoadURIString(this.INTRO_URL, { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });
    } else {
      this.openIntro();
    }
  },

  openIntro() {
    switchToTabHavingURI(this.INTRO_URL, true, { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });
  },

  showPlayer() {
    if (this.player) {
      this.player.show();
    }
  },

  onMedia(st) {
    // What plays in a private window stays there.
    if (!PrivateBrowsingUtils.isWindowPrivate(window)) {
      st = { ...st, sessions: st.sessions.filter((s) => !s.private) };
    }
    this.lastMedia = st;
    this.placeMini();
    this.mini.update(st);
    this.player.update(st);
    const s = st.sessions.find((x) => x.id === st.focusId) || st.sessions[0];
    const art = s && s.artwork;
    const tintOn = Services.prefs.getBoolPref("nimbus.media.tint", true);
    if (!art || !s.playing || !tintOn) {
      this.atmosphere.setTint(null);
      document.documentElement.style.removeProperty("--nimbus-glow");
      return;
    }
    if (art !== this.paletteFor) {
      this.paletteFor = art;
      this.paletteFrom(document, art)
        .catch(() => null)
        .then((p) => {
          // The song may have changed while its cover was loading.
          if (this.paletteFor === art) {
            this.palette = p;
            this.onMedia(this.lastMedia);
          }
        });
      return;
    }
    const p = this.palette;
    if (p && p.vivid) {
      this.atmosphere.setTint(p);
      document.documentElement.style.setProperty("--nimbus-glow", p.colors[0]);
    } else {
      this.atmosphere.setTint(null);
      document.documentElement.style.removeProperty("--nimbus-glow");
    }
  },
};

{
  gNimbus.cover();
  // Taking tracking codes off links is on by default. A choice against it has to
  // hold before the first page opens and before Tracking protection starts.
  if (!Services.prefs.getBoolPref("nimbus.cleanLinks", true)) {
    ChromeUtils.importESModule("chrome://browser/content/nimbus/NimbusLinks.sys.mjs").NimbusLinks.apply();
  }
  let waiting = true;
  // Also when the window closes before it has started, or it would stay in memory.
  const stopWaiting = () => {
    if (waiting) {
      waiting = false;
      Services.obs.removeObserver(startNimbus, "browser-delayed-startup-finished");
    }
  };
  window.addEventListener("unload", stopWaiting, { once: true });
  const startNimbus = (subject) => {
    if (subject === window) {
      stopWaiting();
      gNimbus
        .init()
        .catch((e) => console.error("Nimbus failed to start", e))
        .finally(() => gNimbus.uncover());
    }
  };
  Services.obs.addObserver(startNimbus, "browser-delayed-startup-finished");
}
