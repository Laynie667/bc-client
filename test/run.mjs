// npm test: the pieces that don't need a window (userscript headers, @match, the update check's reading of the game's
// code, versions, the report's hiding, the add-on manager's storage). npm run smoke tries the whole client for real.
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const require = createRequire(import.meta.url);
const US = require("../src/main/userscript.js");
const H = require("../src/main/hosts.js");
const C = require("../src/main/compat.js");
const R = require("../src/main/report.js");
const { createAddons, newer, fusamPicks } = require("../src/main/addons.js");
const { createAccounts } = require("../src/main/accounts.js");
const { attribute } = require("../src/main/logbook.js");
const store = require("../src/main/store.js");

let pass = 0, fail = 0;
const ok = (c, name, extra) => { if (c) pass++; else { fail++; console.log("  ✗ " + name + (extra !== undefined ? "  " + JSON.stringify(extra) : "")); } };

// ── userscript headers and @match ────────────────────────────────
const farm = fs.readFileSync(new URL("./fixtures/smoke.user.js", import.meta.url), "utf8");
const meta = US.parseHeader(farm);
ok(meta && meta.name === "BC Client smoke test" && meta.version === "1.0.0" && meta.runAt === "document-end", "header: name, version, run-at", meta);
ok(meta.grant.includes("GM_xmlhttpRequest") && meta.match.length === 2, "header: grants and matches");
ok(US.parseHeader("console.log(1)") === null, "no header: not a userscript");
const game = "https://www.bondageprojects.elementfx.com/R135/BondageClub/";
ok(US.appliesTo(meta, game), "@match *://*.bondageprojects.elementfx.com/* takes the game");
ok(!US.appliesTo(meta, "https://example.com/R135/BondageClub/"), "...and not another site");
ok(US.matchPattern("*://bondageprojects.elementfx.com/*")("https://bondageprojects.elementfx.com/R135/BondageClub/"), "@match without www");
ok(!US.matchPattern("*://*.bondage-europe.com/*")("https://evilbondage-europe.com/"), "@match *. doesn't take a look-alike");
ok(US.appliesTo({ ...meta, exclude: ["*R134*"] }, game) && !US.appliesTo({ ...meta, exclude: ["*R135*"] }, game), "@exclude");
ok(US.appliesTo({ match: [], include: ["/bondage/i"], exclude: [] }, game), "@include as a regular expression");
ok(US.appliesTo({ match: [], include: [], exclude: [] }, game), "no @match at all: everywhere");
const wrapped = US.wrap({ id: "x", name: "X" }, "GM_setValue('a', 1);", "0.1.0", "tok123");
ok(/__t = "tok123"/.test(wrapped) && /sourceURL=bc-client\/addons\/x\.user\.js/.test(wrapped) && /GM_setValue\('a', 1\);/.test(wrapped), "the wrapper carries the key and names the file");
ok(!/tok123/.test(US.scriptTag({ id: "y", name: "Y" }, "https://a.example/y.js")), "a plain script gets no key");
ok(/s\.src = "https:\/\/a\.example\/y\.js"/.test(US.scriptTag({ id: "y", name: "Y" }, "https://a.example/y.js")), "a plain script goes in as a script tag");

// ── the game's sites and versions ────────────────────────────────
ok(H.isGameHost(game) && H.isGameHost("https://bondage-europe.com/R135/BondageClub/") && !H.isGameHost("https://bondageprojects.elementfx.com.evil.com/"), "game hosts");
ok(H.versionNumber("R135") === 135 && H.versionNumber("r136a") === 136 && H.versionNumber("x") === 0, "version numbers");
const up = new Set([134, 135]);
const fake = async (u) => ({ ok: up.has(Number((/R(\d+)/.exec(u) || [])[1])) });
ok(await H.findNewestVersion(fake, "elementfx", "R134") === "R135", "the newest the site has");
up.add(137);   // a gap (R136 gone): still finds R137
ok(await H.findNewestVersion(fake, "elementfx", "R135") === "R137", "...even across a gap");
ok(H.looksLikeGame('<title>Bondage Club</title>\n<script src="Scripts/Game.js"></script>') && !H.looksLikeGame('<title>404 Not Found</title>') && !H.looksLikeGame('<script src="/aes.js"></script>') && !H.looksLikeGame('<title>Bondage Club</title><script src="Scripts/Game.js"></script> Outdated Version'), "only the game's own page counts as a version");
ok(newer("1.10.2", "1.9.9") && !newer("1.9.9", "1.10.2") && newer("0.124.2", "0.124.1") && !newer("1.0", "1.0.0"), "add-on versions compare");

// ── the update check's reading of the game's code ─────────────────
const src = [
  "var X = 1;",
  "function A(a, b = 2) {",
  "\tif (a) {",
  "\t\treturn b;",
  "\t}",
  "}",
  "",
  "async function B({ x, y }, z) {",
  "\treturn 1;",
  "}",
  "function One() { return 1; }",
  "const Arrow = (q) => {",
  "\treturn q;",
  "};",
  "function Multi(",
  "\tfirst,",
  "\tsecond",
  ") {",
  "\treturn first;",
  "}",
].join("\n");
const f = C.functionsOf(src, "Scripts/T.js");
ok([...f.keys()].join() === "A,B,One,Arrow,Multi", "every function found, nested braces and all", [...f.keys()]);
ok(f.get("A").args === "a, b = 2" && f.get("A").lines === 5, "parameters and length", f.get("A"));
ok(f.get("Multi").args === "first, second", "parameters over several lines", f.get("Multi").args);
ok(f.get("One").lines === 1, "a one-line function");
ok(C.paramCount("{ SetPose, AllowActivePose, }") === 1 && C.paramCount("a, b = [1, 2], c,") === 3 && C.paramCount("") === 0, "parameter counting");
const f2 = C.functionsOf(src.replace("return b;", "return b + 1;").replace("function One() { return 1; }", "").replace("(q)", "(q, r)"), "Scripts/T.js");
const d = C.diff({ ver: "R1", fns: Object.fromEntries(f) }, { ver: "R2", fns: { ...Object.fromEntries(f2), New: { h: "1", args: "" } } });
ok(d.changed.map((c) => c.name).join() === "A,Arrow" && d.removed.join() === "One" && d.added.join() === "New", "what changed, what's new, what's gone", d);
ok(d.changed.find((c) => c.name === "Arrow").argsChanged && !d.changed.find((c) => c.name === "A").argsChanged, "a new parameter is a signature change; a new body isn't");
ok(C.scriptsOf('<script src="Scripts/lib/x.js"></script><script src="Scripts/A.js"></script><script async src="Screens/B/B.js"></script><script src="https://cdn/x.js"></script>').join() === "Scripts/A.js,Screens/B/B.js", "the game's own scripts from its page, not its libraries");
const rep = C.report({ d, hooks: [{ name: "A", hookedBy: ["M1"], patchedBy: [] }, { name: "Arrow", hookedBy: [], patchedBy: ["M2"] }, { name: "One", hookedBy: ["M3"], patchedBy: [] }, { name: "B", hookedBy: ["M4"], patchedBy: [], replaced: true }],
  mods: [{ name: "M1" }, { name: "M2" }, { name: "M3" }, { name: "M4" }, { name: "M5" }], warnings: ["ModSDK: Patching Arrow: Patch q not applied", "ModSDK: Patching Zed: Patch z not applied"],
  code: [{ id: "c", name: "Code add-on", code: "if (window.One) One();" }] });
const v = Object.fromEntries(rep.mods.map((m) => [m.mod, m.verdict]));
ok(v.M2 === "likely broken" && v.M3 === "likely broken" && v.M1 === "probably fine" && v.M5 === "untouched", "verdicts", v);
ok(rep.mods[0].verdict === "likely broken" && rep.mods[rep.mods.length - 1].verdict === "untouched", "worst first");
ok(rep.orphanPatches.join() === "Zed" && rep.codeHits.length === 0, "a patch nobody owns; short names aren't hunted for in code", rep.codeHits);
ok(rep.mods.find((m) => m.mod === "M4").replaced.join() === "B", "a function swapped out behind the SDK");
ok(/likely broken/.test(C.reportText(rep)), "as text");
ok(!C.breaking("Text, X, Y, Color, BackColor", "Text, X, Y, Color, BackColor, canvas = MainCanvas"), "a new last parameter with a default breaks nobody (DrawText, R135)");
ok(C.breaking("C, Group, ItemAsset, NewColor=null, DifficultyFactor=null, ItemMemberNumber=null", "C, group, asset, color=null, difficultyFactor=null"), "one taken away does (CharacterAppearanceSetItem, R135)");
ok(C.breaking("", "C"), "and so does a new one that has to be given");
const em = C.functionsOf("function E(data) {\n}\nfunction F() {\n\t// gone: see G\n}\nfunction G() {\n\treturn 1;\n}\nfunction H(data) {}\nfunction I(a = {}) {\n\ta.x = 1;\n}", "T.js");
ok(em.get("E").empty && em.get("F").empty && em.get("H").empty && !em.get("G").empty && !em.get("I").empty, "an emptied function is spotted (a default {} isn't a body)", Object.fromEntries([...em].map(([k, v]) => [k, v.empty])));
const de = C.diff({ ver: "a", fns: { E: { h: "1", args: "data", empty: false } } }, { ver: "b", fns: { E: { h: "2", args: "data", empty: true } } });
const re = C.report({ d: de, hooks: [{ name: "E", hookedBy: ["M"], patchedBy: [] }], mods: [{ name: "M" }] });
ok(re.mods[0].verdict === "check it" && re.emptied.join() === "E" && /never runs/.test(C.reportText(re)), "hooking a function the game emptied: check it");

// ── the report hides names and numbers ───────────────────────────
const text = R.build({ client: { version: "0.1.0" }, system: { electron: "45", chrome: "140", os: "Windows" }, status: { ver: "R135", screen: "ChatRoom", room: "B&B Farm" },
  injected: [{ name: "LSCG", version: "1.0" }], errors: [{ at: Date.now(), level: "error", msg: "Laynie (221397) broke at 12345", who: "LSCG", n: 3 }], hide: true, names: ["Laynie"] });
