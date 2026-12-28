/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Runs in the page's process. A few times in a page's first seconds it looks at
// what's on top at some points of the window; if that is something small that
// talks about cookies, it loads the rules beside the page, lets them say no,
// and throws them away again.

const BASE = "chrome://browser/content/nimbus/";

// When to look, in ms after the page's content is in. Pop-ups come with scripts
// that load late, and one that isn't there by the end is rare.
const LOOKS = [150, 600, 1200, 1900, 2700, 3700, 5000, 7000, 10_000, 14_000];
// Something that only mentions cookies can load the rules for nothing. The same
// thing, or a part of it, isn't tried again unless its words have changed.
const MAX_TRIES = 4;
// A button pressed before the site's own script was ready does nothing, so a
// pop-up that's still there this long after its answer gets it again.
const AGAIN_MS = 1500;
// The slowest rules walk through a settings page; none takes this long.
const TRY_MS = 45_000;

const WORDS = /cookie|consent|gdpr|rgpd|dsgvo|lgpd|einwilligung|zustimmung|consentement|kakor|informasjonskaps|ev\u00e4ste|ciasteczk|\u00e7erez|s\u00fcti|\u03bc\u03c0\u03b9\u03c3\u03ba|\u043a\u0443\u043a\u0438|\u30af\u30c3\u30ad\u30fc/i;
const BUTTONS = "button, [role=button], input[type=button], input[type=submit]";
// A web component named like a button, such as <ccm-button>.
const COMPONENT = /-.*(button|btn)|(button|btn).*-/;
const MAX_TEXT = 20_000;

function talksAboutCookies(el, tried) {
  // textContent is quick to read, innerText leaves out scripts.
  const raw = el.textContent;
  const text = raw.length < 10 * MAX_TEXT && WORDS.test(raw) ? el.innerText || "" : "";
  if (text.length > MAX_TEXT || !WORDS.test(text)) {
    return false;
  }
  for (const [old, words] of tried) {
    if ((old.contains(el) || el.contains(old)) && old.innerText === words) {
      return false;
    }
  }
  // A page's footer names its cookie policy too, but has no buttons for it.
  const asks = el.querySelector(el.closest("footer, [role=contentinfo]") ? BUTTONS : `${BUTTONS}, a`) || Array.from(el.getElementsByTagName("*")).some((x) => COMPONENT.test(x.localName));
  if (!asks) {
    return false;
  }
  tried.set(el, text);
  return true;
}

// What looks like a pop-up in this window, or null.
function popupIn(win, tried) {
  const doc = win.document;
  const { innerWidth: width, innerHeight: height, windowUtils: utils } = win;
  if (!doc.body || width < 200 || height < 60) {
    return null;
  }
  // Some pop-ups are a frame of their own, and then the frame is the pop-up.
  if (win !== win.top) {
    return talksAboutCookies(doc.body, tried) ? doc.body : null;
  }
  const seen = new Set();
  for (const y of [height - 30, height - 100, height / 2, 100, 30]) {
    for (const x of [0.5, 0.12, 0.88]) {
      // As the page was last laid out: asking the page itself would make it lay
      // out early, before its styles are in.
      let el = utils.elementFromPoint(x * width, y, true, false);
      while (el?.shadowRoot) {
        const inner = el.shadowRoot.elementFromPoint(x * width, y);
        if (!inner || inner === el) {
          break;
        }
        el = inner;
      }
      // Up from there, but not into the page itself, which is taller than the
      // window.
      while (el && el !== doc.body && !seen.has(el) && utils.getBoundsWithoutFlushing(el).height <= height + 1) {
        seen.add(el);
        if (talksAboutCookies(el, tried)) {
          return el;
        }
        el = el.parentElement || el.getRootNode().host;
      }
    }
  }
  return null;
}

export class NimbusConsentChild extends JSWindowActorChild {
  handleEvent(event) {
    if (event.target !== this.document || event.persisted || this.watching) {
      return;
    }
    this.watching = true;
    this.tries = 0;
    // What was tried, with its words at the time.
    this.tried = new Map();
    this.look(0, 0);
  }

  // The page's own timers, which stop with the page.
  look(turn, since) {
    this.contentWindow?.setTimeout(() => this.lookNow(turn), LOOKS[turn] - since);
  }

