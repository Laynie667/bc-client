// The quick bar's settings: which buttons show over each game, what your own buttons do, and their hotkeys. Pure
// functions (no Electron), so the tests can check them.
//
// Button ids:  "ext:<id>"  an add-on's own settings page (the game's list: PreferenceExtensionsSettings)
//              "fusam"     FUSAM's Addon Manager
//              "close"     back out of add-on pages, Preferences and FUSAM, to where you were
//              "c:<id>"    one of your own
"use strict";

// (v0.18) the words below go in the client's language lists (T.k marks them; the page shows them with T())
const T = { k: (s) => s };
const KINDS = {
  say: T.k("Say in chat"),
  fill: T.k("Put in the chat box (you send it)"),
  room: T.k("A room button"),
  screen: T.k("Open a game screen"),
  ext: T.k("Open an add-on's page"),
  command: T.k("An add-on's menu command"),
  tab: T.k("Go to another tab"),
  url: T.k("Open a web page"),
  tool: T.k("Open a studio page"),
};
const ROOM = { Kneel: T.k("Kneel or stand"), Dress: T.k("Wardrobe (in the room)"), Profile: T.k("My profile (in the room)"), RoomAdmin: T.k("Room settings"),
  Camera: T.k("Photo of the room"), Icons: T.k("Room icons"), MapView: T.k("Map view"), CharacterView: T.k("Character view"), Exit: T.k("Leave the room") };
const SCREENS = { prefs: T.k("Preferences"), extensions: T.k("Add-on settings (the list)"), friends: T.k("Friends list"), wardrobe: T.k("Wardrobe"), profile: T.k("My profile") };
const TOOLS = { studio: T.k("Outfit studio"), map: T.k("Map studio"), trance: T.k("Trance editor") };

// keys the client already uses (switching tabs, reload, zoom, dev tools, full screen), and the ones every text box needs
// (cut, copy, paste, select all, undo, redo). A hotkey is written "Ctrl+…" everywhere; on a Mac that's ⌘, and the Mac's
// own ⌘Q, ⌘W, ⌘H, ⌘M and ⌘, are left alone too.
const PF = require("./platform");
const RESERVED = PF.isMac
  ? /^(Ctrl\+(R|Tab|[0-9]|=|-|PageUp|PageDown|C|V|X|A|Z|Y|Q|W|H|M|,)|Ctrl\+Shift\+(I|Z|V|\[|\]|Tab)|Ctrl\+Alt\+I|F5|F11|F12)$/
  : /^(Ctrl\+(R|Tab|[0-9]|=|-|PageUp|PageDown|C|V|X|A|Z|Y)|Ctrl\+Shift\+(I|Tab|Z|V)|F5|F11|F12)$/;
const KEY = /^(Ctrl\+)?(Alt\+)?(Shift\+)?([A-Z0-9]|F([1-9]|1[0-2])|[`\-=[\];',./])$/;

function hotkey(s) {
  s = String(s || "").trim();
  if (!s) return "";
  if (!KEY.test(s) || RESERVED.test(s)) return "";
  // a bare letter, number or sign would eat your typing: it needs Ctrl or Alt (function keys are fine alone)
  if (!/^(Ctrl|Alt)\+/.test(s) && !/(^|\+)F([1-9]|1[0-2])$/.test(s)) return "";
  return s;
}

// what you pressed, the same way a hotkey is written ("Ctrl+Shift+B"), from Electron's before-input-event
function pressed(input) {
  if (!input || input.type !== "keyDown") return "";
  const code = String(input.code || "");
  let k = "";
  let m;
  if ((m = /^Key([A-Z])$/.exec(code))) k = m[1];
  else if ((m = /^(?:Digit|Numpad)([0-9])$/.exec(code))) k = m[1];
  else if (/^F([1-9]|1[0-2])$/.test(code)) k = code;
  else k = { Backquote: "`", Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]", Semicolon: ";", Quote: "'", Comma: ",", Period: ".", Slash: "/" }[code] || "";
  if (!k) return "";
  return ((PF.isMac ? input.meta : input.control || input.meta) ? "Ctrl+" : "") + (input.alt ? "Alt+" : "") + (input.shift ? "Shift+" : "") + k;
}

const str = (v, n) => String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, n);
// (button ids carry an add-on's own page name, which can be anything printable)
const id = (v) => { const t = String(v == null ? "" : v); return /^[^\u0000-\u001f\u007f]{1,90}$/.test(t) && /^(ext:.+|fusam|close|c:[a-z0-9]{4,16})$/.test(t) ? t : ""; };

