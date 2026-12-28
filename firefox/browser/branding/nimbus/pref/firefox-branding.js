/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// This file contains branding-specific prefs.

pref("startup.homepage_override_url", "");
pref("startup.homepage_welcome_url", "");
pref("startup.homepage_welcome_url.additional", "");
// The time interval between checks for a new version (in seconds)
pref("app.update.interval", 86400); // 24 hours
// Give the user x seconds to react before showing the big UI. default=24 hours
pref("app.update.promptWaitTime", 86400);
// URL user can browse to manually if for some reason all update installation
// attempts fail.
pref("app.update.url.manual", "https://github.com/Primnox/nimbus/releases");
// A default value for the "More information about this update" link
// supplied in the "An update is available" page of the update wizard.
pref("app.update.url.details", "https://github.com/Primnox/nimbus/releases");

// The number of days a binary is permitted to be old
// without checking for an update.  This assumes that
// app.update.checkInstallTime is true.
pref("app.update.checkInstallTime.days", 2);

// Give the user x seconds to reboot before showing a badge on the hamburger
// button. default=immediately
pref("app.update.badgeWaitTime", 0);

// Number of usages of the web console.
// If this is less than 5, then pasting code into the web console is disabled
pref("devtools.selfxss.count", 5);

// Nimbus defaults.
pref("sidebar.revamp", true);
pref("sidebar.verticalTabs", false);
pref("sidebar.visibility", "always-show");
pref("sidebar.main.tools", "");
pref("sidebar.expandOnHover", false);
pref("browser.toolbars.bookmarks.visibility", "never");
pref("browser.tabs.inTitlebar", 1);
pref("browser.newtabpage.activity-stream.showSponsored", false);
pref("browser.newtabpage.activity-stream.showSponsoredTopSites", false);
// No Pocket stories on Firefox's start page, in case a stock page is ever shown.
pref("browser.newtabpage.activity-stream.feeds.section.topstories", false);
pref("browser.newtabpage.activity-stream.feeds.system.topstories", false);
pref("browser.urlbar.suggest.quicksuggest.sponsored", false);
pref("browser.aboutwelcome.enabled", false);
// No privacy notice tab or what's-new page opening by itself.
pref("datareporting.policy.firstRunURL", "");
pref("browser.startup.homepage_override.mstone", "ignore");
// No "Open previous tabs?" bar; Settings has Continue where you left off.
pref("browser.startup.couldRestoreSession.count", 2);
pref("browser.shell.checkDefaultBrowser", false);

// The painted scene: meadow, dune, tide, bloom, dusk, pine or auto.
// Tabs across the top, as in Opera Air; Settings offers the sidebar layouts.
pref("nimbus.layout", "top");
pref("nimbus.scene", "meadow");
pref("nimbus.motion", true);
pref("nimbus.media.miniPlayer", true);
pref("nimbus.media.tint", true);
pref("nimbus.media.systemSessions", true);
pref("nimbus.newtab", true);
// Tabs of the same site share one process, so they share the site's code,
// styles, fonts and images; each tab keeps its own page. Firefox's default
// spreads them over up to 4 processes. Settings, Tabs has the switch.
pref("dom.ipc.processCount.webIsolated", 1);
// Tabs not looked at for this many minutes go to sleep and give their memory
// back; 0 is never. Settings, Tabs has the choice.
pref("nimbus.tabs.sleepMinutes", 60);
// While another program is in front, free the caches and leftovers Nimbus and
// its pages hold. No tab closes or reloads. Settings, Tabs has the switch.
pref("nimbus.memory.tidyWhenAway", true);
// How much memory Nimbus may use, in MB, before it frees some and puts the
// longest-unused tabs to sleep; 0 is no limit, and then nothing is measured.
pref("nimbus.memory.limitMB", 0);
// On battery, Nimbus's own motion stops and unused tabs sleep sooner. Settings,
// Tabs has both.
pref("nimbus.battery.saver", true);
// When Windows itself runs short of memory, Firefox puts tabs to sleep only once
// 200 MB are left, when everything is already slow. Start at 1 GB.
pref("browser.low_commit_space_threshold_mb", 1024);
pref("browser.startup.homepage", "chrome://browser/content/nimbus/newtab.html");

