// (v0.8, Dec 26, Laynie: "A conflict detecter would be good too") Add-ons that don't get on, and add-ons missing one they
// need, for one account's add-ons. The rules are in the catalog ("clashes", and "needs" on an entry), so a client update
// brings new ones. It only says: nothing is switched off. Shown on the account's card, while picking its add-ons, and in
// bug reports. The phone app uses this same file.
"use strict";

const plain = (u) => String(u || "").split(/[?#]/)[0].replace(/^http:/, "https:");
// (v0.18) in the client's language: its i18n.js on a computer, the page's T on a phone (the rule's "why" is in the lists too)
const I18N = (() => { try { return require("../launcher/i18n.js"); } catch (e) { return null; } })();
const T = (s, ...a) => (I18N ? I18N.T(s, ...a) : typeof globalThis.T === "function" ? globalThis.T(s, ...a) : String(s).replace(/\{(\d+)\}/g, (m, i) => (a[i] !== undefined ? a[i] : m)));
// "A and B and C", "A or B"
const joined = (xs, how) => xs.reduce((acc, x) => (acc === null ? String(x) : how === "or" ? T("{0} or {1}", acc, x) : T("{0} and {1}", acc, x)), null) || "";

// on: the account's add-ons as the client has them ([{ id, name, url }]); fusam: what it picked in FUSAM (FUSAM's own
// names); catalog: { addons, clashes }. Back: [{ level: "clash" | "watch" | "needs" | "twice", ids, text }]
function check(on, fusam, catalog) {
  const list = (catalog && catalog.addons) || [];
  const known = new Map(list.map((c) => [c.id, c]));
  const byUrl = new Map(list.filter((c) => c.url).map((c) => [plain(c.url), c.id]));
  const byFusam = new Map(list.filter((c) => c.fusamId).map((c) => [c.fusamId, c.id]));
  const nameOf = (id) => (known.get(id) || {}).name || id;
  // each add-on that's on, by its list name where it's on the list (one put in by link that's on the list counts as that one)
  const have = new Map();   // id -> how it's in: ["the client", "FUSAM"...] with the names it was put in under
  const add = (id, how) => { const x = have.get(id) || []; x.push(how); have.set(id, x); };
  for (const a of on || []) {
    if (!a) continue;
    const id = known.has(a.id) ? a.id : byUrl.get(plain(a.url)) || a.id;
    add(id, { by: "client", name: a.name || a.id });
  }
  for (const f of fusam || []) add(byFusam.get(f) || "fusam:" + f, { by: "fusam", name: f });
  const out = [];
  // the same add-on put in twice in the client (FUSAM plus the client is fine: the client leaves its own copy off)
  for (const [id, hows] of have) {
    const mine = hows.filter((h) => h.by === "client");
    if (mine.length > 1) out.push({ level: "twice", ids: [id], text: T("{0} is in twice ({1}), so it runs twice. Keep one.", nameOf(id), joined(mine.map((h) => h.name), "and")) });
  }
  for (const r of (catalog && catalog.clashes) || []) {
    const hit = (r.ids || []).filter((id) => have.has(id));
    if (r.anchor ? !have.has(r.anchor) || !hit.length : hit.length < 2) continue;
    const ids = r.anchor ? [r.anchor].concat(hit) : hit;
    out.push({ level: r.level === "watch" ? "watch" : "clash", ids, text: ids.map(nameOf).join(" + ") + ": " + T(r.why) });
  }
  for (const id of have.keys()) {
    const c = known.get(id);
    for (const n of (c && c.needs) || []) {
      const any = Array.isArray(n) ? n : [n];
      if (!any.some((x) => have.has(x))) out.push({ level: "needs", ids: [id].concat(any), text: T("{0} needs {1}, which isn't on for this account.", nameOf(id), joined(any.map(nameOf), "or")) });
    }
  }
  return out;
}

module.exports = { check };