  async lookNow(turn) {
    const win = this.contentWindow;
    let more = false;
    try {
      const popup = win && popupIn(win, this.tried);
      more = !!win && (!popup || (await this.settle(win, popup)));
    } catch (e) {
      // The page may have gone away while it was being looked at.
      if (e.name !== "AbortError" && this.contentWindow === win) {
        console.error("Nimbus: cookie pop-up", e);
      }
    }
    if (more && turn + 1 < LOOKS.length) {
      this.look(turn + 1, LOOKS[turn]);
    } else {
      this.tried = null;
    }
  }

  // Answers a pop-up until it's gone. True if it couldn't be, and something
  // that can may still come.
  async settle(win, popup) {
    if (!(await this.sendQuery("Nimbus:MayAnswer"))) {
      return false;
    }
    while (this.contentWindow === win && this.tries < MAX_TRIES) {
      this.tries++;
      if (!(await this.answer(win, popup))) {
        return true;
      }
      await new Promise((resolve) => win.setTimeout(resolve, AGAIN_MS));
      const now = this.contentWindow === win && popupIn(win, new Map());
      if (!now || !(now.contains(popup) || popup.contains(now))) {
        return false;
      }
    }
    return false;
  }

  // The rules run in a sandbox: they see the page, and the page can't see them.
  // True once the pop-up has had its answer.
  async answer(win, popup) {
    const [library, script, rules] = await Promise.all([
      ChromeUtils.compileScript(`${BASE}consent.bundle.js`),
      ChromeUtils.compileScript(`${BASE}consent.js`),
      fetch(`${BASE}consent-rules.json`).then((r) => r.text()),
    ]);
    if (this.contentWindow !== win) {
      return true;
    }
    const sandbox = this.makeSandbox(win);
    let timer = 0;
    try {
      library.executeInGlobal(sandbox);
      script.executeInGlobal(sandbox);
      return await new Promise((resolve) => {
        timer = win.setTimeout(() => resolve(true), TRY_MS);
        sandbox.nimbusAnswer(rules, popup, Cu.exportFunction((answered) => resolve(!!answered), sandbox));
      });
    } finally {
      // The timer would keep the rules in memory until it ran out.
      win.clearTimeout(timer);
      this.forget();
      // A few MB of rules, which would otherwise wait for the page's next clean-up.
      ChromeUtils.idleDispatch(() => Cu.schedulePreciseShrinkingGC(() => {}));
    }
  }

  makeSandbox(win) {
    const sandbox = Cu.Sandbox([win.document.nodePrincipal], {
      sandboxName: "Nimbus cookie pop-ups",
      sandboxPrototype: win,
      sameZoneAs: win,
      wantXrays: true,
      // The page's own structuredClone would hand back the page's objects.
      wantGlobalProperties: ["structuredClone"],
    });
    const sheet = (css) => `data:text/css;charset=utf-8,${encodeURIComponent(css)}`;
    const host = {
      // Styles go in this way so the page's Content Security Policy can't
      // refuse them. One that is in already is an error, and fine.
      addStyle: (css) => {
        try {
          win.windowUtils.loadSheetUsingURIString(sheet(css), Ci.nsIDOMWindowUtils.AUTHOR_SHEET);
        } catch {}
      },
      removeStyle: (css) => win.windowUtils.removeSheetUsingURIString(sheet(css), Ci.nsIDOMWindowUtils.AUTHOR_SHEET),
      // Some pop-ups are answered through a function their script put in the
      // page. The code always comes from the library.
      inPage: (code, reply) =>
        ChromeUtils.compileScript(`data:text/javascript;charset=utf-8,${encodeURIComponent(code)}`, { hasReturnValue: true })
          .then((s) => !!s.executeInGlobal(win, { reportExceptions: false }))
          .catch(() => false)
          .then((result) => this.sandbox === sandbox && reply(result)),
    };
    sandbox.nimbusHost = Cu.cloneInto(host, sandbox, { cloneFunctions: true });
    this.sandbox = sandbox;
    return sandbox;
  }

  forget() {
    if (this.sandbox) {
      Cu.nukeSandbox(this.sandbox);
      this.sandbox = null;
    }
  }

  didDestroy() {
    this.forget();
    this.tried = null;
  }
}
