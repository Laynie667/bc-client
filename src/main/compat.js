// The update-day check. When the game puts out a new version, which of your add-ons are likely to have trouble?
//
// 1. Every function the game defines is read straight from the game's own script files (for the old version and the
//    new one) and fingerprinted, so we know exactly which changed, which are new and which were taken out.
// 2. The add-ons themselves tell us (through the mod SDK, in your game window) which game functions each one hooks
//    or patches.
// 3. Put together: an add-on that hooks a function the game changed might misbehave; one that patches the text of a
//    changed function probably needs an update (and the SDK says outright when a patch no longer fits); one that
//    uses a function that's gone will break.
"use strict";
const crypto = require("node:crypto");

// the game's own scripts, from its index.html (its libraries under Scripts/lib are left out: they hardly ever change)
function scriptsOf(html) {
  const out = [], re = /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi;
  let m;
  while ((m = re.exec(html))) {
    const s = m[1];
    if (/^(https?:)?\/\//i.test(s) || /(^|\/)lib\//i.test(s)) continue;
    if (!out.includes(s)) out.push(s);
  }
  return out;
}

const DECL = /^(?:export\s+)?(async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(/;
const ASSIGN = /^(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/;

function braceBalance(line) {
  // rough: ignores braces inside quotes and line comments, which is enough to spot a one-line function
  let n = 0, q = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === "\\") i++; else if (c === q) q = ""; continue; }
    if (c === '"' || c === "'" || c === "`") { q = c; continue; }
    if (c === "/" && line[i + 1] === "/") break;
    if (c === "{") n++; else if (c === "}") n--;
  }
  return n;
}

// name -> { h (fingerprint), file, args, lines }
function functionsOf(text, file) {
  const out = new Map();
  const lines = String(text).replace(/\r\n/g, "\n").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const d = DECL.exec(line), a = d ? null : ASSIGN.exec(line);
    if (!d && !a) continue;
    const name = d ? d[2] : a[1];
    let j = i;
    const bal = braceBalance(line);
    if (!(bal === 0 && /[};]\s*$/.test(line.trim()))) {
      // the body ends at the first line after that is a lone closing brace at the left edge
      for (j = i + 1; j < lines.length; j++) if (/^\}\s*\)?\s*;?\s*$/.test(lines[j])) break;
      if (j >= lines.length) j = i;
    }
    // the parameters: from the opening bracket to its match, over as many lines as they take
    let head = lines.slice(i, Math.min(j + 1, i + 12)).join("\n");
    const p0 = head.indexOf("(", d ? head.indexOf(name) : head.indexOf("="));
    let depth = 0, p1 = -1;
    for (let k = p0; k >= 0 && k < head.length; k++) { const c = head[k]; if (c === "(") depth++; else if (c === ")") { depth--; if (!depth) { p1 = k; break; } } }
    const args = p0 >= 0 && p1 > p0 ? head.slice(p0 + 1, p1).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ").trim() : "";
    const body = lines.slice(i, j + 1).join("\n");
    // nothing left inside it but comments: the game keeps the name, but nothing happens when it's called
    const open = body.indexOf("{", Math.max(0, p1)), inside = open >= 0 ? body.slice(open + 1, body.lastIndexOf("}")) : "x";
    const empty = !inside.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "").trim();
    out.set(name, { h: crypto.createHash("sha1").update(body).digest("hex").slice(0, 12), file, args, lines: j - i + 1, empty });
    i = j;
  }
  return out;
}

async function pool(items, n, fn) {
  let next = 0;
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => { while (next < items.length) { const i = next++; await fn(items[i], i); } });
  await Promise.all(workers);
}

// every function of one version of the game: { ver, at, files, failed, fns: { name: { h, file, args, lines } } }
async function snapshot(fetchText, base, ver, onProgress) {
  const html = await fetchText(base + "index.html");
  const files = scriptsOf(html);
  const fns = {}, failed = [];
  let done = 0;
  await pool(files, 8, async (f) => {
    try { const t = await fetchText(base + f); for (const [n, v] of functionsOf(t, f)) fns[n] = v; }
    catch (e) { failed.push(f); }
    done++; if (onProgress && done % 20 === 0) onProgress(done, files.length);
  });
  return { ver, at: Date.now(), files: files.length, failed, fns };
}

