// npm run check-catalog: tries every add-on on the client's list. Does each address still answer, is a "script" one
// a module or not (and does the list say so), and does its FUSAM name match FUSAM's own list. Nothing is run: the code
// is only compiled to see what kind it is.
"use strict";
const vm = require("node:vm");
const catalog = require("../src/catalog.json");
const { isModule } = require("../src/main/userscript");

const FUSAM_LIST = "https://sidiousious.gitlab.io/bc-addon-loader/manifest.json";

async function get(url) {
  const r = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(30000) });
  return { ok: r.ok, status: r.status, text: r.ok ? await r.text() : "" };
}

(async () => {
  let problems = 0;
  const say = (ok, line) => { if (!ok) problems++; console.log((ok ? "  ok   " : "  !!   ") + line); };
  let fusam = null;
  try { fusam = JSON.parse((await get(FUSAM_LIST)).text); } catch (e) { console.log("  (couldn't read FUSAM's list: " + e.message + ")"); }
  const fusamIds = new Map(((fusam && fusam.addons) || []).map((a) => [a.id, a]));

  for (const a of catalog.addons) {
    let r;
    try { r = await get(a.url); } catch (e) { say(false, `${a.id}: ${a.url} didn't answer (${e.message})`); continue; }
    if (!r.ok) { say(false, `${a.id}: ${a.url} answered ${r.status}`); continue; }
    if (a.kind === "script") {
      if (/^\s*</.test(r.text)) { say(false, `${a.id}: the address gives a web page, not code`); continue; }
      const mod = isModule(r.text);
      let parses = true;
      if (!mod) { try { new vm.Script(r.text); } catch (e) { parses = false; say(false, `${a.id}: the code doesn't compile (${e.message})`); } }
      if (parses) say(mod === !!a.module, `${a.id}: ${mod ? "a module" : "a plain script"}${mod === !!a.module ? "" : ", but the list says " + (a.module ? "module" : "plain")} (${Math.round(r.text.length / 1024)} KB)`);
    } else {
      say(/==UserScript==/.test(r.text), `${a.id}: userscript${/==UserScript==/.test(r.text) ? "" : " expected, but there's no userscript header"} (${Math.round(r.text.length / 1024)} KB)`);
    }
    if (a.fusamId && fusam) say(fusamIds.has(a.fusamId), `${a.id}: on FUSAM's list as ${a.fusamId}${fusamIds.has(a.fusamId) ? "" : ": not there any more"}`);
  }
  console.log(problems ? `\n${problems} problem(s).` : "\nAll good.");
  process.exitCode = problems ? 1 : 0;
})();
