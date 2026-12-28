// (v0.10) Player-hosted chat servers, the client's side: the servers this client hosts (one per account, hub.js
// decides), the servers its accounts have joined, and the connections between them (the hidden window, src/net).
//
// HOW TWO CLIENTS MEET. A direct connection needs a handshake: an offer from the member, an answer from the host. Both
// go through Bondage Club itself: a hidden message when they're in the same room, or a beep (of a kind the game never
// shows) when the host has the member on their friend list. The game delivered it, so the member number on it is
// real: that's how a server knows who's knocking, with no passwords. The handshake also carries the connection's own
// fingerprint, so the connection that opens is the one the game introduced.
//
// Private messages are locked on the sender's computer for the one they're to (ECDH P-256 + AES-GCM, Node's own
// crypto): the host's client passes them on, or holds them for someone away, and can't read them.
//
// Saved (userData/servers/): host-<account>.json (a hosted server, hub.js's data), joined-<account>.json (servers
// joined: their last lines and where we got to), keys-<account>.json (that account's private-message key).
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const nodeCrypto = require("node:crypto");
const { createHub, blank } = require("./hub.js");
const subtle = nodeCrypto.webcrypto.subtle;

const KEEP_LINES = 400, KEEP_DMS = 300, RETRY_MIN = 30000, RETRY_MAX = 300000;
const str = (v, n) => (typeof v === "string" ? v : v == null ? "" : String(v)).slice(0, n);
const mnOk = (v) => Number.isInteger(v) && v > 0 && v < 1e9;
const safeId = (id) => String(id || "").replace(/[^a-z0-9_-]/gi, "_").slice(0, 60) || "_";