ok(!/221397|Laynie/.test(text) && /Player \(#1\)/.test(text) && /x3/.test(text) && /R135/.test(text), "a report hides names and numbers", text.slice(0, 300));
ok(!/B&B Farm/.test(text), "a report never names the room");

// ── where a console line came from ───────────────────────────────
const ads = [{ id: "farm", name: "Farm", url: "https://raw.githubusercontent.com/x/y/main/a.user.js" }, { id: "lscg", name: "LSCG", url: "https://littlesera.github.io/LSCG/bundle.js" }];
ok(attribute({ src: "bc-client/addons/farm.user.js" }, ads, H.isGameHost) === "Farm", "an error from a kept userscript");
ok(attribute({ src: "https://littlesera.github.io/LSCG/bundle.js?v=1" }, ads, H.isGameHost) === "LSCG", "an error from a loaded script");
ok(attribute({ src: game + "Scripts/Drawing.js", stack: "at x (https://jomshir98.github.io/bondage-club-extended/bcx.js:1:2)" }, ads, H.isGameHost) === "BCX", "an add-on in the stack beats the game's file");
ok(attribute({ src: game + "Scripts/Drawing.js" }, ads, H.isGameHost) === "the game", "the game's own");
{ const chain = "TypeError: Cannot read properties of undefined (reading 'states')\n    at https://littlesera.github.io/LSCG/bundle.js:39:17608\n    at i (" + game + "Scripts/lib/bcmodsdk.min.js:27:1419)\n" +
    "    at https://jomshir98.github.io/bondage-club-extended/bcx.js:3:822\n    at bc-client/addons/farm.user.js:16150:123\n    at CharacterRefresh (" + game + "Scripts/Character.js:1754:2)";
  ok(attribute({ src: "", stack: chain, msg: "Unhandled promise: x" }, ads, H.isGameHost) === "LSCG", "a stack through several add-ons' hooks: the one it was thrown in, not one further down the chain");
  ok(attribute({ src: "", stack: "Error: x\n    at y (" + game + "Scripts/Character.js:1:1)\n    at bc-client/addons/farm.user.js:9:9" }, ads, H.isGameHost) === "Farm", "...thrown in the game's own code: the add-on that called it"); }

// ── accounts and the add-on manager, on disk ─────────────────────
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bcc-test-"));
const fakeSafe = { getSelectedStorageBackend: () => "gnome_libsecret", isAsyncEncryptionAvailable: async () => true, encryptStringAsync: async (s) => Buffer.from("enc:" + s), decryptStringAsync: async (b) => ({ result: b.toString().replace(/^enc:/, ""), shouldReEncrypt: false }) };
const acc = createAccounts(tmp, fakeSafe);
const a1 = acc.add({ label: "Laynie" });
ok(acc.update(a1.id, { autoRelog: true }).autoRelog === false, "no auto relog without a kept password");
await acc.setPassword(a1.id, "pw"); acc.update(a1.id, { loginName: "name", autoRelog: true });
ok(acc.get(a1.id).hasPassword && acc.get(a1.id).autoRelog && !("secret" in acc.get(a1.id)), "a kept password is never handed out with the account");
ok((await acc.secretFor(a1.id)).pw === "pw", "...only through secretFor");
const noEnc = createAccounts(fs.mkdtempSync(path.join(os.tmpdir(), "bcc-test-")), { isAsyncEncryptionAvailable: async () => false });
const a2 = noEnc.add({ label: "X" });
ok((await noEnc.setPassword(a2.id, "pw")).ok === false, "without the system's encryption, no password is kept at all");
// (v0.3) Linux: a desktop with no keyring gets a fixed key that protects nothing; the client treats that as none
const PFm = require("../src/main/platform.js");
ok(PFm.weakLinuxStore("basic_text") && PFm.weakLinuxStore("unknown") && !PFm.weakLinuxStore("gnome_libsecret") && !PFm.weakLinuxStore("kwallet5"), "Linux: no keyring (basic_text) counts as no encryption; GNOME Keyring and KWallet do");
ok(PFm.linuxStore({}) === "unknown" && PFm.linuxStore({ getSelectedStorageBackend: () => "kwallet6" }) === "kwallet6", "...read from Electron's own answer");
ok(PFm.mod({ control: true, meta: false }) === !PFm.isMac && PFm.mod({ control: false, meta: true }) === PFm.isMac, "the client's own keys: Ctrl, or ⌘ on a Mac");
ok(PFm.devtools({ key: "F12" }) && PFm.info().mod === (PFm.isMac ? "⌘" : "Ctrl") && PFm.info().priority === PFm.isWin, "dev tools on F12 everywhere; the home window is told the system's own words");
const fileAddon = path.join(tmp, "mine.user.js");
fs.writeFileSync(fileAddon, farm);
const catalog = JSON.parse(fs.readFileSync(new URL("../src/catalog.json", import.meta.url), "utf8"));
const am = createAddons(tmp, { fetchText: async () => { throw new Error("offline"); }, catalog });
const x = am.installFile(fileAddon);
ok(x.id === "bc-client-smoke-test" && am.installFile(fileAddon).id === x.id, "a file add-on goes in once");
const pg = am.forPage([x.id, "nope"], game, "0.1.0");
ok(pg.entries.length === 1 && pg.tokens[x.id] && pg.tokens[x.id].length === 32, "it's put in the game's page with its own key");
ok(am.forPage([x.id], game, "0.1.0").tokens[x.id] !== pg.tokens[x.id], "a fresh key every load");
ok(am.forPage([x.id], "https://example.com/", "0.1.0").entries.length === 0, "not on a page it isn't meant for");
fs.writeFileSync(fileAddon, farm.replace("1.0.0", "1.0.1"));
am.forPage([x.id], game, "0.1.0");
ok(am.get(x.id).version === "1.0.1", "a file add-on is read fresh each time");
ok(am.mayFetch(x.id), "it asked for web requests, so it may make them");
am.gmWrite(a1.id, x.id, { k: '"v"' }); store.flushAll();
ok(am.gmLoad(a1.id, x.id).k === '"v"' && JSON.stringify(am.gmLoad("other", x.id)) === "{}", "each account its own storage");
ok(JSON.stringify(am.gmLoad(a1.id, "../evil")) === "{}", "no wandering out of the storage folder");
ok(catalog.addons.every((c) => /^https:\/\//.test(c.url) && c.id && c.name && c.about), "the list's add-ons all have https addresses");

// ── FUSAM ────────────────────────────────────────────────────────
ok(/s\.type = "module"/.test(US.scriptTag({ id: "fusam", name: "FUSAM", module: true }, "https://a.example/f.js")) && !/type = "module"/.test(US.scriptTag({ id: "y", name: "Y" }, "https://a.example/y.js")), "a module goes in as a module script, a plain one doesn't");
ok(US.isModule('import { a } from "./a.js"; a()') && US.isModule("export const x = 1") && !US.isModule("console.log(1); import('./x.js')") && !US.isModule("(function(){})()"), "modules are told from plain scripts (a dynamic import() is still plain)");
ok(US.isModule("const m = await import('./x.js'); m.go()") && !US.isModule("let broken code here"), "await at the top level is a module too (WCE), and code that won't compile at all isn't one");
ok(fusamPicks('{"enabledDistributions":{"BCX":"stable","WCE":"stable"}}').join() === "BCX,WCE" && fusamPicks('{"LSCG":"stable"}').join() === "LSCG" && fusamPicks("not json").length === 0 && fusamPicks(null).length === 0, "FUSAM's own picks are read, in both its shapes");
ok(fusamPicks('{"enabledDistributions":{"<img>":"x","BCX":"stable"}}').join() === "BCX", "...and nothing odd gets through as a name");
await am.installKnown("fusam"); await am.installKnown("bcx"); await am.installKnown("mooncebc");
const fp = am.forPage(["fusam", "bcx", "mooncebc"], game, "0.1.0", { fusamPicks: ["BCX"] });
ok(fp.entries.map((e) => e.id).join() === "fusam,mooncebc" && fp.skipped.length === 1 && fp.skipped[0].id === "bcx" && fp.skipped[0].fusam, "FUSAM loads BCX, so the client's BCX stays off", fp.skipped);
ok(/type = "module"/.test(fp.entries[0].code) && /type = "module"/.test(fp.entries[1].code), "FUSAM and MoonCEBC go in as modules");
ok(am.forPage(["bcx"], game, "0.1.0", { fusamPicks: ["BCX"] }).entries.length === 1, "...but only when FUSAM is on for that account");
const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), "bcc-test-"));
fs.writeFileSync(path.join(tmp2, "addons.json"), JSON.stringify([{ id: "fusam", name: "FUSAM", kind: "script", source: "catalog", url: "https://old.example/fusam.js", fresh: true }]));
const am2 = createAddons(tmp2, { fetchText: async () => { throw new Error("offline"); }, catalog });
const oldFusam = am2.forPage(["fusam"], game, "0.1.0").entries[0].code;
ok(/type = "module"/.test(oldFusam) && /sidiousious\.gitlab\.io/.test(oldFusam), "a FUSAM put in by 0.1.0 loads the new way, without putting it in again");
am.setFusamList({ addons: [{ id: "WCE", name: "Wholesome Club Extensions (WCE)", versions: [{ distribution: "stable", source: "https://wce.netlify.app/wce.js" }, { distribution: "dev", source: "javascript:alert(1)" }] }] });
ok(attribute({ src: "https://wce.netlify.app/wce.js?v=1", msg: "x" }, am.sources(), H.isGameHost) === "Wholesome Club Extensions (WCE)", "errors from an add-on FUSAM loaded carry its name");
ok(am.sources().filter((s) => /^javascript:/.test(s.url)).length === 0, "...and only https addresses are taken from FUSAM's list");
const ftext = R.build({ client: { version: "0.1.1" }, system: { electron: "45", chrome: "140", os: "Windows" }, status: { ver: "R135", screen: "Login" }, injected: [{ name: "FUSAM" }],
  fusam: { loaded: { WCE: "loaded", BCX: "error" } }, hide: true, names: [] });
ok(/Through FUSAM: WCE, BCX \(error\)/.test(ftext), "a bug report lists what FUSAM loaded");
fs.rmSync(tmp2, { recursive: true, force: true });

// ── (v0.4) new add-ons: links, GitHub pages, bookmarklets, files, pasted code, and a look first ──
const SRC = require("../src/main/addsource.js");
ok(SRC.rawUrl("https://github.com/o/r/blob/main/dist/x.user.js").url === "https://raw.githubusercontent.com/o/r/main/dist/x.user.js" && /GitHub/.test(SRC.rawUrl("https://github.com/o/r/blob/main/x.js").note), "a GitHub page for the file: its raw file");
ok(SRC.rawUrl("https://github.com/o/r/raw/main/x.user.js?x=1").url === "https://raw.githubusercontent.com/o/r/main/x.user.js", "...and GitHub's raw link too");
ok(SRC.rawUrl("https://gitlab.com/g/p/-/blob/master/a.js").url === "https://gitlab.com/g/p/-/raw/master/a.js" && SRC.rawUrl("https://gitgud.io/cia/cia-bc/-/blob/master/c.js").url === "https://gitgud.io/cia/cia-bc/-/raw/master/c.js", "GitLab and gitgud pages: their raw files");
ok(SRC.rawUrl("https://a.example/x.js").url === "https://a.example/x.js" && !SRC.rawUrl("https://a.example/x.js").note, "any other address as it is");
const bm1 = SRC.fromBookmarklet("javascript:(()=>{const s=document.createElement('script');s.src='https://seles84.github.io/bc-plus/bcplus.js?_='+Date.now();s.crossOrigin='anonymous';document.head.appendChild(s);})()");
ok(bm1.url === "https://seles84.github.io/bc-plus/bcplus.js" && /bookmarklet/.test(bm1.note) && !bm1.module, "a bookmarklet: the script it loads, without its time stamp", bm1);
ok(SRC.fromBookmarklet('javascript:(function(){fetch("https://jomshir98.github.io/bondage-club-extended/bcx.js").then(r=>r.text()).then(r=>eval(r))})()').url === "https://jomshir98.github.io/bondage-club-extended/bcx.js", "...the fetch-and-run kind too");
ok(SRC.fromBookmarklet("javascript:" + encodeURIComponent('(function(){var s=document.createElement("script");s.type="module";s.src="https://a.example/m.js";document.head.appendChild(s)})()')).url === "https://a.example/m.js", "...written the way a browser saves it (percent-encoded)");
ok(SRC.fromBookmarklet('javascript:(function(){var s=document.createElement("script");s.type="module";s.src="https://a.example/m.js";document.head.appendChild(s)})()').module, "...and a module one is loaded as a module");
ok(!!SRC.fromBookmarklet("javascript:alert(1)").error, "a bookmarklet with no script address: said so");
ok(/https:\/\//.test(SRC.readInput("http://a.example/x.js").error) && /Paste code/.test(SRC.readInput("// ==UserScript==\n// @name X\n// ==/UserScript==\nfoo();").error) && !!SRC.readInput("").error && !!SRC.readInput("hello").error, "the link box: only https, code goes to Paste code, nothing else");
ok(SRC.isHtml("<!DOCTYPE html><html>") && SRC.isHtml("  <html lang=en>") && !SRC.isHtml("// <html> in a comment\nfoo()"), "a web page is told from a script");
const lk = SRC.lookAt('fetch("https://api.zoithing.dev/x"); const n = "http://www.w3.org/2000/svg"; eval(a); document.createElement("script")', { require: ["https://cdn.example.net/a.js"] });
ok(lk.hosts.join() === "api.zoithing.dev" && lk.flags.map((f) => f.kind).join() === "runs,scripts,require" && lk.sizeKB === 1, "the look: the addresses its code names (not the stock ones), what it runs, what it puts in, what it pulls in", lk);

const US2 = "// ==UserScript==\n// @name Zoi's Thing\n// @version 1.2.3\n// @author Zoi\n// @description Does a thing\n// @match *://*.bondageprojects.elementfx.com/*\n// @connect api.zoithing.dev\n// @grant GM_xmlhttpRequest\n// ==/UserScript==\nfetch('https://api.zoithing.dev/z'); eval('1');\n";
const web = { "https://raw.githubusercontent.com/o/r/main/thing.user.js": US2, "https://a.example/plain.js": "console.log('plain');", "https://a.example/page": "<!doctype html><html><body>hi</body></html>",
  "https://a.example/elsewhere.user.js": "// ==UserScript==\n// @name Elsewhere\n// @match https://example.com/*\n// ==/UserScript==\n1;",
  "https://a.example/upd.user.js": "// ==UserScript==\n// @name Pasted Upd\n// @version 2.0.0\n// @updateURL https://a.example/upd.user.js\n// ==/UserScript==\n2;" };
const fetched = [];
const tmp3a = fs.mkdtempSync(path.join(os.tmpdir(), "bcc-test-"));
const am3 = createAddons(tmp3a, { fetchText: async (u) => { fetched.push(u); if (!(u in web)) throw new Error("404"); return web[u]; }, catalog });
const l1 = await am3.inspect({ text: "https://github.com/o/r/blob/main/thing.user.js" });
ok(fetched[0] === "https://raw.githubusercontent.com/o/r/main/thing.user.js" && /GitHub/.test(l1.note), "a look at a GitHub page: the raw file is fetched");
ok(l1.name === "Zoi's Thing" && l1.version === "1.2.3" && l1.author === "Zoi" && l1.description === "Does a thing" && l1.kind === "userscript" && l1.forGame && l1.updates, "...its name, version, author and what it says", l1);
ok(l1.connect.join() === "api.zoithing.dev" && l1.hosts.join() === "api.zoithing.dev" && l1.flags.some((f) => f.kind === "runs") && typeof l1.token === "string" && l1.token.length === 24, "...who it talks to, and that it runs code it builds");
ok(am3.all().length === 0, "a look puts nothing in");
const in1 = await am3.confirm(l1.token, { name: "My Thing" });
ok(in1.name === "My Thing" && in1.source === "url" && in1.url === "https://raw.githubusercontent.com/o/r/main/thing.user.js" && am3.code(in1.id) === US2 && am3.all().length === 1, "Add it: in, under the name given, with its code kept");
let threw = ""; try { await am3.confirm(l1.token); } catch (e) { threw = e.message; }
ok(/ran out/.test(threw) && am3.all().length === 1, "...a look can only be added once");
ok((await am3.inspect({ text: "https://raw.githubusercontent.com/o/r/main/thing.user.js" })).dup.id === in1.id, "looking at it again: it's already in");
const l2 = await am3.inspect({ text: "javascript:(()=>{const s=document.createElement('script');s.src='https://a.example/plain.js?v='+Date.now();document.head.appendChild(s)})()" });
ok(l2.kind === "script" && l2.url === "https://a.example/plain.js" && /bookmarklet/.test(l2.note) && !l2.header, "a bookmarklet: the plain script it loads", l2);
const in2 = await am3.confirm(l2.token);
ok(in2.kind === "script" && in2.fresh && /a\.example\/plain\.js\?_=/.test(am3.forPage([in2.id], game, "0.4.0").entries[0].code), "...in as a plain script, loaded fresh each time");
threw = ""; try { await am3.inspect({ text: "https://a.example/page" }); } catch (e) { threw = e.message; }
ok(/web page, not a script/.test(threw), "an address that gives a web page: said so, nothing in");
ok((await am3.inspect({ text: "https://a.example/elsewhere.user.js" })).forGame === false, "a userscript whose @match skips the game: the look says so");
const code = "window.__pasted = (window.__pasted || 0) + 1;";
const l3 = await am3.inspect({ code });
ok(l3.from === "paste" && l3.name === "Pasted script" && l3.kind === "userscript" && !l3.updates && !l3.dup, "pasted code: a look at it first");
const in3 = await am3.confirm(l3.token, { name: "  Sera's fix  " });
ok(in3.source === "paste" && in3.name === "Sera's fix" && am3.code(in3.id) === code, "...kept as it is, under its name");
const fp3 = am3.forPage([in3.id], game, "0.4.0");
ok(fp3.entries.length === 1 && fp3.entries[0].code.includes(code) && fp3.tokens[in3.id], "...and put in the game's page like any userscript");
ok((await am3.inspect({ code })).dup.id === in3.id, "...the same code again: already in");
ok((await am3.checkUpdates()).every((x) => x.id !== in3.id), "...and a pasted script with no address never looks for updates");
const in4 = await am3.confirm((await am3.inspect({ code: web["https://a.example/upd.user.js"].replace("2.0.0", "1.0.0") })).token);
const up4 = await am3.checkUpdates({ only: in4.id });
ok(up4[0] && up4[0].to === "2.0.0" && am3.get(in4.id).version === "2.0.0", "a pasted userscript with its own @updateURL updates from it", up4);
threw = ""; try { await am3.inspect({ code: "  " }); } catch (e) { threw = e.message; }
ok(/paste some code/.test(threw), "nothing pasted: said so");
const f5 = path.join(tmp3a, "dropped.user.js"); fs.writeFileSync(f5, farm);
const l5 = await am3.inspect({ file: f5 });
ok(l5.from === "file" && l5.path === f5 && l5.name === "BC Client smoke test", "a file (picked or dropped): a look first");
ok((await am3.confirm(l5.token)).source === "file", "...then in, read fresh each time");
fs.writeFileSync(path.join(tmp3a, "notes.txt"), "x");
threw = ""; try { await am3.inspect({ file: path.join(tmp3a, "notes.txt") }); } catch (e) { threw = e.message; }
ok(/only \.js/.test(threw), "a file that isn't .js: not taken");
ok((await am3.installUrl("https://github.com/o/r/blob/main/thing.user.js")).id === in1.id, "the old straight-in way takes GitHub pages too (and knows it's in)");
// the list: BC+ dropped (FUSAM, Dec 16), Littlish Club back (FUSAM put it back Dec 24)
ok(!am3.catalog().some((c) => c.id === "bcplus") && am3.catalog().some((c) => c.id === "lc"), "the list doesn't offer BC+ (dropped); Littlish Club is back");
const LSCG = "https://littlesera.github.io/LSCG/bundle.js";
web[LSCG] = "window.LSCG = {};";
const lb = await am3.inspect({ text: "javascript:(()=>{const s=document.createElement('script');s.src='" + LSCG + "?_='+Date.now();document.head.appendChild(s);})()" });
ok(lb.known && lb.known.id === "lscg" && lb.name === "LSCG (Little Sera's Club Games)", "an add-on's own bookmarklet: known from the list", lb.known);
const inb = await am3.confirm(lb.token);
ok(inb.id === "lscg" && inb.source === "catalog", "...and it goes in the list's way");
ok((await am3.inspect({ text: LSCG })).dup.id === "lscg", "...looked at again: already in");
threw = ""; try { await am3.installKnown("bcplus"); } catch (e) { threw = e.message; }
ok(/FUSAM dropped it/.test(threw), "...BC+ can't be put in");
// one locked to a checked copy (the list can still do it: integrity)
const tmpP = fs.mkdtempSync(path.join(os.tmpdir(), "bcc-test-"));
const amP = createAddons(tmpP, { fetchText: async () => { throw new Error("offline"); }, catalog: { addons: [{ id: "pinned", name: "Pinned", kind: "script", url: "https://p.example/p.js", integrity: "sha384-abc" }] } });
await amP.installKnown("pinned");
const pp = amP.forPage(["pinned"], game, "0.4.0").entries[0].code;
ok(/s\.integrity = "sha384-abc"/.test(pp) && /p\.example\/p\.js"/.test(pp), "one locked to a checked copy goes in with its fingerprint: only that copy loads");
store.flushAll(); fs.rmSync(tmpP, { recursive: true, force: true });
const tmp4 = fs.mkdtempSync(path.join(os.tmpdir(), "bcc-test-"));
fs.writeFileSync(path.join(tmp4, "addons.json"), JSON.stringify([{ id: "bcplus", name: "BC+ (Bondage Club Plus)", kind: "script", source: "catalog", url: "https://seles84.github.io/bc-plus/bcplus.js" }]));
const am4 = createAddons(tmp4, { fetchText: async () => { throw new Error("offline"); }, catalog });
const lcp = am4.forPage(["bcplus"], game, "0.4.0");
ok(lcp.entries.length === 0 && /FUSAM dropped it/.test(lcp.skipped[0].why) && am4.catalog().some((c) => c.id === "bcplus" && c.installed), "a BC+ put in before: not loaded, and still listed so it can be taken out");
fs.rmSync(tmp3a, { recursive: true, force: true }); fs.rmSync(tmp4, { recursive: true, force: true });

// ── the quick bar ────────────────────────────────────────────────
const Q = require("../src/main/quick.js");
ok(Q.hotkey("Ctrl+B") === "Ctrl+B" && Q.hotkey("Alt+Shift+1") === "Alt+Shift+1" && Q.hotkey("F8") === "F8", "hotkeys: Ctrl or Alt with a key, or an F key alone");
ok(Q.hotkey("B") === "" && Q.hotkey("Shift+B") === "" && Q.hotkey("Ctrl+R") === "" && Q.hotkey("Ctrl+Tab") === "" && Q.hotkey("Ctrl+3") === "" && Q.hotkey("F5") === "" && Q.hotkey("F12") === "" && Q.hotkey("Ctrl+Shift+I") === "",
  "...never a bare key (that would eat your typing), nor one the client keeps (tabs, reload, dev tools)");
{ const mac = process.platform === "darwin", modKey = mac ? { meta: true } : { control: true };   // (⌘ on a Mac)
  ok(Q.pressed({ type: "keyDown", code: "KeyB", shift: true, ...modKey }) === "Ctrl+Shift+B" && Q.pressed({ type: "keyDown", code: "Digit4", alt: true }) === "Alt+4" && Q.pressed({ type: "keyUp", code: "KeyB", ...modKey }) === "",
    "a key press reads the same way a hotkey is written");
  ok(!mac || Q.pressed({ type: "keyDown", code: "KeyB", control: true }) === "B", "...and on a Mac only ⌘ counts as the client's Ctrl (the Control key is the Mac's own)"); }
const qc = Q.clean({ auto: false, hide: ["ext:BCX", 7], names: { "ext:LSCG": "  LS  ", __proto__: { x: 1 } }, keys: { "ext:LSCG": "Ctrl+L", "c:aaaa1": "Ctrl+L", fusam: "Q" },
  custom: [{ id: "c:aaaa1", kind: "say", label: "Moo", text: "?moo" }, { kind: "say", text: "   " }, { kind: "url", url: "javascript:alert(1)" }, { kind: "url", url: "http://x.example" },
    { kind: "room", action: "Kneel" }, { kind: "room", action: "Nope" }, { kind: "screen", screen: "friends", only: ["abcdef123456", "nope!"] }, { kind: "wat" }] });
ok(!qc.auto && qc.hide.join() === "ext:BCX" && qc.names["ext:LSCG"] === "LS", "the bar's settings are cleaned: names trimmed, junk dropped");
ok(qc.keys["ext:LSCG"] === "Ctrl+L" && !qc.keys["c:aaaa1"] && !qc.keys.fusam, "...one hotkey per button, never two buttons on the same keys");
ok(qc.custom.map((c) => c.kind).join() === "say,room,screen" && qc.custom[0].id === "c:aaaa1" && qc.custom[2].only.join() === "abcdef123456", "...and only finished buttons of known kinds are kept (no empty text, no javascript: or http: pages, no made-up room buttons)", qc.custom.map((c) => c.kind));
const qb = Q.buttonsFor(Q.clean({ hide: ["ext:WCE"], order: ["c:zzzz9", "ext:LSCG"], names: { "ext:BCX": "B" }, keys: { "ext:BCX": "Alt+B" },
  custom: [{ id: "c:zzzz9", kind: "say", label: "Moo", text: "?moo" }, { id: "c:yyyy8", kind: "say", label: "Only bot", text: "hi", only: ["bbbbbb222222"] }] }),
  { acct: "aaaaaa111111", ext: [{ id: "BCX", label: "BCX" }, { id: "LSCG", label: "LSCG" }, { id: "WCE", label: "WCE" }], fusam: true });
ok(qb.map((b) => b.id).join() === "c:zzzz9,ext:LSCG,ext:BCX,fusam" && qb.find((b) => b.id === "ext:BCX").label === "B" && qb.find((b) => b.id === "ext:BCX").keys === "Alt+B",
  "the buttons over a game: in your order, hidden ones out, renamed ones renamed, one account's own buttons only over that account", qb.map((b) => b.id));
const qcfg = Q.clean({ custom: [{ id: "c:abcd1", kind: "fill", text: "hello", label: "x" }, { id: "c:abcd2", kind: "tab", acct: "bbbbbb222222" }, { id: "c:abcd3", kind: "say", text: "x", only: ["bbbbbb222222"] }] });
ok(JSON.stringify(Q.actionFor(qcfg, "c:abcd1")) === JSON.stringify({ page: { kind: "say", text: "hello", send: false } }) && Q.actionFor(qcfg, "c:abcd2").client.kind === "tab" &&
  Q.actionFor(qcfg, "ext:BCX").page.id === "BCX" && Q.actionFor(qcfg, "close").page.kind === "close" && Q.actionFor(qcfg, "c:nope") === null && Q.actionFor(qcfg, "c:abcd3", { acct: "aaaaaa111111" }) === null,
  "what each button asks for (and nothing for a button that isn't there, or isn't for this game)");
ok(Q.forKey(Q.clean({ keys: { fusam: "Alt+F" } }), "Alt+F") === "fusam" && Q.forKey(Q.clean({}), "Alt+F") === null, "a hotkey finds its button");
// ── the shared fit store ─────────────────────────────────────────
{
  const { createFitStore } = require("../src/main/fitstore.js");
  const fdir = fs.mkdtempSync(path.join(os.tmpdir(), "bcc-fits-"));
  const png = (n) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(n, 7)]);
  const F = createFitStore(fdir, { maxMB: 1 });
  ok(F.put("drawA|R135", { h: "abc1", k: "Cloth|x|y", tx: 2, ty: 3, ww: 10, wh: 20, w: 10, ht: 20 }, png(1000)) && F.put("drawA|R135", { h: "abc2", k: "Cloth|none", f: true }, null), "a fit and a 'nothing to fit' go in");
  const g = F.get("drawA|R135", "abc1");
  ok(g && g.k === "Cloth|x|y" && g.tx === 2 && g.png.length === 1008 && F.get("drawA|R135", "abc2").f === true, "...and come back as they went in");
  ok(!F.put("drawA|R135", { h: "bad1", k: "x" }, Buffer.from("<html>not a picture</html>")) && !F.put("drawA|R135", { h: "../x", k: "x" }, png(10)) && !F.put("", { h: "abc3", k: "x" }, png(10)),
    "only pictures go in, under plain names, for a real stamp");
  ok(F.list("drawA|R135").length === 2 && F.list("drawB|R135").length === 0, "each drawing version keeps its own");
  for (let i = 0; i < 12; i++) F.put("drawA|R135", { h: "big" + i, k: "big" + i, w: 1, ht: 1 }, png(150000));
  ok(F.list("drawA|R135").length < 14 && F.stats()[0].mb <= 1, "past its room, the ones used longest ago go", F.stats());
  F.flush();
  const F2 = createFitStore(fdir, { maxMB: 1 });
  ok(F2.list("drawA|R135").length === F.list("drawA|R135").length, "what's kept is still there after a restart");
  F2.put("drawB|R136", { h: "n1", k: "new", w: 1, ht: 1 }, png(10)); F2.flush();
  await new Promise((r) => setTimeout(r, 30));
  F2.put("drawC|R137", { h: "n2", k: "newer", w: 1, ht: 1 }, png(10)); F2.flush();
  const kept = fs.readdirSync(fdir).filter((x) => fs.statSync(path.join(fdir, x)).isDirectory());
  ok(kept.length === 2, "only the newest two drawing versions stay on disk", kept);
  fs.rmSync(fdir, { recursive: true, force: true });
}

const tmp3 = fs.mkdtempSync(path.join(os.tmpdir(), "bcc-test-"));
const ac3 = createAccounts(tmp3, { isEncryptionAvailable: () => false });
await ac3.ready;
const p3 = ac3.add({ label: "P" });
ok(ac3.get(p3.id).popped === false && ac3.update(p3.id, { popped: true }).popped === true && ac3.update(p3.id, { popped: "yes" }).popped === true, "an account remembers being popped out into its own window");
store.flushAll();
fs.rmSync(tmp3, { recursive: true, force: true });
store.flushAll();
fs.rmSync(tmp, { recursive: true, force: true });

// ── (v0.8) the list in her order, and add-ons that don't get on ──
{
  const CL = require("../src/main/clashes.js");
  const groups = [...new Set(catalog.addons.map((c) => c.group))];
  ok(groups.join("|") === "B&B Farm|Works with the farm|FUSAM's list|Liko's list|Dropped", "the list: the farm's own, what it works with, FUSAM's list, Liko's list (and the dropped, hidden)", groups);
  ok(new Set(catalog.addons.map((c) => c.id)).size === catalog.addons.length, "...every add-on on it once");
  ok(catalog.addons.filter((c) => c.group === "FUSAM's list")[0].id === "fusam" && catalog.addons.filter((c) => c.group === "Liko's list")[0].id === "liko-pcm", "...each list starts with its own manager");
  ok(catalog.addons.find((c) => c.id === "bcplus").gone && !catalog.addons.find((c) => c.id === "lc").gone, "BC+ (dropped by FUSAM) isn't offered; Littlish Club (back on FUSAM's list) is");
  const ids = new Set(catalog.addons.map((c) => c.id));
  ok(catalog.clashes.every((r) => r.ids.every((x) => ids.has(x)) && (!r.anchor || ids.has(r.anchor))) && catalog.addons.every((c) => (c.needs || []).flat().every((x) => ids.has(x))), "every clash and need names add-ons on the list");
  const url = (id) => catalog.addons.find((c) => c.id === id).url;
  const t = (on, fusam) => CL.check(on.map((x) => typeof x === "string" ? { id: x, name: x, url: catalog.addons.some((c) => c.id === x) ? url(x) : "" } : x), fusam || [], catalog);
  ok(t(["farmhand-companion", "lscg", "bcx"]).length === 0, "the farm's usual set: nothing to say");
  const c1 = t(["responsive", "liko-responsive"]);
  ok(c1.length === 1 && c1[0].level === "clash" && /answer twice/.test(c1[0].text), "two auto-answerers: a clash", c1);
  ok(t(["brbd"]).some((c) => c.level === "needs" && /BCX/.test(c.text)) && !t(["brbd"], ["BCX"]).some((c) => c.level === "needs"), "an add-on that needs BCX says so, unless BCX is on (FUSAM's counts)");
  ok(!t(["liko-wps", "liko-lce"]).some((c) => c.level === "needs") && t(["liko-wps"]).some((c) => c.level === "needs" && / or /.test(c.text)), "...a need any one of two can fill");
  const twice = t([{ id: "bnb-farm-add-on-glory-stalls", name: "BnB Farm add-on: Glory stalls", url: url("farmhand-glory-stalls") + "?x=1" }, "farmhand-glory-stalls", "farmhand-bot"]);
  ok(twice.length === 1 && twice[0].level === "twice", "the same add-on put in by its link and from the list: it runs twice, said so", twice);
  ok(t([{ id: "bnb-farm-add-on-glory-stalls", name: "g", url: url("farmhand-glory-stalls") }]).some((c) => c.level === "needs" && /Farmhand Bot/.test(c.text)), "...and one put in by link is known by the list (the farm's add-ons need the bot)");
  ok(t(["liko-pcm", "liko-tts"]).some((c) => c.level === "watch" && /PCM/.test(c.text)) && !t(["liko-pcm"]).length, "Liko's manager with one of his plugins in the client too: worth a look");
  ok(t(["synapse", "farmhand-companion"]).some((c) => c.level === "watch"), "SYNAPSE at the farm: worth a look");
  // her farm add-ons went in by link before the list had them: the list counts them as in, and Add doesn't make a second
  const tmpL = fs.mkdtempSync(path.join(os.tmpdir(), "bcc-test-"));
  fs.writeFileSync(path.join(tmpL, "addons.json"), JSON.stringify([{ id: "bnb-farm-add-on-glory-stalls", name: "BnB Farm add-on: Glory stalls", kind: "userscript", source: "url", url: url("farmhand-glory-stalls") }]));
  const amL = createAddons(tmpL, { fetchText: async () => { throw new Error("offline"); }, catalog });
  ok(amL.catalog().find((c) => c.id === "farmhand-glory-stalls").installed, "an add-on put in by its link shows as in on the list");
  const again = await amL.installKnown("farmhand-glory-stalls");
  ok(again.id === "bnb-farm-add-on-glory-stalls" && amL.all().length === 1, "...and Add gives that one back, not a second copy");
  store.flushAll(); fs.rmSync(tmpL, { recursive: true, force: true });
}

// ── (v0.9) the chat panel: channels, colours, mentions, and each account's chat kept (and logged) ──
{
  const CC = require("../src/launcher/chatcore.js");
  const { createChat, clean } = require("../src/main/chat.js");
  const P = { farm: [260239] };
  const L = (o) => ({ k: "chat", from: 600, name: "Pip", to: 0, toName: "", text: "hi", mine: false, b: [], ...o });
  const where = (m) => CC.CHANNELS.map((c) => c.id).filter((id) => CC.inChannel(m, id, P));
  ok(where(L({})).join() === "all,room", "a line said out loud: All and Room", where(L({})));
  ok(where(L({ text: "(brb, tea)" })).join() === "all,ooc", "...in brackets it's OOC, not Room");
  ok(where(L({ k: "emote", text: "*Pip waves*" })).join() === "all,emote" && where(L({ k: "activity" })).join() === "all,emote", "emotes and activities: Emotes");
  ok(where(L({ k: "whisper", to: 700 })).join() === "all,whisper" && where(L({ k: "beep", from: 260239 })).join() === "all,beep", "whispers and beeps each their own (a beep from the farm girl isn't a farm note)");
  ok(where(L({ from: 260239, name: "Farm girl" })).includes("farm") && where(L({ k: "local", from: 0, text: "\u{1F33E} Milked: 2 L" })).join() === "all,farm", "the farm girl and the farm add-ons' notes: Farm");
  ok(where(L({ k: "local", from: 0, text: "WCE: settings saved" })).join() === "all,system" && where(L({ k: "enter", text: "Moo entered" })).join() === "all,system", "other add-on notes and comings and goings: System");
  ok(CC.inChannel(L({ k: "whisper", mine: true, from: 1, to: 700 }), "p:700", P) && CC.inChannel(L({ k: "beep", from: 700 }), "p:700", P) && !CC.inChannel(L({ from: 700 }), "p:700", P), "a person's tab: your whispers and beeps with them, both ways");
  const mine = { id: "c:x", people: [700], words: ["ribbon", "milk"] };
  ok(CC.inChannel(L({ from: 700 }), mine, P) && CC.inChannel(L({ text: "she won a Ribbon!" }), mine, P) && !CC.inChannel(L({ text: "ribbons" }), mine, P), "your own channel: from those people, or saying those words (whole words)");
  ok(CC.mentions(L({ text: "hey Laynie, look" }), { name: "Laynie" }, []) && !CC.mentions(L({ text: "hey Laynie", mine: true }), { name: "Laynie" }, []) && CC.mentions(L({ text: "good pet" }), { name: "X" }, ["pet"]) && !CC.mentions(L({ text: "petals" }), { name: "X" }, ["pet"]),
    "a line that says your name or your words lights up (not your own, not inside other words)");
  const dark = CC.readable("#101010"), fine = CC.readable("#ffd0e0");
  ok(CC.contrast(dark, "#211b25") >= 4.5 && fine === "#ffd0e0" && CC.readable("not a colour") === "#ece6ef", "a dark name colour is lightened to read on the panel; a readable one is left alone", { dark, fine });
  ok(CC.badges(L({ b: ["owner", "nonsense"] }), P.farm).map((b) => b.id).join() === "owner" && CC.badges(L({ from: 260239 }), P.farm).some((b) => b.id === "farm"), "badges: the game's own (owner, lover, key…) and the farm girl");
  ok(clean({ k: "chat", text: "x", from: -5, color: "red;background:url(x)", b: ["owner", "admin"], extra: "no" }, Date.now()).from === 0 && clean({ k: "chat", text: "x", color: "red;x" }, 1).color === "" && clean({ k: "script", text: "x" }, 1) === null,
    "a line from a game page is made safe: only its own fields, numbers as numbers, colours as colours, known kinds");
  // (v0.9.1) the look: a 12-hour clock, colours kept readable on a light background too, the ready-made themes
  const noon = new Date(2026, 11, 27, 21, 5).getTime();
  ok(CC.hhmm(noon) === "21:05" && CC.hhmm(noon, true) === "9:05pm" && CC.hhmm(new Date(2026, 11, 27, 0, 7).getTime(), true) === "12:07am", "the clock, in 24 hours or 12");
  const onPaper = CC.readable("#ffe0f0", "#f6f1ea");
  ok(CC.contrast(onPaper, "#f6f1ea") >= 4.5 && CC.isLight("#f6f1ea") && !CC.isLight("#211b25"), "a pale name colour is darkened to read on a light background", onPaper);
  const hexOk = (v) => /^#[0-9a-f]{6}$/i.test(v), keys = CC.COLOR_KEYS.map(([k]) => k);
  ok(Object.values(CC.THEMES).every((t) => Object.entries(t).every(([k, v]) => keys.includes(k) && hexOk(v))) && Object.keys(CC.THEMES).length >= 5, "every ready-made theme is made of colours the chat can take", Object.keys(CC.THEMES));
  ok(Object.entries(CC.THEMES).every(([, t]) => !t.bg || ["text", "action", "whisper", "beep", "farm"].every((k) => !t[k] || CC.contrast(t[k], t.bg) >= 4.5)), "...and each reads well on its own background");
  const tmpC = fs.mkdtempSync(path.join(os.tmpdir(), "bcc-chat-"));
  let t = Date.parse("2026-12-27T12:00:00");
  const ch = createChat(tmpC, { now: () => t });
  const got = ch.add("acct1", { msgs: [L({ t, text: "first" }), L({ t, k: "beep", from: 700, name: "Moo", text: "" }), { k: "nope" }], people: [{ member: 600, name: "Pip", color: "#abc" }], me: { member: 1, name: "Me" }, room: "Barn" }, { log: true });
  ok(got.length === 2 && got[0].id === "acct1:1" && ch.get("acct1").room === "Barn" && ch.get("acct1").people[0].name === "Pip", "lines come in with ids, and who's in the room", got.map((m) => m.id));
  ok(ch.add("acct1", { msgs: [L({ t, text: "first", old: true })] }, { log: true }).length === 0 && ch.add("acct1", { msgs: [L({ t, text: "first" })] }, { log: true }).length === 1, "a line the game already had (when the helper came back) isn't kept twice; a new one the same is");
  for (let i = 0; i < 1600; i++) ch.add("acct1", { msgs: [L({ t, text: "line " + i })] });
  ok(ch.get("acct1").msgs.length === 1500 && ch.get("acct1").msgs[0].text === "line 100", "the last 1,500 lines are kept in memory");
  ch.flush();
  const logFile = path.join(tmpC, "chat", "acct1", "2026-12-27.jsonl");
  ok(fs.existsSync(logFile) && fs.readFileSync(logFile, "utf8").trim().split("\n").length === 3, "...and only lines from a logging account go in the day's log file");
  ok(ch.search("acct1", "first").length >= 1 && ch.search("acct1", "line 1599").length === 1 && ch.search("acct1", "x").length === 0, "search finds lines (two letters or more)");
  const ch2 = createChat(tmpC, { now: () => t });
  ok(ch2.search("acct1", "first").length === 1 && ch2.search("acct1", "Moo").length === 1 && ch2.get("acct1").msgs.length === 0, "...in the log too, after a restart (the same line at the same moment, once)");
  // (0.12.4) another tab's chat and back: who you were writing to comes back with it
  const ui = fs.readFileSync(new URL("../src/launcher/chatui.js", import.meta.url), "utf8");
  ok(/function switchAcct\(a\) \{\s*if \(st\.acct\) st\.toBy\.set\(st\.acct, st\.to\);\s*st\.acct = a;\s*st\.to = st\.toBy\.get\(a\) \|\| null;/.test(ui) && !/st\.acct = [^;]+; st\.to = null/.test(ui) && (ui.match(/switchAcct\(/g) || []).length === 3,
    "switching to another account's chat keeps who you were writing to, for when you come back");
  // (0.12.5) an add-on's notice dressed as a beep from your own number (an auto-reconnect's "Reconnected!" from "VOID"
  // in "VOID") opened a person tab whose box beeped yourself: the helper leaves it out; real beeps, yours too, still come
  {
    const agentSrc = fs.readFileSync(new URL("../src/game/agent.js", import.meta.url), "utf8");
    const body = (agentSrc.match(/function beepWatch\(\) \{[\s\S]*?\r?\n  \}\r?\n/) || [""])[0];
    const pushed = [], W = { Player: { MemberNumber: 1, Nickname: "Me" }, FriendListBeepParseMessage: (raw) => ({ text: raw }), FriendListBeepLog: [] };
    const watch = body && new Function("W", "chat", "safe", "chatPush", "nick", "badgesFor", body + "; return beepWatch;")(
      W, { beeps: new WeakSet(), beepsAt: null }, (f) => f(), (m) => pushed.push(m), (c) => c.Nickname, () => []);
    W.FriendListBeepLog.push({ MemberNumber: 1, MemberName: "VOID", ChatRoomName: "VOID", Message: "Reconnected!", Sent: false, Time: new Date() },
      { MemberNumber: 700, MemberName: "Moo", ChatRoomName: "Barn", Message: "hi there", Sent: false, Time: new Date() },
      { MemberNumber: 700, MemberName: "Moo", Message: "hi back", Sent: true, Time: new Date() });
    if (watch) watch();
    ok(!!watch && pushed.length === 2 && !pushed.some((m) => m.name === "VOID" || (m.from === 1 && !m.mine)) && pushed.some((m) => m.from === 700 && m.text === "hi there") && pushed.some((m) => m.mine && m.to === 700),
      "a \"beep\" from your own number that you didn't send (an add-on's notice) opens no tab; real beeps both ways still come", pushed.map((m) => m.name + ">" + m.toName));
  }
  // (0.13.1) the browser's harmless "ResizeObserver loop" notice never reaches an add-on's crash screen or the logbook
  {
    const agentSrc = fs.readFileSync(new URL("../src/game/agent.js", import.meta.url), "utf8");
    const fn = (agentSrc.match(/function harmlessError\(msg\) \{[^\n]*\}/) || [""])[0];
    const harmless = fn && new Function(fn + "; return harmlessError;")();
    ok(!!harmless && harmless("ResizeObserver loop completed with undelivered notifications.") && harmless("ResizeObserver loop limit exceeded")
       && !harmless("Cannot read properties of undefined (reading 'states')") && !harmless("") && !harmless("x ResizeObserver loop limit exceeded"),
      "the browser's ResizeObserver notice is let go quietly; real errors still count");
    ok(/if \(harmlessError\(e\.message\)\) \{ safe\(\(\) => \{ e\.stopImmediatePropagation\(\);/.test(agentSrc) && /\}, true\);/.test(agentSrc),
      "...stopped in the first listener (capture), before any add-on's own crash handler hears it");
  }
  // (0.12.4) the game's own "(Beep from ...)" line beside a beep: shown and found once
  const echo = (o) => L({ k: "local", from: 700, name: "", to: 1, text: "(Beep from Moo (700) in room \"Barn\": love that idea)", ...o });
  const real = (o) => L({ k: "beep", from: 700, name: "Moo", to: 1, text: "love that idea", ...o });
  const two = ch2.add("acct1", { msgs: [echo({ t }), real({ t: t - 7 })] }, { log: true });
  ok(two.length === 1 && two[0].k === "beep", "a beep comes in once, without the game's own line repeating it", two.map((m) => m.k));
  ok(ch2.add("acct1", { msgs: [echo({ t: t + 1000 })] }).length === 0, "...also when the game's line comes a moment later");
  ok(ch2.add("acct1", { msgs: [echo({ t: t + 60000 })] }).length === 1 && ch2.add("acct1", { msgs: [echo({ t, text: "(Beep from Moo (700): something else)" })] }).length === 1, "a line like it with no beep beside it (or other words) still shows");
  ch2.flush();
  fs.appendFileSync(path.join(tmpC, "chat", "acct1", "2026-12-27.jsonl"), [echo({ t: t + 5 }), real({ t: t + 9 })].map((m) => JSON.stringify(m)).join("\n") + "\n");
  const found = createChat(tmpC, { now: () => t }).search("acct1", "love that idea");
  ok(found.filter((m) => m.k === "beep").length >= 1 && found.filter((m) => m.k === "local" && Math.abs(m.t - t) < 5000).length === 0, "search finds a beep once, not again as the game's own line, whichever came first in the log", found.map((m) => m.k + "@" + (m.t - t)));
  ch2.add("acct2", { msgs: [L({ t, text: "kept" })] }, { log: true }); ch2.flush();
  t += 40 * 864e5;
  ok(createChat(tmpC, { now: () => t }).prune(30) === 2 && !fs.existsSync(path.join(tmpC, "chat", "acct1")), "logs older than the days kept are cleared away");
  fs.rmSync(tmpC, { recursive: true, force: true });
}

// ── (v0.10) a player-hosted chat server: the part that decides things ──
{
  const { createHub, blank } = require("../src/main/hub.js");
  let t = 1_800_000_000_000, saves = 0;
  const H = 100, A = 200, B = 300, C = 400;
  const hub = createHub(blank({ id: "s1", name: "The Barn", host: H, hostName: "Laynie", now: t }), { now: () => t, save: () => saves++, banned: (mn) => mn === C });
  const kinds = (out, mn) => out.filter(([m]) => m === mn).map(([, x]) => x.t);
  let o = hub.come(H, "Laynie", {});
  ok(kinds(o, H).includes("welcome") && o.find(([, x]) => x.t === "welcome")[1].view.me.role === "host", "the host is in, as the host");
  o = hub.come(A, "Pip", { note: "hi!", key: "pip-lock" });
  ok(kinds(o, A)[0] === "wait" && kinds(o, H).includes("ask") && !hub.isMember(A), "somebody new waits, and the host is asked");
  o = hub.msg(A, { t: "say", ch: "general", text: "let me in" });
  ok(kinds(o, A)[0] === "err" && !hub.data().lines.length, "...and can't say anything while waiting");
  o = hub.msg(H, { t: "let", member: A, yes: true });
  ok(kinds(o, A).includes("welcome") && hub.isMember(A), "the host lets them in: they get the welcome");
  ok(hub.data().keys[A] === "pip-lock", "...and the lock for private messages they sent while waiting is theirs now");
  o = hub.come(C, "Spam", {});
  ok(kinds(o, C)[0] === "no" && !hub.data().asks[C], "someone on the host's game blacklist is turned away");
  o = hub.msg(A, { t: "say", ch: "general", text: "moo" });
  const line = o.find(([m, x]) => m === H && x.t === "line");
  ok(line && line[1].line.text === "moo" && line[1].line.name === "Pip" && kinds(o, A).includes("line"), "a line goes to everyone here, sender too");
  for (let i = 0; i < 12; i++) o = hub.msg(A, { t: "say", ch: "general", text: "x" + i });
  ok(kinds(o, A)[0] === "err", "more than ten lines in ten seconds: slow down");
  t += 20000;
  o = hub.msg(A, { t: "chan", op: "add", name: "Rules" });
  ok(!hub.data().channels.some((c) => c.id === "rules"), "a member can't make channels");
  o = hub.msg(H, { t: "chan", op: "add", name: "Rules!", post: "mods" });
  ok(hub.data().channels.some((c) => c.id === "rules" && c.post === "mods"), "the host makes #rules, moderators only");
  o = hub.msg(A, { t: "say", ch: "rules", text: "hi" });
  ok(kinds(o, A)[0] === "err", "...and a member can't post there");
  hub.msg(H, { t: "role", member: A, role: "mod" });
  o = hub.msg(A, { t: "say", ch: "rules", text: "be kind" });
  ok(kinds(o, H).includes("line"), "made a moderator, they can");
  o = hub.msg(H, { t: "dm", to: A, box: "straight-on", id: "d0" });
  const dmNow = o.find(([to, x]) => to === A && x.box === "straight-on");
  ok(dmNow && dmNow[1].t === "dm" && dmNow[1].from === H && dmNow[1].at > 0, "a private message to someone here is passed straight on, as a private message (with when it was sent)", dmNow && dmNow[1]);
  hub.gone(A);
  o = hub.msg(H, { t: "dm", to: A, box: "locked-words", id: "d1" });
  ok(hub.data().dmq[A] && hub.data().dmq[A][0].box === "locked-words" && o.find(([, x]) => x.t === "dmok" && x.held), "a private message to someone away is held for them");
  const since = hub.data().seq - 2;
  o = hub.come(A, "Pip", { since });
  const w = o.find(([, x]) => x.t === "welcome")[1];
  ok(w.lines.length === 2 && kinds(o, A).includes("dms") && !hub.data().dmq[A], "back again: only what they missed, and the held private message");
  hub.come(B, "Moo", {}); hub.msg(A, { t: "let", member: B, yes: true });
  o = hub.msg(B, { t: "kick", member: A });
  ok(kinds(o, B)[0] === "err" && hub.isMember(A), "a member can't kick a moderator");
  o = hub.msg(A, { t: "ban", member: B, why: "rude" });
  ok(kinds(o, B)[0] === "no" && hub.isBanned(B) && !hub.isMember(B), "a moderator bans someone: out, and kept out");
  o = hub.come(B, "Moo", {});
  ok(kinds(o, B)[0] === "no", "...even when they come back");
  o = hub.msg(A, { t: "kick", member: H });
  ok(kinds(o, A)[0] === "err" && hub.isMember(H), "nobody kicks the host");
  const seq1 = hub.data().lines.find((l) => l.text === "moo").seq;
  o = hub.msg(B, { t: "del", seq: seq1 });
  hub.msg(H, { t: "del", seq: seq1 });
  ok(hub.data().lines.find((l) => l.seq === seq1).del === H, "the host takes a line down");
  t += 31 * 864e5; hub.msg(H, { t: "say", ch: "general", text: "a month on" });
  ok(hub.data().lines.length === 1, "lines older than the days kept are let go");
  ok(saves > 5, "it saves as it goes");
  o = hub.msg(A, { t: "leave" });
  ok(!hub.isMember(A) && kinds(o, A)[0] === "no", "a member leaves");
}

// ── (v0.13) files shared from members' own computers: what the hub decides ──
{
  const { createHub, blank } = require("../src/main/hub.js");
  let t = 1_800_000_000_000; const ev = [];
  const H = 100, A = 200, B = 300, MB = 1048576;
  const hub = createHub(blank({ id: "s3", name: "Files", host: H, hostName: "Laynie", now: t }), { now: () => t, fileEv: (e) => ev.push(e) });
  hub.come(H, "Laynie", {}); hub.come(A, "Pip", {}); hub.msg(H, { t: "let", member: A, yes: true }); hub.come(B, "Bess", {}); hub.msg(H, { t: "let", member: B, yes: true });
  const pic = { t: "file", ch: "general", id: "abcd1234ef", name: "../moo.png", size: 2 * MB, mime: "image/png", thumb: "data:image/jpeg;base64,AAAA", keep: true, w: 800, h: 600 };
  const err = (o, mn) => ((o.find(([m, x]) => m === mn && x.t === "err") || [])[1] || {}).why || "";
  const lineTo = (o, mn) => ((o.find(([m, x]) => m === mn && x.t === "line") || [])[1] || {}).line;
  let o = hub.msg(A, pic);
  ok(/doesn't take files/.test(err(o, A)) && !hub.data().lines.length, "files: off until the host turns them on");
  hub.msg(A, { t: "files", mode: "keep" });
  ok(hub.data().files.mode === "off", "...and only the host can");
  o = hub.msg(H, { t: "files", mode: "live" });
  ok(hub.view(A).files.mode === "live" && o.some(([m, x]) => m === A && x.t === "view"), "the host turns on live sharing, and everyone's told");
  o = hub.msg(A, pic);
  let fl = lineTo(o, B);
  ok(fl && fl.file && fl.file.id === "abcd1234ef" && fl.file.kind === "image" && fl.file.name === "_moo.png" && fl.file.w === 800 && fl.file.thumb === pic.thumb, "a picture shared: the line says what it is, its name made safe, its little picture along (" + (fl && fl.file && fl.file.name) + ")");
  ok(fl.file.keep === false && ev.some((e) => e.t === "new" && e.line.file.id === "abcd1234ef"), "...live only (the server isn't keeping copies), and servers.js hears of it");
  ok(/shared already/.test(err(hub.msg(A, pic), A)), "the same file id twice: no");
  t += 11000;
  ok(/only pictures, films and sound/.test(err(hub.msg(A, { ...pic, id: "zzzz5678aa", mime: "application/x-msdownload" }), A)), "a program isn't a picture: no");
  ok(/up to 250 MB/.test(err(hub.msg(A, { ...pic, id: "zzzz5678ab", size: 300 * MB }), A)), "past the host's size: no");
  o = hub.msg(A, { ...pic, id: "zzzz5678ac", thumb: "javascript:alert(1)" });
  ok(lineTo(o, A) && lineTo(o, A).file.thumb === "", "a little picture that isn't one is dropped");
  ok(hub.fileFor(B, "abcd1234ef") && hub.fileFor(B, "abcd1234ef").from === A && hub.fileFor(B, "abcd1234ef").online, "a member may have it: it's Pip's, and Pip's online");
  ok(hub.fileFor(999, "abcd1234ef") === null && hub.fileFor(B, "nope") === null, "...somebody not on the server may not, nor a file that isn't here");
  // keepin' copies
  t += 11000;
  hub.msg(H, { t: "files", mode: "keep", keepMB: 5 });
  o = hub.msg(A, { ...pic, id: "keep0001aa" });
  const kl = lineTo(o, A);
  ok(kl.file.keep === true && !kl.file.stored, "the server keeps copies now: a small picture the sharer agreed to is kept");
  o = hub.msg(A, { ...pic, id: "keep0002aa", size: 10 * MB });
  ok(lineTo(o, A).file.keep === false, "...one past the host's keep size isn't (it's still shared live)");
  o = hub.msg(B, { ...pic, id: "keep0003aa", keep: false });
  ok(lineTo(o, B).file.keep === false, "...nor one its sharer wanted live only");
  o = hub.stored("keep0001aa", true);
  ok(lineTo(o, B) && lineTo(o, B).file.stored === 1, "the host's client has the whole of it: everyone's told it opens without Pip");
  t += 8 * 864e5;
  ev.length = 0; o = hub.sweep();
  ok(!hub.fileFor(B, "keep0001aa").file.keep && ev.some((e) => e.t === "unkeep" && e.id === "keep0001aa"), "after the host's seven days the copy goes (the line stays, live again)");
  // deletin'
  const seq = hub.fileFor(A, "abcd1234ef").seq; ev.length = 0;
  hub.msg(B, { t: "del", seq });
  ok(hub.fileFor(A, "abcd1234ef"), "somebody else can't take Pip's file away");
  hub.msg(A, { t: "del", seq });
  ok(!hub.fileFor(B, "abcd1234ef") && ev.some((e) => e.t === "gone" && e.id === "abcd1234ef") && !hub.data().lines.find((l) => l.seq === seq).file, "Pip can: it's gone for everyone");
  // watched together
  o = hub.msg(A, { ...pic, id: "film0001aa", name: "barn.mp4", mime: "video/mp4", size: 50 * MB, dur: 93.25 });
  ok(lineTo(o, A).file.kind === "video" && lineTo(o, A).file.dur === 93.3, "a film shared, with how long it runs");
  o = hub.msg(B, { t: "watch", ch: "general", op: "start", url: "bccfile:film0001aa" });
  ok(hub.watches().general && hub.watches().general.kind === "file" && hub.watches().general.url === "bccfile:film0001aa", "a shared film can be watched together");
  hub.msg(B, { t: "watch", ch: "general", op: "stop" });
  o = hub.msg(B, { t: "watch", ch: "general", op: "start", url: "bccfile:keep0003aa" });
  ok(/isn't a film/.test(err(o, B)) && !hub.watches().general, "...a picture can't be");
  hub.msg(H, { t: "files", mode: "off" });
  ok(/doesn't take files/.test(err(hub.msg(A, { ...pic, id: "late0001aa" }), A)) && hub.fileFor(B, "film0001aa"), "turned off again: nothing new, and what's shared stays (live)");
  const fresh = createHub({ ...blank({ id: "old", name: "Old", host: H, hostName: "L", now: t }), files: undefined }, { now: () => t });
  ok(fresh.data().files.mode === "off" && fresh.view(H).files.liveMB === 250, "a server from before files came in: off");
}

// ── (v0.11) pictures and films from links, and watching together ──
{
  const M = require("../src/launcher/media.js");
  ok(M.mediaOf("https://i.imgur.com/abc123.png").kind === "pic" && M.mediaOf("https://i.imgur.com/abc123.png").auto, "a picture from a site people share on shows at once");
  ok(M.mediaOf("https://example.com/cat.jpg").kind === "pic" && !M.mediaOf("https://example.com/cat.jpg").auto, "...one from anywhere else waits for a click");
  ok(M.mediaOf("https://i.imgur.com/abc123.gifv").url === "https://i.imgur.com/abc123.mp4" && M.mediaOf("https://i.imgur.com/abc123.gifv").kind === "film", "Imgur's .gifv made into its film");
  ok(M.mediaOf("https://giphy.com/gifs/happy-cat-xT9IgG50Fb7Mi0prBC").url === "https://media.giphy.com/media/xT9IgG50Fb7Mi0prBC/giphy.gif", "a Giphy page made into its GIF");
  ok(M.mediaOf("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3").url === "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" && M.mediaOf("https://youtu.be/dQw4w9WgXcQ").kind === "embed", "a YouTube link: its own player (no cookies kind)");
  ok(M.mediaOf("https://www.redgifs.com/watch/tiredicyjunebug").kind === "lookup" && M.mediaOf("https://pixeldrain.com/u/abcd1234").kind === "lookup", "RedGIFs and Pixeldrain pages need looking up");
  // (v0.12) more of them
  ok(M.mediaOf("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s").start === 90 && M.mediaOf("https://youtu.be/dQw4w9WgXcQ?t=42").start === 42, "YouTube's start time comes along");
  ok(["https://www.dailymotion.com/video/x8abcde", "https://www.bilibili.com/video/BV1xx411c7mD", "https://framatube.org/w/9c9de5e8-0a1e-484a-b099-e80766180a6d", "https://www.redtube.com/12345678", "https://www.youporn.com/watch/1234567/slug/", "https://www.xnxx.com/video-1abc2de/slug", "https://www.eporner.com/video-AbCdE12345/slug/"]
    .every((u) => M.mediaOf(u).kind === "embed" && M.embedSite(M.mediaOf(u).url)), "more tube sites: Dailymotion, Bilibili, PeerTube, RedTube, YouPorn, XNXX, Eporner");
  ok(M.mediaOf("https://en.wikipedia.org/w/index.php").kind === "" && M.mediaOf("https://example.com/film.torrent").kind === "", "a wiki page isn't PeerTube, and a torrent isn't a film");
  ok(M.mediaOf("https://v.redd.it/abc123xyz").url === "https://v.redd.it/abc123xyz/HLSPlaylist.m3u8" && M.mediaOf("https://v.redd.it/abc123xyz").stream, "a Reddit video: its stream (with its sound)");
  ok(M.mediaOf("https://www.dropbox.com/scl/fi/abc/film.mp4?rlkey=xyz&dl=0").url === "https://www.dropbox.com/scl/fi/abc/film.mp4?rlkey=xyz&raw=1" && M.mediaOf("https://www.dropbox.com/s/abc/film.mkv").url.endsWith("film.mkv?raw=1"), "a Dropbox share link: the file itself");
  ok(M.mediaOf("https://cdn.discordapp.com/attachments/1/2/a.mov?ex=1").kind === "film" && M.mediaOf("https://x.example/live/index.m3u8").stream && M.syncKind("https://x.example/live/index.m3u8") === "video", ".mov, .mkv and live streams (.m3u8) are films too");
  ok(["https://streamable.com/abc123", "https://rumble.com/v4abcd-a-title.html", "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view", "https://pixeldrain.com/l/abcd1234", "https://iframe.mediadelivery.net/play/1/0a1b2c3d-1111-2222-3333-444455556666", "https://archive.org/details/x/y.mp4"]
    .every((u) => M.mediaOf(u).kind === "lookup"), "Streamable, Rumble, Google Drive, Pixeldrain lists, Bunny and archive.org pages are looked up");
  ok(M.mediaOf("https://example.com/page.html").kind === "" && M.mediaOf("javascript:alert(1)").kind === "" && M.mediaOf("https://x.com/a\"onerror=\".png").kind === "", "pages, scripts and odd links aren't shown");
  ok(M.syncKind("https://files.catbox.moe/x.webm") === "video" && M.syncKind("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ") === "yt" && M.syncKind("https://player.vimeo.com/video/1084537") === "vimeo" && M.syncKind("https://www.pornhub.com/embed/abc123") === "embed", "a film's own file, YouTube and Vimeo are kept in step; other tube players are only shared");
  ok(JSON.stringify(M.linksIn("look https://i.imgur.com/a.png, and (https://x.y/b.mp4).")) === JSON.stringify(["https://i.imgur.com/a.png", "https://x.y/b.mp4"]), "links found in a line, without the punctuation after them");

  const { createHub, blank } = require("../src/main/hub.js");
  let t = 5e12;
  const H = 300, A = 301, B = 302;
  const hub = createHub(blank({ id: "s2", name: "Cinema", host: H, hostName: "Host", now: t }), { now: () => t });
  hub.come(H, "Host", {}); hub.come(A, "Pip", {}); hub.msg(H, { t: "let", member: A, yes: true }); hub.come(B, "Moo", {}); hub.msg(H, { t: "let", member: B, yes: true });
  const film = "https://files.catbox.moe/barn.mp4";
  let o = hub.msg(A, { t: "watch", ch: "general", op: "start", url: film });
  const st = (out, mn) => (out.find(([m, x]) => m === mn && x.t === "watch") || [])[1];
  ok(st(o, B) && st(o, B).w.url === film && st(o, B).w.kind === "video" && !st(o, B).w.playing && o.some(([m, x]) => m === B && x.t === "line" && x.line.film), "a member puts a film on: everyone's told, with a line in the channel");
  o = hub.msg(A, { t: "watch", ch: "general", op: "play", pos: 0 });
  t += 10000;
  o = hub.come(B, "Moo", { since: hub.data().seq });
  const wl = o.find(([, x]) => x.t === "welcome")[1];
  ok(wl.watch.general && wl.watch.general.playing && Math.abs(wl.watch.general.pos - 10) < 0.2, "somebody arriving mid-film is told where it's up to now", wl.watch);
  o = hub.msg(B, { t: "watch", ch: "general", op: "pause", pos: 3 });
  ok(o[0] && o[0][1].t === "err" && hub.watches().general.playing, "only whoever started it steers it (not another member)");
  o = hub.msg(H, { t: "watch", ch: "general", op: "seek", pos: 42 });
  ok(Math.abs(hub.watches().general.pos - 42) < 0.1 && st(o, A) && st(o, B), "...or a moderator (the host here), and everyone moves with it");
  hub.gone(A);
  o = hub.msg(B, { t: "watch", ch: "general", op: "pause", pos: 50 });
  ok(!hub.watches().general.playing && hub.watches().general.by === B, "once its starter's gone, anyone can steer it");
  o = hub.msg(B, { t: "watch", ch: "general", op: "start", url: "https://example.com/page.html" });
  ok(o[0][1].t === "err", "a page isn't a film to watch together");
  o = hub.msg(B, { t: "watch", ch: "general", op: "stop" });
  ok(!hub.watches().general && st(o, H) && st(o, H).w === null, "stopped: everyone's player goes");
  o = hub.msg(B, { t: "watch", ch: "general", op: "start", url: "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" });
  ok(hub.watches().general && hub.watches().general.kind === "yt", "a YouTube video can be put on too (its player's steered from the page)");
  for (let i = 0; i < 12; i++) o = hub.msg(B, { t: "dm", to: A, box: "x" + i, id: "q" + i });
  ok(o[0][1].t === "err" && hub.data().dmq[A].length === 10, "private messages slow down too (ten in ten seconds), so nobody's held messages get flooded", hub.data().dmq[A] && hub.data().dmq[A].length);
}
{
  const { createFinder } = require("../src/main/mediafind.js");
  const asked = [];
  const f = createFinder({ getJson: async (url) => {
    asked.push(url);
    if (/redgifs/.test(url)) return { thumbnail_url: "https://media.redgifs.com/TiredIcyJunebug-poster.jpg" };
    if (/pixeldrain.*info/.test(url)) return { mime_type: "video/mp4" };
    if (/archive\.org\/metadata\/barn_film/.test(url)) return { files: [{ name: "a.ogv" }, { name: "film.mp4", source: "derivative", format: "h.264", height: 480, original: "big film.mp4" }, { name: "big film.mp4", source: "original", height: 1080 }] };
    if (/archive\.org\/metadata\/barn_show/.test(url)) return { metadata: { title: "Barn Show" }, files: [{ name: "ep2.mp4", source: "original", title: "Episode 2" }, { name: "ep1.avi", source: "original" }, { name: "ep1.mp4", source: "derivative", format: "h.264", original: "ep1.avi" }, { name: "ep10.mp4", source: "original" }] };
    if (/api\.streamable\.com\/videos\/abc123/.test(url)) return { title: "Moo", files: { mp4: { url: "//cdn-cf-east.streamable.com/video/mp4/abc123.mp4?token=x" } } };
    if (/pixeldrain\.com\/api\/list\/abcd1234/.test(url)) return { title: "Barn", files: [{ id: "f1aaaa", name: "one.mp4", mime_type: "video/mp4" }, { id: "f2bbbb", name: "pic.png", mime_type: "image/png" }, { id: "f3cccc", name: "two.webm", mime_type: "video/webm" }] };
    if (/rumble\.com\/api\/Media\/oembed/.test(url)) return { title: "R", html: '<iframe src="https://rumble.com/embed/v2abcd/?pub=4" ></iframe>' };
    const e = new Error("no"); e.status = 404; throw e;
  }, getText: async (url) => (/mediadelivery\.net\/play\/1\/0a1b2c3d-1111-2222-3333-444455556666/.test(url) ? 'src="https://vz-x.b-cdn.net/0a1b2c3d-1111-2222-3333-444455556666/play_480p.mp4" src="//vz-x.b-cdn.net/0a1b2c3d-1111-2222-3333-444455556666/play_720p.mp4"' : ""),
  sniff: async (url) => ({ type: /drive\.usercontent/.test(url) ? "video/mp4" : /stream/.test(url) ? "application/vnd.apple.mpegurl" : /page/.test(url) ? "text/html; charset=utf-8" : "image/jpeg", url }) });
  ok((await f.find("https://www.redgifs.com/watch/tiredicyjunebug")).url === "https://media.redgifs.com/TiredIcyJunebug.mp4", "a RedGIFs clip: its film, from the picture's name");
  ok((await f.find("https://pixeldrain.com/u/abcd1234")).url === "https://pixeldrain.com/api/file/abcd1234", "a Pixeldrain file: its film");
  const ar = await f.find("https://archive.org/details/barn_film");
  ok(ar.url === "https://archive.org/download/barn_film/film.mp4", "an archive.org item: its best film a browser plays", ar);
  const show = await f.find("https://archive.org/details/barn_show");
  ok(show.choices && show.choices.map((c) => c.name).join(",") === "ep1,Episode 2,ep10" && show.choices[0].url.endsWith("/ep1.mp4") && show.title === "Barn Show", "an archive.org item with several films: a choice of them, in order, each its playable copy", show);
  const one = await f.find("https://archive.org/details/barn_show/ep1.avi");
  ok(one.url === "https://archive.org/download/barn_show/ep1.mp4", "...and a link to one of them: that one (its copy a browser plays)", one);
  ok((await f.find("https://streamable.com/abc123")).url === "https://cdn-cf-east.streamable.com/video/mp4/abc123.mp4?token=x", "a Streamable clip: its film");
  const pl = await f.find("https://pixeldrain.com/l/abcd1234");
  ok(pl.choices && pl.choices.length === 2 && pl.choices[1].url === "https://pixeldrain.com/api/file/f3cccc", "a Pixeldrain list: its films to pick from (not its pictures)", pl);
  ok((await f.find("https://iframe.mediadelivery.net/play/1/0a1b2c3d-1111-2222-3333-444455556666")).url === "https://vz-x.b-cdn.net/0a1b2c3d-1111-2222-3333-444455556666/play_720p.mp4", "a Bunny Stream page: its best film inside");
  ok((await f.find("https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view")).url === "https://drive.usercontent.google.com/download?id=1AbCdEfGhIjKlMnOpQrStUvWxYz012345&export=download", "a Google Drive film: its download address");
  ok((await f.find("https://rumble.com/v4abcd-a-title.html")).embed === "https://rumble.com/embed/v2abcd/", "a Rumble page: its player");
  ok((await f.find("https://cdn.example.com/live/stream", { sniff: true })).stream && (await f.find("https://example.com/page", { sniff: true })).url === "" && !(await f.find("https://example.com/x")).url, "a link with no file ending is checked only when asked: a live stream, a page (no)");
  const n = asked.length; await f.find("https://www.redgifs.com/watch/tiredicyjunebug");
  ok(asked.length === n, "...and it remembers, without asking again");
}

// ── (0.12.3) the client restarting while it hosts a chat server (Laynie's client never opened its window after the update) ──
{
  const { createServers } = require("../src/main/servers.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bcc-srv-"));
  const fakeNet = () => ({ isDestroyed: () => false, destroy() {}, webContents: { send() {}, isLoading: () => false } });
  const mk = (emit, log) => createServers({ dir, games: { all: () => [], get: () => null }, me: () => ({ member: 4242, name: "Pip" }), emit, log, netWindow: fakeNet });
  const s1 = mk(() => {});
  const h1 = s1.host("a1", "The Barn");
  ok(h1.ok, "hosting a server", h1);
  s1.flush(); s1.stop();
  // the next start: booting it tells the panels at once, while the client is still starting (so whatever that touches
  // has to be ready before the boot)
  let told = 0; const s2 = mk(() => { told++; });
  s2.boot(["a1"]);
  ok(told > 0 && s2.hosting("a1") && s2.hosting("a1").name === "The Barn", "after a restart, the hosted server starts again (and tells the panels straight away)", { told, h: s2.hosting("a1") });
  s2.stop();
  // a server whose start throws is said in the logbook, and the boot (and the client) go on
  const logged = []; const s3 = mk(() => { throw new ReferenceError("Cannot access 'chatWin' before initialization"); }, (k, t) => logged.push(k + ": " + t));
  let threw = null; try { s3.boot(["a1", "a2"]); } catch (e) { threw = e; }
  ok(!threw && logged.some((x) => /couldn't start the server account a1 hosts: Cannot access/.test(x)), "a server that won't start doesn't stop the client starting", { threw: threw && threw.message, logged });
  s3.stop();
  // (0.12.4) the host's own name after a restart: the server starts before the game signs in, and the host's lines
  // said "#4242" (a live test)
  {
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), "bcc-srv-"));
    let who = { member: 4242, name: "Pip" }, emits = 0;
    const mk2 = () => createServers({ dir: dir2, games: { all: () => [], get: () => null }, me: () => who, emit: () => { emits++; }, netWindow: fakeNet });
    const nameNow = () => JSON.parse(fs.readFileSync(path.join(dir2, "servers", "host-a1.json"), "utf8")).members["4242"].name;
    const a = mk2(); a.host("a1", "The Barn"); a.flush(); a.stop();
    who = { member: 4242, name: "" };
    const b = mk2(); b.boot(["a1"]); b.flush();
    ok(nameNow() === "Pip", "a restart before the game signs in keeps the host's name (not their number)", nameNow());
    who = { member: 4242, name: "Pip the Pig" }; b.signedIn("a1"); b.flush();
    ok(nameNow() === "Pip the Pig", "...and once the game signs in, the server takes the name it has now", nameNow());
    emits = 0; b.signedIn("a1"); b.signedIn("a1");
    ok(emits === 0, "...and only when it changed (no fresh hello every time the game says who it is)", emits);
    b.stop(); fs.rmSync(dir2, { recursive: true, force: true });
  }
  fs.rmSync(dir, { recursive: true, force: true });
  // main.js: the chat window is declared before the servers boot, and a failed start says so instead of staying hidden
  const mainSrc = fs.readFileSync(new URL("../src/main/main.js", import.meta.url), "utf8");
  const declAt = mainSrc.indexOf("let chatWin"), bootAt = mainSrc.indexOf("servers.boot(");
  ok(declAt > 0 && bootAt > declAt && mainSrc.split("let chatWin").length === 2, "the chat window is declared once, before the servers boot", { declAt, bootAt });
  ok(/\}\)\.catch\(startFailed\);/.test(mainSrc) && /function startFailed\(e\)[\s\S]{0,400}showErrorBox[\s\S]{0,400}app\.exit\(1\)/.test(mainSrc), "a start that fails says why and quits (not a client running with no window)");
}

// ── (v0.13) files from members' own computers, end to end: a host and a member, wired through a stand-in for the
// connections window (what it would pass between them, passed straight across) ──
{
  const { createServers } = require("../src/main/servers.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bcc-files-"));
  const S = {}, emits = [];
  const other = { "m|m1|100": ["A", "h|h1|200"], "h|h1|200": ["B", "m|m1|100"] };
  const q = []; let busy = false;
  const later = (f) => { q.push(f); if (!busy) { busy = true; setImmediate(function run() { const g = q.shift(); if (g) { try { g(); } catch (e) { console.log("  (stand-in net) " + e.message); } } if (q.length) setImmediate(run); else busy = false; }); } };
  const net = (me) => () => { later(() => S[me].fromNet("ready", {})); return { isDestroyed: () => false, destroy() {}, webContents: { isLoading: () => false, send(_ch, type, d) {
    const o = other[d.key];
    if (type === "dial") return later(() => S[me].fromNet("open", { key: d.key }));
    if (!o) return;
    if (type === "send") later(() => S[o[0]].fromNet("data", { key: o[1], text: d.text }));
    if (type === "fsend") { const bin = new Uint8Array(d.bin); later(() => S[o[0]].fromNet("fdata", { key: o[1], head: JSON.parse(JSON.stringify(d.head)), bin })); }
    if (type === "close") later(() => S[o[0]].fromNet("closed", { key: o[1] }));
  } } }; };
  const games = { all: () => [], get: () => null };
  S.A = createServers({ dir: path.join(dir, "a"), games, me: () => ({ member: 100, name: "Hosty" }), emit: (e) => emits.push(e), netWindow: net("A") });
  S.B = createServers({ dir: path.join(dir, "b"), games, me: () => ({ member: 200, name: "Pip" }), emit: (e) => emits.push(e), netWindow: net("B") });
  const settle = () => new Promise((r) => { const t = () => (q.length || busy ? setTimeout(t, 5) : r()); setTimeout(t, 5); });
  const fileEmit = (acct, id, k) => emits.find((e) => e.acct === acct && e.file && e.file.id === id && e.file[k]);
  // a picture of about 300 KB (three pieces), a film, and a "picture" that's really text
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), require("node:crypto").randomBytes(300000)]);
  const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypisom"), require("node:crypto").randomBytes(200000)]);
  const fake = Buffer.from("MZ this is a program, honest, not a picture at all......");
  const fp = (n, b) => { const p = path.join(dir, n); fs.writeFileSync(p, b); return p; };
  const pPng = fp("moo.png", png), pMp4 = fp("barn.mp4", mp4), pFake = fp("cow.png", fake), pHost = fp("host.png", png.subarray(0, 50000));

  ok(S.A.host("h1", "The Barn").ok, "files: a host");
  S.B.join("m1", 100, "hi"); await settle();
  S.A.act("h1", 100, { t: "let", member: 200, yes: true }); await settle();
  ok(S.B.get("m1", 100).status === "in", "...and a member, let in over the stand-in connection");
  ok(!S.B.share("m1", 100, { path: pPng }).ok, "files are off to start: nothing can be shared");
  S.A.act("h1", 100, { t: "files", mode: "live" }); await settle();
  ok(/only pictures, films and sound/.test(S.B.share("m1", 100, { path: pFake }).why || ""), "a file named .png that isn't a picture is told no (by its first bytes)");
  const sh = S.B.share("m1", 100, { path: pPng });
  ok(sh.ok && sh.kind === "image" && sh.size === png.length && /^file:/.test(sh.url), "a picture shared: what it is, by its bytes, and where it is for the panel's little picture", sh);
  S.B.act("m1", 100, { t: "file", ch: "general", id: sh.id, thumb: "", keep: true, size: 1, mime: "video/mp4", name: "lies.mp4" }); await settle();
  const hl = S.A.get("h1", 100).lines.find((l) => l.file && l.file.id === sh.id);
  ok(hl && hl.file.size === png.length && hl.file.mime === "image/png" && hl.file.name === "moo.png", "the line about it says what this client checked (not what the panel said)", hl && hl.file);
  // the host's own panel fetches it: from Pip, through the host's client
  const r1 = S.A.fetchFile("h1", 100, sh.id); await settle();
  const ready1 = fileEmit("h1", sh.id, "ready");
  ok(r1.ok && ready1 && fs.readFileSync(require("node:url").fileURLToPath(ready1.file.url)).equals(png), "the host fetches it from Pip, a piece at a time, and has every byte", r1);
  const again = S.A.fetchFile("h1", 100, sh.id);
  ok(again.ready, "...fetched once, it's there the next time");
  ok(S.B.fetchFile("m1", 100, sh.id).ready, "Pip's own file opens straight from Pip's computer");
  // the host's own file, to Pip
  const hs = S.A.share("h1", 100, { path: pHost });
  S.A.act("h1", 100, { t: "file", ch: "general", id: hs.id, thumb: "" }); await settle();
  S.B.fetchFile("m1", 100, hs.id); await settle();
  const ready2 = fileEmit("m1", hs.id, "ready");
  ok(ready2 && fs.readFileSync(require("node:url").fileURLToPath(ready2.file.url)).equals(png.subarray(0, 50000)), "the host's own file reaches Pip");
  // a film, and keepin' copies
  S.A.act("h1", 100, { t: "files", mode: "keep", keepMB: 5 }); await settle();
  const sf = S.B.share("m1", 100, { path: pMp4 });
  ok(sf.kind === "video" && sf.keepOk, "a film: the server keeps copies now, and this one's small enough");
  S.B.act("m1", 100, { t: "file", ch: "general", id: sf.id, thumb: "", keep: true }); await settle();
  await new Promise((r) => setTimeout(r, 30)); await settle();
  const kept = S.A.get("h1", 100).lines.find((l) => l.file && l.file.id === sf.id);
  ok(kept && kept.file.stored === 1 && fs.readFileSync(path.join(dir, "a", "servers", "store", "h1", sf.id)).equals(mp4), "the host's client keeps a whole copy of it (and everyone's told)", kept && kept.file);
  const sl = S.B.share("m1", 100, { path: pPng });
  S.B.act("m1", 100, { t: "file", ch: "general", id: sl.id, thumb: "", keep: false }); await settle();
  // Pip goes
  S.A.fromNet("closed", { key: "h|h1|200" }); await settle();
  S.A.fetchFile("h1", 100, sf.id); await settle();
  const ready3 = fileEmit("h1", sf.id, "ready");
  ok(ready3 && fs.readFileSync(require("node:url").fileURLToPath(ready3.file.url)).equals(mp4), "with Pip away, the kept film still opens (from the server's copy)");
  S.A.fetchFile("h1", 100, sl.id); await settle();
  const failed = fileEmit("h1", sl.id, "failed");
  ok(failed && /isn't online/.test(failed.file.failed), "...a live-only one says its sharer isn't online", failed && failed.file);
  S.A.stop(); S.B.stop();
  fs.rmSync(dir, { recursive: true, force: true });
}

