// The phone's bridge between the game's page and the app (the desktop's game/preload.js, for Android's WebView).
// GameActivity puts this in every game page before the game's own scripts, inside
//   (function(){ var BOOT = {...}; <this file> })();
// then the client's helper (src/game/agent.js, the same file the desktop uses), then runner.js with the add-ons.
// BOOT: { gm: { addonId: { key: json } }, tokens: { addonId: token }, conf: { pumpMs } }
// The app answers through window.bccNative, which only the game's own sites get (WebViewCompat.addWebMessageListener).
"use strict";
if (window.__bcc) return;
var gm = BOOT.gm || {}, tokens = BOOT.tokens || {};
var has = Object.prototype.hasOwnProperty;
var own = function (id, tok) { return typeof id === "string" && typeof tok === "string" && has.call(tokens, id) && tokens[id] === tok; };
var listener = null, queue = [], hooked = null;

function nat() { return window.bccNative || null; }
function hookUp() {
  var N = nat();
  if (!N || hooked === N) return N;
  hooked = N;
  N.onmessage = function (e) {
    var m; try { m = JSON.parse(e.data); } catch (x) { return; }
    if (listener && m && typeof m.type === "string") { try { listener(m.type, m.d); } catch (x) { /* the helper's problem, not ours */ } }
  };
  while (queue.length) N.postMessage(queue.shift());
  return N;
}
function post(o) {
  var s; try { s = JSON.stringify(o); } catch (x) { return; }
  var N = hookUp();
  if (N) N.postMessage(s); else if (queue.length < 500) queue.push(s);
}
// (the app's object is there from the start on every WebView we know of; if one's late, keep trying a little)
if (!hookUp()) { var tries = 0; var t = setInterval(function () { if (hookUp() || ++tries > 100) clearInterval(t); }, 50); }

var api = {
  // an add-on's own storage (GM_getValue and friends): JSON text in, JSON text out
  gmGet: function (id, tok, k) { if (!own(id, tok)) return undefined; var s = gm[id]; return s && has.call(s, k) ? s[k] : undefined; },
  gmSet: function (id, tok, k, json) {
    if (!own(id, tok) || typeof k !== "string") return;
    if (json === undefined) { if (gm[id]) delete gm[id][k]; post({ t: "gm", id: id, tok: tok, k: k, v: null }); return; }
    (gm[id] = gm[id] || {})[k] = String(json);
    post({ t: "gm", id: id, tok: tok, k: k, v: String(json) });
  },
  gmList: function (id, tok) { return own(id, tok) ? Object.keys(gm[id] || {}) : []; },
  xhr: function (id, tok, reqId, o) { if (!own(id, tok)) return false; post({ t: "xhr", id: id, tok: tok, req: reqId, o: o }); return true; },
  // the helper's reports
  status: function (s) { post({ t: "status", s: s }); },
  cost: function () { /* the phone doesn't show add-on costs yet */ },
  hooks: function (h) { post({ t: "hooks", n: h && h.fns ? h.fns.length : 0, mods: h && h.mods ? h.mods.length : 0 }); },
  log: function (e) { post({ t: "log", e: e }); },
  menu: function (list) { post({ t: "menu", list: list }); },
  ext: function () { /* the phone has no quick bar yet */ },
  provided: function () { /* the phone has no Farm page yet */ },
  notify: function (n) { post({ t: "notify", n: n }); },
  answer: function (ask, v) { post({ t: "answer", ask: ask, v: v }); },
  // (v0.14) for the chat over the game: the lines the game showed, and chat servers' handshakes the game delivered
  chat: function (b) { post({ t: "chat", b: b }); },
  net: function (b) { post({ t: "net", b: b }); },
  // (no shared fits on a phone: the helper leaves __bccAgent.fits out, and the farm keeps them in the page's own storage)
  conf: Object.freeze(Object.assign({}, BOOT.conf || {})),
  onEvent: function (fn) { if (!listener && typeof fn === "function") listener = fn; },
};
Object.defineProperty(window, "__bcc", { value: Object.freeze(api), configurable: false, writable: false, enumerable: false });
post({ t: "hello", url: String(location.href) });