function createServers({ dir, games, me: meGame, emit, log = () => {}, netWindow, now = () => Date.now() }) {
  const meSet = new Map();   // (the live test) accounts with a member number of their own, not from a signed-in game
  const me = (acct) => meSet.get(acct) || meGame(acct);
  const root = path.join(dir, "servers");
  const hosted = new Map();    // account -> { hub, member, saveT }
  const links = new Map();     // "acct|host" -> link (a server this account is in, or asked to be in; the host's own too)
  const keys = new Map();      // account -> { pub (JWK text), priv (CryptoKey) }
  const pend = new Map();      // net key -> { cid, name } (a handshake under way)
  const lastOffer = new Map(); // "acct|member" -> when (one knock every few seconds)
  let net = null, netReady = false, netQ = [];
  let sendSignal = null;       // (tests) a way round the game

  const file = (kind, acct) => path.join(root, kind + "-" + safeId(acct) + ".json");
  const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return null; } };
  const writeJson = (f, v) => { try { fs.mkdirSync(root, { recursive: true }); fs.writeFileSync(f + ".tmp", JSON.stringify(v)); fs.renameSync(f + ".tmp", f); } catch (e) { log("servers", "couldn't save " + path.basename(f) + ": " + e.message); } };

  // ── the hidden connections window ──
  function netDo(type, d) {
    if (!net || net.isDestroyed()) { net = netWindow(); netReady = false; }
    if (!netReady) { netQ.push([type, d]); return; }
    net.webContents.send("net:do", type, d);
  }
  function fromNet(type, d) {
    if (type === "ready") { netReady = true; const q = netQ; netQ = []; for (const [t, x] of q) netDo(t, x); return; }
    if (!d || typeof d.key !== "string") return;
    const [side, acct, other] = d.key.split("|"), mn = Number(other);
    if (type === "signal") return signalOut(side, acct, mn, d);
    if (type === "open") {
      if (side === "m") { const l = links.get(acct + "|" + mn); if (l) { l.status = "hello"; l.tries = 0; sendTo(l, { t: "hello", since: l.seq || 0, key: (keys.get(acct) || {}).pub || "", note: l.note || "" }); changed(l); } }
      return;
    }
    if (type === "data") {
      let m; try { m = JSON.parse(d.text); } catch (e) { return; }
      if (side === "h") { const h = hosted.get(acct); if (!h) return; route(acct, m && m.t === "hello" ? h.hub.come(mn, (pend.get(d.key) || {}).name || h.names.get(mn) || "", m) : h.hub.msg(mn, m)); }
      else { const l = links.get(acct + "|" + mn); if (l) heard(l, m); }
      return;
    }
    if (type === "closed" || type === "error") {
      if (type === "error") log("servers", d.key + ": " + str(d.why, 200));
      if (type === "error" && /not connected/.test(d.why || "")) return;
      if (side === "h") { pend.delete(d.key); const h = hosted.get(acct); if (h) route(acct, h.hub.gone(mn)); }
      else { const l = links.get(acct + "|" + mn); if (l && l.status !== "no") { l.watch = {}; l.status = "off"; l.why = type === "error" ? str(d.why, 200) : ""; l.nextAt = now() + backoff(l); changed(l); } }
    }
  }
  const backoff = (l) => Math.min(RETRY_MAX, RETRY_MIN * Math.pow(2, Math.min(4, l.tries || 0)));

  // ── handshakes through the game ──
  async function signal(acct, to, data) {
    if (sendSignal) return sendSignal(acct, to, data);
    const w = games.get(acct); if (!w) return { ok: false, why: "that account's game isn't open" };
    const r = await games.ask(w, "net-send", { to, data }, 8000).catch(() => null);
    return r && typeof r === "object" ? r : { ok: false, why: "the game didn't answer" };
  }
  async function signalOut(side, acct, mn, d) {
    if (side === "m") {
      const l = links.get(acct + "|" + mn); if (!l) return;
      const r = await signal(acct, mn, { v: 1, k: "offer", c: l.cid, s: d.sdp });
      if (!r.ok) { l.status = "off"; l.why = r.why || "couldn't reach them"; l.nextAt = now() + backoff(l); netDo("close", { key: d.key }); changed(l); }
      else { l.status = "knocking"; l.how = r.how || ""; changed(l); }
    } else {
      const p = pend.get(d.key); if (!p) return;
      await signal(acct, mn, { v: 1, k: "answer", c: p.cid, s: d.sdp });
    }
  }
  // a handshake the game brought: { from, name, black, d: { v, k, c, s } }
  function fromGame(acct, b) {
    if (!b || typeof b !== "object" || !mnOk(b.from)) return;
    const d = b.d && typeof b.d === "object" ? b.d : null; if (!d || d.v !== 1) return;
    const from = b.from, cid = str(d.c, 40);
    if (d.k === "offer") {
      const h = hosted.get(acct);
      if (!h) { signal(acct, from, { v: 1, k: "nohost", c: cid }); return; }
      if (h.hub.isBanned(from) || b.black) { signal(acct, from, { v: 1, k: "no", c: cid, why: "banned" }); return; }
      const lk = acct + "|" + from, t = now();
      if (t - (lastOffer.get(lk) || 0) < 4000) return;
      lastOffer.set(lk, t);
      const key = "h|" + acct + "|" + from;
      pend.set(key, { cid, name: str(b.name, 80) });
      if (b.name) h.names.set(from, str(b.name, 80));
      netDo("offer", { key, sdp: str(d.s, 20000) });
      return;
    }
    const l = links.get(acct + "|" + from);
    if (!l || l.cid !== cid) return;
    if (d.k === "answer") netDo("answer", { key: "m|" + acct + "|" + from, sdp: str(d.s, 20000) });
    else if (d.k === "nohost" || d.k === "no") { l.status = "no"; l.why = d.k === "nohost" ? "they aren't hosting a server" : str(d.why, 80) || "turned away"; netDo("close", { key: "m|" + acct + "|" + from }); changed(l); }
  }

  // ── hosting ──
  function loadHost(acct) {
    const data = readJson(file("host", acct));
    if (!data || !mnOk(data.host)) return null;
    return startHub(acct, data);
  }
  function startHub(acct, data) {
    const h = { member: data.host, saveT: null, names: new Map(), black: new Set() };
    h.hub = createHub(data, { now, save: () => { clearTimeout(h.saveT); h.saveT = setTimeout(() => { h.saveT = null; writeJson(file("host", acct), h.hub.data()); }, 1500); }, banned: (mn) => h.black.has(mn) });
    hosted.set(acct, h);
    // the host is a member of their own server, with no connection needed
    const l = linkFor(acct, data.host, { name: data.name, local: true });
    l.status = "in";
    route(acct, h.hub.come(data.host, (me(acct) || {}).name || "", { since: l.seq || 0, key: (keys.get(acct) || {}).pub || "" }));
    return h;
  }
  function host(acct, name) {
    if (hosted.has(acct)) return { ok: false, why: "this account hosts a server already" };
    const m = me(acct);
    if (!m || !mnOk(m.member)) return { ok: false, why: "sign in to the game first, so the server knows whose it is" };
    const data = blank({ id: nodeCrypto.randomBytes(6).toString("hex"), name: str(name, 40).trim() || "My server", host: m.member, hostName: m.name, now: now() });
    writeJson(file("host", acct), data);
    startHub(acct, data);
    log("servers", "hosting \"" + data.name + "\" on account " + acct);
    return { ok: true };
  }
  function stopHosting(acct, forget) {
    const h = hosted.get(acct); if (!h) return { ok: false, why: "not hosting" };
    for (const mn of h.hub.online()) if (mn !== h.member) netDo("close", { key: "h|" + acct + "|" + mn });
    clearTimeout(h.saveT); writeJson(file("host", acct), h.hub.data());
    hosted.delete(acct);
    const l = links.get(acct + "|" + h.member);
    if (l) { links.delete(acct + "|" + h.member); saveLinks(acct); emit({ acct, host: h.member, gone: true }); }
    if (forget) { try { fs.rmSync(file("host", acct), { force: true }); } catch (e) { /* fine */ } }
    else { const d = readJson(file("host", acct)); if (d) { d.stopped = now(); writeJson(file("host", acct), d); } }
    return { ok: true };
  }
  // what the hub says, to whom: the host's own panel directly, members over their connection
  function route(acct, out) {
    const h = hosted.get(acct); if (!h || !Array.isArray(out)) return;
    for (const [mn, m] of out) {
      if (mn === h.member) { const l = links.get(acct + "|" + mn); if (l) heard(l, m); continue; }
      netDo("send", { key: "h|" + acct + "|" + mn, text: JSON.stringify(m) });
      if (m.t === "no") setTimeout(() => netDo("close", { key: "h|" + acct + "|" + mn }), 1500);
    }
  }

  // ── servers joined ──
  function linkFor(acct, hostMn, o) {
    const k = acct + "|" + hostMn;
    let l = links.get(k);
    if (!l) { l = { acct, host: hostMn, name: "", status: "off", why: "", view: null, lines: [], dms: [], seq: 0, tries: 0, nextAt: 0, cid: "", note: "", more: false }; links.set(k, l); }
    if (o) Object.assign(l, o);
    return l;
  }
  function loadLinks(acct) {
    const j = readJson(file("joined", acct));
    if (!j || !Array.isArray(j.list)) return;
    for (const x of j.list) if (x && mnOk(x.host)) linkFor(acct, x.host, { name: str(x.name, 40), lines: Array.isArray(x.lines) ? x.lines.slice(-KEEP_LINES) : [], dms: Array.isArray(x.dms) ? x.dms.slice(-KEEP_DMS) : [], seq: Number(x.seq) || 0, view: x.view || null, status: x.status === "no" ? "no" : "off", why: x.status === "no" ? str(x.why, 80) : "" });
  }
  const saveT = new Map();
  function saveLinks(acct) {
    clearTimeout(saveT.get(acct));
    saveT.set(acct, setTimeout(() => {
      saveT.delete(acct);
      writeJson(file("joined", acct), { v: 1, list: joinedList(acct) });
    }, 1500));
  }
  // (an account's own server isn't saved as one it joined: its lines live in the server itself)
  const joinedList = (acct) => [...links.values()].filter((l) => l.acct === acct && !l.local).map((l) => ({ host: l.host, name: l.name, seq: l.seq, lines: l.lines.slice(-KEEP_LINES), dms: l.dms.slice(-KEEP_DMS), view: l.view, status: l.status === "no" ? "no" : "", why: l.status === "no" ? l.why : "" }));
  function join(acct, hostMn, note) {
    hostMn = Number(hostMn);
    if (!mnOk(hostMn)) return { ok: false, why: "that isn't a member number" };
    const m = me(acct);
    if (m && m.member === hostMn) return { ok: false, why: "that's this account" };
    const l = linkFor(acct, hostMn, { note: str(note, 200) });
    if (l.local) return { ok: false, why: "that's this account's own server" };
    if (l.status === "no") { l.status = "off"; l.why = ""; }
    l.tries = 0; dial(l); saveLinks(acct);
    return { ok: true };
  }
  function dial(l) {
    if (l.local || l.status === "no") return;
    l.cid = nodeCrypto.randomBytes(8).toString("hex");
    l.status = "dialing"; l.why = ""; l.tries = (l.tries || 0) + 1; l.nextAt = now() + backoff(l);
    netDo("dial", { key: "m|" + l.acct + "|" + l.host });
    changed(l);
  }
  function sendTo(l, m) {
    if (l.local) { const h = hosted.get(l.acct); if (h) route(l.acct, h.hub.msg(h.member, m)); return true; }
    if (l.status !== "in" && l.status !== "hello" && l.status !== "waiting") return false;
    netDo("send", { key: "m|" + l.acct + "|" + l.host, text: JSON.stringify(m) });
    return true;
  }
  // what a server said to this account
  function heard(l, m) {
    if (!m || typeof m !== "object") return;
    switch (m.t) {
      case "welcome":
        l.status = "in"; l.why = ""; l.view = m.view; l.name = str(m.view && m.view.name, 40);
        merge(l, m.lines || []); l.seq = Math.max(l.seq, Number(m.seq) || 0); l.more = !!m.more;
        l.watch = {}; for (const [ch, w] of Object.entries(m.watch && typeof m.watch === "object" ? m.watch : {})) { const x = watchIn(w); if (x) l.watch[str(ch, 24)] = x; }
        break;
      case "wait": l.status = "waiting"; l.name = l.name || str(m.name, 40); break;
      case "no": l.status = "no"; l.why = { banned: "banned", kicked: "kicked", left: "you left", "not let in": "not let in" }[m.why] || str(m.why, 80); netDo("close", { key: "m|" + l.acct + "|" + l.host }); break;
      case "line": merge(l, [m.line]); l.seq = Math.max(l.seq, Number(m.line && m.line.seq) || 0); break;
      case "del": { const x = l.lines.find((y) => y.seq === m.seq); if (x) { x.del = 1; x.text = ""; } break; }
      case "older": merge(l, m.lines || []); l.more = !m.done; break;
      case "members": if (l.view) l.view.members = m.members; break;
      case "view": l.view = m.view; l.name = str(m.view && m.view.name, 40); break;
      case "ask": if (l.view) { l.view.asks = (l.view.asks || []).filter((a) => a.member !== m.member).concat([{ member: m.member, name: m.name, at: now(), note: m.note }]); } emit({ acct: l.acct, host: l.host, ask: { member: m.member, name: m.name } }); break;
      case "dm": openDm(l, m); return;
      case "dms": for (const x of (m.list || []).slice(0, 300)) openDm(l, x, true); break;
      case "dmok": break;
      case "watch": {   // (v0.11) a film watched together started, moved, or stopped: straight to the panels, nothing kept
        const ch = str(m.ch, 24), x = watchIn(m.w);
        l.watch = l.watch || {};
        if (x) l.watch[ch] = x; else delete l.watch[ch];
        emit({ acct: l.acct, host: l.host, watch: { ch, w: x, from: Number(m.from) || 0 } });
        return;
      }
      case "err": emit({ acct: l.acct, host: l.host, err: str(m.why, 200) }); return;
      default: return;
    }
    changed(l);
  }
  // a film's state as the server sent it, checked; got = when it came, so a panel can tell where a playing film is now
  function watchIn(w) {
    if (!w || typeof w !== "object") return null;
    const url = str(w.url, 600); if (!/^https:\/\//.test(url)) return null;
    return { url, kind: ["video", "yt", "vimeo", "embed"].includes(w.kind) ? w.kind : "embed", by: Number(w.by) || 0, byName: str(w.byName, 80), playing: !!w.playing, pos: Math.max(0, Number(w.pos) || 0), started: Number(w.started) || 0, got: now() };
  }
  function merge(l, lines) {
    const by = new Map(l.lines.map((x) => [x.seq, x]));
    for (const x of lines) if (x && Number.isInteger(x.seq)) by.set(x.seq, { seq: x.seq, ch: str(x.ch, 24), from: Number(x.from) || 0, name: str(x.name, 80), text: str(x.text, 2000), t: Number(x.t) || 0, del: x.del ? 1 : 0, reply: Number(x.reply) || 0, film: x.film ? 1 : 0 });
    l.lines = [...by.values()].sort((a, b) => a.seq - b.seq).slice(-KEEP_LINES * 2);
  }
  function changed(l) { saveLinks(l.acct); emit({ acct: l.acct, host: l.host }); }

  // ── private messages, locked end to end ──
  async function keyFor(acct) {
    let k = keys.get(acct); if (k) return k;
    const j = readJson(file("keys", acct));
    try {
      if (j && j.priv && j.pub) { k = { pub: j.pub, priv: await subtle.importKey("jwk", j.priv, { name: "ECDH", namedCurve: "P-256" }, false, ["deriveKey"]) }; }
    } catch (e) { k = null; }
    if (!k) {
      const p = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveKey"]);
      const pub = JSON.stringify(await subtle.exportKey("jwk", p.publicKey));
      writeJson(file("keys", acct), { pub, priv: await subtle.exportKey("jwk", p.privateKey) });
      k = { pub, priv: p.privateKey };
    }
    keys.set(acct, k);
    return k;
  }
  async function shared(acct, theirPub) {
    const k = await keyFor(acct);
    const pub = await subtle.importKey("jwk", JSON.parse(theirPub), { name: "ECDH", namedCurve: "P-256" }, false, []);
    return subtle.deriveKey({ name: "ECDH", public: pub }, k.priv, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }
  const keyOf = (l, mn) => { const x = l.view && (l.view.members || []).find((p) => p.member === mn); return x && x.key ? x.key : ""; };
  async function sendDm(acct, hostMn, to, text) {
    const l = links.get(acct + "|" + hostMn); if (!l || l.status !== "in") return { ok: false, why: "not connected to that server" };
    to = Number(to); text = str(text, 2000).trim(); if (!text) return { ok: false, why: "nothing to say" };
    const theirs = keyOf(l, to); if (!theirs) return { ok: false, why: "they haven't connected since private messages came in, so there's no lock for them yet" };
    const key = await shared(acct, theirs), iv = nodeCrypto.randomBytes(12);
    const ct = Buffer.from(await subtle.encrypt({ name: "AES-GCM", iv }, key, Buffer.from(text, "utf8")));
    const id = nodeCrypto.randomBytes(6).toString("hex");
    sendTo(l, { t: "dm", to, box: iv.toString("base64") + "." + ct.toString("base64"), id });
    const m = me(acct) || {};
    l.dms.push({ id, from: m.member || 0, to, text, t: now(), mine: true }); if (l.dms.length > KEEP_DMS) l.dms.shift();
    changed(l);
    return { ok: true };
  }
  async function openDm(l, m, quiet) {
    let text = "";
    try {
      const theirs = keyOf(l, Number(m.from));
      const [iv, ct] = String(m.box || "").split(".");
      const key = await shared(l.acct, theirs);
      text = Buffer.from(await subtle.decrypt({ name: "AES-GCM", iv: Buffer.from(iv, "base64") }, key, Buffer.from(ct, "base64"))).toString("utf8");
    } catch (e) { text = ""; }
    // (when it was sent: "at" on one passed straight on, "t" on one that was held)
    l.dms.push({ id: str(m.id, 24), from: Number(m.from) || 0, name: str(m.name, 80), text: text || "(a private message this computer couldn't open)", t: Number(m.at) || (typeof m.t === "number" ? m.t : 0) || now(), locked: !text });
    if (l.dms.length > KEEP_DMS) l.dms.shift();
    changed(l);
    if (!quiet) emit({ acct: l.acct, host: l.host, dm: { from: Number(m.from) || 0, name: str(m.name, 80) } });
  }

  // ── for the chat panel ──
  function list(acct) {
    return [...links.values()].filter((l) => !acct || l.acct === acct).map((l) => ({ acct: l.acct, host: l.host, name: l.name || ("#" + l.host), status: l.status, why: l.why, local: !!l.local, me: l.view && l.view.me ? l.view.me : null, unread: 0 }));
  }
  function get(acct, hostMn) {
    const l = links.get(acct + "|" + Number(hostMn)); if (!l) return null;
    return { acct: l.acct, host: l.host, name: l.name || ("#" + l.host), status: l.status, why: l.why, local: !!l.local, view: l.view, lines: l.lines.slice(-KEEP_LINES), dms: l.dms.slice(-KEEP_DMS), more: l.more, watch: l.watch || {} };
  }
  function act(acct, hostMn, m) {
    const l = links.get(acct + "|" + Number(hostMn)); if (!l) return { ok: false, why: "no such server" };
    if (!m || typeof m !== "object" || typeof m.t !== "string") return { ok: false, why: "nothing to do" };
    if (m.t === "retry") { l.tries = 0; dial(l); return { ok: true }; }
    if (m.t === "forget") {
      if (l.local) return { ok: false, why: "stop hosting it instead" };
      if (l.status === "in") sendTo(l, { t: "leave" });
      netDo("close", { key: "m|" + acct + "|" + l.host });
      links.delete(acct + "|" + l.host); saveLinks(acct); emit({ acct, host: l.host, gone: true });
      return { ok: true };
    }
    if (m.t === "more") { const first = l.lines[0]; return { ok: sendTo(l, { t: "more", before: first ? first.seq : 0, ch: str(m.ch, 24) }) }; }
    return sendTo(l, m) ? { ok: true } : { ok: false, why: l.status === "waiting" ? "you're still waiting to be let in" : "not connected to that server" };
  }

  // the BC blacklist of a hosting account counts as bans (the game tells us when it changes)
  function blacklist(acct, list) { const h = hosted.get(acct); if (h && Array.isArray(list)) h.black = new Set(list.filter(mnOk)); }

  // knocking again on servers that were off, now and then
  function tick() {
    const t = now();
    for (const l of links.values()) if (!l.local && l.status === "off" && l.nextAt && t >= l.nextAt && games.get(l.acct)) dial(l);
  }
  const ticker = setInterval(tick, 10000);

  // start: what was hosted and joined, for every account that has files here
  function boot(accts) {
    for (const a of accts) {
      loadLinks(a);
      // (the lock for private messages, made the first time: sent to every server this account is in once it's ready)
      keyFor(a).then((k) => { for (const l of links.values()) if (l.acct === a && l.status === "in") sendTo(l, { t: "key", key: k.pub }); }).catch(() => {});
    }
    // (0.12.3) one server that won't start is said in the logbook; the others (and the client) carry on
    for (const a of accts) {
      const d = readJson(file("host", a));
      if (d && !d.stopped) { try { loadHost(a); } catch (e) { log("servers", "couldn't start the server account " + a + " hosts: " + ((e && e.message) || e)); } }
    }
  }
  function flush() {
    for (const [acct, h] of hosted) { clearTimeout(h.saveT); writeJson(file("host", acct), h.hub.data()); }
    for (const acct of new Set([...links.values()].map((l) => l.acct))) { clearTimeout(saveT.get(acct)); saveT.delete(acct); writeJson(file("joined", acct), { v: 1, list: joinedList(acct) }); }
  }
  // a game signed in (or its member number changed): an account's own server picks up its member's name; joined
  // servers knock again
  function signedIn(acct) {
    const h = hosted.get(acct);
    if (!h && readJson(file("host", acct)) && !(readJson(file("host", acct)) || {}).stopped) loadHost(acct);
    // (0.12.4) the server this account hosts started before its game signed in: it takes the member's name now (the
    // host's lines said "#" and their number after a restart, Laynie's live test)
    const m = me(acct), hm = h && h.hub.data().members[h.member];
    if (h && m && m.name && hm && hm.name !== str(m.name, 80).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")) {
      const l = links.get(acct + "|" + h.member);
      route(acct, h.hub.come(h.member, m.name, { since: (l && l.seq) || 0, key: (keys.get(acct) || {}).pub || "" }));
    }
    for (const l of links.values()) if (l.acct === acct && !l.local && l.status === "off") { l.tries = 0; dial(l); }
  }

  return {
    boot, flush, host, stopHosting, join, act, sendDm, list, get, fromGame, fromNet, blacklist, signedIn,
    hosting: (acct) => { const h = hosted.get(acct); return h ? { member: h.member, name: h.hub.data().name, online: h.hub.online().length } : null; },
    stop: () => clearInterval(ticker),
    // (the live test) handshakes straight between two of this client's accounts, without the game
    __loop(fn) { sendSignal = fn; },
    __me(acct, member, name) { meSet.set(acct, { member, name }); return keyFor(acct); },
    __whoIs(member) { for (const [a, m] of meSet) if (m.member === member) return a; return ""; },
  };
}

module.exports = { createServers };
