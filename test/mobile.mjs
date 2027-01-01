// npm test, part 2: the phone app's pieces that don't need a phone. The home screen's core (mobile/src/core.js) with
// the desktop's own modules and a pretend folder, and what goes into a game page (the bridge, the helper, the add-ons,
// put together the way GameActivity.compose() does) run in a pretend page.
import { createRequire } from "node:module";
import fs from "node:fs";
import vm from "node:vm";
import crypto from "node:crypto";
const require = createRequire(import.meta.url);
const US = require("../src/main/userscript.js");
const SRC = require("../src/main/addsource.js");
const hosts = require("../src/main/hosts.js");
const createCore = require("../mobile/src/core.js");
const catalog = JSON.parse(fs.readFileSync(new URL("../src/catalog.json", import.meta.url), "utf8"));
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");

let pass = 0, fail = 0;
const ok = (c, name, extra) => { if (c) pass++; else { fail++; console.log("  ✗ " + name + (extra !== undefined ? "  " + JSON.stringify(extra) : "")); } };

// ── the core ─────────────────────────────────────────────────────
const disk = new Map();
const files = { read: async (p) => (disk.has(p) ? disk.get(p) : null), write: async (p, t) => { disk.set(p, String(t)); }, del: async (p) => { disk.delete(p); } };
const fetched = [];
const companion = "// ==UserScript==\n// @name Farmhand Companion\n// @version 0.120.0\n// @match https://*.bondageprojects.elementfx.com/*\n// @match https://*.bondage-europe.com/*\n// @grant GM_xmlhttpRequest\n// @grant GM_setValue\n// @run-at document-end\n// ==/UserScript==\nwindow.__companion = 1;";
const pages = { };
let upVersions = [135, 136];
let robotCheck = false;
const GAME_PAGE = '<!DOCTYPE html><html><head><title>Bondage Club</title><script src="Scripts/Game.js"></script></head></html>';
const ROBOT_PAGE = '<html><body><script type="text/javascript" src="/aes.js"></script><script>document.cookie="__test=1"; location.href=location.href;</script></body></html>';
const dep = {
  files, US, SRC, hosts, catalog, clientVersion: "0.5.0",
  randomHex: (n) => crypto.randomBytes(n).toString("hex"),
  retryMs: 0,
  fetchText: async (u) => {
    fetched.push(u);
    if (pages[u] != null) return pages[u];
    const m = /\/R(\d+)\/BondageClub\/index\.html$/.exec(u);
    if (m && upVersions.includes(Number(m[1]))) return GAME_PAGE;
    if (m && robotCheck) return ROBOT_PAGE;   // (a host's robot check answers every address)
    throw new Error("404 " + u);
  },
};
const comp = catalog.addons.find((c) => c.id === "farmhand-companion");
pages[comp.url] = companion;

const core = await createCore(dep).load();
ok(core.accounts.list().length === 0 && core.settings.get().site === "elementfx", "a fresh app: no accounts, the main site");
const a1 = await core.accounts.add({ label: "Main", loginName: "player1" });
ok(/^a[0-9a-f]{16}$/.test(a1.id) && a1.autoRelog && a1.rejoin && !a1.autoLogin && !a1.keepAlive, "a new account: its own id, sign back in after a drop, back to the room, not kept in the background", a1);
const a2 = await core.accounts.add({ loginName: "farmbot", site: "europe", keepAlive: true, fullSpeed: true });
ok(a2.label === "farmbot" && a2.site === "europe" && a2.keepAlive && a2.fullSpeed, "a second account: named after its sign-in, its own site");
await core.accounts.update(a1.id, { label: "  Main\u0007 one ", autoLogin: true, site: "nowhere" });
ok(core.accounts.get(a1.id).label === "Main  one" && core.accounts.get(a1.id).autoLogin && core.accounts.get(a1.id).site === "", "an account's settings: tidy names, a site that isn't one means the app's", core.accounts.get(a1.id));
ok(!/password|secret|pw/i.test(disk.get("state.json")), "no password anywhere in the app's own file (the phone's key store keeps it)");

// add-ons from the list
await core.addons.installKnown("bcx");
await core.addons.installKnown("fusam");
await core.addons.installKnown("farmhand-companion");
ok(core.addons.all().map((a) => a.id).join() === "bcx,fusam,farmhand-companion", "list add-ons go in");
ok(disk.get("addons/farmhand-companion.user.js") === companion && fetched.includes(comp.url), "a userscript's copy is kept");
ok(!disk.has("addons/bcx.user.js"), "a plain script isn't kept: it loads from its own site each time");
let threw = ""; try { await core.addons.installKnown("bcplus"); } catch (e) { threw = e.message; }
ok(/dropped|taken|gone|down/i.test(threw), "one dropped from its list for a good reason isn't put in", threw);

// your own: pasted, and a link
const mine = "// ==UserScript==\n// @name My Thing\n// @version 1.0\n// @match *://*/*\n// ==/UserScript==\nwindow.__mine = (window.__mine || 0) + 1;";
const look = await core.addons.inspect({ code: mine, fileName: "thing.user.js" });
ok(look.name === "My Thing" && look.header && look.forGame && look.token, "a pasted script: a look first", look);
ok(!core.addons.all().some((a) => a.name === "My Thing"), "...and nothing goes in from just a look");
const put = await core.addons.confirm(look.token, { name: "Mine" });
ok(put.name === "Mine" && put.source === "paste", "then it goes in, under the name chosen");
threw = ""; try { await core.addons.confirm(look.token); } catch (e) { threw = e.message; }
ok(/ran out/.test(threw), "a look is used once");
pages["https://raw.githubusercontent.com/x/y/main/z.js"] = "console.log('plain')";
const look2 = await core.addons.inspect({ text: "https://github.com/x/y/blob/main/z.js" });
ok(look2.url === "https://raw.githubusercontent.com/x/y/main/z.js" && look2.kind === "script" && /raw/.test(look2.note), "a GitHub page becomes its raw file", look2);
pages["https://example.com/page"] = "<!doctype html><html><body>hi</body></html>";
threw = ""; try { await core.addons.inspect({ text: "https://example.com/page" }); } catch (e) { threw = e.message; }
ok(/web page/.test(threw), "a web page isn't taken as a script");