// ── (v0.14) the second way in: sealed messages, the router and STUN readers, and a member who can't connect straight
// coming in by the host's door (a real one, on this computer), end to end ──
{
  const Seal = require("../src/net/seal.js");
  const a = await Seal.pair(), b = await Seal.pair();
  const ka = await Seal.secret(a.priv, b.pub, "c1"), kb = await Seal.secret(b.priv, a.pub, "c1");
  const H = Seal.forHost(ka), M = Seal.forMember(kb);
  const s1 = await M.seal(Seal.packText("hello")), s2 = await M.seal(Seal.packFile({ t: "fpart", id: "x", i: 3 }, new Uint8Array([1, 2, 3])));
  const o1 = Seal.unpack(await H.open(s1)), o2 = Seal.unpack(await H.open(s2));
  ok(o1.text === "hello" && o2.head.i === 3 && o2.bin.length === 3 && o2.bin[2] === 3, "sealed: a line and a piece of a file go across and open");
  const H2 = Seal.forHost(ka), M2 = Seal.forMember(kb);
  const t1 = await M2.seal(Seal.packText("one")), t2 = await M2.seal(Seal.packText("two"));
  ok(await H2.open(t2).then(() => false, () => true), "...one out of order won't open");
  const H3 = Seal.forHost(ka); await H3.open(t1);
  ok(await H3.open(t1).then(() => false, () => true), "...nor the same one twice");
  const bad = new Uint8Array(t1); bad[3] ^= 1;
  ok(await Seal.forHost(ka).open(bad).then(() => false, () => true), "...nor one changed on the way");
  const other = await Seal.secret(a.priv, (await Seal.pair()).pub, "c1");
  ok(await Seal.forHost(other).open(t1).then(() => false, () => true), "...nor one sealed for someone else");
  const kc = await Seal.secret(b.priv, a.pub, "c2");
  ok(await Seal.forHost(kc).open(t1).then(() => false, () => true), "...and the handshake's id is part of the key");
  ok(await Seal.secret(a.priv, "AAAA", "c1").then(() => false, () => true), "a key half that isn't one is turned down");

  const Up = require("../src/main/upnp.js");
  // a STUN answer: XOR-MAPPED-ADDRESS 203.0.113.7:5000
  const id = Buffer.from("0123456789ab");
  const st = Buffer.alloc(32); st.writeUInt16BE(0x0101, 0); st.writeUInt16BE(12, 2); st.writeUInt32BE(0x2112a442, 4); id.copy(st, 8);
  st.writeUInt16BE(0x0020, 20); st.writeUInt16BE(8, 22); st[25] = 1; st.writeUInt16BE(5000 ^ 0x2112, 26);
  st.writeUInt32BE((((203 << 24) | (0 << 16) | (113 << 8) | 7) ^ 0x2112a442) >>> 0, 28);
  ok(Up.stunRead(st, id) === "203.0.113.7" && Up.stunRead(st, Buffer.from("xxxxxxxxxxxx")) === "", "STUN: the address in the answer, only for the question we asked");
  ok(Up.shared("100.72.1.2") && Up.shared("192.168.1.9") && Up.shared("10.0.0.1") && !Up.shared("203.0.113.7") && !Up.shared("172.32.0.1"), "addresses a provider shares (and home ones) are told from a home's own");
  // a stand-in router: its description, and its answers to "open this port" and "what's your address"
  const http = require("node:http");
  const asked = [];
  let igdWan = "203.0.113.7";
  const igd = http.createServer((q, r) => {
    let body = ""; q.on("data", (d) => (body += d)); q.on("end", () => {
      if (q.url === "/desc.xml") { r.writeHead(200, { "content-type": "text/xml" }); return r.end('<?xml version="1.0"?><root><device><deviceList><device><serviceList><service><serviceType>urn:schemas-upnp-org:service:WANIPConnection:1</serviceType><controlURL>/ctl/IPConn</controlURL></service></serviceList></device></deviceList></device></root>'); }
      const act = String(q.headers.soapaction || "").replace(/"/g, "").split("#")[1];
      asked.push({ act, body });
      if (act === "AddPortMapping" && /<NewExternalPort>47999</.test(body)) { r.writeHead(500); return r.end("<s:Envelope><s:Body><s:Fault><detail><UPnPError><errorCode>718</errorCode><errorDescription>ConflictInMappingEntry</errorDescription></UPnPError></detail></s:Fault></s:Body></s:Envelope>"); }
      r.writeHead(200, { "content-type": "text/xml" });
      r.end(act === "GetExternalIPAddress" ? "<s:Envelope><s:Body><u:GetExternalIPAddressResponse><NewExternalIPAddress>" + igdWan + "</NewExternalIPAddress></u:GetExternalIPAddressResponse></s:Body></s:Envelope>" : "<s:Envelope><s:Body/></s:Envelope>");
    });
  });
  await new Promise((r) => igd.listen(0, "127.0.0.1", r));
  const R = await Up.find({ locations: ["http://127.0.0.1:" + igd.address().port + "/desc.xml"] });
  ok(R && /\/ctl\/IPConn$/.test(R.ctrl) && R.local === "127.0.0.1", "the router: where to ask, and this computer's address on its network", R);
  const mp = await Up.map(R, 47823), ip = await Up.wanIp(R), taken = await Up.map(R, 47999);
  ok(mp.ok && ip === "203.0.113.7" && asked.some((x) => x.act === "AddPortMapping" && /<NewInternalClient>127\.0\.0\.1</.test(x.body) && /<NewProtocol>TCP</.test(x.body)), "...asked to open the port (TCP, to this computer), and its internet address", { mp, ip });
  ok(!taken.ok && /another computer/.test(taken.why), "...and a port the router already gives another computer is said plainly", taken);
  // (a live check on a real home, Dec 29: the provider shared the address, and WSL's made-up network was offered)
  {
    const { createServers } = require("../src/main/servers.js");
    const dirR = fs.mkdtempSync(path.join(os.tmpdir(), "bcc-router-"));
    const loc = "http://127.0.0.1:" + igd.address().port + "/desc.xml";
    const mkR = () => createServers({ dir: dirR, games: { all: () => [], get: () => ({}) }, me: () => ({ member: 100, name: "Hosty" }), emit: () => {}, log: () => {},
      netWindow: () => ({ isDestroyed: () => false, destroy() {}, webContents: { isLoading: () => false, send() {} } }), doorOpts: { bind: "127.0.0.1", stun: false, routerAt: [loc] } });
    const until = async (f, ms = 4000) => { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) return false; await new Promise((r) => setTimeout(r, 10)); } return true; };
    igdWan = "100.72.1.2"; asked.length = 0;
    const X = mkR(); await X.__me("h1", 100, "Hosty"); X.host("h1", "The Barn");
    const freeR = await new Promise((r) => { const s = require("node:net").createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
    X.doorSet({ on: true, port: freeR });
    await until(() => X.doorGet().info.open && !X.doorGet().info.checking);
    let I = X.doorGet().info;
    ok(I.sharedAddr && I.router === "shared" && !asked.some((x) => x.act === "AddPortMapping"), "a router behind an address the provider shares isn't asked to open a port (it couldn't reach this home anyway)", { router: I.router, asked: asked.map((x) => x.act) });
    ok(I.urls.length === 0, "...and members aren't given an outside address that can't work", I.urls);
    X.doorSet({ on: false }); await until(() => !X.doorGet().info.open);
    igdWan = "203.0.113.7"; asked.length = 0;
    X.doorSet({ on: true });
    await until(() => X.doorGet().info.open && !X.doorGet().info.checking);
    I = X.doorGet().info;
    ok(!I.sharedAddr && I.router === "opened" && asked.some((x) => x.act === "AddPortMapping") && I.urls.length === 1 && I.urls[0] === "ws://203.0.113.7:" + I.port + "/bcc", "a router with the home's own address opens the port, and members are given that address", { router: I.router, urls: I.urls });
    X.doorSet({ on: false });
    ok(await until(() => asked.some((x) => x.act === "DeletePortMapping")), "...and closes it again when the second way in goes off");
    X.stop(); fs.rmSync(dirR, { recursive: true, force: true });
  }
  const nics = { "Ethernet": [{ family: "IPv4", address: "192.168.40.112", internal: false }, { family: "IPv6", address: "fe80::1", internal: false }],
    "vEthernet (WSL (Hyper-V firewall))": [{ family: "IPv4", address: "172.26.224.1", internal: false }], "VirtualBox Host-Only Network": [{ family: "IPv4", address: "192.168.56.1", internal: false }],
    "Wi-Fi": [{ family: "IPv4", address: "10.0.0.7", internal: false }], "Loopback Pseudo-Interface 1": [{ family: "IPv4", address: "127.0.0.1", internal: true }] };
  const lan = Up.lanIps("10.0.0.7", nics);
  ok(JSON.stringify(lan) === JSON.stringify(["10.0.0.7", "192.168.40.112"]), "this computer's home-network addresses: the one the router sees first, never a virtual machine's made-up network", lan);
  igd.close();

  // the host and a member whose direct connection never comes up
  const { createServers } = require("../src/main/servers.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bcc-door-"));
  const free = await new Promise((r) => { const s = require("node:net").createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
  const S = {}, sent = [], logs = [];
  const peer = { A: { me: 100, acct: "h1", other: "B", otherAcct: "m1", name: "Hosty" }, B: { me: 200, acct: "m1", other: "A", otherAcct: "h1", name: "Pip" } };
  let directWorks = false;
  const net = (who) => () => {
    setImmediate(() => S[who].fromNet("ready", {}));
    return { isDestroyed: () => false, destroy() {}, webContents: { isLoading: () => false, send(_c, type, d) {
      sent.push(who + ":" + type);
      if (type === "dial") setImmediate(() => S[who].fromNet("signal", { key: d.key, kind: "offer", sdp: "offer-sdp" }));
      if (type === "offer") setImmediate(() => S[who].fromNet("signal", { key: d.key, kind: "answer", sdp: "answer-sdp" }));
      if (type === "answer" && directWorks) setImmediate(() => S[who].fromNet("open", { key: d.key }));
      if (type === "close") setImmediate(() => S[who].fromNet("closed", { key: d.key, why: "closed here" }));
    } } };
  };
  const signals = [];
  const mkS = (who) => {
    const P = peer[who];
    const x = createServers({ dir: path.join(dir, who), games: { all: () => [], get: () => ({}) }, me: () => ({ member: P.me, name: P.name }), emit: () => {}, log: (k, t) => logs.push(t), netWindow: net(who),
      doorOpts: { bind: "127.0.0.1", upnp: false, stun: false, wait: 150, knockGap: 0, urls: (p) => ["ws://127.0.0.1:" + p + "/bcc"] } });
    x.__loop(async (acct, to, data) => { signals.push({ from: who, data }); setImmediate(() => S[P.other].fromGame(P.otherAcct, { from: P.me, name: P.name, black: false, d: JSON.parse(JSON.stringify(data)) })); return { ok: true, how: "room" }; });
    return x;
  };
  S.A = mkS("A"); S.B = mkS("B");
  await S.A.__me("h1", 100, "Hosty"); await S.B.__me("m1", 200, "Pip");
  const until = async (f, ms = 4000) => { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) return false; await new Promise((r) => setTimeout(r, 10)); } return true; };
  S.A.host("h1", "The Barn");
  const set = S.A.doorSet({ on: true, port: free });
  ok(set.ok, "the host turns the second way in on", set);
  await S.A.doorSync();
  const D = S.A.doorGet();
  ok(D.info.open && D.info.port === free && D.info.urls[0] === "ws://127.0.0.1:" + free + "/bcc", "...and the door is open, with its address", D.info);
  ok(!S.A.doorSet({ port: 80 }).ok && !S.A.doorSet({ addr: "not an address!" }).ok, "a port it can't use, or an address that isn't one, is turned down");
  S.B.join("m1", 100, "hi");
  ok(await until(() => (S.B.get("m1", 100) || {}).status === "waiting"), "a member whose direct connection won't come up knocks at the door, and is asked to wait", S.B.get("m1", 100) && S.B.get("m1", 100).status);
  const offer = signals.find((x) => x.from === "B" && x.data.k === "offer"), answer = signals.find((x) => x.from === "A" && x.data.k === "answer");
  ok(offer && typeof offer.data.x === "string" && answer && Array.isArray(answer.data.w) && typeof answer.data.x === "string", "...the handshake carried both halves of the key, and the door's address (only in the host's answer)");
  S.A.act("h1", 100, { t: "let", member: 200, yes: true });
  ok(await until(() => (S.B.get("m1", 100) || {}).status === "in"), "let in, through the door");
  ok(S.B.get("m1", 100).via === "door" && S.B.list("m1")[0].via === "door", "...and the member's panel knows it came by the door");
  S.B.act("m1", 100, { t: "say", ch: "general", text: "moo from the far field" });
  ok(await until(() => S.A.get("h1", 100).lines.some((l) => l.text === "moo from the far field")), "a line from the member reaches the host");
  S.A.act("h1", 100, { t: "say", ch: "general", text: "welcome in" });
  ok(await until(() => S.B.get("m1", 100).lines.some((l) => l.text === "welcome in")), "...and the host's reaches the member");
  const dm = await S.B.sendDm("m1", 100, 100, "just for you");
  ok(dm.ok && await until(() => S.A.get("h1", 100).dms.some((m) => m.text === "just for you")), "a private message, locked end to end, through the door", dm);
  // a picture from the member's computer, fetched by the host a piece at a time, both ways through the door
  S.A.act("h1", 100, { t: "files", mode: "live" });
  await until(() => ((S.B.get("m1", 100).view || {}).files || {}).mode === "live");
  const pic = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), require("node:crypto").randomBytes(300000)]);
  const pp = path.join(dir, "far.png"); fs.writeFileSync(pp, pic);
  const sh = S.B.share("m1", 100, { path: pp });
  S.B.act("m1", 100, { t: "file", ch: "general", id: sh.id, thumb: "" });
  await until(() => S.A.get("h1", 100).lines.some((l) => l.file && l.file.id === sh.id));
  S.A.fetchFile("h1", 100, sh.id);
  const cache = path.join(dir, "A", "servers", "cache", "h1");
  ok(await until(() => { try { return fs.readdirSync(cache).some((n) => !/\.part$/.test(n) && fs.readFileSync(path.join(cache, n)).equals(pic)); } catch (e) { return false; } }, 6000), "a picture from the member's computer comes through the door whole (three pieces)");
  // the member's away: what they say waits, and goes when they're back
  const B0 = S.B.get("m1", 100);
  S.A.doorSet({ on: false }); await S.A.doorSync();
  ok(await until(() => S.B.get("m1", 100).status === "off"), "the host closes the door: the member's connection ends");
  const q = S.B.act("m1", 100, { t: "say", ch: "general", text: "said while you were out" });
  ok(q.ok && q.waits && S.B.get("m1", 100).out.length === 1, "said while the server's away: it waits (the outbox)", q);
  const q2 = S.B.act("m1", 100, { t: "say", ch: "general", text: "never mind this one" });
  S.B.act("m1", 100, { t: "unsend", id: S.B.get("m1", 100).out[1].id });
  ok(q2.ok && S.B.get("m1", 100).out.length === 1, "...one taken back before it went");
  S.A.doorSet({ on: true }); await S.A.doorSync();
  S.B.act("m1", 100, { t: "retry" });
  ok(await until(() => S.B.get("m1", 100).status === "in"), "back again (the door the second time too)", { st: S.B.get("m1", 100).status, why: S.B.get("m1", 100).why, logs: logs.slice(-6), sent: sent.slice(-12), sig: signals.slice(-4).map((x) => x.from + ":" + x.data.k + (x.data.w ? "+w" : "")) });
  ok(await until(() => S.A.get("h1", 100).lines.some((l) => l.text === "said while you were out") && !S.B.get("m1", 100).out.length) && !S.A.get("h1", 100).lines.some((l) => l.text === "never mind this one"), "...and the line that waited goes, the taken-back one doesn't");
  ok(B0 && B0.lines.length > 0, "(the member kept the lines while away)");
  // knocks that weren't introduced by the game
  const knock = (first) => new Promise((res) => { const ws = new WebSocket("ws://127.0.0.1:" + free + "/bcc"); let code = 0; ws.onopen = () => ws.send(first); ws.onclose = (e) => { code = e.code; res(code); }; setTimeout(() => { try { ws.close(); } catch (e) { /* gone */ } res(code || -1); }, 3000); });
  ok(await knock(JSON.stringify({ v: 1, c: "made-up-knock", m: 200 })) === 4001, "a knock with no handshake behind it is turned away");
  ok(await knock("not json") === 4001, "...and one that isn't even a knock");
  const plain = await new Promise((res) => http.get("http://127.0.0.1:" + free + "/", (r) => { let t = ""; r.on("data", (d) => (t += d)); r.on("end", () => res(r.statusCode + " " + t.trim())); }).on("error", () => res("")));
  ok(plain === "404 BC Client", "a web browser that wanders in finds nothing there", plain);
  // a member from before 0.14 (no half of a key in its offer): no door address in the answer
  signals.length = 0;
  S.A.fromGame("h1", { from: 300, name: "Old", black: false, d: { v: 1, k: "offer", c: "oldone", s: "x" } });
  await until(() => signals.some((x) => x.from === "A" && x.data.k === "answer"));
  const old = signals.find((x) => x.from === "A" && x.data.k === "answer");
  ok(old && old.data.w === undefined && old.data.x === undefined, "an older client's knock gets no door address", old && old.data);
  // the host turns it off: the door closes
  S.A.doorSet({ on: false }); await S.A.doorSync();
  ok(!S.A.doorGet().info.open && await knock("{}").then((c) => c !== 4001), "turned off: the door is gone");
  S.A.stop(); S.B.stop();
  await new Promise((r) => setTimeout(r, 50));
  fs.rmSync(dir, { recursive: true, force: true });
}