// No AI features: no chatbot sidebar or "Ask an AI chatbot" menus, no AI link
// previews or tab group suggestions, no Smart Window, no AI image
// descriptions in PDFs, no speech recognition, and no made-up widgets. Page
// translation stays; it runs on this computer.
pref("browser.ai.control.sidebarChatbot", "blocked");
pref("browser.ai.control.linkPreviewKeyPoints", "blocked");
pref("browser.ai.control.smartTabGroups", "blocked");
pref("browser.ai.control.smartWindow", "blocked");
pref("browser.ai.control.pdfjsAltText", "blocked");
pref("browser.ai.control.speechRecognition", "blocked");
pref("browser.ml.chat.enabled", false);
pref("browser.ml.chat.page", false);
pref("browser.ml.chat.menu", false);
pref("browser.ml.chat.shortcuts", false);
pref("browser.ml.chat.sidebar", false);
pref("browser.ml.linkPreview.enabled", false);
pref("browser.ml.pageAssist.enabled", false);
pref("browser.tabs.groups.smart.enabled", false);
pref("browser.tabs.groups.smart.userEnabled", false);
pref("browser.smartwindow.enabled", false);
pref("pdfjs.enableAltText", false);
pref("browser.ai.control.generatedWidgets", "blocked");
pref("extensions.widgets.generated.enabled", false);
pref("browser.smartwindow.actionsToolbar.enabled", false);

// No Firefox account, Sync, Relay or "More from Mozilla": the sign-in buttons
// and promos, the Sync pane, the Mozilla products page in Settings and the
// Relay email mask stay out of the menus and panels. Error pages keep their
// plain look without Firefox's illustrations.
pref("identity.fxaccounts.enabled", false);
pref("identity.fxaccounts.toolbar.pxiToolbarEnabled", false);
pref("browser.preferences.moreFromMozilla", false);
pref("browser.netError.illustration.enabled", false);
pref("signon.firefoxRelay.feature", "disabled");

// Help links. Firefox builds every "Learn more" link as this prefix plus a
// topic, like "private-browsing-myths", and Nimbus has no page for any topic.
// After the # the topic is only an anchor: each link opens the Nimbus website,
// never a missing page, and the topic never leaves this computer. Feedback and
// bug reports go to the issues page. The privacy notice link is empty, which
// hides it in Settings: there is no Primnox privacy notice to point at.
pref("app.support.baseURL", "https://primnox.github.io/nimbus/#");
pref("app.feedback.baseURL", "https://github.com/Primnox/nimbus/issues");
pref("toolkit.datacollection.infoURL", "");

// The same for the links Firefox keeps whole: the tracking report, permission
// questions, PDFs and add-ons.
pref("browser.contentblocking.report.cookie.url", "https://primnox.github.io/nimbus/#cross-site-tracking-report");
pref("browser.contentblocking.report.cryptominer.url", "https://primnox.github.io/nimbus/#cryptominers-report");
pref("browser.contentblocking.report.fingerprinter.url", "https://primnox.github.io/nimbus/#fingerprinters-report");
pref("browser.contentblocking.report.social.url", "https://primnox.github.io/nimbus/#social-media-tracking-report");
pref("browser.contentblocking.report.tracker.url", "https://primnox.github.io/nimbus/#tracking-content-report");
pref("browser.contentblocking.report.lockwise.how_it_works.url", "https://primnox.github.io/nimbus/#password-manager-report");
pref("browser.geolocation.warning.infoURL", "https://primnox.github.io/nimbus/#geolocation");
pref("browser.lna.warning.infoURL", "https://primnox.github.io/nimbus/#local-network-permissions");
pref("browser.xr.warning.infoURL", "https://primnox.github.io/nimbus/#xr");
pref("app.normandy.shieldLearnMoreUrl", "https://primnox.github.io/nimbus/#studies");
pref("datareporting.healthreport.infoURL", "https://primnox.github.io/nimbus/#health-report");
pref("pdfjs.altTextLearnMoreUrl", "https://primnox.github.io/nimbus/#pdf-alt-text");
pref("pdfjs.commentLearnMoreUrl", "https://primnox.github.io/nimbus/#pdf-comments");
pref("extensions.recommendations.privacyPolicyUrl", "https://primnox.github.io/nimbus/#add-on-recommendations");
pref("extensions.recommendations.themeRecommendationUrl", "https://primnox.github.io/nimbus/#themes");
pref("identity.sendtabpromo.url", "https://primnox.github.io/nimbus/#send-tab");
pref("identity.sendtab.deviceissues.url", "https://primnox.github.io/nimbus/#send-tab");
// No phone app to offer, no tours on mozilla.org, and nobody else's server
// owner in about:telemetry (nothing is sent).
pref("browser.contentblocking.report.show_mobile_app", false);
pref("browser.uitour.enabled", false);
pref("toolkit.telemetry.server_owner", "Nimbus");