// which account gets which
await core.accounts.update(a1.id, { addons: ["fusam", "bcx", "farmhand-companion", put.id, "not-there", "../../x"] });
ok(core.accounts.get(a1.id).addons.join() === ["fusam", "bcx", "farmhand-companion", put.id].join(), "an account's add-ons: only real ones", core.accounts.get(a1.id).addons);

// the game's version
fetched.length = 0;
const b = await core.boot(a1.id);
ok(b.ver === "R136" && b.boot.url === "https://www.bondageprojects.elementfx.com/R136/BondageClub/", "the newest version the site has", b.ver);
ok(fetched.every((u) => hosts.isGameHost(u)), "version check only asks the game's own site");
fetched.length = 0;
await core.boot(a1.id);
ok(fetched.length === 0, "...and not again for a while");
robotCheck = true;
ok((await core.gameVersion("elementfx", true)) === "R136", "a robot-check page on every address doesn't count as a newer version");
robotCheck = false;
upVersions = [];
ok((await core.gameVersion("elementfx", true)) === "R136", "the site not answering: the last version known");

// what the page gets
const e = b.boot.entries;
ok(e.map((x) => x.id).join() === ["fusam", "bcx", "farmhand-companion", put.id].join(), "every chosen add-on, in order");
ok(e.find((x) => x.id === "bcx").fusamId === "BCX", "...each saying its name on FUSAM's list");
ok(Object.keys(b.boot.tokens).sort().join() === ["farmhand-companion", put.id].sort().join() && !b.boot.tokens.bcx, "keys only for userscripts");
ok(b.boot.fetchers.join() === "farmhand-companion", "web requests only for the add-on that asked (@grant GM_xmlhttpRequest)");
ok(b.boot.acct.id === a1.id && b.boot.acct.loginName === "player1" && !("password" in b.boot.acct) && !JSON.stringify(b.boot).includes("secret"), "the account part: no password");
ok(b.boot.conf.pumpMs === 0 && b.boot.screen.full === true && b.boot.screen.pipAuto === true, "screen settings come along");
// (v0.22, the phone list) which way up, the small window's chat lines, alerts, quick replies, away
ok(b.boot.screen.orient === "turn" && b.boot.screen.pipChat === true, "turns with the phone, chat lines in the small window, to start with", b.boot.screen);
ok(b.boot.phone && b.boot.phone.alerts === "me" && b.boot.phone.quick.length === 4 && b.boot.phone.away.bubble === true && b.boot.phone.away.reply === false, "...alerts for what's for you, four quick replies, the away bubble on, no note sent", b.boot.phone);
{
  const before = core.settings.get();
  await core.settings.set({ orient: "upright", alerts: "name", quick: ["  one  ", "", "two\nlines", "x".repeat(300), "4", "5", "6", "7", "8", "9"], awayNote: " At work ", awayReply: true, pipChat: false });
  const bu = (await core.boot(a1.id)).boot;
  ok(bu.screen.orient === "upright" && bu.screen.pipChat === false && bu.phone.alerts === "name", "upright, busy, no chat lines: as set", { s: bu.screen, p: bu.phone.alerts });
  ok(bu.phone.quick.length === 8 && bu.phone.quick[0] === "one" && bu.phone.quick[1] === "two lines" && bu.phone.quick[2].length === 120, "quick replies: blanks dropped, tidied, cut to size, eight at most", bu.phone.quick);
  ok(bu.phone.away.note === "At work" && bu.phone.away.reply === true, "the away note, answered with", bu.phone.away);
  await core.settings.set({ orient: "upside", alerts: "shout" });
  ok(core.settings.get().orient === "upright" && core.settings.get().alerts === "name", "made-up ways and alerts are ignored");
  await core.settings.set({ awayNote: "" });
  ok((await core.boot(a1.id)).boot.phone.away.reply === false, "...and no note, nothing to answer with");
  await core.settings.set({ orient: before.orient, alerts: before.alerts, quick: before.quick, awayNote: before.awayNote, awayReply: before.awayReply, pipChat: before.pipChat });
}
const b2 = await core.boot(a2.id);
ok(b2.boot.url.startsWith("https://www.bondage-europe.com/") && b2.boot.conf.pumpMs === 100 && b2.boot.acct.keepAlive, "the bot account: its own site, kept running at 10 a second in the background", b2.boot.conf);
const safe = await core.boot(a1.id, { safe: true });
ok(safe.boot.entries.length === 0 && safe.boot.safe, "safe mode: no add-ons at all");

// updates and removal
pages[comp.url] = companion.replace("0.120.0", "0.121.0");
const up = await core.addons.checkUpdates();
ok(up.length === 1 && up[0].to === "0.121.0" && disk.get("addons/farmhand-companion.user.js").includes("0.121.0"), "a newer userscript is found and put in", up);
await core.addons.remove(put.id);
ok(!core.accounts.get(a1.id).addons.includes(put.id) && !disk.has("addons/" + put.id + ".user.js"), "a removed add-on leaves every account");
const again = await createCore(dep).load();
ok(again.accounts.list().length === 2 && again.addons.all().length === 3 && again.settings.get().ver === "R136", "everything comes back after the app restarts");
await again.accounts.remove(a2.id);
ok(again.accounts.list().length === 1, "an account removed");