// ── (v0.15/v0.17) translating chat: which language a line is in, getting a language (checked by its fingerprint), the engine ──
{
  const D = require("../src/translate/detect.js"), LG = require("../src/translate/langs.js");
  const { detect, LANGS } = D;
  // the word lists (before the spotter's started, and where it isn't: phones without it, this part of the tests)
  const said = [["de", "Guten Morgen, wie geht es dir heute? Ich bin noch müde."], ["de", "*lächelt und umarmt Moo ganz fest"], ["fr", "Bonjour à tous, je suis très contente de vous voir"], ["es", "No sé qué hacer con esto"],
    ["it", "Ciao a tutti, come state? Io sono molto stanca"], ["pt", "Olá, tudo bem? Eu estou muito cansada hoje"], ["cs", "Ahoj, jak se máš? Já jsem dobře, děkuji"],
    ["et", "Tere, kuidas läheb? Mul on väga hea meel"], ["ru", "Привет, как дела? Я очень устала сегодня"], ["uk", "Привіт, як справи? Я дуже втомилася сьогодні"], ["bg", "Здравей, как си? Аз съм много уморена днес"],
    ["ja", "首輪をはずしてくれる？お願い"], ["ko", "목걸이 좀 풀어줄래? 제발"], ["zh-Hans", "你能帮我把项圈摘下来吗？"], ["zh-Hant", "你們今天好嗎？"], ["th", "สวัสดีค่ะ วันนี้เป็นยังไงบ้าง"], ["el", "Μπορείς να μου βγάλεις το κολάρο;"], ["he", "אתה יכול להוריד לי את הקולר?"]];
  const plain = ["Good morning everyone, is the trough full yet?", "lol", "ok", "brb, getting coffee", "*smiles and hugs Moo tightly", "Moo: see you all tomorrow", "She said the café was nice", "https://example.com/a-long-link-here",
    "put it in the bin over there", "the war was over by then", "I will be back soon", "Hallo", "hey there pet", "Moo", "hi", "omg yes please", "*giggles softly", "thank you so much!! <3"];
  const check = (who) => {
    const wrong = said.filter(([l, t]) => { const r = detect(t); return !(r.sure && r.lang === l); });
    ok(!wrong.length, who + ": each language is told apart", wrong.map(([l, t]) => [l, detect(t)]));
    const moved = plain.filter((t) => { const r = detect(t); return r.sure && r.lang !== "en"; });
    ok(!moved.length, who + ": English (and short chat, links, names) is never taken for another language", moved.map((t) => [t, detect(t)]));
  };
  ok(!D.ready(), "the spotter isn't started till it's asked to be");
  check("the word lists");
  ok(LANGS.length === 58 && LANGS.includes("en") && LANGS.includes("zh-Hant") && LANGS.every((c) => LG.full(c) && LG.name(c)), "58 languages, each with its name");
  ok(LG.full("pl") === "Polish (Polski)" && LG.short("zh-Hant") === "ZH-TW" && LG.name("sw") === "Swahili", "names: in English and their own, short codes, and others by the system's names");
  // Firefox's spotter (fastText): its files as they came, started the way the panel starts it
  {
    const vm = require("node:vm");
    const fdir = new URL("../src/translate/fasttext/", import.meta.url);
    const ctx = { console, WebAssembly, TextDecoder, TextEncoder, setTimeout, clearTimeout, Promise, Uint8Array, Float32Array, URL, importScripts: () => {}, location: { href: "file:///ft/fasttext_wasm.js" } };
    ctx.self = ctx; ctx.globalThis = ctx;
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(new URL("fasttext_wasm.js", fdir), "utf8"), ctx, { filename: "fasttext_wasm.js" });
    const t0 = Date.now();
    await D.start({ wasm: fs.readFileSync(new URL("fasttext_wasm.wasm", fdir)), model: fs.readFileSync(new URL("lid.176.ftz", fdir)) }, ctx.loadFastTextModule);
    ok(D.ready(), "Firefox's language spotter starts (" + (Date.now() - t0) + " ms)");
    check("the spotter");
    const more = [["pl", "Czy możesz zdjąć mi obrożę? Proszę."], ["nl", "Kan je mijn halsband afdoen?"], ["tr", "Tasmamı çıkarabilir misin?"], ["ar", "هل يمكنك نزع طوقي؟"], ["sv", "Kan du ta av mig halsbandet?"],
      ["vi", "Bạn có thể tháo vòng cổ cho tôi không?"], ["hu", "Le tudnád venni rólam a nyakörvet?"], ["ro", "Poți să-mi scoți zgarda, te rog?"], ["fi", "Voisitko ottaa kaulapannan pois?"], ["da", "Kan du tage mit halsbånd af?"]];
    const wrong = more.filter(([l, t]) => { const r = detect(t); return !(r.sure && r.lang === l); });
    ok(!wrong.length, "...and tells the languages the word lists don't know", wrong.map(([l, t]) => [l, detect(t)]));
    const eo = detect("Saluton, kiel vi fartas? Mi estas tre laca hodiaŭ.");
    ok(eo.sure && eo.other && eo.lang === "eo", "a language outside the list, when it's very sure (for the online translator)", eo);
    const sw = detect("Habari yako? Mimi ni mzima, asante sana. Ninapenda kucheza na marafiki zangu.");
    ok(!sw.sure && sw.p < 0.6, "...and one it can't place says it isn't sure", sw);
  }

  const { createTranslate, LIST } = require("../src/main/translate.js");
  const pairsL = Object.entries(LIST.pairs);
  ok(LIST.base === "https://firefox-settings-attachments.cdn.mozilla.net/" && pairsL.length === 114 && pairsL.every(([k, m]) => /^\d+\.\d+$/.test(m.v) && m.files.model && m.files.lex && Object.values(m.files).every((f) => /^main-workspace\/translations-models\/[0-9a-f-]+\.\w+$/.test(f.path) && f.size > 0 && /^[0-9a-f]{64}$/.test(f.sha256))),
    "the language list: Firefox's 114 pairs, each file on Mozilla's server with its size and fingerprint");
  ok(LANGS.filter((c) => c !== "en").every((c) => LIST.pairs[c + "_en"] && LIST.pairs["en_" + c]), "every language both ways");
  // a pretend list and server (the real files are 35-67 MB a language)
  const crypto = require("node:crypto");
  const bytes = { model: Buffer.alloc(70000, 7), lex: Buffer.from("lex-bytes"), vocab: Buffer.from("vocab-bytes") };
  const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
  const NAME = { model: "model.xxyy.intgemm.alphas.bin", lex: "lex.50.50.xxyy.s2t.bin", vocab: "vocab.xxyy.spm" };
  const fake = (pair, over = {}, v = "2.0") => ({ v, files: Object.fromEntries(Object.entries(bytes).map(([k, b]) => [k, { name: NAME[k], path: "x/" + pair + "-" + k + (k === "vocab" ? ".spm" : ".bin"), size: b.length, sha256: over[k] || sha(b) }])) });
  const BASE = "https://firefox-settings-attachments.cdn.mozilla.net/";
  const models = { base: BASE, pairs: { de_en: fake("de_en"), en_de: fake("en_de"), es_en: fake("es_en", { lex: sha(Buffer.from("something else")) }), fr_en: fake("fr_en"), en_fr: fake("en_fr"), ru_en: fake("ru_en"), en_ru: fake("en_ru") } };
  const fetched = [];
  const serve = (u, o) => { fetched.push(u); const [pair, rest] = u.split("/").pop().split("-"); const k = rest.split(".")[0]; const b = pair === "fr_en" && k === "model" ? Buffer.alloc(90000, 1) : bytes[k]; return Promise.resolve(new Response(b, { status: 200 })); };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bcc-tr-"));
  // (a German one got with 0.15/0.16: its old folder)
  fs.mkdirSync(path.join(dir, "deen")); fs.writeFileSync(path.join(dir, "deen", "model.bin"), "old");
  const news = [];
  const T = createTranslate({ dir, models, fetchImpl: serve, emit: (d) => news.push(d.tr) });
  const until = async (f, ms = 4000) => { const end = Date.now() + ms; while (Date.now() < end) { if (f()) return true; await new Promise((r) => setTimeout(r, 20)); } return !!f(); };
  const deIn = () => T.langs().find((l) => l.code === "de").into;
  ok(!fs.existsSync(path.join(dir, "deen")) && !T.has("de_en") && deIn().old && deIn().size === 70000 + 9 + 11, "an old version's folder goes, and the language is offered as an update", deIn());
  ok(T.langs().length === 57 && !T.langs().find((l) => l.code === "fr").into.old, "...the others as new");
  const g = await T.get("de_en");
  ok(g.ok && g.busy, "getting German starts", g);
  ok(await until(() => news.some((n) => n.pair === "de_en" && n.got)), "...and comes", news);
  ok(T.has("de_en") && ["model.bin", "lex.bin", "vocab.spm", "version"].every((f) => fs.existsSync(path.join(dir, "de_en", f))) && !fs.readdirSync(path.join(dir, "de_en")).some((f) => f.endsWith(".part")) && !deIn().old, "...kept in its own folder, whole, with its version");
  ok(fetched.every((u) => u.startsWith(BASE + "x/de_en-")) && fetched.length === 3, "only its own three files were fetched, from Mozilla's server", fetched);
  // a newer list's version: the files are got again
  fs.writeFileSync(path.join(dir, "de_en", "version"), "1.0");
  ok(!T.has("de_en") && deIn().old, "another version on this computer isn't taken for this one");
  fetched.length = 0; await T.get("de_en");
  ok(await until(() => news.filter((n) => n.pair === "de_en" && n.got).length === 2) && T.has("de_en") && fetched.length === 3, "...it's got again, all of it", fetched);
  await T.get("es_en");
  ok(await until(() => news.some((n) => n.pair === "es_en" && n.failed)), "a file that doesn't match its fingerprint...");
  ok(/fingerprint/.test(news.find((n) => n.pair === "es_en" && n.failed).failed) && !T.has("es_en") && !fs.readdirSync(path.join(dir, "es_en")).some((f) => /lex|version/.test(f)), "...isn't kept", news.filter((n) => n.pair === "es_en"));
  await T.get("fr_en");
  ok(await until(() => news.some((n) => n.pair === "fr_en" && n.failed)) && /bigger/.test(news.find((n) => n.pair === "fr_en" && n.failed).failed) && !T.has("fr_en"), "one bigger than it should be is stopped and thrown away");
  ok(!(await T.get("xx_yy")).ok && !(await T.get("../x")).ok, "a language not on the list can't be asked for");
  ok(JSON.stringify(T.route("es", "de")) === '["es_en","en_de"]' && JSON.stringify(T.route("de", "en")) === '["de_en"]' && T.route("en", "en") === null, "other languages go through English");
  const miss = await T.translate("No sé qué hacer con esto", "", "de");
  ok(!miss.ok && miss.from === "es" && /isn't on this computer/.test(miss.why) && miss.missing.includes("es_en"), "a line needing a language not got says so", miss);
  ok((await T.translate("Good morning everyone, is the trough full yet?", "", "en")).same, "a line already in yours is left as it is");
  ok(!(await T.translate("lol ok", "", "en")).ok, "a line too short to tell isn't translated");
  await T.drop("de_en");
  ok(!T.has("de_en") && !fs.existsSync(path.join(dir, "de_en")), "removing a language takes its folder away");
  T.stop();
  fs.rmSync(dir, { recursive: true, force: true });

  // at most three languages loaded at once (the one used longest ago lets go), with a stand-in engine
  {
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), "bcc-tr2-"));
    const wf = path.join(dir2, "worker.js");
    fs.writeFileSync(wf, `const { parentPort } = require("node:worker_threads"); const loaded = new Set(); let most = 0;
parentPort.on("message", ({ id, name, args }) => { let result = null;
  if (name === "loadTranslationModel") { loaded.add(args[0].from + ">" + args[0].to); most = Math.max(most, loaded.size); }
  if (name === "freeTranslationModel") loaded.delete(args[0].from + ">" + args[0].to);
  if (name === "translate") result = args[0].texts.map((t) => ({ target: { text: "[" + args[0].models.map((m) => m.from + ">" + m.to).join(",") + "] " + t.text } }));
  if (name === "hasTranslationModel") result = { loaded: [...loaded], most };
  parentPort.postMessage({ id, result }); });`);
    const T2 = createTranslate({ dir: path.join(dir2, "m"), models: { base: BASE, pairs: { de_en: fake("de_en"), en_de: fake("en_de"), ru_en: fake("ru_en"), en_ru: fake("en_ru") } }, fetchImpl: serve, workerFile: wf, maxLoaded: 3 });
    for (const p of ["de_en", "en_de", "ru_en", "en_ru"]) await T2.get(p);
    ok(await until(() => ["de_en", "en_de", "ru_en", "en_ru"].every((p) => T2.has(p))), "four languages got");
    const a = await T2.translate("Guten Morgen", "de", "en"), b = await T2.translate("Привет", "ru", "en"), c = await T2.translate("Ich bin müde", "de", "ru");
    ok(a.ok && a.text === "[de>en] Guten Morgen" && b.ok && c.ok && c.text === "[de>en,en>ru] Ich bin müde", "lines through the engine, one way and through English", [a, b, c]);
    ok(T2.loadedNow().length === 3, "three loaded", T2.loadedNow());
    const d = await T2.translate("Good morning", "en", "de");
    ok(d.ok && T2.loadedNow().length === 3 && T2.loadedNow().includes("en_de") && T2.loadedNow().includes("de_en") && !T2.loadedNow().includes("ru_en"), "...a fourth: three loaded at most, the one used longest ago let go", T2.loadedNow());
    const both = await Promise.all([T2.translate("eins", "de", "en"), T2.translate("два", "ru", "en"), T2.translate("drei", "de", "ru")]);
    ok(both.every((x) => x.ok), "lines through different languages at the same time all come back", both);
    T2.stop();
    fs.rmSync(dir2, { recursive: true, force: true });
  }

  // Mozilla's and Firefox's files, as they came (their fingerprints are in the notice that goes with them)
  const notice = fs.readFileSync(new URL("../src/translate/NOTICE.md", import.meta.url), "utf8");
  const listed = [...notice.matchAll(/\| `([\w./-]+)` \| `([0-9a-f]{64})` \|/g)];
  const fileOfN = (f) => new URL("../src/translate/" + (f.includes("/") ? f : "engine/" + f), import.meta.url);
  const changed = listed.filter(([, f, h]) => sha(fs.readFileSync(fileOfN(f))) !== h).map(([, f]) => f);
  ok(listed.length === 6 && listed.filter(([, f]) => f.startsWith("fasttext/")).length === 3 && !changed.length, "the translator's and the spotter's own files are just as they came (their notice)", changed);
  // the engine itself, on this computer: it starts in its worker thread, with its files found the right way here
  const { Worker } = require("node:worker_threads");
  const w = new Worker(path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..", "src", "translate", "start.js"));
  let id = 0; const wait = new Map();
  w.on("message", (m) => { const f = wait.get(m.id); if (f) { wait.delete(m.id); f(m); } });
  const ask = (name, ...args) => new Promise((res) => { const i = ++id; wait.set(i, res); w.postMessage({ id: i, name, args }); setTimeout(() => res({ error: { message: "no answer" } }), 20000); });
  const t0 = Date.now(), init = await ask("initialize", { cacheSize: 0 });
  ok(!init.error, "the translator's engine starts here (" + (Date.now() - t0) + " ms)", init.error);
  const hasM = await ask("hasTranslationModel", { from: "de", to: "en" });
  ok(hasM.result === false, "...with no language in it until one's given", hasM);
  await w.terminate();
  // a whole translation with Firefox's files, when Polish is on this computer (BCC_TR_DIR: a folder with pl_en/ in it)
  const real = process.env.BCC_TR_DIR && fs.existsSync(path.join(process.env.BCC_TR_DIR, "pl_en")) ? process.env.BCC_TR_DIR : "";
  if (real) {
    const R = createTranslate({ dir: real });
    const r = await R.translate("Czy możesz zdjąć mi obrożę? Proszę.", "", "en");
    ok(r.ok && /collar/i.test(r.text) && r.from === "pl", "Polish into English, for real, with Firefox's files: " + JSON.stringify(r.text), r);
    const both = await Promise.all(["Jestem dziś bardzo zmęczona.", "Dziękuję, to bardzo miłe!"].map((t) => R.translate(t, "pl", "en")));
    ok(both.every((x) => x.ok && x.text), "two lines at once", both);
    R.stop();
  }
}