// Crash reports would go to Mozilla. Nimbus sends none (the crash window and the
// crashed tab page don't offer to), and without this address about:crashes
// doesn't either.
pref("breakpad.reportURL", "");

// Which country the PC is in, for things like which search engines to offer.
// Firefox asks a Mozilla server; Nimbus reads it from Windows (Region.sys.mjs).
pref("browser.region.network.url", "");

// Is there a Wi-Fi login page in the way? This asks the page Windows itself asks
// on every network, not a Mozilla one; the second, only when the first says yes.
pref("captivedetect.canonicalURL", "http://www.msftconnecttest.com/connecttest.txt");
pref("captivedetect.canonicalContent", "Microsoft Connect Test");
pref("captivedetect.httpsCheck.url", "https://www.gstatic.com/generate_204");
pref("network.connectivity-service.IPv4.url", "http://www.msftconnecttest.com/connecttest.txt");
pref("network.connectivity-service.IPv6.url", "http://ipv6.msftconnecttest.com/connecttest.txt");

// Reporting a scam site, or a wrong warning, goes to Google, where Mozilla's
// address sends it on to.
pref("browser.safebrowsing.reportPhishURL", "https://safebrowsing.google.com/safebrowsing/report_phish/?url=");
pref("browser.safebrowsing.provider.google.reportPhishMistakeURL", "https://safebrowsing.google.com/safebrowsing/report_error/?url=");
pref("browser.safebrowsing.provider.google.reportMalwareMistakeURL", "https://safebrowsing.google.com/safebrowsing/report_error/?url=");
pref("browser.safebrowsing.provider.google4.reportPhishMistakeURL", "https://safebrowsing.google.com/safebrowsing/report_error/?url=");
pref("browser.safebrowsing.provider.google4.reportMalwareMistakeURL", "https://safebrowsing.google.com/safebrowsing/report_error/?url=");
pref("browser.safebrowsing.provider.google5.reportPhishMistakeURL", "https://safebrowsing.google.com/safebrowsing/report_error/?url=");
pref("browser.safebrowsing.provider.google5.reportMalwareMistakeURL", "https://safebrowsing.google.com/safebrowsing/report_error/?url=");

// About a leak a saved password was in: the page of the site that keeps the
// list, not Mozilla Monitor.
pref("signon.management.page.breachAlertUrl", "https://haveibeenpwned.com/Breach/");

// No add-ons pushed by Mozilla, no messages or tips from it, no shortcuts it
// picks for the address bar, and no Mozilla weather.
pref("extensions.systemAddon.update.enabled", false);
pref("browser.newtabpage.activity-stream.asrouter.providers.cfr", "{\"id\":\"cfr\",\"enabled\":false}");
pref("browser.newtabpage.activity-stream.asrouter.providers.message-groups", "{\"id\":\"message-groups\",\"enabled\":false}");
pref("browser.newtabpage.activity-stream.asrouter.providers.messaging-experiments", "{\"id\":\"messaging-experiments\",\"enabled\":false}");
pref("browser.newtabpage.activity-stream.asrouter.providers.onboarding", "{\"id\":\"onboarding\",\"enabled\":false}");
pref("browser.topsites.useRemoteSetting", false);
pref("browser.topsites.contile.enabled", false);
pref("browser.contentblocking.report.vpn.enabled", false);
pref("browser.contentblocking.report.hide_vpn_banner", true);
pref("browser.newtabpage.activity-stream.default.sites", "");
pref("browser.newtabpage.activity-stream.widgets.weather.enabled", false);
// A Windows notification with Mozilla's help page, when Windows asks to pick a
// default browser by hand.
pref("browser.shell.setDefaultGuidanceNotifications", false);
// Finds antivirus programs that look into secure pages by asking Mozilla;
// Nimbus trusts the certificates they add to Windows anyway.
pref("security.certerrors.mitm.priming.enabled", false);
// Searching history by meaning downloads an AI model from Mozilla and keeps it
// in memory. Off, history is searched by words.
pref("places.semanticHistory.featureGate", false);