// ── a game page: the bridge, the helper and the add-ons, put together as GameActivity.compose() does ─────
const shim = read("../android/app/src/main/assets/bcc/shim.js");
const agent = read("../src/game/agent.js");
const runner = read("../android/app/src/main/assets/bcc/runner.js");
function compose(boot, gm) {
  const B = { gm: gm || {}, tokens: boot.tokens, conf: boot.conf };
  return "(function(){var BOOT=" + JSON.stringify(B) + ";\n" + shim + "\n})();\n" + agent + "\n;(function(){var ENTRIES=" + JSON.stringify(boot.entries) + ";\n" + runner + "\n})();\n";
}

// (v0.22) the farm's visor, playing a film of the given size or none
function visorEl(v) {
  const film = Array.isArray(v) ? { contentDocument: { querySelector: () => ({ videoWidth: v[0], videoHeight: v[1] }) } } : null;
  return { id: "fhc-visor", getAttribute: () => null, querySelector: (q) => (/iframe\.film/.test(q) ? film : null), getBoundingClientRect: () => ({ width: 500, height: 480 }) };
}
function fakePage(opts) {
  const o = opts || {};
  const sent = [];
  const els = new Map();
  const timers = [];
  const attrs = {};
  let ready = o.readyState || "loading";
  const domListeners = [];
  const el = (tag) => ({ tag, id: "", textContent: "", dataset: {}, style: {}, children: [], appendChild(c) { this.children.push(c); if (c.id) els.set(c.id, c); return c; }, remove() { els.delete(this.id); }, setAttribute() {}, addEventListener() {} });
  const head = el("head");
  const document = {
    get readyState() { return ready; },
    head, body: el("body"),
    documentElement: { setAttribute(k, v) { attrs[k] = String(v); }, removeAttribute(k) { delete attrs[k]; }, getAttribute(k) { return attrs[k]; }, appendChild(c) { return head.appendChild(c); } },
    createElement: el,
    getElementById: (id) => els.get(id) || null,
    querySelector: (s) => (o.visor && /fhc-visor/.test(s) ? visorEl(o.visor) : null),
    querySelectorAll: () => [],
    addEventListener: (t, f) => { if (t === "DOMContentLoaded") domListeners.push(f); },
    removeEventListener() {},
    hidden: false, visibilityState: "visible",
  };
  const storage = new Map(Object.entries(o.local || {}));
  const win = {
    document, console: { log() {}, info() {}, warn() {}, error() {} },
    setTimeout, clearTimeout, setInterval: (f, ms) => { const t = setInterval(f, ms); t.unref(); timers.push(t); return t; }, clearInterval: (t) => clearInterval(t),
    performance: { now: () => Date.now() },
    requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    location: { href: "https://www.bondageprojects.elementfx.com/R136/BondageClub/" },
    localStorage: { getItem: (k) => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => storage.set(k, String(v)) },
    addEventListener() {}, removeEventListener() {},
    navigator: { userAgent: "test" },
    Promise, JSON, Object, Array, Map, Set, Error, Math, Date, String, Number, RegExp, Symbol,
    CurrentScreen: o.screen || "Login",
    bccNative: o.noNative ? undefined : { postMessage: (s) => sent.push(JSON.parse(s)), onmessage: null },
  };
  win.window = win; win.self = win; win.globalThis = win;
  const ctx = vm.createContext(win);
  return { win, ctx, sent, attrs, els, head, stop: () => timers.forEach((t) => clearInterval(t)), run: (code) => vm.runInContext(code, ctx), loaded: () => { ready = "interactive"; domListeners.splice(0).forEach((f) => f()); }, toPage: (type, d) => win.bccNative.onmessage({ data: JSON.stringify({ type, d }) }) };
}
const tick = () => new Promise((r) => setTimeout(r, 5));

const comp2 = await core.boot(a1.id);
const P = fakePage({ local: { "fusam.settings": JSON.stringify({ enabledDistributions: { BCX: "stable" } }) } });
let err = null; try { P.run(compose(comp2.boot, { "farmhand-companion": { seen: "\"yes\"" } })); } catch (x) { err = x; }
ok(!err, "the composed page script runs", err && err.message);
ok(P.sent[0] && P.sent[0].t === "hello" && /BondageClub/.test(P.sent[0].url), "it says hello to the app first");
ok(P.win.__bcc && Object.isFrozen(P.win.__bcc) && !Object.keys(P.win).includes("__bcc"), "the bridge is there, frozen and out of sight");
ok(P.win.__bccAgent && P.win.__bccAgent.fits === undefined, "the helper is there, without the desktop's fits store (the farm keeps its own on a phone)");
ok(P.win.__companion === undefined, "a document-end add-on waits for the page's HTML");
P.loaded();
await tick();
ok(P.win.__companion === 1, "...then runs");
const tags = P.head.children.filter((s) => s.tag === "script").map((s) => s.dataset.bccAddon);
ok(!tags.includes("bcx"), "BCX is left to FUSAM (picked there), the app's copy stays off", tags);
ok(tags.includes("fusam"), "FUSAM itself goes in", tags);