// how many parameters (renaming them, or a trailing comma, isn't a change anybody calling it would notice)
function paramCount(s) {
  let depth = 0, n = 0, cur = "";
  for (const c of String(s || "")) {
    if ("([{".includes(c)) depth++; else if (")]}".includes(c)) depth--;
    if (c === "," && depth === 0) { if (cur.trim()) n++; cur = ""; } else cur += c;
  }
  if (cur.trim()) n++;
  return n;
}
const normArgs = (s) => paramCount(s);
function params(s) {
  const out = []; let depth = 0, cur = "";
  for (const c of String(s || "")) {
    if ("([{".includes(c)) depth++; else if (")]}".includes(c)) depth--;
    if (c === "," && depth === 0) { if (cur.trim()) out.push(cur.trim()); cur = ""; } else cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
// does a change of parameters break anybody calling it the old way? Fewer of them, or a new one that has to be given.
// (A new last one with a default, like DrawText's canvas = MainCanvas, breaks nobody.)
function breaking(was, now) {
  const a = params(was), b = params(now);
  if (b.length < a.length) return true;
  return b.slice(a.length).some((p) => !/=/.test(p) && !/^\.\.\./.test(p));
}

function diff(a, b) {
  const changed = [], added = [], removed = [];
  for (const [n, v] of Object.entries(b.fns)) {
    const o = a.fns[n];
    if (!o) added.push(n);
    else if (o.h !== v.h) {
      const argsChanged = normArgs(o.args) !== normArgs(v.args);
      changed.push({ name: n, file: v.file, argsWas: o.args, argsNow: v.args, argsChanged, argsBreaking: argsChanged && breaking(o.args, v.args), emptied: !!v.empty && !o.empty });
    }
  }
  for (const n of Object.keys(a.fns)) if (!b.fns[n]) removed.push(n);
  changed.sort((x, y) => x.name.localeCompare(y.name)); added.sort(); removed.sort();
  return { from: a.ver, to: b.ver, changed, added, removed, counts: { before: Object.keys(a.fns).length, after: Object.keys(b.fns).length } };
}

// "ModSDK: Patching ChatRoomRun: Patch <text> not applied" -> "ChatRoomRun"
function patchWarnings(messages) {
  const out = new Map();
  for (const m of messages || []) {
    const r = /ModSDK: Patching ([A-Za-z_$][\w$]*): Patch ([\s\S]*?) not applied/.exec(String(m));
    if (r) { const a = out.get(r[1]) || []; a.push(r[2].slice(0, 300)); out.set(r[1], a); }
  }
  return out;
}

const wordIn = (code, name) => new RegExp("(^|[^\\w$])" + name.replace(/\$/g, "\\$") + "([^\\w$]|$)").test(code);

// d: diff(); hooks: [{ name, hookedBy, patchedBy, replaced }]; mods: [{ name, fullName, version }];
// warnings: console lines; code: [{ id, name, code }] (add-ons whose code we have, to look for things taken out)
function report({ d, hooks = [], mods = [], warnings = [], code = [] }) {
  const changed = new Map(d.changed.map((c) => [c.name, c]));
  const removed = new Set(d.removed);
  const notApplied = patchWarnings(warnings);
  const per = new Map();
  const row = (mod) => {
    if (!per.has(mod)) { const m = mods.find((x) => x.name === mod) || {}; per.set(mod, { mod, fullName: m.fullName || mod, version: m.version || "", hookChanged: [], patchChanged: [], gone: [], notApplied: [], replaced: [], mentionsGone: [] }); }
    return per.get(mod);
  };
  for (const m of mods) row(m.name);
  for (const h of hooks) {
    const c = changed.get(h.name), gone = removed.has(h.name);
    for (const mod of h.hookedBy || []) {
      const r = row(mod);
      if (gone) r.gone.push(h.name);
      else if (c) r.hookChanged.push({ name: h.name, argsChanged: c.argsChanged, argsBreaking: c.argsBreaking, emptied: c.emptied, argsWas: c.argsWas, argsNow: c.argsNow });
    }
    for (const mod of h.patchedBy || []) {
      const r = row(mod);
      if (gone) { if (!r.gone.includes(h.name)) r.gone.push(h.name); }
      else if (c) r.patchChanged.push({ name: h.name, argsChanged: c.argsChanged, argsBreaking: c.argsBreaking, emptied: c.emptied, argsWas: c.argsWas, argsNow: c.argsNow });
      if (notApplied.has(h.name)) r.notApplied.push({ name: h.name, patches: notApplied.get(h.name) });
    }
    if (h.replaced) for (const mod of h.hookedBy || []) row(mod).replaced.push(h.name);
  }
  // a patch that didn't fit, on a function no add-on admits to (the SDK doesn't say whose it was)
  const orphanPatches = [...notApplied.keys()].filter((n) => !hooks.some((h) => h.name === n && (h.patchedBy || []).length));
  const codeHits = [];
  if (d.removed.length) {
    for (const c of code) {
      const hit = d.removed.filter((n) => n.length > 5 && wordIn(c.code, n));
      if (hit.length) codeHits.push({ id: c.id, name: c.name, mentions: hit });
    }
  }
  const rows = [...per.values()].map((r) => {
    r.verdict = r.notApplied.length || r.gone.length ? "likely broken"
      : r.patchChanged.length || r.hookChanged.some((x) => x.argsBreaking || x.emptied) ? "check it"
      : r.hookChanged.length ? "probably fine"
      : "untouched";
    return r;
  });
  const rank = { "likely broken": 0, "check it": 1, "probably fine": 2, "untouched": 3 };
  rows.sort((a, b) => rank[a.verdict] - rank[b.verdict] || a.mod.localeCompare(b.mod));
  return { from: d.from, to: d.to, at: Date.now(), counts: { changed: d.changed.length, added: d.added.length, removed: d.removed.length, ...d.counts },
    removed: d.removed, argsChanged: d.changed.filter((c) => c.argsChanged).map((c) => ({ name: c.name, was: c.argsWas, now: c.argsNow, breaking: c.argsBreaking })),
    emptied: d.changed.filter((c) => c.emptied).map((c) => c.name),
    mods: rows, orphanPatches, codeHits };
}

// what else to say about a changed function
function changeNote(x) {
  if (x.emptied) return " (the game emptied it: nothing happens when it's called now, so a hook on it never runs)";
  if (x.argsBreaking) return ` (its parameters too: was (${x.argsWas}), now (${x.argsNow}))`;
  if (x.argsChanged) return ` (it gained an optional parameter: (${x.argsWas}) → (${x.argsNow}))`;
  return "";
}

// the same, as text you can read or paste
function reportText(r) {
  const L = [];
  L.push(`Update check: ${r.from} -> ${r.to}`);
  L.push(`The game changed ${r.counts.changed} functions, added ${r.counts.added} and took out ${r.counts.removed}.`);
  if (r.removed.length) L.push(`Taken out: ${r.removed.slice(0, 40).join(", ")}${r.removed.length > 40 ? " and " + (r.removed.length - 40) + " more" : ""}`);
  L.push("");
  for (const m of r.mods) {
    L.push(`${m.fullName}${m.version ? " " + m.version : ""}: ${m.verdict}`);
    for (const x of m.notApplied) L.push(`  - its patch on ${x.name} no longer fits the game (the mod SDK said so)`);
    for (const x of m.gone) L.push(`  - it hooks ${x}, which the game took out`);
    for (const x of m.patchChanged) L.push(`  - it patches ${x.name}, which changed${changeNote(x)}`);
    for (const x of m.hookChanged) L.push(`  - it hooks ${x.name}, which changed${changeNote(x)}`);
    for (const x of m.replaced) L.push(`  - ${x} was swapped out behind the mod SDK's back, so hooks on it may be skipped`);
  }
  for (const c of r.codeHits) L.push(`${c.name}'s code still mentions ${c.mentions.join(", ")}, taken out of the game.`);
  for (const n of r.orphanPatches) L.push(`A patch on ${n} no longer fits the game (the SDK didn't say whose).`);
  return L.join("\n");
}

module.exports = { scriptsOf, functionsOf, snapshot, diff, report, reportText, patchWarnings, paramCount, breaking, changeNote };
