// (v0.14) THE CHAT ON A PHONE: the last step of the launcher plan Laynie picked on Dec 27, chat servers on phones. A
// full-screen chat over the game (the game keeps going behind it), the servers you've joined connected while they're
// up and greyed while they're not, and what you say while one's away sent when it's back. On an iPhone it only works
// while it's on screen.
//
// This page is the desktop's chat panel (chatui.js, chatsrv.js), with the desktop's own chat and server code under it
// (chatnode.js: chat.js, servers.js and the rest, on nodeshim.js). The game window it sits over (GameActivity on
// Android, GameController on iPhones) carries messages between it and the game's page:
//
//   app → here:  boot {acct, label, files, prefs, uiLang?, phone?, bubble?} · chat {b} (lines from the game's helper) ·
//                net {b} (a handshake the game delivered) · answer {id, v} · shown {on, dock?} · game {up} · app {front}
//                · reply {kind: "dm", host, to, text} (an answer typed on an alert)
//   here → app:  ready · ask {id, type, d} (chat-say, net-send, quick: for the game's helper) · save {name, text} ·
//                notify {title, body, kind, from, name, text, host?, quiet?} · hide · full {on} · pop · open {url} ·
//                test {r} (the self-test's result)
//
// (v0.22, Laynie's phone list, Jan 1) Upright, the app docks this page under the game (shown with dock): a row of big
// buttons at the bottom does the game's own kneel, wardrobe, map and friends, and the quick replies sit under the box.
// In Android's floating chat bubble (?bubble) it's the room's chat only: the chat servers stay with the game's own.
//
// A phone joins servers but doesn't host one: a phone sleeps, and its server would sleep with it.
//
// Opened in a plain browser it shows a made-up game to look at (?preview), and ?selftest connects two servers in
// this one page over real direct connections (what the phone smoke tests in CI run).
"use strict";
(function () {
  const W = window, Q = new URLSearchParams(location.search);
  const PHONE_SHARE_MAX = 50 * 1048576, PHONE_FETCH_MAX = 300 * 1048576;

  // (v0.18) the app's own words: in the phone's language, or the one picked on the app's home screen when the app's
  // boot says it (uiLang; core.js puts it in the game's boot file, for the game window to pass on) (i18n.js, its lists
  // in i18n-words.js)
  function useLang(code) { BccI18n.setLang(code || BccI18n.pick(navigator.language) || "en"); T.dom(); }
  useLang("");

  // ── the app, on the other side ──
  const native = (() => {
    let fn = () => {};
    const take = (m) => { if (m && typeof m === "object") fn(m); };
    if (W.bccChat && typeof W.bccChat.postMessage === "function") {   // Android (only this page's own address gets it)
      W.bccChat.onmessage = (e) => { let m = null; try { m = JSON.parse(e.data); } catch (x) { return; } take(m); };
      return { kind: "android", post: (o) => W.bccChat.postMessage(JSON.stringify(o)), on: (f) => { fn = f; } };
    }
    if (W.webkit && W.webkit.messageHandlers && W.webkit.messageHandlers.bccChat) {   // iPhone
      W.__bccChatIn = (m) => take(typeof m === "string" ? JSON.parse(m) : m);
      return { kind: "ios", post: (o) => W.webkit.messageHandlers.bccChat.postMessage(JSON.stringify(o)), on: (f) => { fn = f; } };
    }
    const p = previewApp(take);
    return { kind: "preview", post: p.post, on: (f) => { fn = f; } };
  })();

  // ── the desktop's code, in this page ──
  const Shim = W.BCCShim, R = W.BCCNode.require;
  const { createChat } = R("./chat.js"), { createServers } = R("./servers.js");
  const ROOT = "/data";
  Shim.persist.test = (p) => /^\/data\/(servers\/(joined|keys)-[^/]+\.json|prefs\.json)$/.test(p);
  Shim.persist.save = (p, text) => native.post({ t: "save", name: p.slice(ROOT.length + 1), text });

  let acct = "", label = "", prefs = {}, shown = true, gameUp = true, chat = null, servers = null, panel = null;
  // (v0.22) the phone's own settings (the app's Settings: alerts, quick replies), docked under the game, in a bubble,
  // and whether the app's in front at all
  let phone = { alerts: "me", quick: [] }, docked = false, front = true;
  const bubble = Q.has("bubble");
  const online = W.BccOnline ? W.BccOnline.createOnline() : null;
  // (v0.17) a phone translates online only (the on-computer translator is the computer client's)
  const phoneTr = () => { if (prefs.translate && typeof prefs.translate === "object" && prefs.translate.how !== "online") prefs.translate = { ...prefs.translate, how: "online" }; };
  const chatFns = [], srvFns = [], changeFns = [], picked = new Map();

  // asking the game's page something (through the app), and its answer
  const asks = new Map(); let askN = 0;
  function askGame(type, d, ms = 8000) {
    return new Promise((res) => {
      const id = "c" + (++askN);
      const t = setTimeout(() => { asks.delete(id); res(null); }, ms);
      asks.set(id, (v) => { clearTimeout(t); res(v); });
      native.post({ t: "ask", id, type, d });
    });
  }

  // the direct connections: src/net/net.js in this page (loaded after this file), its news to whichever servers made it
  const nets = new Map();   // account -> servers (one, or two in the self-test)
  let netDo = null;
  W.bccNet = {
    tell(type, d) { const s = d && typeof d.key === "string" ? nets.get(d.key.split("|")[1]) : null; if (s) s.fromNet(type, d); },
    on(f) { netDo = f; },
  };
  function netWindow(s) {
    return () => {
      setTimeout(() => s.fromNet("ready", {}), 0);
      return { isDestroyed: () => false, destroy() {}, webContents: { isLoading: () => false, send: (_c, type, d) => { if (netDo) netDo(type, d); } } };
    };
  }
  function makeServers(a, opt) {
    const box = {};
    const s = createServers({
      dir: ROOT, now: () => Date.now(),
      games: { get: (x) => (x === a && gameUp ? { id: x } : null), all: () => (gameUp ? [{ id: a }] : []), ask: (_w, type, d, ms) => askGame(type, d, ms) },
      me: (x) => (x === a && chat ? (chat.meta(x) || {}).me : null),
      emit: (d) => { for (const f of srvFns) { try { f(d); } catch (e) { /* the panel's */ } } srvNews(d); },
      log: (k, t) => console.info("[BC Client] " + k + ": " + t),
      netWindow: netWindow(box), doorOpts: { upnp: false, stun: false },
      ...(opt || {}),
    });
    box.fromNet = (type, d) => s.fromNet(type, d);
    nets.set(a, s);
    return s;
  }

  // ── what the app says ──
  native.on((m) => {
    switch (m.t) {
      case "boot": start(m); break;
      case "chat": chatIn(m.b); break;
      case "net": if (servers && m.b) servers.fromGame(acct, m.b); break;
      case "answer": { const f = asks.get(m.id); if (f) { asks.delete(m.id); f(m.v); } break; }
      case "shown": shown = !!m.on; dock(!!m.dock && shown); if (shown && panel) { panel.refresh(); if (!docked && panel.focus) panel.focus(); } if (!shown) keepNow(); break;
      case "game": gameUp = !!m.up; break;
      case "app": front = !!m.front; if (!front) keepNow(); break;
      case "reply": replied(m); break;
      case "phone": if (m.phone && typeof m.phone === "object") { phone = { ...phone, ...m.phone, quick: Array.isArray(m.phone.quick) ? m.phone.quick.map(String).filter(Boolean).slice(0, 8) : phone.quick }; makeQuick(); } break;
      case "selftest": selfTest().then((r) => native.post({ t: "test", r })); break;
      default: break;
    }
  });

  // what the app keeps, given to it now (not a few seconds from now): a phone can close the app without asking
  function keepNow() { try { if (servers) servers.flush(); Shim.flushSaves(); } catch (e) { /* next time */ } }
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") keepNow(); });
  W.addEventListener("pagehide", keepNow);

  function start(b) {
    if (acct) return;
    acct = String(b.acct || "a0"); label = String(b.label || "Game");
    if (typeof b.uiLang === "string" && b.uiLang) useLang(b.uiLang);
    if (b.phone && typeof b.phone === "object") phone = { ...phone, ...b.phone, quick: Array.isArray(b.phone.quick) ? b.phone.quick.map(String).filter(Boolean).slice(0, 8) : phone.quick };
    const files = b.files && typeof b.files === "object" && !bubble ? b.files : {};
    try { prefs = typeof files["prefs.json"] === "string" ? JSON.parse(files["prefs.json"]) || {} : {}; } catch (e) { prefs = {}; }
    if (typeof prefs !== "object" || Array.isArray(prefs)) prefs = {};
    phoneTr();
    shown = b.shown !== false;
    for (const [name, text] of Object.entries(files)) if (typeof text === "string" && /^servers\/(joined|keys)-[^/]+\.json$/.test(name)) Shim.load(ROOT + "/" + name, text);
    chat = createChat(ROOT);
    servers = makeServers(acct);
    if (!bubble) servers.boot([acct]);   // (a bubble leaves the chat servers to the game's own chat)
    S = state();
    panel = createChatPanel(document.getElementById("chat"), { mode: "phone" });
    changeFns.push(() => panel.refresh());
    panel.refresh();
    document.body.classList.toggle("bubble", bubble);
    makePad(); makeQuick();
    if (b.selftest) selfTest().then((r) => native.post({ t: "test", r }));
  }
  function state() {
    const meta = chat ? chat.meta(acct) : {};
    return { accounts: [{ id: acct, label, live: { open: true, room: meta.room || "" } }], settings: { chat: prefs }, tabs: { active: acct }, phone: true, chatWin: false, uiLang: BccI18n.lang() };
  }
  function changed() { S = state(); for (const f of changeFns) { try { f(S); } catch (e) { /* the panel's */ } } }

  // lines from the game's helper (the same batches the desktop gets)
  let lastRoom = null;
  function chatIn(b) {
    if (!chat || !b || typeof b !== "object") return;
    const fresh = chat.add(acct, b, { log: false });
    if (b.me && b.me.member) servers.signedIn(acct);
    if (!fresh.length && !("people" in b) && !("me" in b) && !("room" in b)) return;
    const d = { msgs: fresh, ...chat.meta(acct) };
    for (const f of chatFns) { try { f(acct, d); } catch (e) { /* the panel's */ } }
    if (d.room !== lastRoom) { lastRoom = d.room; changed(); }
    // what's for you, while the chat isn't up or the app's in the background: the phone says so (v0.22: as much as
    // the app's Settings say, each with a Reply; "room" lines go quietly into one alert that keeps the last few)
    if (!shown || !front) for (const x of fresh) { const n = alertFor(x, d); if (n) native.post({ t: "notify", ...n }); }
  }
  function alertFor(x, d) {
    const level = phone.alerts || "me";
    if (level === "off" || !x || x.mine || x.old || !x.from) return null;
    const who = x.name || "#" + x.from, text = String(x.text || "").slice(0, 300);
    if (x.k === "whisper" || x.k === "beep") {
      if (level === "name") return null;
      return { kind: x.k, from: x.from, name: who, text, body: text, title: x.k === "beep" ? "🔔 " + T("A beep from {0}", who) : "🤫 " + T("A whisper from {0}", who) };
    }
    if (!/^(chat|emote|action|activity)$/.test(x.k)) return null;
    const mine = W.ChatCore && d && d.me ? !!W.ChatCore.mentions(x, d.me, prefs.words) : false;
    if (mine) return { kind: "mention", from: x.from, name: who, text, body: text, room: d.room || "", title: "💬 " + T("{0} said your name", who) };
    if (level === "room" && x.k !== "activity") return { kind: "room", from: x.from, name: who, text: x.k === "chat" ? text : "*" + text, body: text, room: d.room || "", title: d.room || label, quiet: true };
    return null;
  }
  // a server's news: a private message while the chat isn't up, the phone says so
  function srvNews(d) {
    if ((shown && front) || !d || !d.dm || phone.alerts === "name" || phone.alerts === "off") return;
    native.post({ t: "notify", kind: "dm", host: Number(d.host) || 0, from: Number(d.dm.from) || 0, name: d.dm.name || "#" + d.dm.from, text: "", title: "✉️ " + T("A private message from {0}", d.dm.name || "#" + d.dm.from), body: T("On a chat server. Open the chat to read it.") });
  }
  // an answer typed on an alert for a private message: through the chat server it came from
  async function replied(m) {
    if (!servers || m.kind !== "dm" || !m.host || !m.to || !String(m.text || "").trim()) return;
    const r = await Promise.resolve(servers.sendDm(acct, Number(m.host), Number(m.to), String(m.text).slice(0, 1000))).catch((e) => ({ ok: false, why: String(e && e.message || e) }));
    if (!r || !r.ok) toast(T("That answer didn't go: {0}", (r && r.why) || "?"));
  }

  // ── (v0.22) docked under the game, upright: big buttons for the game's own, and the quick replies ──
  function dock(on) {
    docked = on;
    document.body.classList.toggle("docked", on);
  }
  async function quickAsk(q) {
    const r = await askGame("quick", { q });
    if (!r || !r.ok) toast(r && r.why ? r.why : gameUp ? T("the game didn't answer") : T("the game isn't open"));
    return r;
  }
  function chatBox() { return document.querySelector("#chat .chat-input"); }
  function makePad() {
    const pad = document.getElementById("pad"); if (!pad || pad.childElementCount) return;
    const b = (icon, name, fn) => { const e = document.createElement("button"); e.type = "button"; const i = document.createElement("span"); i.className = "i"; i.textContent = icon; e.append(i, document.createTextNode(name)); e.onclick = fn; return e; };
    pad.append(
      b("🧎", T("Kneel"), () => quickAsk({ kind: "room", action: "Kneel" })),
      b("✳️", T("Emote"), () => { const i = chatBox(); if (!i) return; if (!i.value) i.value = "*"; i.focus(); try { i.setSelectionRange(i.value.length, i.value.length); } catch (e) { /* fine */ } }),
      b("👗", T("Wardrobe"), () => quickAsk({ kind: "screen", screen: "wardrobe" })),
      b("🗺️", T("Map"), () => quickAsk({ kind: "room", action: "MapView" })),
      b("👥", T("Friends"), () => quickAsk({ kind: "screen", screen: "friends" })),
      b("⤢", T("Full chat"), () => native.post({ t: "full", on: true })));
    pad.querySelector("button:last-child").title = T("The chat over the whole screen (Back brings the game back)");
  }
  function makeQuick() {
    const row = document.getElementById("quick"); if (!row) return;
    row.replaceChildren();
    for (const q of phone.quick || []) {
      const e = document.createElement("button"); e.type = "button"; e.textContent = q; e.title = T("Say it");
      e.onclick = () => sayQuick(q);
      row.append(e);
    }
    row.hidden = !row.childElementCount;
  }
  // a quick reply: said where the chat's box says (the room, or whoever it's set to)
  function sayQuick(text) {
    const i = chatBox(), foot = i && i.closest(".chat-foot"), send = foot && [...foot.querySelectorAll("button")].pop();
    if (!i || !send) return;
    const draft = i.value;
    i.value = text; i.dispatchEvent(new Event("input", { bubbles: true }));
    send.click();
    if (draft && !i.value) setTimeout(() => { if (!i.value) { i.value = draft; i.dispatchEvent(new Event("input", { bubbles: true })); } }, 50);
  }
  // (toast: common.js's)

  // ── the client, as the chat panel knows it ──
  W.bcc = {
    ask(name, ...a) { return Promise.resolve().then(() => answer(name, a)); },
    onChange(f) { changeFns.push(f); }, onChat(f) { chatFns.push(f); }, onSrv(f) { srvFns.push(f); }, onTab() {}, onTabs() {},
    pathOf: () => "",
    fileTicket(file) {
      if (!file || typeof file.arrayBuffer !== "function") return Promise.resolve(null);
      const k = Math.random().toString(36).slice(2); picked.set(k, file);
      return Promise.resolve({ ticket: k, name: String(file.name || "file"), size: Number(file.size) || 0 });
    },
  };
  async function answer(name, a) {
    const host = Number(a[1]);
    switch (name) {
      case "state": return state();
      case "chat-get": return a[0] === acct && chat ? chat.get(acct) : { msgs: [], people: [], me: null, room: "" };
      case "chat-send": {
        const o = a[1] && typeof a[1] === "object" ? a[1] : {};
        const r = await askGame("chat-say", { kind: /^(room|whisper|beep)$/.test(o.kind) ? o.kind : "room", to: Number(o.to) || 0, text: String(o.text || "").slice(0, 1000), withRoom: !!prefs.withRoom });
        return r && typeof r === "object" ? { ok: !!r.ok, why: String(r.why || "").slice(0, 200) } : { ok: false, why: gameUp ? T("the game didn't answer") : T("the game isn't open") };
      }
      case "chat-search": return chat ? chat.search(acct, String(a[1] || "").slice(0, 100), { days: 0 }) : [];
      case "chat-prefs": prefs = { ...prefs, ...(a[0] && typeof a[0] === "object" ? a[0] : {}) }; phoneTr(); Shim.fs.writeFileSync(ROOT + "/prefs.json", JSON.stringify(prefs)); changed(); return prefs;
      case "chat-showing": case "chat-pop": case "chat-dock": case "chat-folder": return { ok: true };
      case "chat-hide": native.post({ t: "hide" }); return { ok: true };
      case "srv-list": return { list: servers.list(acct), hosting: null };
      case "srv-get": return servers.get(acct, host);
      case "srv-host": return { ok: false, why: T("Hosting a server is for BC Client on a computer: a phone sleeps, and its server would sleep with it.") };
      case "srv-stop": return { ok: false, why: T("not hosting") };
      case "srv-join": return servers.join(acct, host, String(a[2] || ""));
      case "srv-do": return servers.act(acct, host, a[2] && typeof a[2] === "object" ? a[2] : null);
      case "srv-dm": return servers.sendDm(acct, host, Number(a[2]), String(a[3] || ""));
      case "srv-fetch": {
        const d = servers.get(acct, host), id = String(a[2] || "");
        const line = d && d.lines.find((l) => l.file && l.file.id === id);
        if (line && line.file.size > PHONE_FETCH_MAX) return { ok: false, why: T("that one's too big to open on a phone ({0} MB)", Math.round(line.file.size / 1048576)) };
        return servers.fetchFile(acct, host, id);
      }
      case "srv-share": {
        const src = a[2] && typeof a[2] === "object" ? a[2] : {};
        const f = typeof src.ticket === "string" ? picked.get(src.ticket) : null;
        if (src.ticket) picked.delete(src.ticket);
        if (f) {
          if (f.size > PHONE_SHARE_MAX) return { ok: false, why: T("files from a phone can be up to 50 MB") };
          return servers.share(acct, host, { data: new Uint8Array(await f.arrayBuffer()), name: String(f.name || "") });
        }
        if (src.data instanceof Uint8Array && src.data.length) return servers.share(acct, host, { data: src.data, name: String(src.name || "") });
        return { ok: false, why: T("nothing to share") };
      }
      case "srv-door": return { conf: {}, info: {}, hosting: false };
      case "media-find": return null;   // (looking inside a film site's page needs the computer client)
      // (v0.17) on a phone, translating is online (Google, as on the computer's default): nothing to get, and the
      // language spotter comes with the app (its two files, read from the app's own folder)
      case "tr-langs": return [];
      case "tr-text": return online ? online.translate(String(a[0] || "").slice(0, 1000), typeof a[1] === "string" ? a[1] : "", typeof a[2] === "string" ? a[2] : "en") : { ok: false, why: T("the translator didn't load") };
      case "tr-spotter": {
        const get = async (f) => new Uint8Array(await (await fetch(f)).arrayBuffer());
        return { wasm: await get("fasttext_wasm.wasm"), model: await get("lid.176.ftz") };
      }
      case "tr-others": return [];
      case "tr-get": case "tr-drop": case "tr-cancel": return { ok: false, why: T("on a phone, translating is online: there's nothing to get") };
      default: throw new Error("no such ask: " + name);
    }
  }
  // links open in the phone's own browser
  document.addEventListener("click", (e) => {
    const a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
    if (!a) return;
    const u = a.getAttribute("href") || "";
    if (/^https?:\/\//i.test(u)) { e.preventDefault(); native.post({ t: "open", url: u }); }
  }, true);
  W.open = (u) => { if (/^https?:\/\//i.test(String(u))) native.post({ t: "open", url: String(u) }); return null; };

  // ── the self-test: two servers in this page (a host and a member), joined over real direct connections, a line
  // each way and a private message, the handshake passed straight across instead of through the game ──
  async function selfTest() {
    const steps = [], t0 = Date.now();
    const until = async (f, ms) => { const end = Date.now() + ms; while (!f()) { if (Date.now() > end) return false; await new Promise((r) => setTimeout(r, 50)); } return true; };
    try {
      if (!globalThis.crypto || !crypto.subtle) throw new Error("no WebCrypto here");
      if (typeof RTCPeerConnection !== "function") throw new Error("no direct connections (WebRTC) here");
      const who = { st1: { member: 9001, name: "Test Host" }, st2: { member: 9002, name: "Test Member" } };
      const mk = (a) => createServers({
        dir: "/selftest/" + a, now: () => Date.now(),
        games: { get: (x) => ({ id: x }), all: () => [{ id: a }], ask: () => Promise.resolve({ ok: true }) },
        me: (x) => who[x], emit: () => {}, log: () => {}, netWindow: netWindow({ fromNet: (ty, d) => nets.get(a).fromNet(ty, d) }), doorOpts: { upnp: false, stun: false },
      });
      const H = mk("st1"), M = mk("st2"); nets.set("st1", H); nets.set("st2", M);
      const pass = (from, to, toAcct) => async (_a, _to, data) => { setTimeout(() => to.fromGame(toAcct, { from: who[from].member, name: who[from].name, black: false, d: JSON.parse(JSON.stringify(data)) }), 0); return { ok: true, how: "room" }; };
      H.__loop(pass("st1", M, "st2")); M.__loop(pass("st2", H, "st1"));
      await H.__me("st1", 9001, "Test Host"); await M.__me("st2", 9002, "Test Member");
      steps.push("keys");
      H.host("st1", "Self-test");
      M.join("st2", 9001, "self-test");
      if (!(await until(() => (M.get("st2", 9001) || {}).status === "waiting", 20000))) throw new Error("the direct connection didn't come up (" + ((M.get("st2", 9001) || {}).status) + ")");
      steps.push("connected");
      H.act("st1", 9001, { t: "let", member: 9002, yes: true });
      if (!(await until(() => (M.get("st2", 9001) || {}).status === "in", 8000))) throw new Error("not let in");
      steps.push("let in");
      M.act("st2", 9001, { t: "say", ch: "general", text: "moo" });
      if (!(await until(() => H.get("st1", 9001).lines.some((l) => l.text === "moo"), 8000))) throw new Error("a line didn't reach the host");
      H.act("st1", 9001, { t: "say", ch: "general", text: "hello back" });
      if (!(await until(() => M.get("st2", 9001).lines.some((l) => l.text === "hello back"), 8000))) throw new Error("a line didn't reach the member");
      steps.push("lines");
      const dm = await M.sendDm("st2", 9001, 9001, "just us");
      if (!dm.ok || !(await until(() => H.get("st1", 9001).dms.some((x) => x.text === "just us"), 8000))) throw new Error("the private message didn't open: " + (dm.why || ""));
      steps.push("private message");
      H.stop(); M.stop(); nets.delete("st1"); nets.delete("st2");
      return { ok: true, steps, ms: Date.now() - t0 };
    } catch (e) {
      return { ok: false, steps, why: String(e && e.message || e), ms: Date.now() - t0 };
    }
  }
  W.__bccChatSelfTest = selfTest;
  // (for the phone checks: where the page has got to)
  W.__bccChatState = () => ({ acct, label, shown, gameUp, servers: !!servers, panel: !!panel, secure: !!W.isSecureContext, webrtc: typeof RTCPeerConnection === "function", room: chat ? chat.meta(acct).room : "",
    docked, bubble, front, alerts: phone.alerts, quick: (phone.quick || []).length, pad: document.querySelectorAll("#pad button").length });
  // (for the phone checks: what would the phone say about this line, and a quick button pressed)
  W.__bccChatAlertFor = (x) => alertFor(x, chat ? chat.meta(acct) : {});
  W.__bccChatQuick = (q) => quickAsk(q);

  // ── opened in a plain browser: a made-up game, to look at the page (nothing leaves the page) ──
  function previewApp(take) {
    const lines = [];
    const say = (o) => setTimeout(() => take({ t: "chat", b: o }), 0);
    const me = { member: 4242, name: "Pip" };
    const app = {
      post(o) {
        if (o.t === "ready") {
          setTimeout(() => {
            take({ t: "boot", acct: "aPreview", label: "Pip (preview)", prefs: {}, files: {}, shown: true, selftest: Q.has("selftest"), phone: { alerts: "me", quick: ["brb", "On my phone, slow to answer", "*waves*", "♥"] } });
            if (Q.has("dock")) take({ t: "shown", on: true, dock: true });
            say({ me, room: "The Barn", people: [{ member: 500, name: "Moo", color: "#e0a0c0", b: ["friend"] }, { member: 600, name: "Hana", color: "#a0c0e0", b: [] }],
              msgs: [{ k: "enter", text: "Moo entered.", from: 500, name: "Moo" },
                { k: "chat", text: "Morning, everyone!", from: 500, name: "Moo", color: "#e0a0c0" },
                { k: "emote", text: "stretches out in the hay.", from: 600, name: "Hana", color: "#a0c0e0" },
                { k: "whisper", text: "psst, the trough's full", from: 500, name: "Moo", to: 4242, toName: "Pip" },
                { k: "beep", text: "are you on?", from: 900, name: "Rex" }] });
          }, 50);
        }
        if (o.t === "ask") {
          if (o.type === "chat-say") { const d = o.d || {}; setTimeout(() => take({ t: "answer", id: o.id, v: { ok: true } }), 30); say({ msgs: [{ k: d.kind === "beep" ? "beep" : d.kind === "whisper" ? "whisper" : "chat", text: d.text, from: 4242, name: "Pip", mine: true, to: d.to || 0 }] }); }
          else if (o.type === "quick") setTimeout(() => take({ t: "answer", id: o.id, v: { ok: false, why: T("a preview: no game here") + " (" + JSON.stringify(o.d.q) + ")" } }), 30);
          else setTimeout(() => take({ t: "answer", id: o.id, v: { ok: false, why: T("a preview: no game here") } }), 30);
        }
        if (o.t === "hide") toast(T("(back to the game)"));
        if (o.t === "full") take({ t: "shown", on: true, dock: false });
        if (o.t === "test") { lines.push(o.r); console.log("[BC Client] self-test:", JSON.stringify(o.r)); W.__bccSelfTestResult = o.r; }
      },
    };
    return app;
  }

  native.post({ t: "ready" });
})();