// an add-on's storage and web requests, through the bridge
const tok = comp2.boot.tokens["farmhand-companion"];
ok(P.win.__bcc.gmGet("farmhand-companion", tok, "seen") === "\"yes\"", "an add-on sees what it kept last time");
ok(P.win.__bcc.gmGet("farmhand-companion", "wrong", "seen") === undefined && P.win.__bcc.gmGet("bcx", tok, "seen") === undefined, "...and nobody else does");
P.win.__bcc.gmSet("farmhand-companion", tok, "n", "2");
ok(P.sent.some((m) => m.t === "gm" && m.id === "farmhand-companion" && m.k === "n" && m.v === "2"), "a new value goes to the app to keep");
P.win.__bcc.gmSet("farmhand-companion", "forged", "n", "3");
ok(!P.sent.some((m) => m.t === "gm" && m.v === "3"), "a forged key keeps nothing");
let got = null;
P.win.__bccAgent.xhr("farmhand-companion", tok, { url: "https://example.com/x", onload: (r) => { got = r; } });
const req = P.sent.find((m) => m.t === "xhr");
ok(req && req.id === "farmhand-companion" && req.tok === tok && req.o.url === "https://example.com/x", "a web request goes to the app", req);
P.toPage("xhr", { id: req.req, r: { status: 200, statusText: "OK", text: "hi", headers: "", url: "https://example.com/x" } });
await tick();
ok(got && got.status === 200 && got.responseText === "hi", "...and the answer comes back to the add-on", got);

