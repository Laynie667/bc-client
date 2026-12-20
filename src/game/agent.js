// The client's helper inside the game's page. It runs before the game and before any add-on, and it never changes the
// game: it watches (where you are, whether you're connected, how much each add-on costs), carries the add-ons' menu
// commands and web requests to the client, and does the two things the client asks of it: sign in (with the game's
// own LoginDoLogin, the same thing pressing Enter does) and walk back into a room after a crash.
/* global window, document, performance */
(function () {
  "use strict";
  if (window.__bccAgent) return;
  const bridge = window.__bcc;
  if (!bridge) return;
  const W = window;
  const safe = (fn) => { try { return fn(); } catch (e) { return undefined; } };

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
  W.addEventListener("error", (e) => report("error", e.message, e.error && e.error.stack, e.filename), true);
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

  // ── where you are, every couple of seconds (and at once when it changes) ──
  let last = "", lastSent = 0;
  function status() {
    const P = W.Player;
    const s = {
      ver: String(W.GameVersion || ""),
      screen: String(W.CurrentScreen || ""),
      module: String(W.CurrentModule || ""),
      connected: !!W.ServerIsConnected,
      member: P && P.MemberNumber || 0,
      name: P ? (P.Nickname || P.Name || "") : "",
      room: safe(() => W.ServerPlayerIsInChatRoom && W.ServerPlayerIsInChatRoom() && W.ChatRoomData ? W.ChatRoomData.Name : "") || "",
      loginError: String(W.LoginErrorMessage || ""),   // the game's own key, e.g. "InvalidNamePassword"
      loginBusy: !!W.LoginSubmitted,
      queue: Number(W.LoginQueuePosition) >= 0 ? Number(W.LoginQueuePosition) : -1,
      sdk: !!W.bcModSdk,
      fusam: safe(fusamState) || null,
    };
    const key = JSON.stringify(s), t = Date.now();
    if (key !== last || t - lastSent > 10000) {
      last = key; lastSent = t;
      s.heap = safe(() => performance.memory && Math.round(performance.memory.usedJSHeapSize / 1048576)) || 0;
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
  function join(room) {
    if (!room || !W.ServerIsConnected || !W.Player || !W.Player.MemberNumber) return false;
    if (/^(Login|Relog)$/.test(String(W.CurrentScreen)) || safe(() => W.ServerPlayerIsInChatRoom())) return false;
    W.ServerSend("ChatRoomJoin", { Name: String(room) });
    return true;
  }

  bridge.onEvent((type, d) => {
    switch (type) {
      case "menu": { const m = menu.get(d.id); if (m) { try { m.fn(); } catch (e) { report("error", "menu command " + m.caption + ": " + (e && e.message), e && e.stack, ""); } } break; }
      case "xhr": xhrDone(d.id, d.r); break;
      case "login": bridge.answer(d.ask, login(d.name, d.pw)); d.pw = ""; break;
      case "join": bridge.answer(d.ask, join(d.room)); break;
      case "hooks": bridge.answer(d.ask, hooksSnapshot()); break;
      case "toast": safe(() => W.ToastManager ? W.ToastManager.info(String(d.text)) : console.info("[BC Client]", d.text)); break;
    }
  });

  Object.defineProperty(W, "__bccAgent", { configurable: false, writable: false, enumerable: false, value: Object.freeze({
    menuAdd(addon, addonName, caption, fn) { const id = "m" + (++menuSeq); menu.set(id, { addon, addonName, caption, fn }); menuPublish(); return id; },
    menuRemove(id) { if (menu.delete(id)) menuPublish(); },
    xhr,
    addonError(id, name, e) { report("addon", name + ": " + (e && e.message || e), e && e.stack, "bc-client/addons/" + id); },
  }) });

  setInterval(() => { safe(watchSdk); safe(status); }, 2000);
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
