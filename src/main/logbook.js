// What happened, per account: the game page's console (errors and warnings kept across restarts, the rest only while
// the client runs), crashes, hangs, relogs and updates. Each console line is traced to the add-on it came from where
// that can be told, so a report can say "LSCG threw this", not just "something did".
"use strict";
const path = require("node:path");
const { readJson, writeJson } = require("./store");

const KEEP_LIVE = 600, KEEP_SAVED = 250, KEEP_EVENTS = 300, KEEP_CRASHES = 60;

function createLogbook(dir) {
  const file = path.join(dir, "logbook.json");
  const saved = readJson(file, {});
  const book = { errors: saved.errors || {}, events: saved.events || [], crashes: saved.crashes || [] };
  const live = new Map();   // acct -> [console lines]
  const save = () => writeJson(file, book, 2000);
  let onEvent = null;

  return {
    onEvent(fn) { onEvent = fn; },

    console(acct, e) {
      const line = { at: Date.now(), level: e.level, msg: String(e.msg || "").slice(0, 4000), src: e.src || "", line: e.line || 0, stack: e.stack || "", who: e.who || "" };
      const l = live.get(acct) || []; l.push(line); if (l.length > KEEP_LIVE) l.splice(0, l.length - KEEP_LIVE); live.set(acct, l);
      if (line.level === "error" || line.level === "warning") {
        const s = book.errors[acct] || (book.errors[acct] = []);
        // the same message over and over: counted, not stored again
        const last = s[s.length - 1];
        if (last && last.msg === line.msg && last.src === line.src) { last.n = (last.n || 1) + 1; last.at = line.at; }
        else { s.push(line); if (s.length > KEEP_SAVED) s.splice(0, s.length - KEEP_SAVED); }
        save();
      }
    },
    lines: (acct, n = 200) => (live.get(acct) || []).slice(-n),
    errors: (acct, n = 60) => (book.errors[acct] || []).slice(-n),
    // every warning seen (for the update check: the mod SDK's "patch not applied")
    warnings() { const out = []; for (const s of Object.values(book.errors)) for (const x of s) if (x.level === "warning") out.push(x.msg); for (const l of live.values()) for (const x of l) if (x.level === "warning") out.push(x.msg); return out; },

    event(acct, kind, text) {
      const ev = { at: Date.now(), acct, kind, text: String(text) };
      book.events.push(ev); if (book.events.length > KEEP_EVENTS) book.events.splice(0, book.events.length - KEEP_EVENTS);
      save();
      if (onEvent) try { onEvent(ev); } catch (e) { /* fine */ }
      return ev;
    },
    events: (acct, n = 50) => book.events.filter((e) => !acct || e.acct === acct).slice(-n),

    crash(acct, info) {
      const c = { at: Date.now(), acct, ...info };
      book.crashes.push(c); if (book.crashes.length > KEEP_CRASHES) book.crashes.splice(0, book.crashes.length - KEEP_CRASHES);
      save();
      return c;
    },
    crashes: (acct, n = 10) => book.crashes.filter((c) => !acct || c.acct === acct).slice(-n),

    forget(acct) { delete book.errors[acct]; live.delete(acct); book.events = book.events.filter((e) => e.acct !== acct); book.crashes = book.crashes.filter((c) => c.acct !== acct); save(); },
  };
}

// Which add-on a console line came from: its kept copy's name (bc-client/addons/<id>.user.js), the address it was
// loaded from, or a name in the stack. "" when it can't be told; "the game" for the game's own files.
// Read from where it was thrown, frame by frame: the first add-on found is the one it came from. Every add-on's hooks
// sit in the same chain when the game draws somebody, so an add-on further down the stack was only passin' it along
// (seen: LSCG failin' over and over, put down to the farm's Deed, whose hook happened to be in the chain).
function attribute({ src = "", stack = "", msg = "" }, addons, gameHosts) {
  const places = [src].concat(String(stack || "").split("\n").filter((l) => /^\s*at\s|@/.test(l))).filter(Boolean);
  for (const p of places) { const who = addonAt(p, addons); if (who) return who; }
  if (/ModSDK: /.test(msg)) return "the mod SDK";
  try { const h = new URL(src).hostname; if (gameHosts(src)) return "the game"; if (h) return h; } catch (e) { /* not a URL */ }
  return "";
}
// the add-on one place (a file, or a line of the stack) belongs to, or ""
function addonAt(hay, addons) {
  const m = /bc-client\/addons\/([a-z0-9-]+)\.user\.js/.exec(hay);
  if (m) { const a = addons.find((x) => x.id === m[1]); return a ? a.name : m[1]; }
  for (const a of addons) {
    if (!a.url) continue;
    const base = a.url.split("?")[0];
    if (hay.includes(base)) return a.name;
  }
  // add-ons FUSAM (or an add-on) loaded: name them by where they live
  const KNOWN = [[/sidiousious\.gitlab\.io\/(bce|wce)|kittenapps\.github\.io\/wce|\/wce\//i, "WCE"], [/bondage-club-extended|bcx\.js/i, "BCX"], [/littlesera\.github\.io\/LSCG/i, "LSCG"],
    [/bananarama92\.github\.io\/MBS/i, "MBS"], [/HypnosisAddon/i, "ECHS"], [/Littlish-Club/i, "Littlish Club"], [/ULTRAbc/i, "ULTRAbc"], [/protokink\.github\.io\/Themed/i, "Themed"],
    [/protokink\.github\.io\/Responsive/i, "Responsive"], [/sidiousious\.gitlab\.io\/bc-addon-loader/i, "FUSAM"], [/BnBfarms|farmhand/i, "the farm's add-ons"]];
  for (const [re, name] of KNOWN) if (re.test(hay)) return name;
  return "";
}

module.exports = { createLogbook, attribute };