// the app's asks: sign in, picture in picture
P.win.LoginDoLogin = (n, p) => { P.win.__signed = n + "/" + p; };
P.win.ServerIsConnected = true;
P.toPage("login", { ask: "a1", name: "player1", pw: "pw-typed-in" });
ok(P.win.__signed === "player1/pw-typed-in" && P.sent.some((m) => m.t === "answer" && m.ask === "a1" && m.v === true), "a sign-in the app asks for uses the game's own LoginDoLogin");
ok(!P.sent.some((m) => JSON.stringify(m).includes("pw-typed-in")), "the password never comes back out of the page");
P.win.CurrentScreen = "ChatRoom";
P.toPage("pip", { ask: "p1", on: true });
ok(P.attrs["data-bcc-pip-mode"] === "room" && P.els.get("bcc-pip-css"), "picture in picture in a room: the room, no chat", P.attrs);
ok(/body > :not\(canvas\)/.test(P.els.get("bcc-pip-css").textContent) && /calc\(2 \* var\(--s\)\)/.test(P.els.get("bcc-pip-css").textContent), "...everything over the game hidden, the left half of the picture filling the window");
P.toPage("pip", { ask: "p2", on: false });
ok(P.attrs["data-bcc-pip-mode"] === undefined && !P.els.get("bcc-pip-css"), "back to full size: all of it back");
const V = fakePage({ visor: true, screen: "ChatRoom" });
V.run(compose(comp2.boot));
V.toPage("pip", { ask: "p3", on: true });
ok(V.attrs["data-bcc-pip-mode"] === "view" && /#fhc-visor/.test(V.els.get("bcc-pip-css").textContent), "with the farm's visor on: the visor shows in the small window", V.attrs);
ok(/\[data-bcc-pip-mode="view"\] #fhc-visor[^{]*\{[^}]*width: 100vw !important; height: 100vh !important/.test(V.els.get("bcc-pip-css").textContent), "...filling the whole small window, not the room's half of it (v0.22)");
// (v0.22) the small window takes the film's shape: a wide film wide, a tall one tall, no film the visor's own box
{
  const F = fakePage({ visor: [1280, 720], screen: "ChatRoom" }), T = fakePage({ visor: [720, 1280], screen: "ChatRoom" });
  F.run(compose(comp2.boot)); T.run(compose(comp2.boot));
  await new Promise((r) => setTimeout(r, 2300));
  const last = (X) => [...X.sent].reverse().find((m) => m.t === "status");
  const sv = (last(V) || {}).s || {}, sf = (last(F) || {}).s || {}, st = (last(T) || {}).s || {};
  ok(sf.pip && sf.pip.mode === "view" && sf.pip.aspect === 1.78, "a 16:9 film: the small window is asked for 16:9", sf.pip);
  ok(st.pip && st.pip.aspect === 0.56, "...a phone-shaped film: tall", st.pip);
  ok(sv.pip && sv.pip.mode === "view" && sv.pip.aspect === 1.04, "...no film: the visor's own box", sv.pip);
  F.stop(); T.stop();
}

// (v0.22) the small window's chat strip and the away note, in a page with a real enough room
{
  const R = fakePage({ screen: "ChatRoom" });
  const kids = (n) => n.children;
  // (a little more of a page: text, rows that can be emptied, a chat log the helper reads lines from)
  const mk = R.win.document.createElement;
  R.win.document.createElement = (tag) => { const e = mk(tag); e.className = ""; Object.defineProperty(e, "firstChild", { get() { return this.children[0] || null; } }); e.removeChild = function (c) { this.children.splice(this.children.indexOf(c), 1); }; return e; };
  R.win.document.createTextNode = (t) => ({ text: String(t) });
  R.win.document.body.appendChild = function (c) { this.children.push(c); if (c.id) R.els.set(c.id, c); return c; };
  const P = { MemberNumber: 4242, Nickname: "Pip", Name: "Pip", Appearance: [] };
  let emo = "Wink"; const sent = [];
  Object.assign(R.win, { Player: P, ServerIsConnected: true, ChatRoomData: { Name: "The Barn" }, ServerPlayerIsInChatRoom: () => true, ChatRoomCharacter: [P, { MemberNumber: 500, Nickname: "Moo" }],
    InventoryGet: (C, g) => (g === "Emoticon" ? { Property: { Expression: emo } } : null), CharacterSetFacialExpression: (C, g, x) => { if (g === "Emoticon") emo = x; },
    CharacterNickname: (C) => C.Nickname, ServerSendBeepMessage: (to, text) => sent.push({ beep: to, text }), FriendListBeepLog: [] });
  R.run(compose(comp2.boot));
  const bridgeChat = R.win.__bcc;
  // lines come in as the helper reads them (beeps are the easy way in from outside: the game's own beep log)
  await new Promise((r) => setTimeout(r, 1200));   // (what was in the log before the helper first looked is old: no strip for it)
  R.win.FriendListBeepLog.push({ MemberNumber: 500, MemberName: "Moo", Message: "hi there", Time: new Date() });
  await new Promise((r) => setTimeout(r, 1200));
  R.toPage("pip", { ask: "q1", on: true, chat: true });
  const strip = R.els.get("bcc-pip-chat");
  ok(strip && kids(strip).length >= 1 && JSON.stringify(strip).includes("hi there") && JSON.stringify(strip).includes("Moo"), "the small window: the room's last lines along the bottom, with who said them", strip && kids(strip));
  ok(/#bcc-pip-chat/.test(R.els.get("bcc-pip-css").textContent) && /bcc-pip-chat/.test(R.els.get("bcc-pip-css").textContent.split("\n")[0]), "...kept showing when everything else goes");
  R.toPage("pip", { ask: "q2", on: false });
  ok(!R.els.get("bcc-pip-chat"), "...and gone at full size");
  R.toPage("pip", { ask: "q3", on: true, chat: false });
  ok(!R.els.get("bcc-pip-chat"), "...and not there when it's switched off");
  R.toPage("pip", { ask: "q4", on: false });
  // away: the game's own away bubble, then back to what it was
  R.toPage("away", { ask: "w1", on: true, note: "At work", reply: true, bubble: true });
  ok(emo === "Afk" && R.sent.some((m) => m.t === "answer" && m.ask === "w1" && m.v && m.v.on === true), "away: the game's own away bubble goes up", emo);
  R.win.FriendListBeepLog.push({ MemberNumber: 500, MemberName: "Moo", Message: "you there?", Time: new Date() });
  await new Promise((r) => setTimeout(r, 2600));
  ok(sent.length === 1 && sent[0].beep === 500 && sent[0].text === "(away) At work", "...a beep gets the note back", sent);
  R.win.FriendListBeepLog.push({ MemberNumber: 500, MemberName: "Moo", Message: "hello??", Time: new Date() });
  R.win.FriendListBeepLog.push({ MemberNumber: 600, MemberName: "Rex", Message: "(away) gone fishing", Time: new Date() });
  await new Promise((r) => setTimeout(r, 2600));
  ok(sent.length === 1, "...once a person (every 20 minutes), and never to someone else's away note", sent);
  R.toPage("away", { ask: "w2", on: false });
  ok(emo === "Wink", "back: the bubble goes back to what it was", emo);
  emo = "Afk"; R.win.AfkTimerIsSet = true; R.win.AfkTimerOldEmoticon = null;
  R.toPage("away", { ask: "w3", on: true, note: "", bubble: true });
  R.win.AfkTimerOldEmoticon = "Afk";
  R.toPage("away", { ask: "w4", on: false });
  ok(R.win.AfkTimerOldEmoticon === null, "...with the game's own idle bubble up over it, the game's told what to go back to", R.win.AfkTimerOldEmoticon);
  R.toPage("away", { ask: "w5", on: true, note: "", bubble: false });
  ok(emo === "Afk" && R.sent.some((m) => m.ask === "w5"), "no bubble asked for: nothing changed");
  R.stop();
  void bridgeChat;
}

// safe mode, a broken add-on, a page with no app channel yet
const broken = { entries: [{ id: "bad", name: "Bad", runAt: "document-start", code: "throw new Error('oops')" }, { id: "good", name: "Good", runAt: "document-start", code: "window.__good = 1" }], tokens: {}, conf: {} };
const Q = fakePage();
Q.run(compose(broken));
ok(Q.win.__good === 1, "one add-on's mistake doesn't stop the next");
Q.run(compose(broken));
ok(Q.sent.filter((m) => m.t === "hello").length === 1, "put in twice (a reload's leftovers): runs once");
const L = fakePage({ noNative: true });
L.run(compose({ entries: [], tokens: {}, conf: {} }));
L.win.bccNative = { postMessage: (s) => L.sent.push(JSON.parse(s)), onmessage: null };
await new Promise((r) => setTimeout(r, 120));
ok(L.sent.some((m) => m.t === "hello"), "an app channel that comes late still gets what was said before it");

// what GameActivity.java puts together matches this test's compose()
const java = read("../android/app/src/main/java/club/bcclient/app/GameActivity.java");
ok(java.includes('"(function(){var BOOT=" + b + ";\\n" + shim + "\\n})();\\n" + agent + "\\n;(function(){var ENTRIES="'), "GameActivity composes the page script the same way this test does");

// (the iPhone app) the same commands for the home screen as Android's, and the same page script around the same three files
const javaPlugin = read("../android/app/src/main/java/club/bcclient/app/GamePlugin.java");
const swiftPlugin = read("../ios/App/App/GamePlugin.swift"), swiftGame = read("../ios/App/App/GameController.swift");
const javaNames = [...javaPlugin.matchAll(/@PluginMethod\s+public\s+void\s+(\w+)\s*\(/g)].map((m) => m[1]).sort();
const swiftNames = [...swiftPlugin.matchAll(/CAPPluginMethod\(name:\s*"(\w+)"/g)].map((m) => m[1]).sort();
const swiftFuncs = new Set([...swiftPlugin.matchAll(/@objc\s+func\s+(\w+)\(_ call: CAPPluginCall\)/g)].map((m) => m[1]));
ok(javaNames.length > 10 && JSON.stringify(javaNames) === JSON.stringify(swiftNames), "the iPhone app answers the home screen's every call, as Android does", { android: javaNames.filter((n) => !swiftNames.includes(n)), ios: swiftNames.filter((n) => !javaNames.includes(n)) });
ok(swiftNames.every((n) => swiftFuncs.has(n)), "...each one written, not just listed", swiftNames.filter((n) => !swiftFuncs.has(n)));
ok(/\(function\(\)\{var BOOT=\\\(Files\.json\(b\)\);\s*\\\(shim\)\s*\}\)\(\);\s*\\\(agent\)\s*;\(function\(\)\{var ENTRIES=\\\(Files\.json\(entries\)\);\s*\\\(runner\)\s*\}\)\(\);/.test(swiftGame), "the iPhone's game page gets the same script, put together the same way");

for (const p of [P, V, Q, L]) p.stop();

// ── (v0.14) the chat on a phone: the desktop's chat and server code as the phone packs it (tools/build-mobile.js), on
// its stand-in for the computer's files (mobile/src/nodeshim.js), as a member of a desktop host: straight over a
// connection first, then through the host's second way in when a straight one won't open ──
{
  const os = require("node:os"), path = require("node:path"), net = require("node:net");
  const { chatNode } = require("../tools/build-mobile.js");
  vm.runInThisContext(read("../mobile/src/nodeshim.js"), { filename: "nodeshim.js" });
  vm.runInThisContext(chatNode(), { filename: "chatnode.js" });
  const Shim = globalThis.BCCShim, PR = globalThis.BCCNode.require;
  ok(typeof PR("./servers.js").createServers === "function" && typeof PR("./chat.js").createChat === "function", "phone chat: the packed chat and server code loads on the stand-in");
  const saved = new Map();
  Shim.persist.test = (p) => /^\/data\/(servers\/(joined|keys)-[^/]+\.json|prefs\.json)$/.test(p);
  Shim.persist.save = (p, t) => saved.set(p.slice(6), t);
  const { createServers } = require("../src/main/servers.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bcc-phone-"));
  const free = await new Promise((r) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
  const S = {}, emits = [];
  const peer = { A: { me: 100, acct: "h1", other: "B", otherAcct: "m1", name: "Hosty" }, B: { me: 200, acct: "m1", other: "A", otherAcct: "h1", name: "Pip" } };
  let straight = true;
  const pair = { "m|m1|100": ["A", "h|h1|200"], "h|h1|200": ["B", "m|m1|100"] };
  // (a stand-in for the connections window: a straight connection opens if `straight`, and passes what's sent across)
  const netWin = (who) => () => {
    setImmediate(() => S[who].fromNet("ready", {}));
    return { isDestroyed: () => false, destroy() {}, webContents: { isLoading: () => false, send(_c, type, d) {
      const o = pair[d.key];
      if (type === "dial") setImmediate(() => S[who].fromNet("signal", { key: d.key, kind: "offer", sdp: "offer-sdp" }));
      if (type === "offer") setImmediate(() => S[who].fromNet("signal", { key: d.key, kind: "answer", sdp: "answer-sdp" }));
      if (type === "answer" && straight) setImmediate(() => { S[who].fromNet("open", { key: d.key }); S[o[0]].fromNet("open", { key: o[1] }); });
      if (type === "send" && o) setImmediate(() => S[o[0]].fromNet("data", { key: o[1], text: d.text }));
      if (type === "fsend" && o) { const bin = new Uint8Array(d.bin); const head = JSON.parse(JSON.stringify(d.head)); setImmediate(() => S[o[0]].fromNet("fdata", { key: o[1], head, bin })); }
      if (type === "close") setImmediate(() => { S[who].fromNet("closed", { key: d.key, why: "closed here" }); if (o) S[o[0]].fromNet("closed", { key: o[1], why: "closed there" }); });
    } } };
  };
  const loop = (x, who) => x.__loop(async (acct, to, data) => { const P = peer[who]; setImmediate(() => S[P.other].fromGame(P.otherAcct, { from: P.me, name: P.name, black: false, d: JSON.parse(JSON.stringify(data)) })); return { ok: true, how: "room" }; });
  S.A = createServers({ dir: path.join(dir, "host"), games: { all: () => [], get: () => ({}) }, me: () => ({ member: 100, name: "Hosty" }), emit: (e) => emits.push(e), netWindow: netWin("A"),
    doorOpts: { bind: "127.0.0.1", upnp: false, stun: false, knockGap: 0, urls: (p) => ["ws://127.0.0.1:" + p + "/bcc"] } });
  const phone = () => PR("./servers.js").createServers({ dir: "/data", games: { all: () => [{ id: "m1" }], get: () => ({ id: "m1" }) }, me: () => ({ member: 200, name: "Pip" }), emit: (e) => emits.push(e), netWindow: netWin("B"),
    doorOpts: { upnp: false, stun: false, wait: 150 } });
  S.B = phone();
  loop(S.A, "A"); loop(S.B, "B");
  await S.A.__me("h1", 100, "Hosty"); await S.B.__me("m1", 200, "Pip");
  const until = async (f, ms = 4000) => { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) return false; await new Promise((r) => setTimeout(r, 10)); } return true; };
  const pg = () => S.B.get("m1", 100) || {};
  S.A.host("h1", "The Barn");
  S.B.join("m1", 100, "hi from a phone");
  ok(await until(() => pg().status === "waiting"), "phone chat: a phone asks to join a computer's server", pg().status);
  S.A.act("h1", 100, { t: "let", member: 200, yes: true });
  ok(await until(() => pg().status === "in"), "...is let in, over a straight connection", pg().status);
  S.B.act("m1", 100, { t: "say", ch: "general", text: "moo from the field" });
  ok(await until(() => S.A.get("h1", 100).lines.some((l) => l.text === "moo from the field")), "...a line from the phone reaches the host");
  S.A.act("h1", 100, { t: "say", ch: "general", text: "hay's in" });
  ok(await until(() => pg().lines && pg().lines.some((l) => l.text === "hay's in")), "...and the host's reaches the phone");
  const dm = await S.B.sendDm("m1", 100, 100, "just us");
  ok(dm.ok && await until(() => S.A.get("h1", 100).dms.some((x) => x.text === "just us")), "...a private message from the phone opens on the host", dm);
  // files: the phone shares a picture from its bytes (a phone has no paths); the host shares one the phone opens
  S.A.act("h1", 100, { t: "files", mode: "live" });
  await until(() => pg().view && pg().view.files && pg().view.files.mode === "live");
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), crypto.randomBytes(150000)]);
  const sh = S.B.share("m1", 100, { data: new Uint8Array(png), name: "cow.png" });
  ok(sh.ok && sh.kind === "image" && /^blob:/.test(sh.url), "phone chat: a picture shared from the phone's own bytes (shown from a blob: address)", sh);
  S.B.act("m1", 100, { t: "file", ch: "general", id: sh.id, thumb: "" });
  await until(() => S.A.get("h1", 100).lines.some((l) => l.file && l.file.id === sh.id));
  S.A.fetchFile("h1", 100, sh.id);
  const got = await until(() => emits.some((e) => e.acct === "h1" && e.file && e.file.id === sh.id && e.file.ready), 6000);
  const r1 = emits.find((e) => e.acct === "h1" && e.file && e.file.id === sh.id && e.file.ready);
  ok(got && fs.readFileSync(require("node:url").fileURLToPath(r1.file.url)).equals(png), "...the host fetches it from the phone, every byte");
  const pHost = path.join(dir, "barn.png"); fs.writeFileSync(pHost, png.subarray(0, 60000));
  const hs = S.A.share("h1", 100, { path: pHost });
  S.A.act("h1", 100, { t: "file", ch: "general", id: hs.id, thumb: "" });
  await until(() => (pg().lines || []).some((l) => l.file && l.file.id === hs.id));
  S.B.fetchFile("m1", 100, hs.id);
  ok(await until(() => emits.some((e) => e.acct === "m1" && e.file && e.file.id === hs.id && e.file.ready), 6000), "...the phone fetches the host's picture");
  const r2 = emits.find((e) => e.acct === "m1" && e.file && e.file.id === hs.id && e.file.ready);
  const blob = r2 && require("node:buffer").resolveObjectURL(r2.file.url);
  ok(blob && Buffer.from(await blob.arrayBuffer()).equals(png.subarray(0, 60000)), "...and shows it from a blob: address with every byte", r2 && r2.file.url);
  // what the phone keeps for next time: the servers it joined, and its key for private messages (the page hands them
  // over at once when it's hidden: servers.flush, then the stand-in's flushSaves)
  S.B.flush(); Shim.flushSaves();
  ok(saved.has("servers/joined-m1.json") && /"host":\s*100|100/.test(saved.get("servers/joined-m1.json")), "phone chat: the phone gives the app the servers it joined to keep", [...saved.keys()]);
  ok([...saved.keys()].some((k) => /^servers\/keys-m1\.json$/.test(k)), "...and its key for private messages", [...saved.keys()]);

  // the second way in: the host opens it, the straight connection goes, and won't open again
  ok(S.A.doorSet({ on: true, port: free }).ok, "phone chat: the host turns the second way in on");
  await until(() => S.A.doorGet().info.open);
  straight = false;
  S.B.act("m1", 100, { t: "retry" });
  S.A.fromNet("closed", { key: "h|h1|200", why: "test" }); S.B.fromNet("closed", { key: "m|m1|100", why: "test" });
  ok(await until(() => pg().status === "in" && pg().via === "door", 8000), "...the phone comes back in through the second way in", { status: pg().status, via: pg().via });
  S.B.act("m1", 100, { t: "say", ch: "general", text: "knock knock" });
  ok(await until(() => S.A.get("h1", 100).lines.some((l) => l.text === "knock knock")), "...a line from the phone through it");
  S.A.act("h1", 100, { t: "say", ch: "general", text: "come in" });
  ok(await until(() => (pg().lines || []).some((l) => l.text === "come in")), "...and back to the phone");
  // the host goes away: what the phone says waits, and goes when the host is back
  S.A.doorSet({ on: false, port: free });
  ok(await until(() => pg().status !== "in", 4000), "phone chat: the host's way in shut, the phone sees the server away", pg().status);
  const w = S.B.act("m1", 100, { t: "say", ch: "general", text: "anyone there?" });
  ok(w && w.waits && (pg().out || []).some((o) => o.text === "anyone there?"), "...a line said meanwhile waits on the phone", w);
  S.A.doorSet({ on: true, port: free });
  await until(() => S.A.doorGet().info.open);
  S.B.act("m1", 100, { t: "retry" });
  ok(await until(() => S.A.get("h1", 100).lines.some((l) => l.text === "anyone there?"), 8000), "...and reaches the host once it's back");

  // a phone that starts again: what the app kept is put back, and the server's there (away till it connects)
  S.B.flush(); Shim.flushSaves();
  S.B.stop(); S.A.stop();
  for (const k of [...Shim.files.keys()]) Shim.files.delete(k);
  for (const [name, text] of saved) if (text != null) Shim.load("/data/" + name, text);
  const again = phone();
  again.boot(["m1"]);
  const list = again.list("m1");
  ok(list.some((x) => x.host === 100), "phone chat: started again, the phone still knows the server it joined", list);
  again.stop();
  fs.rmSync(dir, { recursive: true, force: true });
}

