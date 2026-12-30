// (v0.17) Builds src/translate/models.json, the chat translator's language list, from Firefox's own list of
// translation files (Mozilla's Remote Settings, the "translations-models" collection). For each pair it takes the
// newest version Firefox on a computer uses (no nightly-only test versions, no Android-only ones), and keeps each
// file's place on Firefox's file server, its size and its SHA-256 fingerprint: the client fetches only these, and
// keeps a file only when it matches.
//
//   node tools/models.js                 fetches Firefox's list and writes models.json
//   node tools/models.js records.json    from a copy of the list
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const LIST = "https://firefox.settings.services.mozilla.com/v1/buckets/main/collections/translations-models/records";
const BASE = "https://firefox-settings-attachments.cdn.mozilla.net/";
// what a computer's Firefox (release) gets: no filter, or "not Android, or not release"
const DESKTOP = new Set(["", "env.appinfo.OS != 'Android' || env.channel != 'release'"]);
const parts = (v) => String(v).split(".").map(Number);
const newer = (a, b) => { const x = parts(a), y = parts(b); for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };

function build(records) {
  const best = new Map();
  const usable = records.filter((r) => DESKTOP.has(r.filter_expression || "") && /^\d+(\.\d+)*$/.test(String(r.version)) && r.attachment && r.fromLang && r.toLang);
  for (const r of usable) { const k = r.fromLang + "_" + r.toLang; if (!best.has(k) || newer(r.version, best.get(k))) best.set(k, String(r.version)); }
  const pairs = {};
  for (const [k, v] of [...best].sort()) {
    const files = {};
    for (const r of usable.filter((x) => x.fromLang + "_" + x.toLang === k && String(x.version) === v)) {
      if (!/^[0-9a-f]{64}$/.test(r.attachment.hash) || !(r.attachment.size > 0) || !/^[\w./-]+$/.test(r.attachment.location)) throw new Error("an odd file in " + k + ": " + r.name);
      files[r.fileType] = { name: r.name, path: r.attachment.location, size: r.attachment.size, sha256: r.attachment.hash };
    }
    const whole = files.model && files.lex && (files.vocab || (files.srcvocab && files.trgvocab)) && Object.keys(files).length === (files.vocab ? 3 : 4);
    if (!whole) { console.warn("left out " + k + ": its files are " + Object.keys(files).join(",")); continue; }
    // (as Firefox does it: an "intgemm8" model takes the other way of multiplying)
    pairs[k] = { v, files, ...(/intgemm8\.bin$/.test(files.model.name) ? { config: { "gemm-precision": "int8shiftAll" } } : {}) };
  }
  return { from: "Firefox (Mozilla's translations-models list)", base: BASE, made: new Date().toISOString().slice(0, 10), pairs };
}

async function main() {
  const src = process.argv[2];
  const records = src ? JSON.parse(fs.readFileSync(src, "utf8")).data : (await (await fetch(LIST)).json()).data;
  const out = build(records);
  const file = path.join(__dirname, "..", "src", "translate", "models.json");
  fs.writeFileSync(file, JSON.stringify(out) + "\n");
  const n = Object.keys(out.pairs).length, mb = Object.values(out.pairs).reduce((t, p) => t + Object.values(p.files).reduce((u, f) => u + f.size, 0), 0) / 1048576;
  console.log("models.json: " + n + " pairs, " + Math.round(mb) + " MB in all");
}
if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
module.exports = { build, DESKTOP };