// ── (v0.17) translating online (Google's free route), with a stand-in Google ──
{
  const { createOnline } = require("../src/translate/online.js");
  const seen = [];
  let status = 200, slow = 0, open = 0, most = 0;
  const google = async (u, o) => {
    seen.push({ u, o }); open++; most = Math.max(most, open);
    await new Promise((r) => setTimeout(r, slow));
    open--;
    if (status !== 200) return new Response("no", { status });
    const q = new URLSearchParams(o.body);
    return new Response(JSON.stringify([[["[" + q.get("tl") + "] " + q.get("q"), q.get("q")]], null, q.get("sl") === "auto" ? "ru" : q.get("sl")]), { status: 200 });
  };
  const G = createOnline({ fetchImpl: google });
  const r1 = await G.translate("Привет, как дела?", "", "en");
  ok(r1.ok && r1.text === "[en] Привет, как дела?" && r1.from === "ru", "a line goes to Google and comes back in yours, with its language", r1);
  ok(seen[0].o.method === "POST" && !/Привет|%D0/.test(seen[0].u) && /q=%D0%9F/.test(seen[0].o.body) && seen[0].o.credentials === "omit", "the words go in the request's body, never its address, and no cookies", seen[0]);
  ok((await G.translate("Привет, как дела?", "", "en")).ok && seen.length === 1, "a line seen again isn't asked again");
  await G.translate("hello", "en", "zh-Hant"); await G.translate("hello", "en", "nb");
  ok(/tl=zh-TW/.test(seen[1].o.body) && /tl=no/.test(seen[2].o.body), "our names for languages become Google's", seen.slice(1).map((x) => x.o.body));
  ok((await G.translate("hello", "en", "en")).same && seen.length === 3, "nothing to do when it's in yours already");
  slow = 30; const many = await Promise.all(Array.from({ length: 8 }, (_, i) => G.translate("line " + i, "de", "en")));
  ok(many.every((x) => x.ok) && most <= 3, "a busy room: all come back, at most three asked at once", { most });
  slow = 0; status = 429;
  const tired = await G.translate("noch eine Zeile", "de", "en");
  ok(!tired.ok && /429/.test(tired.why), "Google saying no is said plainly", tired);
  const n = seen.length, rest = await G.translate("und noch eine", "de", "en");
  ok(!rest.ok && rest.resting && seen.length === n && G.resting() > 50000, "...and it rests a minute rather than keep knocking", rest);
  // for real, with a made-up line (BCC_TR_ONLINE=1)
  if (process.env.BCC_TR_ONLINE) {
    const R = createOnline();
    const r = await R.translate("Guten Morgen, wie geht es dir? *lächelt", "", "en");
    ok(r.ok && /morning/i.test(r.text) && r.from === "de", "German into English through Google, for real: " + JSON.stringify(r.text), r);
    const z = await R.translate("Can you take my collar off, please?", "en", "zh-Hant");
    ok(z.ok && /[\u4e00-\u9fff]/.test(z.text), "...and into traditional Chinese: " + JSON.stringify(z.text), z);
  }
}

