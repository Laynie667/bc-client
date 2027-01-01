// The client's helper inside the game's page. It runs before the game and before any add-on, and it never changes the
// game (it only keeps frames coming to a tab nobody's looking at, see below): it watches (where you are, whether you're connected, how much each add-on costs), carries the add-ons' menu
// commands and web requests to the client, and does what the client asks of it: sign in (with the game's own
// LoginDoLogin, the same thing pressing Enter does), walk back into a room after a crash, and the quick bar's buttons
// (through the game's own doors: its "open this add-on's page", the room's own menu actions, the chat box).
/* global window, document, performance */
(function () {
  "use strict";
  if (window.__bccAgent) return;
  const bridge = window.__bcc;
  if (!bridge) return;
  const W = window;
  const safe = (fn) => { try { return fn(); } catch (e) { return undefined; } };

  // ── the prompt() box (v0.9.2) ──
  // Electron has no box for a page's prompt(): add-ons that ask for a line of text with it (BCOM naming a saved outfit,
  // Alexia, Dec 27) got nothing. The client's own box answers it instead, the same way: text, or null for Cancel.
  if (typeof bridge.prompt === "function") safe(() => {
    W.prompt = function prompt(message, value) { return bridge.prompt(message === undefined ? "" : String(message), value === undefined ? "" : String(value)); };
  });

  // ── frames when you're not looking ───────────────────────────────
  // The game draws (and runs most of its screen logic, and so do add-ons) once per animation frame. A browser stops
  // handing out frames to a page nobody can see: a tab you aren't on while Home is up, a minimized window. The game
  // then crawls along on its own fallback timer at about 2 a second. So when frames stop coming, this hands them out
  // from a timer instead, at up to the rate the client says (the game's own frame caps still apply on top); while real
  // frames are coming it does nothing at all. Off for an account set to slow down in the background.
  const conf = { pumpMs: Number(bridge.conf && bridge.conf.pumpMs) || 0 };
  (function pump() {
    const realRAF = W.requestAnimationFrame.bind(W), realCAF = W.cancelAnimationFrame.bind(W);
    const waiting = new Map();
    let seq = 0, lastReal = performance.now(), prevReal = 0;
    W.requestAnimationFrame = function requestAnimationFrame(cb) {
      const id = ++seq;
      const run = (t, real) => {
        if (real) { const n = performance.now(); if (n - lastReal > 1) { prevReal = lastReal; lastReal = n; } }
        const p = waiting.get(id); if (!p) return;
        waiting.delete(id);
        if (p.r) realCAF(p.r);
        if (p.t) clearTimeout(p.t);
        cb(t);
      };
      // (real frames coming one after another: the timer only stands by, a long way behind them. None, or only the odd
      // stray one a hidden page still gets now and then: the timer's turn)
      const flowing = performance.now() - lastReal < 100 && lastReal - prevReal < 100;
      const wait = conf.pumpMs > 0 ? (flowing ? 250 : conf.pumpMs) : 0;
      waiting.set(id, { r: realRAF((t) => run(t, true)), t: wait ? setTimeout(() => run(performance.now(), false), wait) : 0 });
      return id;
    };
    W.cancelAnimationFrame = function cancelAnimationFrame(id) {
      const p = waiting.get(id); if (!p) return;
      waiting.delete(id); if (p.r) realCAF(p.r); if (p.t) clearTimeout(p.t);
    };
  })();

  // ── add-on menu commands (GM_registerMenuCommand) ─────────────────
  const menu = new Map();   // id -> { addon, addonName, caption, fn }
  let menuSeq = 0, menuTimer = 0;
  function menuPublish() {
    clearTimeout(menuTimer);
    menuTimer = setTimeout(() => bridge.menu([...menu].map(([id, m]) => ({ id, addon: m.addon, addonName: m.addonName, caption: m.caption }))), 200);
  }

  // ── web requests for add-ons (GM_xmlhttpRequest), made by the client so the game's page rules don't block them ──
  const xhrs = new Map();
  let xhrSeq = 0;
  function xhr(addonId, token, o) {
    const id = "x" + (++xhrSeq);
    const req = { o, aborted: false };
    xhrs.set(id, req);
    let data = o.data;
    if (data != null && typeof data !== "string") { try { data = JSON.stringify(data); } catch (e) { data = String(data); } }
    let headers = {};
    try { headers = JSON.parse(JSON.stringify(o.headers || {})); } catch (e) { headers = {}; }
    const sent = bridge.xhr(addonId, token, id, { method: String(o.method || "GET"), url: String(o.url || ""), headers, data: data == null ? null : data, timeout: Number(o.timeout) || 0 });
    if (!sent) setTimeout(() => xhrDone(id, { error: "not allowed" }), 0);
    return { abort() { req.aborted = true; xhrs.delete(id); safe(() => o.onabort && o.onabort({})); } };
  }
  function xhrDone(id, r) {
    const req = xhrs.get(id); if (!req) return;
    xhrs.delete(id);
    const o = req.o;
    if (r.error) {
      const cb = r.timeout ? o.ontimeout || o.onerror : o.onerror;
      safe(() => cb && cb({ status: 0, statusText: r.error, error: r.error, finalUrl: o.url }));
    } else {
      let response = r.text;
      if (o.responseType === "json") response = safe(() => JSON.parse(r.text)) ?? null;
      const res = { status: r.status, statusText: r.statusText, readyState: 4, responseText: r.text, response, responseHeaders: r.headers, finalUrl: r.url };
      safe(() => o.onload && o.onload(res));
    }
    safe(() => o.onloadend && o.onloadend({}));
  }

  // ── errors: where they came from, so a report can say which add-on ──
  function report(kind, msg, stack, src) { safe(() => bridge.log({ kind, msg: String(msg || "").slice(0, 2000), stack: String(stack || "").slice(0, 4000), src: String(src || "") })); }
  // (0.13.1) the browser's own "ResizeObserver loop" notice is no crash: a page's layout took two goes in one frame, and
  // nothing broke. But an add-on's crash handler takes any uncaught error for one and covers the game with its report
  // (seen live, Dec 29). This listener runs first, so the notice stops here: not in the logbook, not on the screen.
  function harmlessError(msg) { return /^ResizeObserver loop (completed with undelivered notifications|limit exceeded)/.test(String(msg || "")); }
  W.addEventListener("error", (e) => {
    if (harmlessError(e.message)) { safe(() => { e.stopImmediatePropagation(); e.preventDefault(); }); return; }
    report("error", e.message, e.error && e.error.stack, e.filename);
  }, true);
  W.addEventListener("unhandledrejection", (e) => { const r = e.reason; report("rejection", r && r.message || r, r && r.stack, ""); });

  // ── what each add-on costs: the mod SDK calls these around every hook it runs ──
  // Hooks nest (one add-on's hook calls the next, and the last one calls the game), so each add-on is charged only its
  // own time: a stack, with the time spent in the ones inside taken off.
  const cost = new Map();   // mod -> { ms, calls, fns: Map(fn -> ms) }
  const stack = [];
  const now = () => performance.now();
  function enter(mod, fn) {
    const f = { mod, fn, t0: now(), inner: 0 };
    stack.push(f);
    return () => {
      const i = stack.lastIndexOf(f); if (i < 0) return;
      stack.length = i;   // (anything left inside threw past its own exit)
      const took = now() - f.t0, self = took - f.inner;
      if (stack.length) stack[stack.length - 1].inner += took;
      let c = cost.get(mod); if (!c) { c = { ms: 0, calls: 0, fns: new Map() }; cost.set(mod, c); }
      c.ms += self; c.calls++;
      c.fns.set(fn, (c.fns.get(fn) || 0) + self);
    };
  }
  let ours = null;   // the hooks we put in, to notice when somebody else swaps theirs in over ours
  function watchSdk() {
    const sdk = W.bcModSdk; if (!sdk || !sdk.errorReporterHooks) return;
    const h = sdk.errorReporterHooks;
    if (ours && h.hookEnter === ours.hookEnter && h.hookChainExit === ours.hookChainExit) return;
    // somebody else's (WCE puts in its own, to say which add-on threw): ours runs too, then theirs
    const theirEnter = h.hookEnter, theirExit = h.hookChainExit;
    const hookEnter = function (fn, mod) {
      const a = enter(mod, fn), b = theirEnter && theirEnter !== hookEnter ? safe(() => theirEnter(fn, mod)) : null;
      return () => { if (typeof b === "function") safe(b); a(); };
    };
    const hookChainExit = function (fn, mods) {
      const a = enter("(the game)", fn), b = theirExit && theirExit !== hookChainExit ? safe(() => theirExit(fn, mods)) : null;
      return () => { if (typeof b === "function") safe(b); a(); };
    };
    try { h.hookEnter = hookEnter; h.hookChainExit = hookChainExit; ours = { hookEnter, hookChainExit }; } catch (e) { /* sealed differently: no costs then */ }
  }
  let costSince = now();
  function costPublish() {
    const span = Math.max(1, now() - costSince); costSince = now();
    const rows = [];
    for (const [mod, c] of cost) {
      const top = [...c.fns].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([fn, ms]) => ({ fn, ms: Math.round(ms * 10) / 10 }));
      rows.push({ mod, ms: Math.round(c.ms * 10) / 10, calls: c.calls, perMin: Math.round(c.ms / span * 60000), top });
    }
    cost.clear();
    if (rows.length) bridge.cost({ span: Math.round(span), rows });
  }

  // ── which game functions the add-ons hook and patch (for the update-day check) ──
  function hooksSnapshot() {
    const sdk = W.bcModSdk; if (!sdk || typeof sdk.getPatchingInfo !== "function") return null;
    const out = [];
    for (const [name, p] of sdk.getPatchingInfo()) {
      out.push({ name, hash: p.originalHash, hookedBy: p.hookedByMods || [], patchedBy: p.patchedByMods || [],
        replaced: !!(p.sdkEntrypoint && p.currentEntrypoint && p.sdkEntrypoint !== p.currentEntrypoint) });
    }
    const mods = typeof sdk.getModsInfo === "function" ? sdk.getModsInfo().map((m) => ({ name: m.name, fullName: m.fullName, version: m.version, repository: m.repository || "" })) : [];
    return { gameVersion: String(W.GameVersion || ""), sdk: sdk.version, mods, fns: out };
  }

  // FUSAM, if it's here: what it loaded ({ BCX: "loaded", … }), and once you're signed in, the add-ons this account
  // switched on in it (FUSAM keeps those in the account's own extension settings on the game's server)
  function fusamState() {
    const F = W.FUSAM; if (!F || !F.present) return null;
    const loaded = {};
    for (const [k, v] of Object.entries(F.addons || {})) loaded[k] = String((v && v.status) || "");
    let account = null;
    const P = W.Player;
    if (P && P.MemberNumber && P.ExtensionSettings) {
      const raw = P.ExtensionSettings.FUSAMSettings;
      if (!raw) account = [];
      else {
        const s = JSON.parse((W.LZString && W.LZString.decompressFromBase64(raw)) || "{}") || {};
        const d = s.enabledDistributions && typeof s.enabledDistributions === "object" ? s.enabledDistributions : s;
        account = Object.keys(d || {});
      }
    }
    return { loaded, account };
  }

  // ── the quick bar ──────────────────────────────────────────────────
  // Every add-on settings page the game knows about (add-ons register them with PreferenceRegisterExtensionSetting),
  // so the client can put a button up for each; and the things those buttons do. They go through the same doors the
  // game's own buttons use (its own "open this add-on's page", the room's own menu actions, the chat box), so whatever
  // an add-on or an owner's rules put on those doors still holds.
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // (the game keeps that list in a top-level "let", which every script can see by name but isn't on window)
  /* global PreferenceExtensionsSettings */
  const extSettings = () => { try { return typeof PreferenceExtensionsSettings === "object" ? PreferenceExtensionsSettings : null; } catch (e) { return null; } };
  let quickFrom = "";   // the screen you were on when a quick button took you into Preferences
  function extList() {
    const S = extSettings(); if (!S || typeof S !== "object") return [];
    return Object.keys(S).slice(0, 60).map((id) => {
      const s = S[id] || {};
      const label = String(safe(() => typeof s.ButtonText === "function" ? s.ButtonText() : s.ButtonText) || id).replace(/\s+/g, " ").trim().slice(0, 60);
      let image = safe(() => typeof s.Image === "function" ? s.Image() : s.Image);
      image = typeof image === "string" && image ? safe(() => new URL(image, W.location.href).href) || "" : "";
      if (!/^(https:|data:image\/)/.test(image) || image.length > 300000) image = "";
      return { id: String(id).slice(0, 80), label, image };
    });
  }
  let extSig = "";
  function extPublish() {
    const S = extSettings();
    const sig = S && typeof S === "object" ? Object.keys(S).join("|") : "";
    if (sig === extSig) return;
    extSig = sig;
    bridge.ext(extList());
  }
  const signedIn = () => !!(W.Player && W.Player.MemberNumber && W.ServerIsConnected && !/^(Login|Relog)$/.test(String(W.CurrentScreen)));
  const inRoom = () => String(W.CurrentScreen) === "ChatRoom" && !!safe(() => W.ServerPlayerIsInChatRoom());
  const fusamBox = () => document.getElementById("fusam-addon-manager-container");
  function closeFusam() { const d = fusamBox(); if (!d) return false; safe(() => (typeof d.close === "function" ? d.close() : d.remove())); return true; }
  function rememberFrom() { const s = String(W.CurrentScreen || ""); if (s !== "Preference" && s !== "InformationSheet") quickFrom = s; }
  const ROOM_ACTIONS = new Set(["Kneel", "Dress", "Profile", "RoomAdmin", "Camera", "Icons", "CharacterView", "MapView", "Exit"]);

  async function openExt(id) {
    if (!signedIn()) return { ok: false, why: "sign in first" };
    const S = extSettings();
    if (!S || !S[id]) return { ok: false, why: "that add-on's page isn't here (is the add-on loaded in this tab?)" };
    if (typeof W.PreferenceSubscreenExtensionsOpen !== "function") return { ok: false, why: "this version of the game can't open an add-on's page directly" };
    closeFusam(); rememberFrom();
    await W.PreferenceSubscreenExtensionsOpen(id);
    return { ok: true };
  }
  async function openFusam() {
    if (!W.FUSAM || !W.FUSAM.present) return { ok: false, why: "FUSAM isn't loaded in this tab" };
    if (fusamBox()) return { ok: true };
    const scr = String(W.CurrentScreen || "");
    const onMain = scr === "Preference" && W.PreferenceSubscreen && W.PreferenceSubscreen.name === "Main";
    if (scr !== "Login" && !onMain) {
      if (!signedIn()) return { ok: false, why: "wait for the sign-in screen" };
      if (typeof W.PreferenceOpenSubscreen !== "function") return { ok: false, why: "this version of the game can't open Preferences from here" };
      rememberFrom();
      await W.PreferenceOpenSubscreen("Main");
    }
    for (let i = 0; i < 30 && !document.getElementById("fusam-show-button"); i++) await sleep(100);
    const b = document.getElementById("fusam-show-button");
    if (!b) return { ok: false, why: "FUSAM's button didn't come up" };
    b.click();
    return { ok: true };
  }
  // back out of add-on pages, Preferences and FUSAM, the game's own way, to where you were
  async function closeScreens() {
    let did = closeFusam();
    for (let i = 0; i < 12 && String(W.CurrentScreen) === "Preference"; i++) { did = true; safe(() => W.PreferenceExit()); await sleep(150); }
    const sel = W.InformationSheetSelection;
    if (String(W.CurrentScreen) === "InformationSheet" && quickFrom && sel && sel.IsPlayer && sel.IsPlayer()) { safe(() => W.InformationSheetExit()); did = true; }
    if (String(W.CurrentScreen) !== "Preference") quickFrom = "";
    return did ? { ok: true } : { ok: false, why: "nothing open to close" };
  }
  function sayIt(text, send) {
    if (!inRoom()) return { ok: false, why: "only in a chat room" };
    const el = document.getElementById("InputChat");
    if (!el || typeof W.ChatRoomSendChat !== "function") return { ok: false, why: "no chat box here" };
    text = String(text || "").slice(0, 1000);
    if (!text.trim()) return { ok: false, why: "nothing to say" };
    if (!send) { el.value = text; safe(() => { el.focus(); el.setSelectionRange(text.length, text.length); }); return { ok: true }; }
    const draft = el.value;   // (what you were typing stays put)
    el.value = text;
    W.ChatRoomSendChat();
    if (draft && !el.value) el.value = draft;
    return { ok: true };
  }
  async function openScreen(name) {
    if (!signedIn()) return { ok: false, why: "sign in first" };
    const room = inRoom(), scr = String(W.CurrentScreen);
    switch (name) {
      case "prefs": case "extensions":
        if (typeof W.PreferenceOpenSubscreen !== "function") return { ok: false, why: "not in this version of the game" };
        closeFusam(); rememberFrom(); await W.PreferenceOpenSubscreen(name === "prefs" ? "Main" : "Extensions"); return { ok: true };
      case "friends":
        if (typeof W.FriendListShow !== "function") return { ok: false, why: "not in this version of the game" };
        await W.FriendListShow(); return { ok: true };
      case "wardrobe":
        if (room) { W.ChatRoomMenuPerformAction("Dress", new MouseEvent("click")); return { ok: true }; }
        if (scr === "MainHall" && typeof W.CharacterAppearanceLoadCharacter === "function") { W.CharacterAppearanceLoadCharacter(W.Player); return { ok: true }; }
        return { ok: false, why: "from a room or the main hall" };
      case "profile":
        if (room) { W.ChatRoomMenuPerformAction("Profile", new MouseEvent("click")); return { ok: true }; }
        if (typeof W.InformationSheetLoadCharacter === "function") { W.InformationSheetLoadCharacter(W.Player); return { ok: true }; }
        return { ok: false, why: "not here" };
    }
    return { ok: false, why: "no such screen" };
  }
  async function quick(q) {
    switch (q && q.kind) {
      case "ext": return openExt(String(q.id || ""));
      case "fusam": return openFusam();
      case "close": return closeScreens();
      case "say": return sayIt(q.text, !!q.send);
      case "screen": return openScreen(String(q.screen || ""));
      case "room":
        if (!ROOM_ACTIONS.has(q.action)) return { ok: false, why: "no such room button" };
        if (!inRoom() || typeof W.ChatRoomMenuPerformAction !== "function") return { ok: false, why: "only in a chat room" };
        W.ChatRoomMenuPerformAction(q.action, new MouseEvent("click"));
        return { ok: true };
      case "command": {
        for (const [id, m] of menu) if (m.addonName === q.addon && m.caption === q.caption) { m.fn(); return { ok: true, id }; }
        return { ok: false, why: "that add-on command isn't here" };
      }
    }
    return { ok: false, why: "unknown button" };
  }

  // how fast the game is drawing (from its own frame timer), and its own caps on that
  let fpsSamples = [];
  function fpsNow() {
    const iv = Number(W.TimerRunInterval);
    if (iv > 0 && iv < 5000) { fpsSamples.push(1000 / iv); if (fpsSamples.length > 5) fpsSamples.shift(); }
    return fpsSamples.length ? Math.round(fpsSamples.reduce((a, b) => a + b, 0) / fpsSamples.length) : 0;
  }

  // ── where you are, every couple of seconds (and at once when it changes) ──
  let last = "", lastSent = 0;
  function status() {
    const P = W.Player;
    const s = {
      ver: String(W.GameVersion || ""),
      screen: String(W.CurrentScreen || ""),
      module: String(W.CurrentModule || ""),
      connected: !!W.ServerIsConnected,
      // (v0.18) the game's language (EN, DE, FR, RU, CN, TW, UA), for the client's own words
      lang: String(safe(() => W.localStorage.getItem("BondageClubLanguage")) || W.TranslationLanguage || ""),
      member: P && P.MemberNumber || 0,
      name: P ? (P.Nickname || P.Name || "") : "",
      room: safe(() => W.ServerPlayerIsInChatRoom && W.ServerPlayerIsInChatRoom() && W.ChatRoomData ? W.ChatRoomData.Name : "") || "",
      loginError: String(W.LoginErrorMessage || ""),   // the game's own key, e.g. "InvalidNamePassword"
      loginBusy: !!W.LoginSubmitted,
      queue: Number(W.LoginQueuePosition) >= 0 ? Number(W.LoginQueuePosition) : -1,
      sdk: !!W.bcModSdk,
      fusam: safe(fusamState) || null,
      pip: safe(pipHint) || null,
      fill: fillWant,
      far: farOn,
    };
    const fps = fpsNow();
    const key = JSON.stringify(s), t = Date.now();
    if (key !== last || t - lastSent > 10000) {
      last = key; lastSent = t;
      s.heap = safe(() => performance.memory && Math.round(performance.memory.usedJSHeapSize / 1048576)) || 0;
      s.heapMax = safe(() => performance.memory && Math.round(performance.memory.jsHeapSizeLimit / 1048576)) || 0;
      const G = P && P.GraphicsSettings;
      s.fps = { now: fps, max: G ? Number(G.MaxFPS) || 0 : 60, unfocused: G ? Number(G.MaxUnfocusedFPS) || 0 : 0 };
      bridge.status(s);
    }
  }

  // ── the client's asks ──
  function login(name, pw) {
    if (!/^(Login|Relog)$/.test(String(W.CurrentScreen)) || !W.ServerIsConnected || typeof W.LoginDoLogin !== "function") return false;
    if (W.LoginSubmitted) return false;
    // signed out mid-game, the game wants that same account back: never a different one
    const was = String(W.CurrentScreen) === "Relog" && W.Player && W.Player.AccountName ? String(W.Player.AccountName) : "";
    if (was && name && String(name).toLowerCase() !== was.toLowerCase()) return false;
    W.LoginDoLogin(String(was || name || ""), String(pw || ""));
    return true;
  }
  // ── picture in picture (Laynie, Dec 23: "a picture in picture of the screen, minus the chat, like youtube can. and
  // maybe picture in picture for when the visors running"). The phone's own floating window, or the desktop's small
  // always-on-top one, shows this same page; the client tells the page when it's small, and the page shows only:
  //   - an add-on's own view when one asks for it (the farm's visor, or anything marked data-bcc-pip), at the window's shape
  //   - in a chat room, the room itself: the left half of the game's picture, where everyone stands, square, no chat
  //   - anywhere else, the game's whole picture with nothing over it
  // pipHint() tells the client which, so it can shape the small window before it opens (in status, every couple of seconds).
  // (the room: the left half of the picture covers the window, never stretched; a window that isn't square loses a little edge)
  const PIP_KEEP = "[data-bcc-pip], #fhc-visor, #fhc-visor-wm, #fhc-visor-after, #bcc-pip-chat";
  // (v0.22, Laynie: "the video also scales weird when put into picture in picture on a phone") a view fills the whole
  // small window, and the window takes the view's shape: a film's own (the farm's visor playing one), a shape the view
  // asks for (data-bcc-pip-aspect="16/9"), or the view's own box
  const pipClamp = (a) => (Number.isFinite(a) && a > 0 ? Math.round(Math.max(0.42, Math.min(2.39, a)) * 100) / 100 : 0);
  function pipAspectOf(el) {
    if (!el) return 0;
    const asked = String((el.getAttribute && el.getAttribute("data-bcc-pip-aspect")) || "");
    if (asked) { const p = asked.split(/[/:x]/).map(Number); const a = p.length === 2 ? p[0] / p[1] : p[0]; if (pipClamp(a)) return pipClamp(a); }
    const fr = el.querySelector && el.querySelector("iframe.film");
    if (fr) {
      const v = safe(() => fr.contentDocument && fr.contentDocument.querySelector("video"));
      if (v && v.videoWidth > 0 && v.videoHeight > 0) return pipClamp(v.videoWidth / v.videoHeight);
    }
    const em = el.querySelector && el.querySelector("iframe.embed, video");
    if (em && em.tagName === "VIDEO" && em.videoWidth > 0 && em.videoHeight > 0) return pipClamp(em.videoWidth / em.videoHeight);
    if (em && em.tagName === "IFRAME") return pipClamp(16 / 9);   // (a tube's player: its films are nearly all this shape)
    const r = el.getBoundingClientRect && el.getBoundingClientRect();
    return r && r.width > 0 && r.height > 0 ? pipClamp(r.width / r.height) : 0;
  }
  function pipHint() {
    const d = W.document;
    const el = d && d.querySelector ? d.querySelector("[data-bcc-pip], #fhc-visor") : null;
    if (el) { const aspect = safe(() => pipAspectOf(el)) || 0; return aspect ? { mode: "view", aspect } : { mode: "view" }; }
    return { mode: String(W.CurrentScreen) === "ChatRoom" ? "room" : "game" };
  }
  let pipOn = "";
  function pip(d) {
    const doc = W.document; if (!doc || !doc.documentElement) return false;
    const on = !!(d && d.on);
    let st = doc.getElementById("bcc-pip-css");
    if (!on) { if (st) st.remove(); doc.documentElement.removeAttribute("data-bcc-pip-mode"); pipOn = ""; safe(pipChatDraw); return true; }
    if ("chat" in (d || {})) pipChat = !!d.chat;
    const mode = pipHint().mode;
    if (!st) {
      st = doc.createElement("style"); st.id = "bcc-pip-css";
      // everything over the game's picture goes (the chat, the buttons, any add-on's panels) except what asked to stay
      st.textContent = `html[data-bcc-pip-mode] body > :not(canvas):not(${PIP_KEEP}) { display: none !important; }
html[data-bcc-pip-mode] body > canvas:not(#MainCanvas) { display: none !important; }
html[data-bcc-pip-mode="room"] #MainCanvas { --s: max(100vw, 100vh); width: calc(2 * var(--s)) !important; height: var(--s) !important; left: 0 !important; right: auto !important; top: calc((100vh - var(--s)) / 2) !important; bottom: auto !important; margin: 0 !important; }
html[data-bcc-pip-mode="view"] #fhc-visor, html[data-bcc-pip-mode="view"] [data-bcc-pip] { position: fixed !important; left: 0 !important; top: 0 !important; right: auto !important; bottom: auto !important; width: 100vw !important; height: 100vh !important; margin: 0 !important; transform: none !important; }
html[data-bcc-pip-mode="view"] #fhc-visor-wm, html[data-bcc-pip-mode="view"] #MainCanvas { visibility: hidden !important; }
html[data-bcc-pip-mode] { cursor: none; background: #000 !important; }
#bcc-pip-chat { position: fixed; left: 0; right: 0; bottom: 0; z-index: 2147483000; padding: 3vmin 3vmin 2.5vmin; pointer-events: none; color: #fff;
  background: linear-gradient(rgba(0,0,0,0), rgba(0,0,0,.75) 35%); font: 500 clamp(8px, 6.2vmin, 17px)/1.28 system-ui, -apple-system, "Segoe UI", sans-serif; text-shadow: 0 1px 2px #000; }
#bcc-pip-chat .l { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#bcc-pip-chat b { color: #ffc2e2; font-weight: 700; }
#bcc-pip-chat .k-emote, #bcc-pip-chat .k-action, #bcc-pip-chat .k-activity { font-style: italic; color: #e8d6f4; }
#bcc-pip-chat .k-whisper { color: #f6b6ea; } #bcc-pip-chat .k-beep { color: #ffe2a0; }`;
      (doc.head || doc.documentElement).appendChild(st);
    }
    doc.documentElement.setAttribute("data-bcc-pip-mode", mode);
    pipOn = mode;
    safe(pipChatDraw);
    return mode;
  }
  // ── (v0.22) the small window's chat strip (Laynie, Jan 1, from the phone list: "picture in picture with a chat strip"):
  // the last three lines of the room along the bottom of the small window, so someone out and about can follow what's
  // going on. Only when the app asks for it (its "chat" in the pip ask); read from what the game shows, like the panel.
  const pipLines = [];
  let pipChat = false;
  function pipLine(m) {
    if (!m || m.old || !/^(chat|emote|action|activity|whisper|beep)$/.test(m.k) || !String(m.text || "").trim()) return;
    const who = m.k === "whisper" ? (m.mine ? "→ " + (m.toName || "") : (m.name || "") + " 🤫") : m.k === "beep" ? (m.mine ? "🔔 → " + (m.toName || "") : "🔔 " + (m.name || "")) : m.k === "chat" ? String(m.name || "") : "";
    pipLines.push({ who, text: String(m.text).replace(/\s+/g, " ").slice(0, 200), k: m.k });
    if (pipLines.length > 3) pipLines.splice(0, pipLines.length - 3);
    if (pipOn) safe(pipChatDraw);
  }
  function pipChatDraw() {
    const doc = W.document; if (!doc || !doc.body || typeof doc.getElementById !== "function") return;
    let box = doc.getElementById("bcc-pip-chat");
    if (!pipOn || !pipChat || !pipLines.length) { if (box) box.remove(); return; }
    if (!box) { box = doc.createElement("div"); box.id = "bcc-pip-chat"; doc.body.appendChild(box); }
    while (box.firstChild) box.removeChild(box.firstChild);
    for (const l of pipLines) {
      const row = doc.createElement("div"); row.className = "l k-" + l.k;
      if (l.who) { const b = doc.createElement("b"); b.textContent = l.who + (/^(chat|whisper|beep)$/.test(l.k) ? ": " : " "); row.appendChild(b); }
      row.appendChild(doc.createTextNode(l.text));
      box.appendChild(row);
    }
  }

  // ── (v0.22) away (Laynie, Jan 1, from the phone list: "an away note while the app's in the background"). While the
  // app's in the background it says so (the app's setting): the game's own away bubble (the Afk emoticon the game puts
  // up by itself after five idle minutes) shows at once in a room, and, if she asked for it, whispers and beeps get her
  // away note back, once a person every 20 minutes. Back in front, the bubble goes back to what it was.
  const away = { on: false, note: "", reply: false, bubble: true, set: false, was: null, told: new Map() };
  function awaySet(d) {
    const on = !!(d && d.on);
    away.note = String(d && d.note || "").replace(/\s+/g, " ").trim().slice(0, 200);
    away.reply = !!(d && d.reply) && !!away.note;
    away.bubble = !(d && d.bubble === false);
    if (on !== away.on) { away.on = on; if (!on) { away.told.clear(); safe(() => awayBubble(false)); } }
    awayTick();
    return { ok: true, on };
  }
  function awayBubble(put) {
    const P = W.Player; if (!P || typeof W.CharacterSetFacialExpression !== "function") return;
    const cur = safe(() => { const it = W.InventoryGet(P, "Emoticon"); return it && it.Property ? it.Property.Expression || null : null; }) || null;
    if (put) {
      if (away.set || !inRoom()) return;
      away.was = cur === "Afk" ? null : cur; away.set = true;
      if (cur !== "Afk") W.CharacterSetFacialExpression(P, "Emoticon", "Afk");
      return;
    }
    if (!away.set) return;
    away.set = false;
    // (the game's own idle timer may have put its bubble up over ours and kept "Afk" as what to go back to: it's told
    // the real one, and puts it back itself at the first touch)
    if (W.AfkTimerIsSet) { if (W.AfkTimerOldEmoticon === "Afk") W.AfkTimerOldEmoticon = away.was || null; }
    else if (cur === "Afk") W.CharacterSetFacialExpression(P, "Emoticon", away.was || null);
    away.was = null;
  }
  function awayTick() { if (away.on && away.bubble) safe(() => awayBubble(true)); }
  setInterval(awayTick, 5000);
  function awayAnswer(m) {
    if (!away.on || !away.reply || !m || m.mine || m.old || (m.k !== "whisper" && m.k !== "beep") || !m.from) return;
    if (/^\(away\)/i.test(String(m.text || ""))) return;   // (two people away don't answer each other's notes)
    const now = Date.now();
    if (now - (away.told.get(m.from) || 0) < 20 * 60000) return;
    away.told.set(m.from, now);
    setTimeout(() => safe(() => chatSay({ kind: m.k, to: m.from, text: "(away) " + away.note })), 1200);
  }
  // (while small, follow the page: the visor going on or off, or walking out of the room, changes what's shown)
  setInterval(() => { if (pipOn) { const m = safe(() => pipHint().mode); if (m && m !== pipOn) safe(() => pip({ on: true })); } }, 1000);

  // ── (v0.9.1) the client's chat open on this game: the game's own chat steps aside and the room takes its space (Laynie,
  // Dec 27: "when the launcher chat is open, it should hide the normal BC chat and stretch the game screen to fill the
  // emptied space. When it is closed, the normal chat should return.") The same trick as the small window: the game's
  // picture is made twice as wide as the room, so the room fills what's free and the chat half falls off the edge. The
  // room's buttons (leave, wardrobe, profile…) and the struggle bar stay, in a strip just above the room, as wide as it.
  // Only in a chat room with nothing open over it: a character's menu (it needs the right half), the map's colour picker,
  // the map with its chat dragged shut, or the small window give the game its own layout back at once.
  // (nothing of the game's own is changed: take the style away and the game puts everything back itself)
  let fillWant = false, fillSig = "", fillLoop = 0, fillSplitWas = null;
  // (v0.9.2) a map room's map is sized to fill what's free (Laynie, Dec 27: "the margins are preserved instead of filling
  // the screen"): the game's map divider is set for it while the room fills, and put back as it was after. A room without
  // a map is drawn square by the game, so a wide space keeps some edge there.
  // (v0.9.3, Laynie: "there is still a margin at the bottom of the screen, that i think the chat buttons would be better
  // placed there, maybe smaller and more narrow so the map can extend up to the bottom of the add-ons bar") the room at
  // the very top; the game's buttons under it in a smaller, narrower strip, in what's left at the bottom, growin' back
  // toward the game's own size when there's room to spare
  const ROW_MIN = 46, ROW_GAME = 63;   // a strip row, in the game's units: at its smallest, and the game's own
  function mapWidthFor(vw, vh, rows) {
    const kH = vh / (1000 + rows * ROW_MIN), fit = vw / kH;
    if (fit <= 1500) return Math.max(500, Math.round(fit));
    const k2 = Math.min(vw / 2000, kH);
    return 2000 * k2 * k2 > 1500 * kH * kH ? 2000 : 1500;
  }
  function fillNow() {
    const doc = W.document; if (!doc || !doc.documentElement) return;
    const st = doc.getElementById("bcc-fill-css");
    const div = doc.getElementById("chat-room-div"), menu = doc.getElementById("chat-room-top-menu");
    const view = safe(() => doc.getElementById("chat-room-content").getAttribute("data-view")) || "";
    const split = Number(W.ChatRoomMapViewSplitPosition) || 1000;
    const ok = fillWant && !pipOn && String(W.CurrentScreen) === "ChatRoom" && W.CurrentCharacter == null && !W.ChatRoomMapViewColorPicker
      && !!div && !!menu && (view === "Map" || !div.hasAttribute("hidden"));
    if (!ok) {
      // (the map divider back where it was)
      if (fillSplitWas != null) { const was = fillSplitWas; fillSplitWas = null; if (String(W.CurrentScreen) === "ChatRoom") safe(() => W.ChatRoomMapViewSetSplitPosition(was)); }
      if (st) {
        st.remove(); fillSig = "";
        // (back as it was: the log at its newest line, the typing box measured again, as the game does when its chat comes back)
        W.requestAnimationFrame(() => safe(() => {
          const log = doc.getElementById("TextAreaChatLog"); if (log) log.scrollTop = log.scrollHeight;
          const box = doc.getElementById("InputChat"); if (box) box.dispatchEvent(new W.InputEvent("input"));
        }));
      }
      return;
    }
    const vw = W.innerWidth, vh = W.innerHeight;
    const bar = doc.getElementById("chat-room-struggle-bar"), barOn = !!(bar && !bar.hidden && bar.parentElement === div);
    const rows = barOn ? 2 : 1;
    let R = 1000;   // the room's width, in the game's units (it's 1000 tall)
    if (view === "Map") {
      R = mapWidthFor(vw, vh, rows);
      if (split !== R && typeof W.ChatRoomMapViewSetSplitPosition === "function") {
        if (fillSplitWas == null) fillSplitWas = split;
        safe(() => W.ChatRoomMapViewSetSplitPosition(R));
      }
      R = Math.min(2000, Number(W.ChatRoomMapViewSplitPosition) || R);
    }
    const nBtn = [...menu.querySelectorAll(".chat-room-top-menu-btn")].filter((b) => !b.hidden && b.style.display !== "none").length || 9;
    const sig = [vw, vh, R, rows, nBtn].join("|");
    if (st && sig === fillSig) return;
    fillSig = sig;
    // the room as big as fits at the top, with room left under it for the strip
    const k = Math.min(vw / R, vh / (1000 + rows * ROW_MIN));
    const roomW = R * k, roomH = Math.round(1000 * k), spare = vh - roomH;
    const rowH = Math.max(18, Math.round(Math.min(ROW_GAME * k, Math.max(ROW_MIN * k, spare / rows))));
    const stripTop = roomH + Math.max(0, Math.round((spare - rows * rowH) / 2));
    const left = Math.round((vw - roomW) / 2);
    // the buttons as narrow as sits right (each a little under twice as wide as it's tall); the struggle bar as wide as the room
    const menuW = Math.round(Math.min(vw, Math.max(roomW, 1000 * k), nBtn * rowH * 1.9)), menuL = Math.round((vw - menuW) / 2);
    const barW = Math.round(Math.min(vw, Math.max(roomW, 1000 * k, menuW))), barL = Math.round((vw - barW) / 2);
    const px = (n) => Math.round(n) + "px";
    const css = `#MainCanvas { width: ${px(2000 * k)} !important; height: ${px(roomH)} !important; left: ${px(left)} !important; top: 0 !important; right: auto !important; bottom: auto !important; margin: 0 !important; }
#chat-room-div[hidden] { display: block !important; }
#chat-room-div > :not(#chat-room-top-menu):not(#chat-room-struggle-bar) { display: none !important; }
#chat-room-top-menu, #chat-room-struggle-bar { position: fixed !important; height: ${px(rowH - 3)} !important; font-size: ${px(rowH * 0.55)} !important; margin: 0 !important; }
#chat-room-top-menu { top: ${px(stripTop)} !important; left: ${px(menuL)} !important; width: ${px(menuW)} !important; }
#chat-room-struggle-bar { top: ${px(stripTop + rowH)} !important; left: ${px(barL)} !important; width: ${px(barW)} !important; }`;
    let el = st;
    if (!el) { el = doc.createElement("style"); el.id = "bcc-fill-css"; (doc.head || doc.documentElement).appendChild(el); }
    el.textContent = css;
  }
  // (v0.9.2) the game opens a person's menu only in the left 1000 of its picture, where the room used to end; a map wider
  // than that (as it is while the room fills the space) has people the game never let you right-click (Laynie, Dec 27).
  // While the room fills, a right-click on someone out there opens the game's own menu for them.
  W.addEventListener("contextmenu", (e) => {
    // (v0.9.3: the game's MainCanvas is a let, out of reach from here, so the canvas is found by its id; 0.9.2 looked for
    // it on the window, never found it, and so never opened the menu: Laynie, Dec 27)
    const cv = W.document.getElementById("MainCanvas");
    if (!fillSig || !cv || e.target !== cv) return;
    const C = W.ChatRoomMapViewFocusedCharacter, x = Number(W.MouseX);
    if (!C || !(x > 1000) || x > (Number(W.ChatRoomMapViewSplitPosition) || 1000) || W.CurrentCharacter != null) return;
    if (!safe(() => W.ChatRoomMapViewIsActive())) return;
    if (W.ChatRoomMapViewEditMode === "Tile" || W.ChatRoomMapViewEditMode === "Object" || W.ChatRoomMapViewEditStarted) return;
    const P = W.Player; if (P && P.ArousalSettings && typeof P.ArousalSettings.OrgasmTimer === "number" && P.ArousalSettings.OrgasmTimer > 0) return;
    if (!W.ContextualMenu || typeof W.ContextualMenu.show !== "function") return;
    e.preventDefault(); e.stopImmediatePropagation();
    safe(() => W.ContextualMenu.show("character", { character: C }, { event: e }));
  }, true);
  function fillTick() { fillLoop = 0; safe(fillNow); if (fillWant || W.document.getElementById("bcc-fill-css")) fillLoop = W.requestAnimationFrame(fillTick); }
  function fill(on) {
    fillWant = !!on;
    if (!fillLoop) fillTick();
    return fillWant;
  }
  // (a tab in the background doesn't draw, so a timer keeps it right too: it's ready the moment the tab comes up)
  setInterval(() => { if (fillWant || fillSig) safe(fillNow); }, 1000);

  function join(room) {
    if (!room || !W.ServerIsConnected || !W.Player || !W.Player.MemberNumber) return false;
    if (/^(Login|Relog)$/.test(String(W.CurrentScreen)) || safe(() => W.ServerPlayerIsInChatRoom())) return false;
    W.ServerSend("ChatRoomJoin", { Name: String(room) });
    return true;
  }

  // ── add-ons' own pages in the client (its Farm page), and their alerts ─────
  // An add-on hands over what it wants shown: a little status (cards of rows), its settings, and alerts. It decides
  // what goes in: never logs or anything private (the farm's add-ons keep those in the game). The client only ever
  // asks it to change a setting you changed on the Farm page, through the add-on's own set(), which refuses whatever
  // it refuses in the game (hardcore and the like). Nothing it hands over is kept on disk.
  const providers = new Map();   // id -> { name, version, state(), settings(), set(key, value), act(name) }
  const txt = (v, n) => String(v == null ? "" : v).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").slice(0, n);
  const KINDS = /^(ok|warn|bad|info)$/;
  function cleanState(st) {
    const cards = Array.isArray(st && st.cards) ? st.cards.slice(0, 16) : [];
    return { badge: txt(st && st.badge, 40), cards: cards.map((c) => ({ title: txt(c && c.title, 80), note: txt(c && c.note, 400), kind: KINDS.test(c && c.kind) ? c.kind : "",
      rows: (Array.isArray(c && c.rows) ? c.rows.slice(0, 40) : []).map((r) => Array.isArray(r) ? [txt(r[0], 80), txt(r[1], 200), KINDS.test(r[2]) ? r[2] : ""] : [txt(r, 200), "", ""]) })) };
  }
  const TYPES = /^(bool|choice|number|text|button)$/;
  function cleanSettings(list) {
    return (Array.isArray(list) ? list.slice(0, 200) : []).filter((x) => x && TYPES.test(x.type) && /^[A-Za-z0-9_.:-]{1,60}$/.test(String(x.key || ""))).map((x) => ({
      key: String(x.key), type: x.type, label: txt(x.label || x.key, 100), help: txt(x.help, 300), group: txt(x.group, 60), locked: !!x.locked, why: txt(x.why, 160),
      value: x.type === "bool" ? !!x.value : x.type === "number" ? (Number.isFinite(+x.value) ? +x.value : 0) : x.type === "button" ? null : txt(x.value, 400),
      min: x.min != null && Number.isFinite(+x.min) ? +x.min : null, max: x.max != null && Number.isFinite(+x.max) ? +x.max : null,
      choices: x.type === "choice" && Array.isArray(x.choices) ? x.choices.slice(0, 40).map((c) => Array.isArray(c) ? [txt(c[0], 80), txt(c[1] == null ? c[0] : c[1], 100)] : [txt(c, 80), txt(c, 100)]) : null,
    }));
  }
  let provTimer = 0, provSig = "";
  function provPublish() {
    provTimer = 0;
    const list = [];
    for (const [id, p] of providers) {
      const st = safe(() => cleanState(p.state ? p.state() : null)) || { badge: "", cards: [] };
      const set = safe(() => cleanSettings(p.settings ? p.settings() : null)) || [];
      list.push({ id, name: txt(p.name || id, 60), version: txt(p.version, 30), state: st, settings: set, acts: Array.isArray(p.acts) ? p.acts.slice(0, 12).map((a) => [txt(a[0], 40), txt(a[1], 60)]) : [] });
    }
    let json = JSON.stringify(list);
    if (json.length > 300000) json = JSON.stringify(list.map((x) => ({ ...x, state: { badge: x.state.badge, cards: [{ title: "Too much to show", rows: [], note: "", kind: "warn" }] } })));
    if (json === provSig) return;
    provSig = json;
    bridge.provided(JSON.parse(json));
  }
  const provSoon = (ms = 300) => { if (!provTimer) provTimer = setTimeout(provPublish, ms); };
  const notes = new Map();   // id -> times of its recent alerts (at most 8 a minute each)
  function notify(id, n) {
    if (!providers.has(id) || !n) return false;
    const now = Date.now(), t = (notes.get(id) || []).filter((x) => now - x < 60000);
    if (t.length >= 8) return false;
    t.push(now); notes.set(id, t);
    bridge.notify({ id, name: txt(providers.get(id).name || id, 60), title: txt(n.title, 90), body: txt(n.body, 300), kind: KINDS.test(n.kind) ? n.kind : "info", important: !!n.important, tag: txt(n.tag, 40) });
    return true;
  }
  async function provAsk(d) {
    const p = providers.get(String(d.id || "")); if (!p) return { ok: false, why: "that add-on isn't here" };
    if (d.what === "set") {
      const def = (cleanSettings(safe(() => p.settings()) || [])).find((x) => x.key === d.key);
      if (!def) return { ok: false, why: "no such setting" };
      if (def.locked) return { ok: false, why: def.why || "locked" };
      let v = d.value;
      if (def.type === "bool") v = !!v;
      else if (def.type === "number") { v = Number(v); if (!Number.isFinite(v)) return { ok: false, why: "not a number" }; if (def.min != null) v = Math.max(def.min, v); if (def.max != null) v = Math.min(def.max, v); }
      else if (def.type === "choice") { if (!def.choices.some((c) => c[0] === String(v))) return { ok: false, why: "not one of its choices" }; v = String(v); }
      else if (def.type === "text") v = txt(v, 400);
      else if (def.type === "button") v = true;
      const r = await p.set(def.key, v);
      provSoon(50);
      return r && typeof r === "object" ? { ok: r.ok !== false, why: txt(r.why, 200) } : { ok: r !== false };
    }
    if (d.what === "act") {
      if (typeof p.act !== "function") return { ok: false, why: "nothing to do" };
      const r = await p.act(txt(d.name, 40));
      provSoon(50);
      return r && typeof r === "object" ? { ok: r.ok !== false, why: txt(r.why, 200) } : { ok: r !== false };
    }
    return { ok: false };
  }

  // the drawn body's fits, shared by every account (see the client's fitstore.js); onNew hears when another game kept some
  const fitsHeard = new Set();
  const fitsApi = Object.freeze({
    version: 1,
    list: (stamp, since) => bridge.fits("list", String(stamp), Number(since) || 0),
    get: (stamp, h) => bridge.fits("get", String(stamp), String(h)),
    put: (stamp, rec, png) => bridge.fits("put", String(stamp), rec && typeof rec === "object" ? { ...rec } : null, png instanceof Uint8Array ? png : png instanceof ArrayBuffer ? new Uint8Array(png) : null),
    touch: (stamp, hs) => bridge.fits("touch", String(stamp), Array.isArray(hs) ? hs.slice(0, 2000).map(String) : []),
    clear: (stamp) => bridge.fits("clear", String(stamp)),
    stats: () => bridge.fits("stats", ""),
    onNew(fn) { if (typeof fn === "function" && fitsHeard.size < 8) fitsHeard.add(fn); },
  });

  // ── (v0.9) the chat, for the client's chat panel ─────────────────
  // Read from what the game shows (its chat log on screen, and its beep log), never from the wire: a gagged voice
  // stays garbled, a name the game hides (sensory deprivation) stays hidden, and what an add-on keeps out of the log
  // never shows. Sending goes through the game's own doors too (its chat box and its beep sender), so gags, rules
  // and every add-on that listens to them still have their say.
  const chat = { log: null, obs: null, q: [], timer: 0, seen: new WeakSet(), beeps: new WeakSet(), beepsAt: null, peopleSig: "", meSig: "", room: null };
  const chatOn = typeof bridge.chat === "function";
  const nick = (C) => safe(() => W.CharacterNickname(C)) || (C && (C.Nickname || C.Name)) || "";
  function badgesFor(mn) {
    const P = W.Player, out = []; if (!P || !mn) return out;
    if (safe(() => P.Ownership && P.Ownership.MemberNumber === mn)) out.push("owner");
    if (safe(() => (P.Lovership || []).some((l) => l && l.MemberNumber === mn))) out.push("lover");
    if (safe(() => W.FarmhandDeed && typeof W.FarmhandDeed.isKey === "function" && W.FarmhandDeed.isKey(mn))) out.push("key");
    const C = safe(() => (W.ChatRoomCharacter || []).find((c) => c && c.MemberNumber === mn));
    if (C && safe(() => C.Ownership && C.Ownership.MemberNumber === P.MemberNumber)) out.push("yours");
    if (!out.length && safe(() => (P.FriendList || []).includes(mn))) out.push("friend");
    return out;
  }
  function chatPush(m) {
    safe(() => pipLine(m)); safe(() => awayAnswer(m));
    chat.q.push(m);
    if (!chat.timer) chat.timer = setTimeout(chatSend, 150);
  }
  function chatSend() {
    chat.timer = 0;
    const msgs = chat.q.splice(0, 300), out = { msgs };
    const P = W.Player;
    if (P && P.MemberNumber) { const me = { member: P.MemberNumber, name: nick(P) }, sig = JSON.stringify(me); if (sig !== chat.meSig) { chat.meSig = sig; out.me = me; } }
    const room = inRoom() ? String(safe(() => W.ChatRoomData.Name) || "") : "";
    if (room !== chat.room) { chat.room = room; out.room = room; }
    const people = inRoom() ? (W.ChatRoomCharacter || []).filter((c) => c && c.MemberNumber && c.MemberNumber !== (P && P.MemberNumber) && !safe(() => W.ChatRoomHideIdentity(c)))
      .map((c) => ({ member: c.MemberNumber, name: nick(c), color: String(c.LabelColor || ""), b: badgesFor(c.MemberNumber) })) : [];
    const ps = JSON.stringify(people); if (ps !== chat.peopleSig) { chat.peopleSig = ps; out.people = people; }
    if (msgs.length || out.me || out.room !== undefined || out.people) safe(() => bridge.chat(out));
    if (chat.q.length) chat.timer = setTimeout(chatSend, 150);
  }
  function chatRead(div, old) {
    if (!div || div.nodeType !== 1 || !div.classList || !div.classList.contains("ChatMessage") || chat.seen.has(div)) return;
    chat.seen.add(div);
    // (v0.9.4, Laynie: "when i send a emote with *, it double sends") WCE's "pending messages" shows what you sent at once
    // as a stand-in ("Name: *what you sent*", with loading dots) and takes it away when the server's own copy comes
    // back; the room only ever gets the one. The stand-in is never read, so the panel keeps just the real line.
    if (div.classList.contains("bce-pending") || div.hasAttribute("data-nonce")) return;
    const cls = div.classList, P = W.Player, me = P && P.MemberNumber;
    const type = ["Chat", "Whisper", "Emote", "Action", "Activity", "ServerMessage", "LocalMessage"].find((t) => cls.contains("ChatMessage" + t)) || "";
    const from = Number(div.getAttribute("data-sender")) || 0, to = Number(div.getAttribute("data-target")) || 0;
    const nameEl = div.querySelector(".ChatMessageName");
    const color = String(safe(() => (nameEl && nameEl.style.getPropertyValue("--label-color")) || div.style.getPropertyValue("--label-color")) || "").trim();
    const origEl = div.querySelector(".chat-room-message-original");
    const content = div.querySelector(".chat-room-message-content");
    let text;
    if (content) text = content.textContent;
    else {
      const c = div.cloneNode(true);
      // (v0.9.1: also the game's hidden time-and-sender tag, put on lines without a reply id: it read as "43221397: …")
      for (const x of c.querySelectorAll(".ReplyButton, .chat-room-message-reply, .ChatMessageName, .chat-room-message-popup, .chat-room-message-original, .chat-room-metadata, .chat-room-time, .chat-room-sender")) x.remove();
      text = c.textContent;
      if (type === "Chat" || type === "Whisper") text = text.replace(/^[^:]*:\s?/, "");
    }
    text = String(text || "").trim();
    const m = { t: Date.now(), k: "", from, to, text, color, orig: origEl ? String(origEl.textContent || "").replace(/^\[|\]$/g, "") : "", mine: !!me && from === me, old: !!old, room: chat.room || "" };
    if (cls.contains("chat-room-sep")) { m.k = "room"; m.text = text || String(safe(() => W.ChatRoomData.Name) || ""); }
    else if (cls.contains("ChatMessageEnterLeave")) m.k = "enter";
    else m.k = { Chat: "chat", Whisper: "whisper", Emote: "emote", Action: "action", Activity: "activity", ServerMessage: "server", LocalMessage: "local" }[type] || "";
    if (!m.k) return;
    // (v0.9.1) the same line shown twice, once without a reply id (the game's or an add-on's own copy, at once) and once
    // with one (the server's): kept once
    // (v0.9.2: and in what was already in the log when the panel started readin' it, matched by the game's own time
    // stamp on the line, as the live test caught on a slow machine)
    if (m.k === "chat" || m.k === "whisper" || m.k === "emote") {
      const mid = content ? String(content.getAttribute("msgid") || "") : "", now = Date.now();
      // (0.12.1: one copy already in the log and the other arriving just after the panel started reading are matched by
      // the game's time stamp too; two live copies need no stamp, two old ones need the same stamp)
      const base = m.k + "|" + from + "|" + to + "|" + text, tm = String(div.getAttribute("data-time") || "");
      chat.twins = (chat.twins || []).filter((x) => now - x.t < 6000);
      if (chat.twins.some((x) => x.base === base && !!x.mid !== !!mid && ((!old && !x.old) || (tm && x.tm === tm)))) return;
      chat.twins.push({ base, mid, t: now, old: !!old, tm });
    }
    if (m.k === "whisper") {
      const other = m.mine ? to : from, C = safe(() => (W.ChatRoomCharacter || []).find((c) => c && c.MemberNumber === other));
      const shown = nameEl ? String(nameEl.textContent || "").trim() : "";
      if (m.mine) { m.name = nick(P); m.toName = shown || nick(C); } else { m.name = shown || nick(C); m.toName = nick(P); }
      m.b = badgesFor(other);
    } else if (m.k === "chat") { m.name = nameEl ? String(nameEl.textContent || "").trim() : ""; m.b = badgesFor(from); }
    else if (m.k === "emote" || m.k === "action" || m.k === "activity") m.b = badgesFor(from);
    chatPush(m);
  }
  function chatWatch() {
    const log = document.getElementById("TextAreaChatLog");
    if (log === chat.log) return;
    if (chat.obs) { chat.obs.disconnect(); chat.obs = null; }
    chat.log = log;
    if (!log) return;
    chat.room = inRoom() ? String(safe(() => W.ChatRoomData.Name) || "") : "";
    for (const d of log.querySelectorAll(".ChatMessage")) safe(() => chatRead(d, true));
    chat.obs = new MutationObserver((list) => {
      for (const r of list) for (const n of r.addedNodes) {
        if (n.nodeType !== 1) continue;
        if (n.classList && n.classList.contains("ChatMessage")) safe(() => chatRead(n, false));
        else if (n.querySelectorAll) for (const d of n.querySelectorAll(".ChatMessage")) safe(() => chatRead(d, false));
      }
    });
    chat.obs.observe(log, { childList: true, subtree: true });
  }
  function beepWatch() {
    const L = W.FriendListBeepLog; if (!Array.isArray(L)) return;
    const first = chat.beepsAt !== L; chat.beepsAt = L;
    for (const b of L) {
      if (!b || typeof b !== "object" || chat.beeps.has(b)) continue;
      chat.beeps.add(b);
      if (typeof b.MemberNumber !== "number") continue;
      const raw = typeof b.Message === "string" ? b.Message : "";
      const parsed = raw ? safe(() => W.FriendListBeepParseMessage(raw)) : null;
      if (parsed && parsed.metadata && parsed.metadata.messageType === "Reaction") continue;
      const text = parsed && typeof parsed.text === "string" ? parsed.text : raw.split("\uf124")[0];
      const P = W.Player, mine = !!b.Sent;
      // (0.12.5) a "beep" from your own number that you didn't send is an add-on's notice dressed as one (an
      // auto-reconnect's "Reconnected!" from "VOID" in "VOID"): it opened a person tab whose box beeped yourself. It's
      // left out; the game's own line for it ("show beeps in chat") still lands in System.
      if (!mine && P && b.MemberNumber === P.MemberNumber) continue;
      chatPush({ t: b.Time instanceof Date ? b.Time.getTime() : Date.now(), k: "beep", from: mine ? (P && P.MemberNumber) || 0 : b.MemberNumber, to: mine ? b.MemberNumber : (P && P.MemberNumber) || 0,
        name: mine ? nick(P) : String(b.MemberName || ""), toName: mine ? String(b.MemberName || "") : nick(P), text: String(text || "").trim(), mine, old: first,
        room: String(b.ChatRoomName || ""), b: badgesFor(b.MemberNumber) });
    }
  }
  if (chatOn) setInterval(() => { safe(chatWatch); safe(beepWatch); if (inRoom() || chat.room) safe(() => { if (!chat.timer) chatSend(); }); }, 1000);
  // ── (v0.10) player-hosted chat servers: the handshake that starts a direct connection goes through the game ──
  // As a hidden message when they're in this room (the game never shows those), or as a beep of our own kind, which the
  // game delivers only if they have us on their friend list and never shows either. The game says who sent it, so the
  // other client knows the member number is real. In pieces of 900 when it's a beep.
  const NET = "BCCNet";
  function netSend(d) {
    if (!signedIn() || !W.ServerSocket || typeof W.ServerSend !== "function") return { ok: false, why: "sign in to the game first" };
    const to = Number(d && d.to) || 0; if (!to) return { ok: false, why: "to who?" };
    const json = JSON.stringify(d.data || {});
    if (json.length > 12000) return { ok: false, why: "too long" };
    if (inRoom() && (W.ChatRoomCharacter || []).some((c) => c && c.MemberNumber === to)) {
      W.ServerSend("ChatRoomChat", { Content: NET, Type: "Hidden", Target: to, Dictionary: [{ Tag: "bccnet", Text: json }] });
      return { ok: true, how: "room" };
    }
    const P = W.Player;
    if (!(P && Array.isArray(P.FriendList) && P.FriendList.includes(to))) return { ok: false, why: "be in the same room as them, or friends with them both ways" };
    const id = Math.random().toString(36).slice(2, 8), n = Math.ceil(json.length / 900);
    for (let i = 0; i < n; i++) W.ServerSend("AccountBeep", { MemberNumber: to, BeepType: NET, Message: id + "|" + i + "|" + n + "|" + json.slice(i * 900, (i + 1) * 900) });
    return { ok: true, how: "beep" };
  }
  let netSock = null;
  const netParts = new Map();
  function netIn(from, name, json) {
    let data; try { data = JSON.parse(json); } catch (e) { return; }
    const P = W.Player, black = !!(P && Array.isArray(P.BlackList) && P.BlackList.includes(from));
    safe(() => bridge.net({ from, name: String(name || "").slice(0, 80), black, d: data }));
  }
  function netWatch() {
    const S = W.ServerSocket;
    if (!S || typeof S.on !== "function" || netSock === S || typeof bridge.net !== "function") return;
    netSock = S;
    S.on("ChatRoomMessage", (d) => safe(() => {
      if (!d || d.Type !== "Hidden" || d.Content !== NET || !Array.isArray(d.Dictionary) || typeof d.Sender !== "number") return;
      if (farIn(d)) return;
      const x = d.Dictionary.find((e) => e && e.Tag === "bccnet"); if (!x || typeof x.Text !== "string" || x.Text.length > 12000) return;
      const C = (W.ChatRoomCharacter || []).find((c) => c && c.MemberNumber === d.Sender);
      netIn(d.Sender, C ? nick(C) : "", x.Text);
    }));
    S.on("AccountBeep", (d) => safe(() => {
      if (!d || d.BeepType !== NET || typeof d.Message !== "string" || typeof d.MemberNumber !== "number") return;
      const parts = d.Message.split("|"), id = parts[0], i = Number(parts[1]), n = Number(parts[2]), body = parts.slice(3).join("|");
      if (!(n > 0 && n <= 14 && i >= 0 && i < n)) return;
      const k = d.MemberNumber + ":" + id, p = netParts.get(k) || { got: [], at: Date.now() };
      p.got[i] = body; netParts.set(k, p);
      for (const [kk, v] of netParts) if (Date.now() - v.at > 60000) netParts.delete(kk);
      if (p.got.filter((s) => s !== undefined).length < n) return;
      netParts.delete(k);
      netIn(d.MemberNumber, String(d.MemberName || ""), p.got.join(""));
    }));
  }
  setInterval(() => safe(netWatch), 2000);

  // ── (v0.12) whispers across the map (Laynie, Dec 28: "being able to whisper across the map in our chat would be nice") ──
  // The game lets you whisper only someone a step away on a map, and strips a whisper from further off down to its OOC
  // bits on the hearer's side. Between two people on the BC Client who both have it switched on: the sender's client
  // asks the other's (unseen) whether it hears whispers from across the map, and if so the whisper goes the game's own
  // way with only the distance lifted for it (gags and rules still apply); the hearer's client lets whispers to them
  // through the map's distance (being deafened still counts). Nobody else ever gets a half-stripped whisper.
  var farOn = false;   // (var: the page's status, sent from further up, may read it before this line has run)
  const farYes = new Map(), farWait = new Map();   // member -> when they said yes · member -> who's waiting for their answer
  function farHide(to, text) { W.ServerSend("ChatRoomChat", { Content: NET, Type: "Hidden", Target: to, Dictionary: [{ Tag: "bccfar", Text: text }] }); }
  function farIn(d) {
    const x = d.Dictionary.find((e) => e && e.Tag === "bccfar"); if (!x) return false;
    if (x.Text === "?" && farOn) safe(() => farHide(d.Sender, "!"));
    if (x.Text === "!") { farYes.set(d.Sender, Date.now()); const w = farWait.get(d.Sender); if (w) { farWait.delete(d.Sender); w(true); } }
    return true;
  }
  function farAsk(to) {
    const was = farYes.get(to);
    if (was && Date.now() - was < 600000) return Promise.resolve(true);
    return new Promise((res) => {
      const t = setTimeout(() => { if (farWait.get(to) === done) farWait.delete(to); res(false); }, 2500);
      const done = (v) => { clearTimeout(t); res(v); };
      farWait.set(to, done);
      if (!safe(() => { farHide(to, "?"); return true; })) done(false);
    });
  }
  // the hearer's side: the map's hearing distance steps aside for whispers to this player (and nothing else)
  let farHooked = null;
  function farHook() {
    const list = W.ChatRoomMessageHandlers; if (!Array.isArray(list)) return;
    const hd = list.find((x) => x && x.Description === "Map room hearing distances" && typeof x.Callback === "function");
    if (!hd || hd === farHooked || hd.__bccFar) return;
    const orig = hd.Callback;
    hd.Callback = function (data) { if (farOn && data && data.Type === "Whisper") return false; return orig.apply(this, arguments); };
    hd.__bccFar = true; farHooked = hd;
  }
  setInterval(() => safe(farHook), 3000);

  // sending, asked by the chat panel: to the room, a whisper, or a beep
  function chatSay(d) {
    const kind = String(d && d.kind || ""), text = String(d && d.text || "").slice(0, 1000), to = Number(d && d.to) || 0;
    if (!text.trim()) return { ok: false, why: "nothing to say" };
    if (kind === "beep") {
      if (!signedIn()) return { ok: false, why: "sign in first" };
      if (!to) return { ok: false, why: "beep who?" };
      if (typeof W.ServerSendBeepMessage !== "function") return { ok: false, why: "this game version can't beep from here" };
      W.ServerSendBeepMessage(to, text, { includeRoom: !!d.withRoom });
      return { ok: true };
    }
    if (!inRoom()) return { ok: false, why: "only in a chat room" };
    // (the game's own whisper target from before: if a whisper from here is still settling, the one from before that)
    const prev = wPend ? wPend.prev : typeof W.ChatRoomTargetMemberNumber === "number" ? W.ChatRoomTargetMemberNumber : -1;
    if (wPend) { clearTimeout(wPend.t); wPend = null; }
    const setTarget = (n) => safe(() => W.ChatRoomSetTarget(n));
    if (kind !== "whisper") { setTarget(-1); try { return sayIt(text, true); } finally { setTarget(prev); } }
    return whisperSafe(to, text, prev, setTarget);
  }
  // (v0.9.1) a whisper never lands in the room (Laynie, Dec 27: "when a select whispers or a conversation with a specific
  // person meant to be a whisper, it currently sends as a regular message to the room"). The game's own chat box sends
  // to its whisper target, and add-ons hook that path in many ways; so while a whisper goes out, whatever the game sends
  // to the server is watched: a line about to go to the whole room is held back, and the whisper tried once more through
  // the game's own whisper sender (gags and rules on whispers still apply). If that's no whisper either, nothing goes.
  // which add-ons hook a game function (for the logbook)
  function hookersOf(fn) { return safe(() => { const info = W.bcModSdk && W.bcModSdk.getPatchingInfo && W.bcModSdk.getPatchingInfo(); const x = info && info.get && info.get(fn); return x ? (x.hookedByMods || []).concat(x.patchedByMods || []).join(", ") || "nobody" : "nobody"; }) || "?"; }
  // (after a whisper the game keeps them as its whisper target a moment, so an add-on that sends a beat late still whispers)
  let wPend = null;
  function settle(prev, setTarget) { if (wPend) clearTimeout(wPend.t); wPend = { prev, t: setTimeout(() => { wPend = null; setTarget(prev); }, 1500) }; }
  function whisperSafe(to, text, prev, setTarget, lift) {
    const no = (why) => { setTarget(prev); return { ok: false, why }; };
    if (!to) return no("whisper to who?");
    const them = (W.ChatRoomCharacter || []).find((c) => c && c.MemberNumber === to);
    if (!them) return no("they're not in the room");
    if (/^\s*(\*|\/(me|emote|action|act)\b)/i.test(text)) return no("emotes and actions go to the whole room in the game, so they can't be whispered");
    if (!lift && safe(() => W.ChatRoomMapViewIsActive() && !W.ChatRoomMapViewCharacterOnWhisperRange(them) && !W.ChatRoomMapViewHasSuperPowers())) {
      if (!farOn) return no("they're too far away on the map to whisper to (whispers across the map, with others on the BC Client, can be switched on in the chat's settings)");
      return farAsk(to).then((yes) => (yes ? whisperSafe(to, text, prev, setTarget, true) : no("they're too far away on the map: whispering across it needs them on the BC Client, with whispers across the map switched on")));
    }
    const real = W.ServerSend;
    if (typeof real !== "function") return no("no way to send here");
    let sent = false, held = 0, heldAs = "", far = false, noTarget = false, targetErr = "";
    const guard = function (type, data) {
      if (type === "ChatRoomChat" && data && typeof data === "object" && data.Type !== "Hidden" && data.Type !== "LocalMessage") {
        if (data.Type === "Whisper" && Number(data.Target) === to) sent = true;
        else if (data.Type === "Whisper") { held++; heldAs = "a whisper to #" + data.Target; return; }
        else { held++; heldAs = "a " + String(data.Type || "line").toLowerCase() + " to the room (the whisper target was " + W.ChatRoomTargetMemberNumber + ")"; return; }
      }
      return real.apply(this, arguments);
    };
    W.ServerSend = guard;
    // (across the map: the distance lifted for this one whisper to them, while it's sent)
    const realRange = W.ChatRoomMapViewCharacterOnWhisperRange;
    const near = lift && typeof realRange === "function" ? function (C) { return (C && C.MemberNumber === to) || realRange.apply(this, arguments); } : null;
    if (near) W.ChatRoomMapViewCharacterOnWhisperRange = near;
    try {
      try { W.ChatRoomSetTarget(to); } catch (e) { targetErr = String(e && e.message || e).slice(0, 200); }
      if (W.ChatRoomTargetMemberNumber !== to) noTarget = true;
      else safe(() => sayIt(text, true));
      // (the chat box went to send it, but not as a whisper to them; or the game wouldn't take them as its whisper target, as
      // Laynie and Alexia both saw in 0.9.1: by the game's own whisper sender, the one its chat box uses (gags, and the rules
      // that watch whispers, still apply). Not after a rule stopped it: that isn't tried again another way)
      if (!sent && (held || noTarget) && typeof W.ChatRoomSendWhisper === "function") { const r = safe(() => W.ChatRoomSendWhisper(to, text)); if (r === "target-out-of-range") far = true; }
    } finally {
      if (W.ServerSend === guard) W.ServerSend = real;
      if (near && W.ChatRoomMapViewCharacterOnWhisperRange === near) W.ChatRoomMapViewCharacterOnWhisperRange = realRange;
      if (noTarget) setTarget(prev); else settle(prev, setTarget);
    }
    if (held) safe(() => report("warn", "chat panel: a whisper to #" + to + " was about to go out as " + heldAs + "; held back" + (sent ? ", and sent as a whisper instead" : ""), "", ""));
    if (noTarget) safe(() => report("warn", "chat panel: the game's whisper target didn't take #" + to + " (it read " + String(W.ChatRoomTargetMemberNumber) + (targetErr ? "; setting it threw: " + targetErr : "") + "; hooked by: " + hookersOf("ChatRoomSetTarget") + ")" + (sent ? "; sent by the game's own whisper sender" : ""), "", ""));
    if (sent) return { ok: true };
    if (far) return { ok: false, why: "they're too far away on the map to whisper to" };
    return { ok: false, why: held ? "held back: the game was about to say it to the room instead of whispering it (" + heldAs + ")" : "the game didn't send it (a rule or an add-on may have stopped it)" };
  }

  bridge.onEvent((type, d) => {
    switch (type) {
      case "chat-say": Promise.resolve(safe(() => chatSay(d))).then((r) => bridge.answer(d.ask, r || { ok: false, why: "it didn't go" }), () => bridge.answer(d.ask, { ok: false, why: "it didn't go" })); break;
      case "chat-far": farOn = !!(d && d.on); break;
      case "net-send": bridge.answer(d.ask, safe(() => netSend(d)) || { ok: false, why: "it didn't go" }); break;
      case "chat-fill": safe(() => fill(d && d.on)); break;
      case "menu": { const m = menu.get(d.id); if (m) { try { m.fn(); } catch (e) { report("error", "menu command " + m.caption + ": " + (e && e.message), e && e.stack, ""); } } break; }
      case "xhr": xhrDone(d.id, d.r); break;
      case "login": bridge.answer(d.ask, login(d.name, d.pw)); d.pw = ""; break;
      case "join": bridge.answer(d.ask, join(d.room)); break;
      case "hooks": bridge.answer(d.ask, hooksSnapshot()); break;
      case "toast": safe(() => W.ToastManager ? W.ToastManager.info(String(d.text)) : console.info("[BC Client]", d.text)); break;
      case "conf": if (d && typeof d.pumpMs === "number") conf.pumpMs = Math.max(0, Math.min(1000, d.pumpMs)); break;
      case "pip": bridge.answer(d.ask, safe(() => pip(d)) || false); break;
      case "away": bridge.answer(d.ask, safe(() => awaySet(d)) || { ok: false }); break;
      case "fits-new": for (const f of fitsHeard) safe(() => f(String(d.stamp || ""))); break;
      case "provider": Promise.resolve().then(() => provAsk(d)).then((r) => bridge.answer(d.ask, r), (e) => bridge.answer(d.ask, { ok: false, why: String(e && e.message || e).slice(0, 200) })); break;
      case "quick": Promise.resolve().then(() => quick(d.q)).then((r) => bridge.answer(d.ask, r || { ok: false }), (e) => bridge.answer(d.ask, { ok: false, why: String(e && e.message || e).slice(0, 200) })); break;
    }
  });

  Object.defineProperty(W, "__bccAgent", { configurable: false, writable: false, enumerable: false, value: Object.freeze({
    menuAdd(addon, addonName, caption, fn) { const id = "m" + (++menuSeq); menu.set(id, { addon, addonName, caption, fn }); menuPublish(); return id; },
    menuRemove(id) { if (menu.delete(id)) menuPublish(); },
    xhr,
    addonError(id, name, e) { report("addon", name + ": " + (e && e.message || e), e && e.stack, "bc-client/addons/" + id); },
    // an add-on's own page in the client (see above): provide once, say changed() when something moves, notify() for alerts
    provide(id, p) {
      id = String(id || "");
      if (!/^[A-Za-z0-9_.-]{1,40}$/.test(id) || !p || typeof p !== "object") return false;
      providers.set(id, { name: p.name, version: p.version, acts: p.acts, state: typeof p.state === "function" ? p.state : null, settings: typeof p.settings === "function" ? p.settings : null,
        set: typeof p.set === "function" ? p.set : () => ({ ok: false, why: "it can't be changed from here" }), act: typeof p.act === "function" ? p.act : null });
      provSoon(); return true;
    },
    changed(id) { if (providers.has(String(id))) provSoon(); },
    notify(id, n) { return notify(String(id || ""), n); },
    // (only where the client keeps fits: on a phone the farm keeps them in the page's own storage instead)
    fits: typeof bridge.fits === "function" ? fitsApi : undefined,
    version: 1,
  }) });

  setInterval(() => { safe(watchSdk); safe(status); safe(extPublish); if (providers.size) provSoon(0); }, 2000);
  setInterval(() => safe(costPublish), 15000);
  // tell the client what the add-ons hook, whenever that changes (they come in at their own pace: some only once
  // you've signed in), a few seconds after it settles
  let hookSig = "", hookTimer = 0;
  setInterval(() => {
    const sdk = W.bcModSdk; if (!sdk || typeof sdk.getModsInfo !== "function") return;
    const sig = safe(() => sdk.getModsInfo().length + ":" + sdk.getPatchingInfo().size) || "";
    if (!sig || sig === hookSig) return;
    hookSig = sig;
    clearTimeout(hookTimer);
    hookTimer = setTimeout(() => { const h = safe(hooksSnapshot); if (h && (h.fns.length || h.mods.length)) bridge.hooks(h); }, 6000);
  }, 2000);
})();