// The download link in a backup file (NimbusBackup).
pref("browser.backup.template.fallback-download.default", "https://primnox.github.io/nimbus/");
pref("browser.backup.template.fallback-download.release", "https://primnox.github.io/nimbus/");
pref("browser.backup.template.fallback-download.beta", "https://primnox.github.io/nimbus/");
pref("browser.backup.template.fallback-download.aurora", "https://primnox.github.io/nimbus/");
pref("browser.backup.template.fallback-download.nightly", "https://primnox.github.io/nimbus/");
pref("browser.backup.template.fallback-download.esr", "https://primnox.github.io/nimbus/");

// Nothing is reported to Mozilla: no usage or health data, telemetry pings,
// studies or experiments, and no recommendations built from them. Crash
// reports stay on this computer.
pref("datareporting.healthreport.uploadEnabled", false);
pref("datareporting.policy.dataSubmissionEnabled", false);
pref("datareporting.usage.uploadEnabled", false);
pref("toolkit.telemetry.enabled", false);
pref("toolkit.telemetry.unified", false);
pref("toolkit.telemetry.archive.enabled", false);
pref("toolkit.telemetry.server", "");
pref("toolkit.telemetry.shutdownPingSender.enabled", false);
pref("toolkit.telemetry.shutdownPingSender.enabledFirstSession", false);
pref("toolkit.telemetry.firstShutdownPing.enabled", false);
pref("toolkit.telemetry.newProfilePing.enabled", false);
pref("toolkit.telemetry.updatePing.enabled", false);
pref("toolkit.telemetry.bhrPing.enabled", false);
pref("toolkit.coverage.opt-out", true);
pref("toolkit.coverage.endpoint.base", "");
pref("app.shield.optoutstudies.enabled", false);
// Mozilla's own way to change settings from afar, which also starts with "nimbus".
pref("nimbus.rollouts.enabled", false);
pref("messaging-system.rsexperimentloader.enabled", false);
pref("browser.ping-centre.telemetry", false);
pref("browser.newtabpage.activity-stream.telemetry", false);
pref("browser.newtabpage.activity-stream.feeds.telemetry", false);
pref("browser.newtabpage.activity-stream.asrouter.userprefs.cfr.addons", false);
pref("browser.newtabpage.activity-stream.asrouter.userprefs.cfr.features", false);
pref("browser.discovery.enabled", false);
pref("extensions.htmlaboutaddons.recommendations.enabled", false);
pref("browser.search.serpEventTelemetryCategorization.enabled", false);
pref("dom.private-attribution.submission.enabled", false);
pref("browser.urlbar.quicksuggest.enabled", false);
pref("browser.vpn_promo.enabled", false);
pref("default-browser-agent.enabled", false);
pref("browser.crashReports.unsubmittedCheck.enabled", false);
pref("browser.crashReports.unsubmittedCheck.autoSubmit2", false);
pref("browser.tabs.crashReporting.sendReport", false);

// Cookie pop-ups are refused, and links lose their tracking codes when they are
// opened or copied, in private windows too. Settings, Privacy has a switch for
// each. Firefox's own list of codes comes over the network after the first
// start, so the one below is what works from the start and offline: the click
// numbers of ad and mail services, and the campaign names (utm_*) of analytics.
// Codes that pay someone for a purchase, such as irclickid, are left alone, and
// so is everything on links within one site.
pref("nimbus.cookiePopups", true);
pref("nimbus.cleanLinks", true);
pref("privacy.query_stripping.enabled", true);
pref("privacy.query_stripping.enabled.pbmode", true);
pref("privacy.query_stripping.strip_list", "fbclid gclid gclsrc gbraid wbraid gad_source gad_campaignid dclid srsltid msclkid yclid ysclid _openstat twclid ttclid igshid mibextid li_fat_id epik sccid rdt_cid wickedid mc_cid mc_eid mkt_tok oly_anon_id oly_enc_id vero_id vero_conv __s _hsenc _hsmi __hssc __hstc __hsfp hsctatracking _gl utm_source utm_medium utm_campaign utm_term utm_content utm_id utm_name utm_campaign_id utm_source_platform utm_creative_format utm_marketing_tactic");
// Sites whose links break without them: archives, which file a page under its
// whole address, mail filters and ad links that check theirs, file transfers
// that put them in the links they send, and Plex's sign-in.
pref("privacy.query_stripping.allow_list", "archive.org,archive-it.org,archive.today,archive.ph,archive.is,archive.li,archive.md,archive.fo,archive.vn,urldefense.com,googleadservices.com,transfernow.net,uploadnow.io,sendgb.com,plex.tv");