// ── (v0.14) the phone's chat page and its two windows: the same messages both ways ──
{
  const page = read("../mobile/src/chatphone.js"), java = read("../android/app/src/main/java/club/bcclient/app/GameActivity.java"), swift = read("../ios/App/App/GameController.swift");
  const shim = read("../android/app/src/main/assets/bcc/shim.js");
  ok(/chat: function \(b\) \{ post\(\{ t: "chat", b: b \}\); \}/.test(shim) && /net: function \(b\) \{ post\(\{ t: "net", b: b \}\); \}/.test(shim), "the game page's bridge passes the chat and handshakes to the app");
  for (const t of ["ready", "ask", "save", "notify", "hide", "open"]) {
    ok(page.includes('t: "' + t + '"') && java.includes('"' + t + '"') && swift.includes('"' + t + '"'), "chat page → app: '" + t + "' is sent by the page and handled by both phones");
  }
  for (const t of ["boot", "chat", "net", "answer", "shown"]) {
    ok(page.includes('case "' + t + '"') && java.includes('"' + t + '"') && swift.includes('"' + t + '"'), "app → chat page: '" + t + "' is sent by both phones and handled by the page");
  }
  const re = (src) => (/(servers\/\(joined\|keys\)-\[A-Za-z0-9_-\]\{1,64\}\\+\.json\|prefs\\+\.json)/.exec(src) || [])[1];
  ok(re(java) && re(swift) && re(java).replace(/\\+/g, "\\") === re(swift).replace(/\\+/g, "\\"), "both phones keep the same chat files, and only those", { java: re(java), swift: re(swift) });
  const html = read("../mobile/src/chat.html");
  const order = ["i18n.js", "i18n-words.js", "common.js", "chatcore.js", "media.js", "players.js", "chatsrv.js", "langs.js", "fasttext_wasm.js", "detect.js", "online.js", "chattr.js", "chatui.js", "nodeshim.js", "chatnode.js", "chatphone.js", "net.js"].map((f) => html.indexOf('src="' + f + '"'));
  ok(order.every((i, n) => i > 0 && (n === 0 || i > order[n - 1])), "the chat page loads its pieces in order (the connections last, after the page sets them up)", order);
  ok(/script-src 'self' 'wasm-unsafe-eval';/.test(html) && !/unsafe-inline|'unsafe-eval'/.test(html), "the chat page runs only its own scripts (and the language spotter's WebAssembly)");
  // (v0.17) on a phone, translating is online: the page may reach Google's translate address (and nothing else new),
  // the spotter's files come from the app itself, and there's nothing to get
  ok(/connect-src 'self' ws: wss: https:\/\/translate\.googleapis\.com"/.test(html), "the chat page can reach Google's translator, and only that besides its own connections");
  ok(/case "tr-langs": return \[\];/.test(page) && /case "tr-text": return online \? online\.translate\(/.test(page) && /case "tr-get": case "tr-drop": case "tr-cancel": return \{ ok: false/.test(page), "a phone translates online, with nothing to get");
  ok(/case "tr-spotter":[^]*?get\("fasttext_wasm\.wasm"\)[^]*?get\("lid\.176\.ftz"\)/.test(page) && /phoneTr\(\)/.test(page), "...its spotter from the app's own files, and it stays online-only");
  const bm = read("../tools/build-mobile.js");
  ok(/"chattr\.js"/.test(bm) && /\["detect\.js", "langs\.js", "online\.js"\]/.test(bm) && /"fasttext_wasm\.wasm", "lid\.176\.ftz"/.test(bm) && !/"engine"|translator-worker/.test(bm), "the phone gets the spotter, the names and the online translator, not the on-computer translator");
  // (v0.18) the app's own words: i18n.js and every list there is, in both pages before anything that shows words
  const home = read("../mobile/src/index.html");
  const homeOrder = ["i18n.js", "i18n-words.js", "shared.js", "core.js", "app.js"].map((f) => home.indexOf('src="' + f + '"'));
  ok(homeOrder.every((i, n) => i > 0 && (n === 0 || i > homeOrder[n - 1])), "the home screen loads the app's words first, then its pieces in order", homeOrder);
  ok(/"i18n\.js"/.test(bm) && /"i18n-words\.js"/.test(bm), "the phone gets i18n.js and the lists of words");
  const { i18nWords } = require("../tools/build-mobile.js");
  const wctx = vm.createContext({ console: { warn() {} } }); wctx.window = wctx;
  let wErr = null; try { vm.runInContext(i18nWords(), wctx); } catch (x) { wErr = x; }
  const ldir = new URL("../src/launcher/i18n/", import.meta.url), lists = fs.existsSync(ldir) ? fs.readdirSync(ldir).filter((f) => /\.js$/.test(f)) : [];
  ok(!wErr && wctx.BccWords && typeof wctx.BccWords === "object", "the phone's lists of words load as one script (with none there yet too)", wErr && wErr.message);
  ok(lists.every((f) => wctx.BccWords && wctx.BccWords[f.replace(/\.js$/, "")]), "...with every list src/launcher/i18n/ has", lists.filter((f) => !(wctx.BccWords || {})[f.replace(/\.js$/, "")]));
}
console.log(`\nphone: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
