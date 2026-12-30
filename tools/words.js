// (v0.18) The client's own words: finds every T("…"), T.n(n, "…", "…") and data-t="…" in the client's pages, its
// main side and the phone app, and checks each language's list (src/launcher/i18n/<code>.js) has them all, with the
// same {0} {1}… and, for counts, the forms that language needs (Russian: one, few, many…).
//   node tools/words.js            what's missing or left over, per language
//   node tools/words.js --keys F   writes every key, and where it's used, to F (JSON), for translating
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const ROOT = path.join(__dirname, "..");
const I18N = require("../src/launcher/i18n.js");

const DIRS = ["src/launcher", "src/main", "mobile/src"];
const SKIP = new Set(["src/launcher/i18n.js"]);

// a double-quoted JS string at s[i] (s[i] === '"'): [value, end] or null
function str(s, i) {
  if (s[i] !== '"') return null;
  let out = "", j = i + 1;
  while (j < s.length && s[j] !== '"') {
    if (s[j] === "\n") return null;
    if (s[j] === "\\") {
      const c = s[j + 1];
      if (c === "n") out += "\n"; else if (c === "t") out += "\t"; else if (c === "u") { out += String.fromCharCode(parseInt(s.slice(j + 2, j + 6), 16)); j += 4; }
      else out += c;
      j += 2; continue;
    }
    out += s[j++];
  }
  return j < s.length ? [out, j + 1] : null;
}
const skipWs = (s, i) => { while (i < s.length && /\s/.test(s[i])) i++; return i; };

