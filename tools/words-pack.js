// (v0.18) Makes a language's list (src/launcher/i18n/<code>.js) from translations kept as JSON, merged in order (a later
// file wins), keeping only keys the client still uses, sorted, so a list never breaks the page it's loaded in.
//   node tools/words-pack.js de part1.json part2.json …   (adds to, and keeps, what de.js already has)
//   node tools/words-pack.js de --missing out.json         (writes the keys de.js hasn't got yet, for translating)
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const I18N = require("../src/launcher/i18n.js");
const W = require("./words.js");

const [code, ...rest] = process.argv.slice(2);
if (!I18N.LANGS.includes(code) || code === "en") { console.error("which language? one of " + I18N.LANGS.filter((c) => c !== "en").join(", ")); process.exit(1); }
const { keys } = W.scan();
const have = W.load(code) || {};
if (rest[0] === "--missing") {
  const out = {};
  for (const [k, e] of keys) if (have[k] == null || have[k] === "") out[k] = { where: [...e.where].slice(0, 3), ...(e.plural ? { plural: true } : {}), ...(e.list ? { list: true } : {}) };
  fs.writeFileSync(rest[1], JSON.stringify(out, null, 1));
  console.log(Object.keys(out).length + " keys " + code + " hasn't got, in " + rest[1]);
  process.exit(0);
}
const all = { ...have };
for (const f of rest) Object.assign(all, JSON.parse(fs.readFileSync(f, "utf8")));
const names = { de: "German (Deutsch)", fr: "French (Français)", ru: "Russian (Русский)", "zh-Hans": "Chinese, simplified (简体中文)", "zh-Hant": "Chinese, traditional (繁體中文)", uk: "Ukrainian (Українська)" };
const lines = [];
for (const k of [...keys.keys()].sort((a, b) => a.localeCompare(b, "en"))) {
  const v = all[k];
  if (v == null || v === "") continue;
  if (keys.get(k).plural ? typeof v !== "object" : typeof v !== "string") continue;
  lines.push("    " + JSON.stringify(k) + ": " + JSON.stringify(v) + ",");
}
const out = "// (v0.18) The client's own words in " + names[code] + ": see ../i18n.js. Each key is the English as the client writes it;\n" +
  "// made with tools/words-pack.js, checked by tools/words.js.\n" +
  "(function (g) {\n  (g.BccWords = g.BccWords || {})[" + JSON.stringify(code) + "] = {\n" + lines.join("\n") + "\n  };\n})(typeof window !== \"undefined\" ? window : globalThis);\n";
fs.mkdirSync(path.join(__dirname, "../src/launcher/i18n"), { recursive: true });
fs.writeFileSync(path.join(__dirname, "../src/launcher/i18n", code + ".js"), out);
const r = W.check(code, keys);
console.log(code + ".js: " + r.have + " of " + keys.size + (r.missing.length ? ", " + r.missing.length + " missing" : "") + (r.wrongHoles.length ? ", wrong {n}: " + r.wrongHoles.slice(0, 5).join(" | ") : "") + (r.wrongForms.length ? ", counts without their forms: " + r.wrongForms.slice(0, 5).join(" | ") : ""));