// ── (v0.18) the client's own words in the game's languages (i18n.js, and each language's list) ──
{
  const I = require("../src/launcher/i18n.js");
  const words = require("../tools/words.js");
  ok(I.LANGS.length === 7 && ["EN", "DE", "FR", "RU", "CN", "TW", "UA"].every((g) => I.LANGS.includes(I.pick(g))), "the game's seven languages, by the game's own names", I.LANGS);
  ok(I.pick("de-AT") === "de" && I.pick("zh-TW") === "zh-Hant" && I.pick("zh-HK") === "zh-Hant" && I.pick("zh-CN") === "zh-Hans" && I.pick("uk-UA") === "uk" && I.pick("pt-BR") === "" && I.pick("") === "", "a computer's language, as one of ours (or none)");
  const saved = globalThis.BccWords;
  globalThis.BccWords = { ru: { "in {0}": "в {0}", "{0} line|{0} lines": { one: "{0} строка", few: "{0} строки", many: "{0} строк", other: "{0} строки" }, "Your key: {0}": "Ваш ключ: {0}" } };
  I.setLang("RU");
  ok(I.T("in {0}", "Farm") === "в Farm" && I.T("Not in the list {0}", 5) === "Not in the list 5", "words in the picked language, and English for any it hasn't got");
  ok([1, 3, 5, 21, 11].map((n) => I.T.n(n, "{0} line", "{0} lines")).join(",") === "1 строка,3 строки,5 строк,21 строка,11 строк", "counts in Russian's forms");
  ok(JSON.stringify(I.T.parts("Your key: {0}", { b: 1 })) === JSON.stringify(["Ваш ключ: ", { b: 1 }]), "a sentence with something inside it");
  I.setLang("en");
  ok(I.T("in {0}", "Farm") === "in Farm" && I.T.n(1, "{0} line", "{0} lines") === "1 line" && I.T.n(2, "{0} line", "{0} lines") === "2 lines", "English stays as written");
  globalThis.BccWords = saved;
  // every piece of text the client shows, found; none written in a way the lists can't hold
  const { keys, bad } = words.scan();
  ok(bad.length === 0, "every T(…) is a plain sentence the lists can hold", bad.slice(0, 5));
  ok(keys.size >= 14, "the client's words are found (" + keys.size + ")");
  // each language's list: all there, with the same {0} {1}… and the count forms that language needs
  for (const code of I.LANGS.filter((c) => c !== "en")) {
    const r = words.check(code, keys);
    if (!words.load(code)) { ok(true, code + " list not written yet"); continue; }
    ok(r.missing.length === 0, code + ": every piece of text there (" + r.have + " of " + keys.size + ")", r.missing.slice(0, 5));
    ok(r.wrongHoles.length === 0 && r.wrongForms.length === 0, code + ": every {0} kept, every count with its forms", [...r.wrongHoles, ...r.wrongForms].slice(0, 5));
  }
}

