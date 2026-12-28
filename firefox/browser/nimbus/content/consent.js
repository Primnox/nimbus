/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* global autoconsent, nimbusHost */

// Runs in NimbusConsentChild's sandbox after consent.bundle.js, on a page that
// shows a cookie pop-up. The library knows the steps that refuse it; this adds
// the one thing it leaves open: Nimbus never presses a button that says yes.
// Some of its rules do, for notices that offer nothing else, and those notices
// are put away instead.

"use strict";

(() => {
  const { AutoConsent, DomActions, classifyButtonTextRegex, filterCompactRules, hasHeuristicPatterns } = autoconsent;

  // Saying yes, in the languages of the sites most likely to ask.
  const YES = /^\W*(yes|ja|oui|s\u00ed|tak)\b|accept|agree|allow|consent|authori[sz]|enable|akzept|zustimm|stimme .*zu|einverst|einwillig|zulass|erlaub|annehm|akkoord|toest[ae]|aanvaard|autoris|acept|aceit|permit|permet|accett|acconsent|akcept|aksept|zgadzam|zgod|godk|godta|till\u00e5t|tillad|hyv\u00e4ks|salli|p\u0159ij|souhlas|prihva|elfogad|\u03b1\u03c0\u03bf\u03b4\u03bf\u03c7|\u043f\u0440\u0438\u043d|\u0441\u043e\u0433\u043b\u0430\u0441|\u043f\u0440\u0438\u0439\u043d|kabul|\u540c\u610f|\u63a5\u53d7|^\W*(all|alle|alla|tous les|todas las|tutti i) cookies\W*$/i;
  // To everything, or to what a site would like best.
  const ALL = /\b(all|alle|alles|allen|alla|tout|tous|toutes|todo|todos|todas|tutti|tutte|tutto|everything|wszystk\w*|v\u0161echn\w*|recommend\w*|recommand\w*|recomend\w*|empfohlen\w*|aanbevolen|optional\w*|non.?essential|non.?necessary)\b/i;
  // Only what a site can't do without, or not at all.
  const NEEDED = /disagree|necess|n\u00e9cess|necesar|neces\u00e1r|essen[tcz]|requir|mandator|minim|basi[cs]|notwend|erforder|technisch|noodz|n\u00f6dv|n\u00f8dv|function|funkt|nezbyt|niezb|\u5fc5\u8981|\b(only|nur|solo|s\u00f3lo|without|ohne|sans|zonder|senza|sin|uten|uden|utan|not|don.?t|nicht|nichts|niet|pas|rien)\b/i;
  const NOT_NEEDED = /non.?(essen|necess|requir)|nicht.?(notwend|erforder|essen)|niet.?(noodz|essen)/i;
  // Keeping what was picked. After the switches are off, that is how some
  // pop-ups are told no.
  const PICKED = /selec|s\u00e9lec|chosen|choi|choose|auswahl|ausgew|keuze|prefer|pr\u00e9f|voorkeur|setting|einstell|instelling|sav(e|ing)|speicher|guard|opsla|enregis|zapisz|valgt|vald|confirm|best\u00e4t|bevest/i;
  const PICK_ALL = /selec|s\u00e9lec|ausw\u00e4hl|confirm|best\u00e4t|bevest/i;
  // "Refuse, change or withdraw" is a link to a settings page, not a no.
  const CHANGE = /\u00e4nder|widerr|change|modif|manage|withdraw|revoke|verwalt|anpass|wijzig|aanpass|cambia|gestion|g\u00e9rer|\u00e4ndra|\u00e6ndre|endre|zmie\u0144/i;
  const OK = /^\W*(ok|okay|ok\u00e9|got it)\b/i;
  const CLOSE = /clos|dismiss|schlie|sluit|ferm|cerra|chiud|zamk|st\u00e4ng|luk|hide|ausblend|^\W*x?\W*$/i;

  function labelOf(el) {
    return (el.innerText || el.value || el.getAttribute("aria-label") || el.title || "").trim();
  }

  // What a button would say for you: "yes", "ok" (a notice that only wants to be
  // seen), "elsewhere" (it leaves the page), or nothing to worry about.
  function meaning(el) {
    const text = labelOf(el);
    if (/^(checkbox|radio)$/.test(el.type) || !text || text.length > 80) {
      return "";
    }
    const kind = classifyButtonTextRegex(text);
    if (kind === "reject") {
      return CHANGE.test(text) ? "elsewhere" : "";
    }
    if (kind === "settings" || CHANGE.test(text) || (NEEDED.test(text) && !NOT_NEEDED.test(text))) {
      return "";
    }
    const yes = kind === "accept" || YES.test(text);
    if (ALL.test(text) && (yes || PICK_ALL.test(text))) {
      return "yes";
    }
    if (PICKED.test(text)) {
      return "";
    }
    if (yes) {
      return "yes";
    }
    return OK.test(text) || (kind === "acknowledge" && !CLOSE.test(text)) ? "ok" : "";
  }

  // Whether pressing it would open another address. Rules may use a link of the
  // site itself, such as /cookies/refuse. Where there's no rule, not even that:
  // the "pop-up" could be something a visitor wrote, in a post or an email.
  function leaves(el, known) {
    const link = el.closest("a[href], area[href]");
    if (!link || link.protocol === "javascript:") {
      return false;
    }
    if (!/^https?:$/.test(link.protocol) || link.origin !== location.origin) {
      return true;
    }
    return !known && link.href.split("#")[0] !== location.href.split("#")[0];
  }

  let notice = null;
  function mayPress(el, known = true) {
    if (leaves(el, known)) {
      return false;
    }
    const said = meaning(el);
    if (said === "ok") {
      notice = el;
    }
    return !said;
  }

  // Only used for a pop-up no rule knows, where the button is found by its words.
  DomActions.prototype.clickElement = async function (el) {
    if (!(el instanceof HTMLElement) || !mayPress(el, false)) {
      return false;
    }
    el.click();
    return true;
  };
  DomActions.prototype.click = async function (selector, all = false) {
    const found = this.elementSelector(selector);
    const buttons = all ? found : found.slice(0, 1);
    if (!buttons.length || !buttons.every((el) => mayPress(el))) {
      return false;
    }
    for (const el of buttons) {
      el.click();
      // Let the page take each click in before the next one.
      await this.wait(0);
    }
    return true;
  };
  DomActions.prototype.hide = function (selector, method) {
    nimbusHost.addStyle(`${selector} { ${method === "opacity" ? "opacity: 0" : "display: none"} !important; z-index: -1 !important; pointer-events: none !important; }`);
    return !!selector;
  };
  DomActions.prototype.stylesheet = function (css) {
    nimbusHost.addStyle(css);
    return !!css;
  };

  // A bar that only says OK goes without an answer. A notice that takes up most
  // of the window may be holding the page back, so it stays.
  function putAway(button) {
    let bar = null;
    for (let el = button; el && el !== document.body; el = el.parentElement) {
      if (/fixed|sticky/.test(getComputedStyle(el).position)) {
        bar = el;
      }
    }
    if (!bar || bar.getBoundingClientRect().height > innerHeight / 2) {
      return false;
    }
    bar.style.setProperty("display", "none", "important");
    return true;
  }

  // Buttons made as web components, like IKEA's, keep their label beside the
  // real button, and the library sees one without words. As the library does
  // for a pop-up no rule knows, this only looks in the page itself, not in its
  // frames, and only where the words are those of a cookie notice.
  function pressComponent(popup) {
    if (window.top !== window) {
      return false;
    }
    for (let el = popup, up = 0; el && el !== document.body && up < 8; el = el.parentElement, up++) {
      for (const button of el.querySelectorAll("*")) {
        if (!/-.*(button|btn)|(button|btn).*-/.test(button.localName) || !button.offsetWidth || classifyButtonTextRegex(button.innerText) !== "reject") {
          continue;
        }
        const inner = button.shadowRoot?.querySelector("button, a, [role=button]") || button;
        if (!hasHeuristicPatterns(el.innerText, "popup") || !mayPress(button, false) || leaves(inner, false)) {
          return false;
        }
        inner.click();
        return true;
      }
    }
    return false;
  }

  class Answer extends AutoConsent {
    // Started by hand below, once everything is in place.
    start() {}

    handled = false;

    // The library doesn't wait for this one, so nimbusAnswer does.
    handlePopup(cmp) {
      this.handled = this.answer(cmp);
      return this.handled;
    }

    // The pop-up is see-through while it's being answered, so its settings
    // page doesn't flash by.
    async answer(cmp) {
      const veil = cmp.prehideSelectors?.length ? `${cmp.prehideSelectors.join(",")} { opacity: 0 !important; }` : "";
      if (veil) {
        nimbusHost.addStyle(veil);
      }
      try {
        return await super.handlePopup(cmp);
      } finally {
        if (veil) {
          nimbusHost.removeStyle(veil);
        }
      }
    }
  }

  globalThis.nimbusAnswer = async (rulesText, popup, done) => {
    let answered = false;
    try {
      const rules = filterCompactRules(JSON.parse(rulesText), { url: location.href, mainFrame: window.top === window });
      const consent = new Answer(
        async (message) => {
          if (message.type === "eval") {
            nimbusHost.inPage(message.code, (result) => consent.receiveMessageCallback({ type: "evalResp", id: message.id, result }));
          }
        },
        {
          autoAction: "optOut",
          enablePrehide: false,
          // Twice is enough: the pop-up is on screen by now, and the second
          // time also reads the buttons of one no rule knows.
          detectRetries: 1,
          heuristicMode: "reject",
          enableHeuristicHitTest: true,
          logs: { lifecycle: false, rulesteps: false, detectionsteps: false, evals: false, errors: false, messages: false, waits: false },
        },
        { compact: rules }
      );
      await consent._start();
      answered = await consent.handled;
      if (!answered) {
        answered = notice ? putAway(notice) : pressComponent(popup);
      }
    } finally {
      done(answered);
    }
  };
})();
