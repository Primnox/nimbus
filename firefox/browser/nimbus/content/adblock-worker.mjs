/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Builds the ad blocking engine from the filter lists off the main thread and
// hands back its compact serialized form.

import { FiltersEngine } from "chrome://browser/content/nimbus/adblocker.bundle.mjs";

// The lists come from the people who write them, who update them every day.
// (Ghostery's copies, which its library fetches by itself, can be months
// behind.) Each has a second address for when the first doesn't answer.
// uBlock Origin's "filters" file holds the lists of every year.
const CDN = "https://cdn.jsdelivr.net/gh/uBlockOrigin/uAssetsCDN@main";
const UBLOCK = "https://ublockorigin.github.io/uAssets/filters";
const GHOSTERY = "packages/adblocker/assets";
const LISTS = [
  ["https://easylist.to/easylist/easylist.txt", `${CDN}/thirdparties/easylist.txt`],
  ["https://easylist.to/easylist/easyprivacy.txt", `${CDN}/thirdparties/easyprivacy.txt`],
  ["https://pgl.yoyo.org/adservers/serverlist.php?hostformat=adblockplus&showintro=1&mimetype=plaintext", `https://raw.githubusercontent.com/ghostery/adblocker/master/${GHOSTERY}/peter-lowe/serverlist.txt`],
  ...["filters", "badware", "privacy", "quick-fixes", "unbreak"].map((name) => [`${UBLOCK}/${name}.min.txt`, `${CDN}/filters/${name}.min.txt`]),
];
// The scriptlets and stand-ins the lists refer to, in the engine's own format.
const RESOURCES = [
  `https://raw.githubusercontent.com/ghostery/adblocker/master/${GHOSTERY}/ublock-origin/resources.json`,
  `https://cdn.jsdelivr.net/gh/ghostery/adblocker@master/${GHOSTERY}/ublock-origin/resources.json`,
];

// What the lists' "!#if" lines may ask about, and is true here. Anything else,
// like Safari, a phone or filtering a page's HTML, is false.
const TRUE_HERE = new Set(["env_firefox", "ext_ublock", "cap_user_stylesheet", "true"]);

// Whether a condition like "env_firefox && !cap_html_filtering" holds.
function holds(condition) {
  const tokens = condition.match(/\w+|&&|\|\||[!()]/g) || [];
  let at = 0;
  const one = () => {
    const t = tokens[at++];
    if (t === "!") {
      return !one();
    }
    if (t === "(") {
      const inside = either();
      at++;
      return inside;
    }
    return TRUE_HERE.has(t);
  };
  const both = () => {
    let yes = one();
    while (tokens[at] === "&&") {
      at++;
      yes = one() && yes;
    }
    return yes;
  };
  const either = () => {
    let yes = both();
    while (tokens[at] === "||") {
      at++;
      yes = both() || yes;
    }
    return yes;
  };
  return either();
}

// EasyList's way to restyle a box instead of hiding it, "site.com##.top {top: 0}",
// in the form the engine knows, "site.com##.top:style(top: 0 !important)". Left
// as it is, one such rule spoils all the hiding rules of its site.
const STYLED = /^([^!].*##[^+^].*?)\s*\{([^{}]+)\}\s*$/;
function styled(line) {
  const [, box, style] = line.match(STYLED);
  if (/^\s*remove\s*:\s*true/.test(style)) {
    return box;
  }
  const rules = style.split(";").map((s) => s.trim()).filter(Boolean);
  return `${box}:style(${rules.map((s) => (s.endsWith("!important") ? s : `${s} !important`)).join("; ")})`;
}

// Leaves out the parts of a list written for other browsers and blockers. The
// engine would take them all, whatever their conditions say.
function forNimbus(list) {
  const within = [];
  return list
    .split("\n")
    .filter((line) => {
      if (line.startsWith("!#if ")) {
        within.push(holds(line.slice(5)));
      } else if (line.startsWith("!#else")) {
        within.push(!within.pop());
      } else if (line.startsWith("!#endif")) {
        within.pop();
      } else {
        return !within.includes(false);
      }
      return false;
    })
    .map((line) => (STYLED.test(line) ? styled(line) : line))
    .join("\n");
}

// The first of the addresses that answers with what `read` accepts.
async function get(addresses, read) {
  let failure;
  for (const url of addresses) {
    try {
      const res = await fetch(url, { cache: "no-cache", signal: AbortSignal.timeout(60_000) });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      return read(await res.text());
    } catch (e) {
      failure = new Error(`${url}: ${e.message || e}`);
    }
  }
  throw failure;
}

// A Wi-Fi sign-in page answers every address with a web page.
function asList(body) {
  if (body.length < 1000 || /^\s*</.test(body)) {
    throw new Error("not a filter list");
  }
  return forNimbus(body);
}

function asResources(body) {
  if (!JSON.parse(body).scriptlets.length) {
    throw new Error("no scriptlets");
  }
  return body;
}

self.onmessage = async () => {
  try {
    // All or nothing: an engine missing a list would be kept as if it were whole.
    const [resources, ...lists] = await Promise.all([get(RESOURCES, asResources), ...LISTS.map((addresses) => get(addresses, asList))]);
    const engine = FiltersEngine.parse(lists.join("\n"));
    engine.updateResources(resources, String(resources.length));
    const data = engine.serialize();
    self.postMessage({ data }, [data.buffer]);
  } catch (e) {
    self.postMessage({ error: String(e) });
  }
};