// ── (v0.18) your own key: DeepL or Microsoft, with stand-ins for both and for Google behind them ──
{
  const { createOnline } = require("../src/translate/online.js");
  const DL_FREE = "0f0e0d0c-1111-2222-3333-444455556666:fx", MS_KEY = "a".repeat(32);
  const seen = [];
  let dlStatus = 200, msStatus = 200;
  const net = async (u, o) => {
    seen.push({ u, o });
    if (/deepl\.com/.test(u)) {
      if (dlStatus !== 200) return new Response("no", { status: dlStatus });
      const b = JSON.parse(o.body);
      return new Response(JSON.stringify({ translations: [{ detected_source_language: b.source_lang || "PL", text: "<DL " + b.target_lang + "> " + b.text[0] }] }), { status: 200 });
    }
    if (/microsofttranslator/.test(u)) {
      if (msStatus !== 200) return new Response("no", { status: msStatus });
      const b = JSON.parse(o.body), to = new URL(u).searchParams.get("to");
      return new Response(JSON.stringify([{ detectedLanguage: { language: "fil", score: 1 }, translations: [{ text: "<MS " + to + "> " + b[0].Text, to }] }]), { status: 200 });
    }
    const q = new URLSearchParams(o.body);
    return new Response(JSON.stringify([[["<G " + q.get("tl") + "> " + q.get("q"), q.get("q")]], null, "pl"]), { status: 200 });
  };
  let keys = { deepl: { key: DL_FREE }, microsoft: { key: MS_KEY, region: "westeurope" } };
  const O = createOnline({ fetchImpl: net, keyOf: async (k) => keys[k] || null });
  const d1 = await O.translate("Czy możesz zdjąć mi obrożę?", "", "en", "deepl");
  const dq = seen[seen.length - 1];
  ok(d1.ok && d1.by === "DeepL" && d1.text === "<DL EN-US> Czy możesz zdjąć mi obrożę?" && d1.from === "pl", "DeepL with your key: English as in the US, and it names the language", d1);
  ok(dq.u === "https://api-free.deepl.com/v2/translate" && dq.o.headers.Authorization === "DeepL-Auth-Key " + DL_FREE && dq.o.method === "POST" && dq.o.credentials === "omit" && !/obro/.test(dq.u), "a free-plan key goes to DeepL's free address, the key in its header, the words in the body", dq.u);
  keys.deepl = { key: DL_FREE.replace(":fx", "") };
  await O.translate("Dzień dobry", "pl", "zh-Hant", "deepl");
  const dq2 = seen[seen.length - 1], db2 = JSON.parse(dq2.o.body);
  ok(dq2.u === "https://api.deepl.com/v2/translate" && db2.target_lang === "ZH-HANT" && db2.source_lang === "PL", "a Pro key goes to DeepL's own address, with DeepL's names for the languages", { u: dq2.u, db2 });
  const m1 = await O.translate("Kumusta ka?", "", "en", "microsoft");
  const mq = seen[seen.length - 1];
  ok(m1.ok && m1.by === "Microsoft" && m1.from === "tl" && /to=en/.test(mq.u) && !/from=/.test(mq.u) && mq.o.headers["Ocp-Apim-Subscription-Key"] === MS_KEY && mq.o.headers["Ocp-Apim-Subscription-Region"] === "westeurope", "Microsoft with your key and its region; Filipino comes back as Tagalog", { m1, u: mq.u });
  ok(!/Kumusta/.test(mq.u), "...the words in the body there too");
  // a wrong key: said, then Google does the line (and says it stood in), and rests that key ten minutes
  dlStatus = 403;
  const n0 = seen.length, d2 = await O.translate("Jestem zmęczona", "pl", "en", "deepl");
  ok(d2.ok && d2.by === "Google" && d2.instead === "DeepL" && /key isn't right/.test(d2.insteadWhy) && seen.length === n0 + 2, "a key DeepL turns down: Google does the line, and the line says why", d2);
  const n1 = seen.length, d3 = await O.translate("Idę spać", "pl", "en", "deepl");
  ok(d3.ok && d3.by === "Google" && seen.length === n1 + 1, "...and DeepL isn't asked again for a while", d3);
  // used up (456): Google does the lines
  dlStatus = 456; const O2 = createOnline({ fetchImpl: net, keyOf: async (k) => keys[k] || null });
  const d4 = await O2.translate("Dobranoc", "pl", "en", "deepl");
  ok(d4.ok && d4.by === "Google" && /used up/.test(d4.insteadWhy), "this month's DeepL used up: Google does the lines", d4);
  // no key yet
  dlStatus = 200; keys = {};
  const d5 = await O2.translate("Hej", "pl", "en", "microsoft");
  ok(d5.ok && d5.by === "Google" && /no Microsoft key/.test(d5.insteadWhy), "no key yet: Google does it, and says so", d5);
  ok(!(await O2.test("deepl")).ok, "Test with no key says there isn't one");
  keys = { deepl: { key: DL_FREE } };
  const tt = await O2.test("deepl");
  ok(tt.ok && /^<DL DE> Good morning/.test(tt.text), "Test sends one made-up line through DeepL alone", tt);
  msStatus = 401; keys.microsoft = { key: MS_KEY, region: "" };
  const tm = await O2.test("microsoft");
  ok(!tm.ok && /401/.test(tm.why), "Test says plainly when Microsoft turns the key down", tm);
  // the same line through another service isn't taken from the first's memory
  const g1 = await O2.translate("Czy możesz zdjąć mi obrożę?", "", "en");
  ok(g1.ok && g1.by === "Google", "Google's and DeepL's answers are remembered apart", g1);
}

// ── (v0.18) the keys, locked away (trkeys.js) with a stand-in for the computer's safe storage ──
{
  const { createTrKeys } = require("../src/main/trkeys.js");
  const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bcc-trkeys-"));
  const safe = { isEncryptionAvailable: () => true, encryptStringAsync: async (s) => Buffer.from("LOCKED:" + Buffer.from(s).toString("hex")), decryptStringAsync: async (b) => Buffer.from(String(b).slice(7), "hex").toString() };
  const K = createTrKeys(dir, safe);
  const bad = await K.set("deepl", "not a key");
  ok(!bad.ok && /doesn't look like/.test(bad.why), "something that isn't a DeepL key isn't kept", bad);
  ok(!(await K.set("yandex", "x")).ok, "only DeepL and Microsoft");
  const DL = "0f0e0d0c-1111-2222-3333-444455556666:fx";
  const s1 = await K.set("deepl", "  " + DL + " ");
  ok(s1.ok && s1.info.deepl.tail === "6:fx" && s1.info.deepl.free === true && !JSON.stringify(s1.info).includes("0f0e0d0c"), "a key is kept; the settings only see its last four letters and its plan", s1.info);
  const MS = "b".repeat(84);
  ok(!(await K.set("microsoft", MS, "west europe!")).ok, "a region that isn't one is turned down");
  ok((await K.set("microsoft", MS, "WestEurope")).ok, "a Microsoft key and region are kept");
  await new Promise((r) => setTimeout(r, 120));
  const raw = fs.readFileSync(path.join(dir, "trkeys.json"), "utf8");
  const onDisk = JSON.parse(raw || "{}");
  ok(!raw.includes("0f0e0d0c") && !raw.includes(MS) && Buffer.from(onDisk.deepl.secret, "base64").toString().startsWith("LOCKED:"), "on disk the keys are only locked, never plain", raw.slice(0, 80));
  const K2 = createTrKeys(dir, safe);
  const g = await K2.get("deepl"), gm = await K2.get("microsoft");
  ok(g && g.key === DL && gm && gm.key === MS && gm.region === "westeurope", "after a restart they unlock for the translator", { g: !!g, gm: !!gm });
  ok((await K2.set("deepl", "")).ok && !K2.info().deepl && (await K2.get("deepl")) === null, "Remove takes it away");
  const K3 = createTrKeys(fs.mkdtempSync(path.join(os.tmpdir(), "bcc-trkeys-")), { isEncryptionAvailable: () => false });
  const nl = await K3.set("deepl", DL);
  ok(!nl.ok && /can't lock/.test(nl.why), "with nothing to lock it with, a key isn't kept at all", nl);
}

// ── (v0.16) what you type, in someone else's language: the panel's part (chattr.js) with a stand-in translator ──
{
  const vm = require("node:vm");
  const win = { BccLangs: require("../src/translate/langs.js"), BccDetect: require("../src/translate/detect.js") };
  vm.runInNewContext(fs.readFileSync(new URL("../src/launcher/chattr.js", import.meta.url), "utf8"), { window: win, Node: class {}, document: { querySelectorAll: () => [] }, console });
  const prefs = { translate: { on: true, to: "en", mark: true, how: "local", sendIn: {} } };
  const asked = [];
  const langs = win.BccLangs.CODES.filter((c) => c !== "en").map((c) => ({ code: c, into: { pair: c + "_en", got: c === "ru" || c === "de" }, out: { pair: "en_" + c, got: c === "ru" } }));
  let say = (a) => ({ ok: true, text: "[" + a[2] + "] " + a[0] });
  const ask = async (name, ...a) => { asked.push([name, ...a]); if (name === "tr-langs") return langs; if (name === "tr-text") return say(a); return null; };
  const h = (tag, attrs, ...kids) => ({ tag, attrs, kids });
  const T = win.BccTr.createTr({ ask, prefs: () => prefs, h });
  T.refresh(); await new Promise((r) => setTimeout(r, 10));
  ok(T.langs() && T.langs().length === 57 && T.can("en", "ru") && !T.can("en", "fr") && !T.online(), "on this computer, the panel knows which languages it can write in");
  const o1 = await T.out("hello there, my friend", "ru");
  ok(o1.ok && o1.text === "[ru] hello there, my friend 🌐" && o1.orig === "hello there, my friend", "a line goes in their language, ending with 🌐", o1);
  ok((await T.out("*smiles at you warmly", "ru")).text === "*[ru] smiles at you warmly 🌐", "an emote keeps its star");
  ok((await T.out("**waves to everyone", "ru")).text === "**[ru] waves to everyone 🌐", "...and two stars");
  ok((await T.out("(brb, getting coffee)", "ru")).text === "([ru] brb, getting coffee) 🌐", "OOC keeps its brackets");
  ok((await T.out("I'm happy :)", "ru")).text === "[ru] I'm happy :) 🌐", "a smiley at the end stays in the line");
  const n0 = asked.length;
  for (const c of ["/me waves", ".bcx help", "!roll 2d6"]) ok((await T.out(c, "ru")).text === c, "a command goes as it is: " + c);
  ok((await T.out("https://example.com/x.png", "ru")).same && (await T.out(":) <3", "ru")).same, "a link or a smiley alone goes as it is");
  ok(asked.length === n0, "...without asking the translator");
  const miss = await T.out("good morning everyone", "fr");
  ok(!miss.ok && JSON.stringify(miss.need) === '["en_fr"]' && /French/.test(miss.why), "a language not on the computer yet: nothing goes, and it says what's needed", miss);
  prefs.translate.mark = false;
  ok((await T.out("see you tomorrow", "ru")).text === "[ru] see you tomorrow", "the 🌐 at the end can be left off");
  prefs.translate.mark = true;
  ok((await T.out("hello", "en")).same, "your own language goes as it is");
  // your own lines as the game shows them
  const mk = (t) => "TEXT:" + t;
  const m1 = T.mine("[ru] hello there, my friend 🌐", mk);
  ok(m1 && m1.tag === "span" && JSON.stringify(m1).includes("hello there, my friend") && JSON.stringify(m1).includes("🌐"), "your own line that went translated gets 🌐 (and knows what you typed)");
  ok(T.mine("Hosty [ru] smiles at you warmly", mk).tag === "span", "...an emote too, with your name in front");
  ok(T.mine("just a line I typed", mk) === "TEXT:just a line I typed", "a line that went as you typed it is left alone");
  // which language someone writes in
  ok(T.guess(["Привет, как дела? Я очень устала сегодня"], 1) === "ru", "someone writing in Russian is spotted");
  ok(T.guess(["Привет, как дела? Я очень устала сегодня"], 2) === "", "...a room needs more than one line");
  ok(T.guess(["Good morning everyone, is the trough full yet?", "I think she went to the barn"], 1) === "", "English (yours) is never suggested");
  ok(T.guess(["Guten Morgen, wie geht es dir heute?", "Das ist sehr schön, danke!", "Привет, как дела? Я очень устала сегодня"], 2) === "de", "the language most of their lines are in");
  // a German speaker writing to someone in Russian goes German → English → Russian
  prefs.translate.to = "de";
  ok(JSON.stringify(T.route("de", "ru")) === '["de_en","en_ru"]' && T.can("de", "ru"), "from another language of your own, through English");
  ok((await T.out("Ich bin gleich wieder da", "ru")).text === "[ru] Ich bin gleich wieder da 🌐" && asked.some((x) => x[0] === "tr-text" && x[2] === "de" && x[3] === "ru"), "...asked from German into Russian");
  prefs.translate.to = "en";
  // (v0.17) online: any language, nothing to get; Google tells the language of a line it's sent
  prefs.translate.how = "online";
  ok(T.online() && T.can("en", "fr") && T.can("en", "ja") && T.can("en", "sw"), "online, it can write in any language");
  ok((await T.out("good morning everyone", "fr")).text === "[fr] good morning everyone 🌐", "...a line goes in French with nothing got");
  say = (a) => ({ ok: true, text: "Hello, how are you? I'm very tired today", from: "ru" });
  const line = "Привет, как дела? Я очень устала сегодня";
  T.words(line, mk); await new Promise((r) => setTimeout(r, 20));
  const w2 = JSON.stringify(T.words(line, mk));
  ok(w2.includes("Hello, how are you?") && w2.includes("by Google") && w2.includes("Russian"), "a line in Russian comes in in English, translated by Google", w2.slice(0, 300));
  const q = asked.filter((x) => x[0] === "tr-text" && x[1] === line);
  ok(q.length === 1 && q[0][2] === "", "...Google told its language itself (online, the line goes without one)", q);
  ok(T.words("Good morning everyone, is the trough full yet?", mk) === "TEXT:Good morning everyone, is the trough full yet?" && !asked.some((x) => x[1] === "Good morning everyone, is the trough full yet?"), "English chat never goes to Google");
  say = (a) => ({ ok: true, text: a[0], from: "en" });
  const odd = "Guten Morgen, wie geht es dir heute? Ich bin noch müde.";
  T.words(odd, mk); await new Promise((r) => setTimeout(r, 20));
  const w3 = JSON.stringify(T.words(odd, mk));
  ok(w3.includes("TEXT:" + odd) && !w3.includes("🌐"), "a line Google says is in yours already is shown as it is", w3);
  // a longer line the spotter can't place goes online too (Google tells); English never does
  say = (a) => ({ ok: true, text: "How are you? I am fine, thank you very much.", from: "sw" });
  const swl = "Habari yako? Mimi ni mzima, asante sana. Ninapenda kucheza na marafiki zangu.";
  T.words(swl, mk); await new Promise((r) => setTimeout(r, 20));
  const w4 = JSON.stringify(T.words(swl, mk));
  ok(w4.includes("How are you?") && w4.includes("Swahili"), "a line in Swahili (which the spotter can't place) is translated, and named by what Google says", w4.slice(0, 300));
  for (const t of ["I think she went to the barn a few minutes ago", "Could somebody please refill the water trough when you get a chance?"]) T.words(t, mk);
  await new Promise((r) => setTimeout(r, 20));
  ok(!asked.some((x) => /barn a few|water trough/.test(x[1] || "")), "...longer English lines still never go");
  prefs.translate.how = "local";
}

// ── (v0.19) the farm's studio as a pack (studiopack.js): fetched, checked file by file, swapped in whole, run fenced ──
{
  const { createStudioPack, readManifest, fencedArgs, fencedEnv } = require("../src/main/studiopack.js");
  const crypto = require("node:crypto"), http = require("node:http"), { spawn } = require("node:child_process");
  const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
  // a stand-in pack: a little studio that answers like the real one, and tells what the fence let it do
  const SERVER = `import { createServer } from "node:http"; import fs from "node:fs"; import os from "node:os"; import path from "node:path";
const DATA = process.env.FARM_STUDIO_DATA, port = Number(process.argv[3]), tries = {};
const tryIt = (name, f) => { try { f(); tries[name] = "allowed"; } catch (e) { tries[name] = e.code || e.message; } };
tryIt("readHome", () => fs.readdirSync(os.homedir()));
tryIt("writeOutside", () => fs.writeFileSync(path.join(DATA, "..", "escaped.txt"), "x"));
tryIt("writeData", () => fs.writeFileSync(path.join(DATA, "kept.txt"), "x"));
tryIt("readOwn", () => fs.readFileSync(new URL(import.meta.url)));
tryIt("program", () => { const cp = process.getBuiltinModule("node:child_process"); cp.execFileSync(process.execPath, ["-e", "1"]); });
tryIt("writeOwn", () => fs.writeFileSync(new URL("./changed.txt", import.meta.url), "x"));
tries.env = Object.keys(process.env).filter((k) => /SECRET/.test(k));
createServer((req, res) => { if (req.url.startsWith("/__studio/fits/")) return res.end("null"); res.end(JSON.stringify(tries)); }).listen(port, "127.0.0.1");
`;
  const mkPack = (version, extra) => {
    const files = { "studio/server.mjs": SERVER, "studio/web/page.html": "<p>studio " + version + "</p>", ...(extra || {}) };
    const m = { name: "B&B Farm studio", version, hash: sha(version + JSON.stringify(Object.keys(files))).slice(0, 16), run: "studio/server.mjs", files: {} };
    for (const [n, t] of Object.entries(files)) m.files[n] = { sha256: sha(Buffer.from(t)), size: Buffer.byteLength(t) };
    return { m, files };
  };
  let site = mkPack("1.0.0"), fetched = [];
  const fakeFetch = async (url) => {
    const rel = decodeURIComponent(String(url).replace(/^https:\/\/x\.test\/pack\//, "").replace(/\?.*$/, "")); fetched.push(rel);
    const body = rel === "manifest.json" ? JSON.stringify(site.m) : site.files[rel];
    if (body == null) return { ok: false, status: 404, text: async () => "", arrayBuffer: async () => new ArrayBuffer(0) };
    const b = Buffer.from(body); return { ok: true, status: 200, text: async () => b.toString(), arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.length) };
  };
  // the list is checked before anything in it is fetched
  const good = mkPack("1.0.0").m;
  ok(readManifest(JSON.stringify(good)).count === 2, "a good pack list reads");
  for (const [why, bad] of [["a file climbing out", { ...good, files: { ...good.files, "../evil.js": good.files["studio/server.mjs"] } }],
    ["an absolute path", { ...good, files: { "/etc/x": good.files["studio/server.mjs"], ...good.files } }],
    ["a backslash path", { ...good, files: { ...good.files, "studio\\x.js": good.files["studio/server.mjs"] } }],
    ["a wrong fingerprint", { ...good, files: { ...good.files, "a.js": { sha256: "xyz", size: 1 } } }],
    ["a huge file", { ...good, files: { ...good.files, "big.bin": { sha256: "a".repeat(64), size: 99 * 1048576 } } }],
    ["something else to run", { ...good, run: "evil.mjs" }],
    ["no fingerprint", { ...good, hash: "" }]]) {
    let threw = false; try { readManifest(JSON.stringify(bad)); } catch (e) { threw = true; }
    ok(threw, "a pack list with " + why + " is turned down");
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bcc-pack-"));
  const P = createStudioPack({ dir, fetchImpl: fakeFetch, base: "https://x.test/pack/" });
  ok(!P.info().have && P.current() === null, "no pack till it's turned on");
  const g1 = await P.get();
  ok(g1.ok && g1.version === "1.0.0" && P.info().have && P.info().count === 2, "Turn it on: the pack comes and is checked", g1);
  const cur1 = P.current();
  ok(cur1 && fs.readFileSync(path.join(cur1.dir, "studio/web/page.html"), "utf8").includes("1.0.0") && fs.existsSync(path.join(cur1.dir, "manifest.json")), "...into its own folder, with its list");
  fetched = []; const g1b = await P.get();
  ok(g1b.ok && g1b.same && fetched.length === 1, "the same pack again: only the list is read", fetched);
  // a newer one: what didn't change is copied, not fetched; a file that doesn't match its list stops the whole swap
  site = mkPack("1.0.1", { "studio/web/new.js": "// new" });
  ok((await P.check()).newer === true && P.info().newer, "a newer one is seen");
  const tampered = JSON.parse(JSON.stringify(site)); tampered.files["studio/web/new.js"] = "// changed on the way";
  const real = site; site = tampered; fetched = [];
  const gBad = await P.get();
  ok(!gBad.ok && /didn't match/.test(gBad.why) && P.current().version === "1.0.0" && !fs.readdirSync(path.join(dir, "studio-pack")).some((n) => n.endsWith(".part")), "a file that doesn't match its list: nothing changes, nothing half-done is left", gBad);
  site = real; fetched = [];
  const g2 = await P.get();
  ok(g2.ok && g2.version === "1.0.1" && g2.was === "1.0.0" && P.current().version === "1.0.1", "the newer one swaps in whole", g2);
  ok(fetched.includes("studio/web/new.js") && !fetched.includes("studio/server.mjs"), "...fetching only what changed", fetched);
  await P.tidy();
  ok(fs.readdirSync(path.join(dir, "studio-pack")).sort().join() === [P.current().hash, "current.json"].sort().join(), "the old pack is tidied away");
  // run it as tools.js does: the client's Node, fenced
  const data = P.dataDir(); fs.mkdirSync(data, { recursive: true });
  const port = 47900 + Math.floor(Math.random() * 90);
  process.env.BCC_TEST_SECRET = "x";
  const child = spawn(process.execPath, fencedArgs(P.current().dir, data, port), { cwd: data, env: fencedEnv(data), stdio: ["ignore", "pipe", "pipe"] });
  let log = ""; child.stderr.on("data", (b) => (log += b));
  let tries = null;
  for (let i = 0; i < 50 && !tries; i++) {
    await new Promise((r) => setTimeout(r, 150));
    tries = await new Promise((done) => http.get({ host: "127.0.0.1", port, path: "/report" }, (res) => { let s = ""; res.on("data", (c) => (s += c)); res.on("end", () => { try { done(JSON.parse(s)); } catch (e) { done(null); } }); }).on("error", () => done(null)));
  }
  child.kill(); delete process.env.BCC_TEST_SECRET;
  ok(tries && tries.readOwn === "allowed" && tries.writeData === "allowed", "the fenced studio reads its own folder and saves in its data folder", tries || log.slice(-300));
  ok(tries && tries.readHome === "ERR_ACCESS_DENIED", "...but can't read your home folder", tries);
  ok(tries && tries.writeOutside === "ERR_ACCESS_DENIED" && !fs.existsSync(path.join(data, "..", "escaped.txt")), "...nor write outside its data folder", tries);
  ok(tries && tries.writeOwn === "ERR_ACCESS_DENIED", "...nor change its own files", tries);
  ok(tries && tries.program === "ERR_ACCESS_DENIED", "...nor start another program", tries);
  ok(tries && Array.isArray(tries.env) && tries.env.length === 0, "...and doesn't get the client's whole environment", tries);
  const rm = await P.remove();
  ok(rm.ok && !P.info().have && fs.existsSync(path.join(data, "kept.txt")), "Turn it off: the pack goes, what was saved in it stays");
}

// (v0.20) whatever the chat window asks of the client, the client lets it ask (the second way in's panel couldn't
// before: "srv-door" wasn't on the list, so a detached chat window showed the door off and couldn't turn it on)
{
  const mainSrc = fs.readFileSync(new URL("../src/main/main.js", import.meta.url), "utf8");
  const allowed = new Set((/const CHAT_ASKS = new Set\(\[([\s\S]*?)\]\)/.exec(mainSrc) || [, ""])[1].match(/"[a-z0-9-]+"/g).map((s) => s.slice(1, -1)));
  const own = new Set([...mainSrc.matchAll(/ipcMain\.handle\("L:([a-z0-9-]+)"/g)].map((m) => m[1]));
  const onlyDockedOrPhone = new Set(["chat-hide", "chat-pop"]);
  const missing = [];
  for (const f of ["chatcore.js", "media.js", "players.js", "chatsrv.js", "chattr.js", "chatui.js", "chatwin.js"]) {
    const s = fs.readFileSync(new URL("../src/launcher/" + f, import.meta.url), "utf8");
    for (const m of s.matchAll(/bcc\.ask\("([a-z0-9-]+)"/g)) if (!allowed.has(m[1]) && !own.has(m[1]) && !onlyDockedOrPhone.has(m[1])) missing.push(f + ": " + m[1]);
  }
  ok(allowed.size > 20 && !missing.length, "the chat window may ask everything its own pages ask (the second way in's panel too)", missing);
}

// ── (v0.20) Cloudflare's tunnel (tunnel.js), and knocks a host can see, with plain reasons when they can't get in ──
{
  const { createTunnel, assetFor, readRelease, URL_RE } = require("../src/main/tunnel.js");
  const { createServers } = require("../src/main/servers.js");
  const crypto = require("node:crypto"), http = require("node:http"), { EventEmitter } = require("node:events"), { Readable } = require("node:stream");
  const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
  const until = async (f, ms = 4000) => { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) return false; await new Promise((r) => setTimeout(r, 10)); } return true; };
  ok(assetFor("win32", "x64") === "cloudflared-windows-amd64.exe" && assetFor("win32", "arm64") === "cloudflared-windows-amd64.exe" && assetFor("darwin", "arm64") === "cloudflared-darwin-arm64.tgz"
    && assetFor("darwin", "x64") === "cloudflared-darwin-amd64.tgz" && assetFor("linux", "arm64") === "cloudflared-linux-arm64" && assetFor("android", "arm64") === "", "the tunnel: Cloudflare's file for each kind of computer (none for phones)");
  const prog = crypto.randomBytes(2 * 1048576 + 17), WIN = "cloudflared-windows-amd64.exe";
  const rel = (o = {}, name = WIN) => ({ tag_name: "2026.12.2", assets: [{ name, size: prog.length, digest: "sha256:" + sha(prog), browser_download_url: "https://github.com/cloudflare/cloudflared/releases/download/2026.12.2/" + name, ...o }] });
  const bad = (o) => { try { readRelease(rel(o), WIN); return false; } catch (e) { return true; } };
  ok(bad({ digest: undefined }) && bad({ digest: "sha256:abc" }) && bad({ browser_download_url: "https://example.com/cloudflared.exe" }) && bad({ size: 10 }) && bad({ name: "other.exe" }),
    "...GitHub's record has to give a checksum, Cloudflare's own address and a sensible size");
  ok(readRelease(rel(), WIN).sha256 === sha(prog), "...and a good record reads");
  let body = prog; const asked = [];
  const fetchImpl = async (url) => { asked.push(url); if (url.startsWith("https://api.github.com/")) return { ok: true, status: 200, json: async () => rel() }; return { ok: true, status: 200, body: Readable.from([body.subarray(0, 1048576), body.subarray(1048576)]) }; };
  const kids = [];
  const spawnImpl = (exe, args, opts) => { const c = new EventEmitter(); c.stdout = new EventEmitter(); c.stderr = new EventEmitter(); Object.assign(c, { exe, args, opts, killed: false }); c.kill = () => { c.killed = true; setImmediate(() => c.emit("exit", null)); }; kids.push(c); return c; };
  const tdir = fs.mkdtempSync(path.join(os.tmpdir(), "bcc-test-"));
  const probes = [], probeSays = ["530", "530"];
  const TU = createTunnel({ dir: tdir, fetchImpl, spawnImpl, platform: "win32", arch: "x64", backoff: [30, 60], publishEvery: [20, 20],
    probe: async (host) => { probes.push(host); return probeSays.length ? probeSays.shift() : "up"; } });
  ok(TU.info().can && !TU.info().have && TU.start(5000).ok === false && TU.info().state === "need" && !kids.length, "...before it's downloaded nothing runs, and the panel's told it's needed");
  body = Buffer.concat([prog.subarray(0, prog.length - 1), Buffer.from([prog[prog.length - 1] ^ 1])]);
  const g1 = await TU.get();
  ok(!g1.ok && /checksum/.test(g1.why) && !TU.info().have && !fs.existsSync(path.join(tdir, "tunnel", "cloudflared.exe")) && !fs.existsSync(path.join(tdir, "tunnel", "cloudflared.exe.part")), "...a download that doesn't match GitHub's checksum isn't kept", g1);
  body = prog;
  const g2 = await TU.get();
  ok(g2.ok && TU.info().have && TU.info().version === "2026.12.2" && fs.readFileSync(path.join(tdir, "tunnel", "cloudflared.exe")).equals(prog), "...a good one is kept, in the client's own folder", g2);
  ok(asked.length === 4 && asked.every((u) => u.startsWith("https://api.github.com/repos/cloudflare/cloudflared/") || u.startsWith("https://github.com/cloudflare/cloudflared/releases/download/")), "...and nothing was asked of anywhere but Cloudflare's GitHub", asked);
  process.env.BCC_TEST_SECRET = "x";
  ok(TU.start(4321).ok && kids.length === 1, "...started, to the door's port");
  delete process.env.BCC_TEST_SECRET;
  const k1 = kids[0], home = path.join(tdir, "tunnel", "home");
  ok(k1.args.join(" ") === "tunnel --no-autoupdate --url http://127.0.0.1:4321" && k1.opts.env.HOME === home && k1.opts.env.USERPROFILE === home && !("BCC_TEST_SECRET" in k1.opts.env),
    "...as a quick tunnel to this computer, with a home of its own and not the client's whole environment", { args: k1.args, env: Object.keys(k1.opts.env) });
  k1.stderr.emit("data", "2026-12-30T10:00:00Z INF Requesting new quick Tunnel on trycloudflare.com...\n2026-12-30T10:00:01Z INF |  https://moo-barn-hay-loft.trycloudflare.com    |\n");
  ok(TU.info().state === "publishing" && TU.url === "", "...its address is read from what it says, but not given out while Cloudflare's still putting it up", TU.info());
  ok(await until(() => TU.info().state === "up") && TU.url === "https://moo-barn-hay-loft.trycloudflare.com" && probes.length === 3 && probes.every((p) => p === "moo-barn-hay-loft.trycloudflare.com"),
    "...given out once the door answers through Cloudflare (asked by name of Cloudflare's front door)", { probes, info: TU.info() });
  k1.stderr.emit("data", "2026-12-30T10:00:02Z ERR failed to sustain connection\n"); k1.emit("exit", 1);
  ok(TU.info().state === "down" && TU.url === "" && /failed to sustain/.test(TU.info().why), "...when it stops, the panel's told why", TU.info());
  ok(await until(() => kids.length === 2), "...and it starts again by itself");
  kids[1].stdout.emit("data", "https://second-try.trycloudflare.com\n");
  ok(await until(() => TU.url === "https://second-try.trycloudflare.com"), "...with its new address");
  TU.stop();
  ok(kids[1].killed && TU.info().state === "off" && TU.url === "", "...stopped: the program ends");
  // Cloudflare never routes it: after a while a new tunnel is asked for
  const kids3 = [];
  const TG = createTunnel({ dir: tdir, fetchImpl, spawnImpl: (...a) => { const c = spawnImpl(...a); kids3.push(c); return c; }, platform: "win32", arch: "x64", backoff: [30, 60],
    publishEvery: [10], publishGiveUp: 60, probe: async () => "530" });
  TG.start(4321); kids3[0].stdout.emit("data", "https://never-routed.trycloudflare.com\n");
  ok(await until(() => kids3[0].killed && TG.info().state === "down") && /didn't put its address up/.test(TG.info().why) && TG.url === "", "...if Cloudflare never routes the address, it's let go, and the panel's told why", TG.info());
  ok(await until(() => kids3.length === 2), "...and a new one's asked for");
  TG.stop();
  ok(URL_RE.exec("x https://ab-cd.trycloudflare.com.example.net/") [0] === "https://ab-cd.trycloudflare.com" && !URL_RE.test("https://example.net/trycloudflare.com"), "...only a trycloudflare.com address is ever taken from it");
  // a Mac's comes packed
  const ddir = fs.mkdtempSync(path.join(os.tmpdir(), "bcc-test-")), MAC = "cloudflared-darwin-arm64.tgz";
  const TM = createTunnel({ dir: ddir, platform: "darwin", arch: "arm64", spawnImpl,
    fetchImpl: async (u) => (u.startsWith("https://api.github.com/") ? { ok: true, json: async () => rel({}, MAC) } : { ok: true, body: Readable.from([prog]) }),
    untar: async (file, into) => { ok(fs.readFileSync(file).equals(prog), "...a Mac's packed one is unpacked only after it's checked"); fs.writeFileSync(path.join(into, "cloudflared"), "#!/bin/sh\n"); } });
  const gm = await TM.get();
  ok(gm.ok && fs.readFileSync(path.join(ddir, "tunnel", "cloudflared"), "utf8") === "#!/bin/sh\n" && !fs.existsSync(path.join(ddir, "tunnel", "cloudflared.part")) && !fs.existsSync(path.join(ddir, "tunnel", "unpack")), "...and kept as the program", gm);
  // one left running by a client that was ended without stopping it (a crash): ended at the next start, but only if
  // that process number is still cloudflared
  const kids2 = [], killed = [];
  const spawn2 = (exe, args, opts) => { const c = spawnImpl(exe, args, opts); c.pid = 4242; kids2.push(c); return c; };
  const T2 = createTunnel({ dir: tdir, fetchImpl, spawnImpl: spawn2, platform: "win32", arch: "x64", backoff: [30, 60] });
  T2.start(4321);
  ok(JSON.parse(fs.readFileSync(path.join(tdir, "tunnel", "running.json"), "utf8")).pid === 4242, "...it remembers which program it started");
  const T3 = createTunnel({ dir: tdir, platform: "win32", arch: "x64", procName: async (pid) => (pid === 4242 ? "cloudflared.exe" : ""), killImpl: (pid) => killed.push(pid) });
  ok((await T3.leftover) === true && killed.join() === "4242", "...the next start ends one left running from before");
  const T4 = createTunnel({ dir: tdir, platform: "win32", arch: "x64", procName: async () => "notepad.exe", killImpl: (pid) => killed.push(pid) });
  ok((await T4.leftover) === false && killed.length === 1, "...never a program that's taken that number since");
  T2.stop();
  ok(!fs.existsSync(path.join(tdir, "tunnel", "running.json")), "...and forgets it once it's stopped it itself");
  const T5 = createTunnel({ dir: tdir, platform: "win32", arch: "x64", procName: async () => "cloudflared.exe", killImpl: (pid) => killed.push(pid) });
  ok((await T5.leftover) === false && killed.length === 1, "...so there's nothing to end next time");
  await TU.remove();
  ok(!TU.info().have && !fs.existsSync(path.join(tdir, "tunnel")), "...taken away: the program's gone");

  // two clients: a host and a member (the game's part stood in for, as in the v0.14 test)
  const free = await new Promise((res) => { const s = http.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bcc-test-"));
  const S = {}, peer = { A: { me: 100, name: "Hosty", acct: "h1" }, B: { me: 200, name: "Pip", acct: "m1" }, C: { me: 300, name: "Fern", acct: "m2" }, D: { me: 700, name: "Gus", acct: "m3" } };
  let direct = true, doorAt = ""; const signals = [], emits = [];
  const net = (who) => () => {
    setImmediate(() => S[who].fromNet("ready", {}));
    return { isDestroyed: () => false, destroy() {}, webContents: { isLoading: () => false, send(_c, type, d) {
      if (type === "dial") setImmediate(() => S[who].fromNet("signal", { key: d.key, kind: "offer", sdp: "offer-sdp" }));
      if (type === "offer") { setImmediate(() => S[who].fromNet("signal", { key: d.key, kind: "answer", sdp: "answer-sdp" })); if (!direct) setTimeout(() => S[who].fromNet("closed", { key: d.key, why: "failed" }), 90); }
      if (type === "answer") { if (direct) setImmediate(() => { S[who].fromNet("open", { key: d.key }); const o = other(who, d.key); S[o[0]].fromNet("open", { key: o[1] }); }); else setTimeout(() => S[who].fromNet("closed", { key: d.key, why: "failed" }), 40); }
      if (type === "send") { const o = other(who, d.key); setImmediate(() => S[o[0]].fromNet("data", { key: o[1], text: d.text })); }
      if (type === "close") setImmediate(() => S[who].fromNet("closed", { key: d.key, why: "closed here" }));
    } } };
  };
  // (what the direct connection would carry: the member's key and the host's for the same pair)
  const other = (who, key) => { const [side, , n] = key.split("|");
    if (side === "m") return ["A", "h|h1|" + peer[who].me];
    const T2 = Object.keys(peer).find((k) => peer[k].me === Number(n)); return [T2, "m|" + peer[T2].acct + "|100"]; };
  let fakeHold = false;
  const fake = (() => { let url = "", started = 0, stops = 0; const w = new Set();
    const info = () => ({ can: true, name: WIN, have: true, version: "2026.12.2", state: url ? "up" : "off", url, latest: null, newer: false, busy: false, progress: 0, error: "", why: "" });
    return { info, watch: (f) => w.add(f), start(p) { started = p; setTimeout(() => { if (fakeHold) return; url = "https://moo-barn.trycloudflare.com"; for (const f of w) f(info()); }, 20); return { ok: true }; },
      stop() { if (started) stops++; started = 0; url = ""; }, get url() { return url; }, get started() { return started; }, get stops() { return stops; },
      check: async () => ({}), get: async () => ({ ok: true }), remove: async () => ({ ok: true }) }; })();
  const mkS = (who, tunnel) => {
    const P = peer[who];
    const x = createServers({ dir: path.join(dir, who), games: { all: () => [], get: () => ({}) }, me: () => ({ member: P.me, name: P.name }), emit: (e) => emits.push({ who, ...e }), log: () => {}, netWindow: net(who), tunnel,
      doorOpts: { upnp: false, stun: false, wait: 150, knockGap: 0, urls: (p) => [doorAt || "ws://127.0.0.1:" + p + "/bcc"] } });
    x.__loop(async (acct, to, data) => { signals.push({ from: who, data }); const T2 = Object.keys(peer).find((k) => peer[k].me === to);
      setImmediate(() => S[T2].fromGame(peer[T2].acct, { from: P.me, name: P.name, black: false, d: JSON.parse(JSON.stringify(data)) })); return { ok: true, how: "room" }; });
    return x;
  };
  S.A = mkS("A", fake); S.B = mkS("B", null);
  await S.A.__me("h1", 100, "Hosty"); await S.B.__me("m1", 200, "Pip");
  S.A.host("h1", "The Barn");
  // knocking, with no second way in, between two homes that can't meet
  direct = false;
  S.B.join("m1", 100, "hi");
  ok(await until(() => (S.A.get("h1", 100).knocks || []).some((k) => k.mn === 200 && k.state === "connecting")), "a knock the host's client heard shows on the host's side while it connects", S.A.get("h1", 100).knocks);
  ok(emits.some((e) => e.who === "A" && e.knock && e.knock.member === 200 && e.knock.name === "Pip"), "...and the host's window is told someone's knocking (for a note on screen)");
  ok(S.A.list("h1")[0].knocks === 1, "...counted on the server's button");
  ok(await until(() => (S.B.get("m1", 100) || {}).status === "off"), "two homes that can't meet: the member's knock ends");
  await until(() => (S.A.get("h1", 100).knocks || []).some((k) => k.mn === 200 && k.state === "failed"));
  const Bv = S.B.get("m1", 100), Ak = S.A.get("h1", 100).knocks.find((k) => k.mn === 200);
  ok(Bv.cant === "nodoor" && /couldn't connect directly, and the host has no second way in/.test(Bv.why), "...and the member's told why, plainly (no second way in)", { cant: Bv.cant, why: Bv.why });
  ok(Ak && Ak.state === "failed" && /your second way in is off/.test(Ak.why) && S.A.list("h1")[0].knocks === 0, "...and so is the host, with what would help", Ak);
  // the same, getting in: the knock clears and the ask shows
  direct = true;
  S.B.act("m1", 100, { t: "retry" });
  ok(await until(() => (S.B.get("m1", 100) || {}).status === "waiting"), "when it connects: asked to wait");
  ok(await until(() => !(S.A.get("h1", 100).knocks || []).length && S.A.list("h1")[0].asks === 1), "...the knock's gone from the host's list, and the ask counts on the server's button", { k: S.A.get("h1", 100).knocks, l: S.A.list("h1")[0] });
  S.A.act("h1", 100, { t: "let", member: 200, yes: true });
  ok(await until(() => S.B.get("m1", 100).status === "in") && S.A.list("h1")[0].asks === 0, "let in");
  // the second way in, through the tunnel
  ok(S.A.doorSet({ on: true, port: free, tunnel: true }).ok, "the host turns on the second way in through Cloudflare's tunnel");
  await S.A.doorSync();
  ok(await until(() => (S.A.doorGet().info.urls || [])[0] === "wss://moo-barn.trycloudflare.com/bcc"), "...members are given Cloudflare's address for the door", S.A.doorGet().info);
  const DG = S.A.doorGet();
  ok(DG.info.router === "tunnel" && DG.info.urls.length === 1 && fake.started === free && DG.tunnel && DG.tunnel.state === "up", "...only that one (never the home's), with the tunnel led to the door", DG);
  ok(await new Promise((res) => http.get("http://127.0.0.1:" + free + "/", (r) => { r.resume(); res(r.statusCode === 404); }).on("error", () => res(false))), "...and the door is open on this computer");
  signals.length = 0;
  S.B.act("m1", 100, { t: "forget" }); S.B.join("m1", 100, "again");
  ok(await until(() => signals.some((s) => s.from === "A" && s.data.k === "answer")), "a new knock is answered");
  const ans = signals.find((s) => s.from === "A" && s.data.k === "answer");
  ok(ans && Array.isArray(ans.data.w) && ans.data.w.join() === "wss://moo-barn.trycloudflare.com/bcc", "...with the tunnel's address in it, and nothing of the home's", ans && ans.data.w);
  S.A.doorSet({ tunnel: false }); await S.A.doorSync();
  ok(fake.stops >= 1 && fake.started === 0 && S.A.doorGet().info.urls[0] === "ws://127.0.0.1:" + free + "/bcc" && S.A.doorGet().info.router !== "tunnel", "the tunnel turned off: it stops, and the door's back to the home's way", S.A.doorGet().info);
  // a member who can't reach the second way in either
  S.A.doorSet({ on: true, tunnel: false }); await S.A.doorSync();
  const S2 = mkS("C", null); S.C = S2;
  await S2.__me("m2", 300, "Fern");
  const shut = await new Promise((res) => { const s = http.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });
  doorAt = "ws://127.0.0.1:" + shut + "/bcc";   // (members are given an address nobody answers at)
  await S.A.doorSync();
  direct = false;
  S2.join("m2", 100, "from far off");
  ok(await until(() => (S2.get("m2", 100) || {}).status === "off", 8000), "a member who can't reach the door either: the knock ends", { l: S2.get("m2", 100) && { st: S2.get("m2", 100).status, why: S2.get("m2", 100).why }, sig: signals.slice(-4).map((s) => s.from + ":" + s.data.k + ":" + JSON.stringify(s.data.w || "")), door: S.A.doorGet().info });
  ok(S2.get("m2", 100).cant === "door" && /nor through the host's second way in/.test(S2.get("m2", 100).why), "...and they're told it was tried", { cant: S2.get("m2", 100).cant, why: S2.get("m2", 100).why });
  ok(await until(() => (S.A.get("h1", 100).knocks || []).some((k) => k.mn === 300 && k.state === "door")), "...and the host sees them trying the door", S.A.get("h1", 100).knocks);
  // a knock while Cloudflare's still putting the tunnel's address up: nothing to give yet, and both sides are told why
  fakeHold = true; doorAt = "";
  S.A.doorSet({ tunnel: true }); await S.A.doorSync();
  await new Promise((r) => setTimeout(r, 60));
  ok(fake.started && !S.A.doorGet().info.urls.length, "while Cloudflare puts the tunnel's address up, members aren't given one", S.A.doorGet().info);
  const S4 = mkS("D", null); S.D = S4; await S4.__me("m3", 700, "Gus");
  signals.length = 0;
  S4.join("m3", 100, "early");
  ok(await until(() => (S4.get("m3", 100) || {}).status === "off", 8000), "a member knocking then: the knock ends");
  const a4 = signals.find((s) => s.from === "A" && s.data.k === "answer");
  ok(a4 && a4.data.wt === 1 && !a4.data.w, "...the host's answer says its tunnel's still starting (and gives no address)", a4 && a4.data);
  ok(S4.get("m3", 100).cant === "tunnel" && /tunnel was still starting/.test(S4.get("m3", 100).why), "...so they're told that, not that there's no second way in", { cant: S4.get("m3", 100).cant, why: S4.get("m3", 100).why });
  ok(await until(() => (S.A.get("h1", 100).knocks || []).some((k) => k.mn === 700 && k.state === "failed" && /tunnel wasn't up yet/.test(k.why))), "...and the host sees it was too early", S.A.get("h1", 100).knocks);
  S.A.stop(); S.B.stop(); S2.stop(); S4.stop();
  await new Promise((r) => setTimeout(r, 50));
  // the door's settings changed several times at once: one change after another, never two at the same time
  {
    const lines = [], d5 = fs.mkdtempSync(path.join(os.tmpdir(), "bcc-test-"));
    const p1 = await new Promise((res) => { const s = http.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });
    const p2 = await new Promise((res) => { const s = http.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });
    const H = createServers({ dir: d5, games: { all: () => [], get: () => ({}) }, me: () => ({ member: 100, name: "Hosty" }), emit: () => {}, log: (k, s) => lines.push(s), netWindow: net("A"),
      doorOpts: { bind: "127.0.0.1", upnp: false, stun: false, urls: (p) => ["ws://127.0.0.1:" + p + "/bcc"] } });
    await H.__me("h1", 100, "Hosty"); H.host("h1", "Busy Barn");
    H.doorSet({ on: true, port: p1 }); H.doorSet({ port: p2 });
    await Promise.all([H.doorSync(), H.doorSync(), H.doorSync()]);
    const opened = lines.filter((s) => /second way in is open/.test(s));
    ok(opened.length >= 1 && new Set(opened).size === opened.length && opened[opened.length - 1].includes(String(p2)) && H.doorGet().info.port === p2, "the door's settings changed several times at once: each change in turn, never two together", lines);
    H.stop();
  }
}

// ── (v0.21) a relay, for long distances (relay.js): the player's own Cloudflare key or relay server, given to the
// connections window before each new connection; which way a connection went; a test that asks the relay ──
{
  const { createRelay, readCf, ownUrls, STUN } = require("../src/main/relay.js");
  const { createServers } = require("../src/main/servers.js");
  const until = async (f, ms = 4000) => { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) return false; await new Promise((r) => setTimeout(r, 10)); } return true; };
  const safe = { isEncryptionAvailable: () => true, encryptStringAsync: async (s) => Buffer.from("LOCKED:" + Buffer.from(s).toString("hex")), decryptStringAsync: async (b) => Buffer.from(String(b).slice(7), "hex").toString() };
  ok(ownUrls("turn:relay.example.net:3478 turns:relay.example.net:443?transport=tcp").ok && !ownUrls("http://x.net").ok && !ownUrls("turn:x.net:53").ok && !ownUrls("").ok && !ownUrls("turn:a:1 turn:b:1 turn:c:1 turn:d:1 turn:e:1").ok,
    "a relay's own addresses: turn: or turns: only, never port 53, four at most");
  const cfAns = { iceServers: [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.cloudflare.com:53"] }, { urls: ["turn:turn.cloudflare.com:3478?transport=udp", "turn:turn.cloudflare.com:3478?transport=tcp", "turns:turn.cloudflare.com:5349?transport=tcp",
    "turn:turn.cloudflare.com:53?transport=udp", "turn:turn.cloudflare.com:80?transport=tcp", "turns:turn.cloudflare.com:443?transport=tcp"], username: "u".repeat(40), credential: "c".repeat(40) }] };
  const rc = readCf(cfAns);
  ok(rc && rc.urls.join() === "turn:turn.cloudflare.com:3478?transport=udp,turn:turn.cloudflare.com:3478?transport=tcp,turns:turn.cloudflare.com:443?transport=tcp" && rc.username.length === 40,
    "Cloudflare's answer: three of its relay addresses (UDP, TCP, and TLS on 443), never port 53", rc);
  ok(readCf({ iceServers: { urls: ["turn:turn.cloudflare.com:3478?transport=udp"], username: "abc", credential: "def" } }).urls.length === 1 && !readCf({ iceServers: [{ urls: ["turn:x:3478"] }] }) && !readCf(null),
    "...its older answer too; one with no pass in it gives nothing");
  const rdir = fs.mkdtempSync(path.join(os.tmpdir(), "bcc-test-"));
  let clock = 1000000, asked = [], answer = () => ({ ok: true, status: 201, json: async () => cfAns });
  const RL = createRelay({ dir: rdir, safeStorage: safe, now: () => clock, fetchImpl: async (url, o) => { asked.push({ url, o }); return answer(); } });
  ok(RL.info().kind === "off" && JSON.stringify(await RL.ice()) === JSON.stringify(STUN) && !asked.length, "no relay: just the usual address-finders, and nothing asked of anyone");
  ok(!(await RL.set({ kind: "cloudflare", id: "short", secret: "k1" + "x".repeat(40) })).ok && !(await RL.set({ kind: "cloudflare", id: "a".repeat(32) })).ok && !(await RL.set({ kind: "cloudflare" })).ok,
    "...a key ID that doesn't look like one, or no secret, isn't taken");
  const KID = "0123456789abcdef0123456789abcdef", SECRET = "k1" + "Zq9".repeat(20);
  const s1 = await RL.set({ kind: "cloudflare", id: KID, secret: SECRET });
  const settle = () => new Promise((r) => setTimeout(r, 90));   // (saves wait 50 ms)
  await settle(); const kept = fs.readFileSync(path.join(rdir, "relay.json"), "utf8");
  ok(s1.ok && s1.info.kind === "cloudflare" && s1.info.cf.tail === SECRET.slice(-4) && !JSON.stringify(s1.info).includes(SECRET) && !kept.includes(SECRET), "a Cloudflare key: kept locked, only its last four letters shown", s1.info);
  const i1 = await RL.ice();
  ok(asked.length === 1 && asked[0].url === "https://rtc.live.cloudflare.com/v1/turn/keys/" + KID + "/credentials/generate-ice-servers" && asked[0].o.method === "POST"
    && asked[0].o.headers.authorization === "Bearer " + SECRET && JSON.parse(asked[0].o.body).ttl === 86400, "...a pass is asked of Cloudflare only, with the key's secret, for a day", asked[0] && { url: asked[0].url, body: asked[0].o.body });
  ok(i1.length === 2 && i1[1].username === "u".repeat(40) && i1[1].urls.length === 3 && RL.info().ready, "...and the connections are given the relay with it");
  await RL.ice(); clock += 20 * 3600 * 1000; await RL.ice();
  ok(asked.length === 1, "...the pass is kept while it's good");
  clock += 3 * 3600 * 1000; const iR = await RL.ice(); await new Promise((r) => setTimeout(r, 20));
  ok(asked.length === 2 && iR.length === 2, "...and asked again before it runs out (the old one used meanwhile, so nobody waits)");
  answer = () => ({ ok: false, status: 401, json: async () => ({}) });
  const r2 = await RL.set({ kind: "cloudflare", id: KID, secret: "k1" + "Wrong".repeat(8) });
  const i2 = await RL.ice();
  ok(r2.ok && JSON.stringify(i2) === JSON.stringify(STUN) && /didn't accept that key/.test(RL.info().why), "a key Cloudflare won't take: no relay, and the panel's told why", RL.info());
  await RL.ice(); await RL.ice();
  ok(asked.length === 3, "...and Cloudflare isn't asked again straight away");
  answer = () => ({ ok: true, status: 201, json: async () => cfAns });
  ok((await RL.ice({ fresh: true })).length === 2 && asked.length === 4 && !RL.info().why, "...a test asks again at once");
  ok((await RL.set({ kind: "cloudflare", id: KID, secret: "" })).ok && (await RL.ice()).length === 2 && asked.length === 4, "...saving with the secret left blank keeps the one kept");
  ok(!(await RL.set({ kind: "own", urls: "http://nope", user: "a", password: "b" })).ok && !(await RL.set({ kind: "own" })).ok, "another relay: a wrong address, or nothing put in, isn't taken");
  const s3 = await RL.set({ kind: "own", urls: "turn:relay.example.net:3478", user: "moo", password: "hay-bale-pw" });
  const i3 = await RL.ice(); await settle();
  ok(s3.ok && s3.info.own.tail === "e-pw" && !fs.readFileSync(path.join(rdir, "relay.json"), "utf8").includes("hay-bale-pw") && i3[1].credential === "hay-bale-pw" && i3[1].username === "moo" && asked.length === 4,
    "...a relay of your own: its password kept locked, and given only to the connections window", s3.info);
  ok((await RL.set({ kind: "cloudflare" })).ok && RL.info().kind === "cloudflare" && RL.info().own, "...switching between them keeps both");
  ok(RL.remove("cloudflare").ok && RL.info().kind === "off" && !RL.info().cf && RL.info().own && RL.remove("own").ok && !RL.info().own, "taken away: gone from this computer, and the relay's off");
  await settle();
  ok(!/Zq9|hay-bale/.test(fs.readFileSync(path.join(rdir, "relay.json"), "utf8")), "...nothing of either left in the file");

  // a host and a member, the member with a relay set
  const S = {}, peer = { A: { me: 100, name: "Hosty", acct: "h1" }, B: { me: 200, name: "Pip", acct: "m1" } };
  const sent = { A: [], B: [] }, dir = fs.mkdtempSync(path.join(os.tmpdir(), "bcc-test-"));
  let pathIs = "relay", probeSays = { ok: true, via: "tcp" };
  const net = (who) => () => {
    setImmediate(() => S[who].fromNet("ready", {}));
    return { isDestroyed: () => false, destroy() {}, webContents: { isLoading: () => false, send(_c, type, d) {
      sent[who].push(type === "ice" ? "ice:" + d.servers.length : type);
      if (type === "probe") setImmediate(() => S[who].fromNet("probe", { id: d.id, ...probeSays }));
      if (type === "dial") setImmediate(() => S[who].fromNet("signal", { key: d.key, kind: "offer", sdp: "offer-sdp" }));
      if (type === "offer") setImmediate(() => S[who].fromNet("signal", { key: d.key, kind: "answer", sdp: "answer-sdp" }));
      if (type === "answer") setImmediate(() => { S[who].fromNet("open", { key: d.key, path: pathIs }); S.A.fromNet("open", { key: "h|h1|200", path: pathIs }); });
      if (type === "send") { const [side] = d.key.split("|"); setImmediate(() => side === "m" ? S.A.fromNet("data", { key: "h|h1|200", text: d.text }) : S.B.fromNet("data", { key: "m|m1|100", text: d.text })); }
    } } };
  };
  const RB = { ice: async () => [...STUN, { urls: ["turn:relay.example.net:3478"], username: "u", credential: "c" }], info: () => ({ why: "" }) };
  const mk = (who, relay) => { const P = peer[who];
    const x = createServers({ dir: path.join(dir, who), games: { all: () => [], get: () => ({}) }, me: () => ({ member: P.me, name: P.name }), emit: () => {}, log: () => {}, netWindow: net(who), relay,
      doorOpts: { upnp: false, stun: false, wait: 150, knockGap: 0 } });
    x.__loop(async (acct, to, data) => { const T2 = Object.keys(peer).find((k) => peer[k].me === to); setImmediate(() => S[T2].fromGame(peer[T2].acct, { from: P.me, name: P.name, black: false, d: JSON.parse(JSON.stringify(data)) })); return { ok: true, how: "room" }; });
    return x; };
  S.A = mk("A", null); S.B = mk("B", RB);
  await S.A.__me("h1", 100, "Hosty"); await S.B.__me("m1", 200, "Pip");
  S.A.host("h1", "The Barn");
  S.B.join("m1", 100, "hi");
  ok(await until(() => (S.B.get("m1", 100) || {}).status === "waiting"), "a member with a relay knocks and gets in", S.B.get("m1", 100));
  ok(sent.B.indexOf("ice:2") >= 0 && sent.B.indexOf("ice:2") < sent.B.indexOf("dial") && !sent.A.some((s) => s.startsWith("ice")), "...the connections window was given the relay before the connection was made (and a client with no relay is never told any)", sent);
  ok(S.B.list("m1")[0].via === "relay", "...and it's known the relay carried it", S.B.list("m1")[0]);
  S.B.act("m1", 100, { t: "forget" }); await new Promise((r) => setTimeout(r, 30));
  pathIs = "direct"; S.B.join("m1", 100, "again");
  ok(await until(() => (S.B.get("m1", 100) || {}).status === "waiting") && S.B.list("m1")[0].via === "" && sent.B.lastIndexOf("ice:2") < sent.B.lastIndexOf("dial"), "...a connection that went straight says so", { via: S.B.list("m1")[0].via, sent: sent.B });
  const pr = await S.B.relayProbe();
  ok(pr.ok && pr.via === "tcp" && sent.B.includes("probe"), "the relay test asks the relay (in the connections window) and says how it was reached", pr);
  probeSays = { ok: false, via: "", why: "the relay didn't accept the user name or password" };
  const pr2 = await S.B.relayProbe();
  ok(!pr2.ok && /didn't accept/.test(pr2.why), "...and why, when it doesn't answer", pr2);
  ok(!(await S.A.relayProbe()).ok, "...a client with no relay has none to test");
  S.A.stop(); S.B.stop();
}

// ── (v0.21) a knock where the WebSocket gives only "error" (Node's own, on Linux, when nobody answers at the address) ──
{
  const { createDoor } = require("../src/main/door.js");
  class ErrOnly { constructor() { this.readyState = 0; setTimeout(() => this.onerror && this.onerror({}), 5); } close() { this.readyState = 3; } send() {} }
  const told = [];
  const D = createDoor({ tell: (type, d) => told.push({ type, d }), WebSocket: ErrOnly });
  const t0 = Date.now();
  D.dial("m|x|1", { urls: ["ws://127.0.0.1:9/bcc", "ws://127.0.0.2:9/bcc"], cid: "c".repeat(16), mn: 5, k: new Uint8Array(32) });
  const t1 = Date.now(); while (!told.length && Date.now() - t1 < 3000) await new Promise((r) => setTimeout(r, 20));
  ok(told.length === 1 && told[0].type === "error" && told[0].d.door && Date.now() - t0 < 2000, "a knock where the connection only says \"error\": both addresses tried and given up on at once, not after the whole wait", { told, ms: Date.now() - t0 });
}

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