function scan() {
  const keys = new Map(), bad = [];
  const add = (k, where, plural) => { const e = keys.get(k) || { where: new Set(), plural: !!plural }; e.where.add(where); keys.set(k, e); };
  for (const d of DIRS) {
    for (const f of fs.readdirSync(path.join(ROOT, d))) {
      const rel = d + "/" + f;
      if (SKIP.has(rel) || !/\.(js|html)$/.test(f)) continue;
      const s = fs.readFileSync(path.join(ROOT, rel), "utf8");
      const line = (i) => rel + ":" + (s.slice(0, i).split("\n").length);
      // T("…"), T.parts("…", …), T.k("…") and I18N.T("…"); T.n(count, "one", "other")
      const re = /(?<![\w$.])(?:I18N\.)?T(\.n|\.parts|\.k)?\(/g;
      let m;
      while ((m = re.exec(s))) {
        let i = skipWs(s, m.index + m[0].length);
        if (m[1] === ".n") {
          // skip the count (up to the first comma at depth 0)
          let depth = 0;
          for (; i < s.length; i++) { const c = s[i]; if ("([{".includes(c)) depth++; else if (")]}".includes(c)) depth--; else if (c === "," && depth === 0) break; }
          i = skipWs(s, i + 1);
          const a = str(s, i); if (!a) { bad.push(line(m.index) + " T.n's words aren't a plain \"…\" string"); continue; }
          let j = skipWs(s, a[1]); if (s[j] !== ",") { bad.push(line(m.index) + " T.n needs two forms"); continue; }
          const b = str(s, skipWs(s, j + 1)); if (!b) { bad.push(line(m.index) + " T.n's second form isn't a plain \"…\" string"); continue; }
          add(a[0] + "|" + b[0], line(m.index), true);
        } else {
          const a = str(s, i);
          // (T(x) of words kept with T.k is fine; anything else should be a plain "…" string)
          if (!a) { if (m[1] && !/^\s*\)/.test(s.slice(i))) bad.push(line(m.index) + " T" + m[1] + "( takes a plain \"…\" string first"); continue; }
          const after = s[skipWs(s, a[1])];
          if (after === "+") bad.push(line(m.index) + " T(\"…\" + …): put the rest in as {0}");
          add(a[0], line(m.index));
        }
      }
      // data-t="…", data-t-title="…" (HTML, and h() props written "data-t": "…")
      const re2 = /data-t(?:-title|-placeholder|-aria-label)?"?\s*[=:]\s*"((?:[^"\\]|\\.)*)"/g;
      while ((m = re2.exec(s))) add(m[1].replace(/\\(.)/g, "$1"), line(m.index));
    }
  }
  // (the add-on list's words: each add-on's about, its group, a clash rule's why. Marked "list": a list that hasn't got
  // them yet shows them in English, so a new add-on on the list never has to wait for its translations)
  const cat = JSON.parse(fs.readFileSync(path.join(ROOT, "src/catalog.json"), "utf8"));
  for (const a of cat.addons || []) for (const f of ["about", "group"]) if (typeof a[f] === "string" && a[f].trim()) add(a[f], "src/catalog.json:" + a.id + "." + f);
  for (const c of cat.clashes || []) if (typeof c.why === "string" && c.why.trim()) add(c.why, "src/catalog.json:clash " + (c.ids || []).join("+"));
  for (const [k, e] of keys) if ([...e.where].every((w) => w.startsWith("src/catalog.json:"))) e.list = true;
  return { keys, bad };
}

function load(code) {
  const file = path.join(ROOT, "src/launcher/i18n", code + ".js");
  if (!fs.existsSync(file)) return null;
  const g = { BccWords: {} };
  new Function("window", fs.readFileSync(file, "utf8"))(g);
  return g.BccWords[code] || null;
}
const holes = (s) => [...String(s).matchAll(/\{(\d+)\}/g)].map((x) => x[1]).sort().join(",");

function check(code, keys) {
  const w = load(code), out = { code, missing: [], listMissing: [], wrongHoles: [], wrongForms: [], extra: [], have: 0 };
  if (!w) { for (const [k, e] of keys) (e.list ? out.listMissing : out.missing).push(k); return out; }
  let cats = ["one", "other"];
  try { cats = new Intl.PluralRules(code).resolvedOptions().pluralCategories; } catch (e) { /* the usual */ }
  for (const [k, e] of keys) {
    const v = w[k];
    if (v == null || v === "") { (e.list ? out.listMissing : out.missing).push(k); continue; }
    out.have++;
    if (e.plural) {
      const [one, other] = k.split("|"), want = holes(other) || holes(one);
      if (typeof v !== "object") { out.wrongForms.push(k + "  (needs " + cats.join("/") + ")"); continue; }
      const lack = cats.filter((c) => !v[c]);
      if (lack.length) out.wrongForms.push(k + "  (no " + lack.join("/") + ")");
      for (const c of cats) if (v[c] && holes(v[c]) !== want && holes(v[c]) !== holes(one)) out.wrongHoles.push(k + " [" + c + "]");
    } else if (typeof v !== "string" || holes(v) !== holes(k)) out.wrongHoles.push(k);
  }
  for (const k of Object.keys(w)) if (!keys.has(k)) out.extra.push(k);
  return out;
}

if (require.main === module) {
  const { keys, bad } = scan();
  const a = process.argv.indexOf("--keys");
  if (a > 0) {
    const o = {};
    for (const [k, e] of [...keys].sort((x, y) => x[0].localeCompare(y[0]))) o[k] = { where: [...e.where].slice(0, 3), ...(e.plural ? { plural: true } : {}) };
    fs.writeFileSync(process.argv[a + 1], JSON.stringify(o, null, 1));
  }
  console.log(keys.size + " pieces of text (" + [...keys.keys()].reduce((n, k) => n + k.length, 0) + " letters)");
  for (const b of bad) console.log("  ✗ " + b);
  for (const code of I18N.LANGS.filter((c) => c !== "en")) {
    const r = check(code, keys);
    console.log(code + ": " + r.have + " of " + keys.size + (r.missing.length ? ", " + r.missing.length + " missing" : "") + (r.listMissing.length ? ", " + r.listMissing.length + " of the add-on list's words not yet (shown in English)" : "") + (r.wrongHoles.length ? ", " + r.wrongHoles.length + " with the wrong {n}" : "") + (r.wrongForms.length ? ", " + r.wrongForms.length + " counts without their forms" : "") + (r.extra.length ? ", " + r.extra.length + " no longer used" : ""));
    if (process.argv.includes("-v")) for (const k of [...r.wrongHoles, ...r.wrongForms].slice(0, 20)) console.log("    " + k);
  }
}
module.exports = { scan, check, load };