function cleanButton(b) {
  if (!b || typeof b !== "object" || !KINDS[b.kind]) return null;
  const out = { id: /^c:[a-z0-9]{4,16}$/.test(String(b.id || "")) ? String(b.id) : "c:" + Math.random().toString(36).slice(2, 10),
    kind: b.kind, label: str(b.label, 40).trim() || KINDS[b.kind], icon: str(b.icon, 4).trim(), only: Array.isArray(b.only) ? b.only.filter((x) => /^[a-f0-9]{6,24}$/.test(String(x))).slice(0, 20) : [] };
  switch (b.kind) {
    case "say": case "fill": out.text = String(b.text || "").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").slice(0, 1000); if (!out.text.trim()) return null; break;
    case "room": if (!ROOM[b.action]) return null; out.action = b.action; break;
    case "screen": if (!SCREENS[b.screen]) return null; out.screen = b.screen; break;
    case "ext": out.ext = str(b.ext, 80); if (!out.ext) return null; break;
    case "command": out.addon = str(b.addon, 80); out.caption = str(b.caption, 120); if (!out.addon || !out.caption) return null; break;
    case "tab": out.acct = /^[a-f0-9]{6,24}$/.test(String(b.acct || "")) ? String(b.acct) : ""; if (!out.acct) return null; break;
    case "url": try { const u = new URL(String(b.url || "")); if (u.protocol !== "https:") return null; out.url = u.href.slice(0, 500); } catch (e) { return null; } break;
    case "tool": if (!TOOLS[b.tool]) return null; out.tool = b.tool; break;
  }
  return out;
}

const DEFAULT = () => ({ auto: true, hide: [], names: {}, keys: {}, order: [], custom: [] });

function clean(q) {
  const d = DEFAULT();
  if (!q || typeof q !== "object") return d;
  d.auto = q.auto !== false;
  d.hide = Array.isArray(q.hide) ? [...new Set(q.hide.map(id).filter(Boolean))].slice(0, 200) : [];
  d.order = Array.isArray(q.order) ? [...new Set(q.order.map(id).filter(Boolean))].slice(0, 200) : [];
  for (const [k, v] of Object.entries(q.names && typeof q.names === "object" ? q.names : {}).slice(0, 200)) { const kk = id(k), vv = str(v, 40).trim(); if (kk && vv) d.names[kk] = vv; }
  const taken = new Set();
  for (const [k, v] of Object.entries(q.keys && typeof q.keys === "object" ? q.keys : {}).slice(0, 200)) { const kk = id(k), vv = hotkey(v); if (kk && vv && !taken.has(vv)) { d.keys[kk] = vv; taken.add(vv); } }
  d.custom = (Array.isArray(q.custom) ? q.custom : []).map(cleanButton).filter(Boolean).slice(0, 40);
  return d;
}

// the buttons over one game, in order: its add-ons' pages (if shown), FUSAM (if it's on there), then your own
// ext: [{ id, label, image }] from that page; fusam: is FUSAM loaded there
function buttonsFor(q, { acct, ext = [], fusam = false } = {}) {
  q = q || DEFAULT();
  const out = [];
  if (q.auto) for (const e of ext) out.push({ id: "ext:" + e.id, kind: "ext", ext: e.id, label: e.label, image: e.image || "", auto: true });
  if (fusam) out.push({ id: "fusam", kind: "fusam", label: "FUSAM", auto: true });
  for (const c of q.custom) if (!c.only.length || c.only.includes(acct)) out.push({ ...c });
  const shown = out.filter((b) => !q.hide.includes(b.id)).map((b) => ({ ...b, label: q.names[b.id] || b.label, keys: q.keys[b.id] || "" }));
  const at = (b) => { const i = q.order.indexOf(b.id); return i < 0 ? 1e6 + out.indexOf(out.find((x) => x.id === b.id)) : i; };
  return shown.sort((a, b) => at(a) - at(b));
}

// what a button asks of the game's page (or of the client, for tabs, pages and studio pages)
function actionFor(q, buttonId, ctx = {}) {
  buttonId = String(buttonId || "");
  if (buttonId === "close") return { page: { kind: "close" } };
  if (buttonId === "fusam") return { page: { kind: "fusam" } };
  if (buttonId.startsWith("ext:")) return { page: { kind: "ext", id: buttonId.slice(4) } };
  const c = (q.custom || []).find((x) => x.id === buttonId);
  if (!c) return null;
  if (c.only.length && ctx.acct && !c.only.includes(ctx.acct)) return null;
  switch (c.kind) {
    case "say": return { page: { kind: "say", text: c.text, send: true } };
    case "fill": return { page: { kind: "say", text: c.text, send: false } };
    case "room": return { page: { kind: "room", action: c.action } };
    case "screen": return { page: { kind: "screen", screen: c.screen } };
    case "ext": return { page: { kind: "ext", id: c.ext } };
    case "command": return { page: { kind: "command", addon: c.addon, caption: c.caption } };
    case "tab": return { client: { kind: "tab", acct: c.acct } };
    case "url": return { client: { kind: "url", url: c.url } };
    case "tool": return { client: { kind: "tool", tool: c.tool } };
  }
  return null;
}

// which button a key press belongs to
function forKey(q, keyText) { if (!keyText) return null; for (const [b, k] of Object.entries(q.keys || {})) if (k === keyText) return b; return null; }

module.exports = { KINDS, ROOM, SCREENS, TOOLS, hotkey, pressed, clean, cleanButton, buttonsFor, actionFor, forKey, DEFAULT };
