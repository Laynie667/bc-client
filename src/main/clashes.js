// (v0.8, Dec 26, Laynie: "A conflict detecter would be good too") Add-ons that don't get on, and add-ons missing one they
// need, for one account's add-ons. The rules are in the catalog ("clashes", and "needs" on an entry), so a client update
// brings new ones. It only says: nothing is switched off. Shown on the account's card, while picking its add-ons, and in
// bug reports. The phone app uses this same file.
"use strict";

const plain = (u) => String(u || "").split(/[?#]/)[0].replace(/^http:/, "https:");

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
    if (mine.length > 1) out.push({ level: "twice", ids: [id], text: `${nameOf(id)} is in twice (${mine.map((h) => h.name).join(" and ")}), so it runs twice. Keep one.` });
  }
  for (const r of (catalog && catalog.clashes) || []) {
    const hit = (r.ids || []).filter((id) => have.has(id));
    if (r.anchor ? !have.has(r.anchor) || !hit.length : hit.length < 2) continue;
    const ids = r.anchor ? [r.anchor].concat(hit) : hit;
    out.push({ level: r.level === "watch" ? "watch" : "clash", ids, text: ids.map(nameOf).join(" + ") + ": " + r.why });
  }
  for (const id of have.keys()) {
    const c = known.get(id);
    for (const n of (c && c.needs) || []) {
      const any = Array.isArray(n) ? n : [n];
      if (!any.some((x) => have.has(x))) out.push({ level: "needs", ids: [id].concat(any), text: `${nameOf(id)} needs ${any.map(nameOf).join(" or ")}, which isn't on for this account.` });
    }
  }
  return out;
}

module.exports = { check };
