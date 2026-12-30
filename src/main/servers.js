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
//
// (v0.13) FILES from members' own computers. The sharer's client says what it shares (shares-<account>.json: where
// the file is, never sent anywhere); the line goes to the server like any other. A member who wants it asks the host
// a piece at a time (128 KB, eight on the way at once); the host's client asks the sharer for that piece, and passes it
// on to whoever asked (a sharer can only send pieces somebody asked for). A host keeping copies takes every piece that
// comes by, and asks for the rest itself (store/<account>/<id>), so a kept file still opens with its sharer away. What
// a member fetched waits in cache/<account>/ (two weeks). Every file is checked by its first bytes, both when it's
// shared and when it's fetched: pictures, films and sound only.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const nodeCrypto = require("node:crypto");
const { createHub, blank, FILE_MIME, fileIdOk } = require("./hub.js");
const { createDoor, PATH: DOOR_PATH } = require("./door.js");
const Up = require("./upnp.js");
const Seal = require("../net/seal.js");
const { pathToFileURL } = require("node:url");
const { T } = require("../launcher/i18n.js");   // (T.k: words the chat window shows in the player's language)
const subtle = nodeCrypto.webcrypto.subtle;

const KEEP_LINES = 400, KEEP_DMS = 300, RETRY_MIN = 30000, RETRY_MAX = 300000;
// (v0.14) the second way in: how long a member waits for the direct connection before knocking at the door (less once
// the door's been the way in before), the port it opens on to start, and how many lines wait to be sent while away
const DOOR_WAIT = 8000, DOOR_WAIT_KNOWN = 1500, DOOR_PORT = 47823, OUTBOX = 50, KNOCK_MS = 45000;
const str = (v, n) => (typeof v === "string" ? v : v == null ? "" : String(v)).slice(0, n);
const mnOk = (v) => Number.isInteger(v) && v > 0 && v < 1e9;
const safeId = (id) => String(id || "").replace(/[^a-z0-9_-]/gi, "_").slice(0, 60) || "_";
const MB = 1048576, CH = 131072, WIN = 8, STALL = 20000, CACHE_DAYS = 14;
const EXT = { "image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp", "video/mp4": ".mp4", "video/webm": ".webm",
  "video/quicktime": ".mov", "audio/mpeg": ".mp3", "audio/ogg": ".ogg", "audio/wav": ".wav", "audio/mp4": ".m4a", "audio/webm": ".weba" };
// (v0.13) what a file is, by its first bytes (never by its name)
function sniff(b) {
  if (!b || b.length < 12) return "";
  const at = (i, txt) => b.subarray(i, i + txt.length).toString("latin1") === txt;
  if (b[0] === 0x89 && at(1, "PNG")) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (at(0, "GIF8")) return "image/gif";
  if (at(0, "RIFF") && at(8, "WEBP")) return "image/webp";
  if (at(0, "RIFF") && at(8, "WAVE")) return "audio/wav";
  if (at(4, "ftyp")) { const brand = b.subarray(8, 12).toString("latin1"); return brand === "qt  " ? "video/quicktime" : /^M4A/.test(brand) ? "audio/mp4" : "video/mp4"; }
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return "video/webm";
  if (at(0, "OggS")) return "audio/ogg";
  if (at(0, "ID3") || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return "audio/mpeg";
  return "";
}
function readAt(p, pos, len) {
  let fd = null;
  try { fd = fs.openSync(p, "r"); const b = Buffer.alloc(len); const n = fs.readSync(fd, b, 0, len, pos); return n === len ? b : null; }
  catch (e) { return null; } finally { if (fd !== null) try { fs.closeSync(fd); } catch (e) { /* fine */ } }
}
const pieceLen = (size, i) => Math.min(CH, size - i * CH);

// (v0.14) doorOpts, for the tests: { bind: "127.0.0.1", upnp: false, stun: false, urls(port) → the addresses to give,
// wait: how long a member waits for the direct connection, knockGap: how soon a host takes a member's next knock }
// (v0.20) tunnel: tunnel.js's createTunnel (or the tests' stand-in): when the host turns it on, the door is reached through
// Cloudflare instead of the home's address
// (v0.21) relay: relay.js's createRelay (or a stand-in): its ice() goes to the connections window before each new one
function createServers({ dir, games, me: meGame, emit, log = () => {}, netWindow, now = () => Date.now(), doorOpts = {}, tunnel = null, relay = null }) {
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

  // ── the hidden connections window, and (v0.14) the door: what goes by the door goes there, the rest to the window ──
  const via = new Map();      // net key -> "door" while that connection goes by the host's door
  const quiet = new Set();    // net keys whose direct connection was let go when the door took over (its "closed" is old news)
  function netDo(type, d) {
    const k = d && d.key;
    // (a connection the door took over: its direct one was let go then, so all of it goes to the door, closing too)
    if (k && via.get(k) === "door") { door.act(type, d); return; }
    netRaw(type, d);
  }
  // (v0.21) the relay, if this client has one: the connections window is given its servers before each new connection
  // (a pass from Cloudflare lasts a day, so it's checked each time; the window's told only when they change)
  let iceSent = "";
  const probes = new Map();
  async function withIce(fn) {
    if (relay) {
      let s = null; try { s = await relay.ice(); } catch (e) { s = null; }
      if (Array.isArray(s) && s.length) { const j = JSON.stringify(s); if (j !== iceSent) { iceSent = j; netRaw("ice", { servers: s }); } }
    }
    fn();
  }
  // does the relay answer? (the connections window asks it for an address; nothing else is sent. What it can say back,
  // listed so the panel can put it in the player's language: ...)
  const NET_WHY = [T.k("the relay didn't accept the user name or password"), T.k("no answer from the relay")];
  async function relayProbe() {
    if (!relay) return { ok: false, why: T.k("no relay here") };
    const servers = await relay.ice({ fresh: true }).catch(() => null);
    if (!Array.isArray(servers) || !servers.some((s) => s && s.username)) return { ok: false, why: (relay.info() || {}).why || T.k("no relay set") };
    const id = nodeCrypto.randomBytes(6).toString("hex");
    const r = await new Promise((res) => { const t = setTimeout(() => { probes.delete(id); res({ ok: false, why: T.k("no answer from the relay") }); }, 20000); t.unref?.();
      probes.set(id, (d) => { clearTimeout(t); res({ ok: !!d.ok, via: String(d.via || ""), why: String(d.why || "") }); }); netRaw("probe", { id, servers }); });
    return r;
  }
  function netRaw(type, d) {
    if (!net || net.isDestroyed()) { net = netWindow(); netReady = false; }
    if (!netReady) { netQ.push([type, d]); return; }
    net.webContents.send("net:do", type, d);
  }
  function fromNet(type, d) {
    if (type === "ready") { netReady = true; iceSent = ""; const q = netQ; netQ = []; for (const [t, x] of q) netRaw(t, x); return; }
    if (type === "probe") { const f = d && probes.get(d.id); if (f) { probes.delete(d.id); f(d); } return; }
    if (!d || typeof d.key !== "string") return;
    if (!d.door) {
      // (the direct connection, after the door took over: nothing it says counts any more)
      if (via.get(d.key) === "door") return;
      if (quiet.has(d.key) && (type === "closed" || type === "error")) { quiet.delete(d.key); return; }
    }
    const [side, acct, other] = d.key.split("|"), mn = Number(other);
    if (type === "signal") return signalOut(side, acct, mn, d);
    if (type === "open") {
      if (side === "m") { const l = links.get(acct + "|" + mn); if (l) { clearTimeout(l.altT); l.via = d.door ? "door" : d.path === "relay" ? "relay" : ""; if (d.door) l.doorWorked = true; l.status = "hello"; l.tries = 0; sendTo(l, { t: "hello", since: l.seq || 0, key: (keys.get(acct) || {}).pub || "", note: l.note || "" }); changed(l); } }
      return;
    }
    if (type === "data") {
      let m; try { m = JSON.parse(d.text); } catch (e) { return; }
      if (side === "h") {
        const h = hosted.get(acct); if (!h) return;
        if (m && m.t === "fget") { hostFget(acct, mn, m); return; }
        if (m && m.t === "fgone") { hostFgone(acct, mn, str(m.id, 24)); return; }
        if (m && m.t === "hello") knockSet(acct, mn, null);
        route(acct, m && m.t === "hello" ? h.hub.come(mn, (pend.get(d.key) || {}).name || h.names.get(mn) || "", m) : h.hub.msg(mn, m));
      }
      else { const l = links.get(acct + "|" + mn); if (l) heard(l, m); }
      return;
    }
    // (v0.13) a piece of a file: from a sharer to this host, or from a host to this member
    if (type === "fdata") {
      const bin = d.bin instanceof Uint8Array ? Buffer.from(d.bin.buffer, d.bin.byteOffset, d.bin.byteLength) : null;
      if (!bin || !d.head || typeof d.head !== "object") return;
      if (side === "h") hostPart(acct, mn, d.head, bin);
      else { const l = links.get(acct + "|" + mn); if (l) gotPart(l, d.head, bin); }
      return;
    }
    if (type === "fno") {   // a piece that couldn't go (an old client on the other end, or its queue full)
      const head = d.head || {}, id = str(head.id, 24);
      if (side === "h" && head.t === "fpart" && d.why === "old") route(acct, [[mn, { t: "ferr", id, why: "update BC Client to 0.13 or newer to open files" }]]);
      return;
    }
    if (type === "closed" || type === "error") {
      if (type === "error") log("servers", d.key + ": " + str(d.why, 200));
      if (type === "error" && /not connected/.test(d.why || "")) return;
      if (side === "h") { pend.delete(d.key); const h = hosted.get(acct); if (h) route(acct, h.hub.gone(mn)); knockFailed(acct, mn, d); }
      else {
        const l = links.get(acct + "|" + mn);
        // (v0.14) the direct connection didn't come up: the host's door, if it gave one
        if (l && !d.door && l.status === "knocking" && l.alt && l.alt.cid === l.cid && !l.alt.tried) { goDoor(l); return; }
        if (l && l.status !== "no") {
          // (v0.20) a knock that never got in says why, plainly (the most usual: two homes' networks that can't meet)
          const never = l.status === "knocking" || l.status === "dialing";
          l.cant = never && l.answered ? cantWhy(l, d.door) : "";
          l.watch = {}; l.via = ""; l.status = "off"; l.why = l.cant ? CANT[l.cant] : type === "error" ? str(d.why, 200) : ""; l.nextAt = now() + backoff(l); changed(l);
        }
      }
    }
  }
  const backoff = (l) => Math.min(RETRY_MAX, RETRY_MIN * Math.pow(2, Math.min(4, l.tries || 0)));
  // (v0.20) why a member's knock didn't get in, when the host did answer: "nodoor" (the direct connection couldn't be
  // made and the host has no second way in), "door" (nor through the second way in), "direct" (it couldn't be made)
  const CANT = {
    nodoor: T.k("your network and the host's couldn't connect directly, and the host has no second way in"),
    door: T.k("your network and the host's couldn't connect directly, nor through the host's second way in"),
    direct: T.k("your network and the host's couldn't connect directly"),
    tunnel: T.k("your network and the host's couldn't connect directly, and the host's Cloudflare tunnel was still starting"),
  };
  const cantWhy = (l, byDoor) => (byDoor || (l.alt && l.alt.tried) ? "door" : l.alt ? "direct" : l.tunWait ? "tunnel" : "nodoor");

  // (v0.20) knocks this client heard as a host that haven't got in (yet): so the host sees somebody's trying, and why
  // it didn't work when it doesn't (before, a knock that never connected left the host seeing nothing at all)
  const knocks = new Map();   // "acct|member" -> { mn, name, at, state: "connecting" | "door" | "failed", why, t }
  const hostChanged = (acct, more) => { const h = hosted.get(acct); if (h) emit({ acct, host: h.member, ...(more || {}) }); };
  function knockSet(acct, mn, o) {
    const k = acct + "|" + mn, was = knocks.get(k);
    if (was) clearTimeout(was.t);
    if (!o) { if (was) { knocks.delete(k); hostChanged(acct); } return; }
    const e = { mn, name: o.name || (was && was.name) || "", at: (was && was.at) || now(), state: o.state, why: o.why || "", t: null };
    // (one that's still trying gives up after a while; one that failed is shown for a quarter of an hour)
    e.t = setTimeout(() => { if (knocks.get(k) !== e) return; if (e.state === "failed") knockSet(acct, mn, null); else knockSet(acct, mn, { state: "failed", why: T.k("the connection didn't come up") }); },
      e.state === "failed" ? 15 * 60000 : e.state === "door" ? 30000 : 60000);
    e.t.unref?.();
    knocks.set(k, e); hostChanged(acct, !was && e.state === "connecting" ? { knock: { name: e.name, member: mn } } : null);
  }
  // a knock's connection closed before it got in: they may still come by the door; otherwise it failed, and why
  function knockFailed(acct, mn, d) {
    const e = knocks.get(acct + "|" + mn); if (!e || e.state === "failed") return;
    if (!d.door && e.state === "connecting" && doorInfo.urls.length) return knockSet(acct, mn, { state: "door" });
    knockSet(acct, mn, { state: "failed", why: d.door || e.state === "door" ? T.k("your network and theirs couldn't connect directly, and they couldn't reach your second way in either")
      : doorInfo.urls.length ? T.k("your network and theirs couldn't connect directly")
      : viaTunnel() && door.isOpen ? T.k("your network and theirs couldn't connect directly, and your Cloudflare tunnel wasn't up yet (they try again by themselves)")
      : T.k("your network and theirs couldn't connect directly, and your second way in is off") });
  }
  const knocksOf = (acct) => [...knocks].filter(([k]) => k.startsWith(acct + "|")).map(([, e]) => ({ mn: e.mn, name: e.name, at: e.at, state: e.state, why: e.why }));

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
      // (v0.14) the member's half of a key for the host's door, in case the direct connection won't come up
      const cid = l.cid, p = l.ephP ? await l.ephP : null;
      if (l.cid !== cid) return;
      const r = await signal(acct, mn, { v: 1, k: "offer", c: l.cid, s: d.sdp, ...(p ? { x: p.pub } : {}) });
      if (!r.ok) { l.status = "off"; l.why = r.why || "couldn't reach them"; l.nextAt = now() + backoff(l); netDo("close", { key: d.key }); changed(l); }
      else { l.status = "knocking"; l.how = r.how || ""; l.knockAt = now(); changed(l); }
    } else {
      const p = pend.get(d.key); if (!p) return;
      await signal(acct, mn, { v: 1, k: "answer", c: p.cid, s: d.sdp, ...(await doorFor(d.key, mn, p)) });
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
      if (t - (lastOffer.get(lk) || 0) < (doorOpts.knockGap ?? 4000)) return;
      lastOffer.set(lk, t);
      const key = "h|" + acct + "|" + from;
      pend.set(key, { cid, name: str(b.name, 80), x: typeof d.x === "string" ? str(d.x, 120) : "" });
      quiet.delete(key);
      if (b.name) h.names.set(from, str(b.name, 80));
      knockSet(acct, from, { name: str(b.name, 80), state: "connecting" });
      const sdp = str(d.s, 20000);
      const mine = pend.get(key);
      withIce(() => { if (pend.get(key) === mine) netDo("offer", { key, sdp }); });   // (a newer offer replaces this one)
      return;
    }
    const l = links.get(acct + "|" + from);
    if (!l || l.cid !== cid) return;
    if (d.k === "answer") {
      l.answered = true; l.tunWait = d.wt === 1;
      // (v0.14) the host's door, if it's open: knock there if the direct connection hasn't come up in a few seconds
      if (Array.isArray(d.w) && typeof d.x === "string" && l.eph) {
        l.alt = { urls: d.w.filter((u) => typeof u === "string").map((u) => str(u, 200)).slice(0, 4), x: str(d.x, 120), cid, tried: false };
        clearTimeout(l.altT);
        l.altT = setTimeout(() => { if (l.cid === cid && l.status === "knocking") goDoor(l); }, doorOpts.wait || (l.doorWorked ? DOOR_WAIT_KNOWN : DOOR_WAIT));
        l.altT.unref?.();
      }
      netDo("answer", { key: "m|" + acct + "|" + from, sdp: str(d.s, 20000) });
    }
    else if (d.k === "nohost" || d.k === "no") { l.status = "no"; l.why = d.k === "nohost" ? "they aren't hosting a server" : str(d.why, 80) || "turned away"; netDo("close", { key: "m|" + acct + "|" + from }); changed(l); }
  }

  // ── (v0.14) the second way in ──
  const doorFile = path.join(root, "door.json");
  const doorConf = Object.assign({ on: false, port: DOOR_PORT, addr: "", tunnel: false }, readJson(doorFile) || {});
  const blankInfo = () => ({ open: false, port: 0, why: "", checking: false, router: "", wan: "", stun: "", lan: [], urls: [], sharedAddr: false });
  let doorInfo = blankInfo(), router = null, renewT = null, syncing = null, doorBind = "";
  // (v0.20) through the tunnel: the door listens on this computer only, and members get Cloudflare's address for it
  const viaTunnel = () => !!(tunnel && doorConf.tunnel);
  if (tunnel) tunnel.watch(() => { if (viaTunnel() && door.isOpen) doorInfo.urls = doorUrls(door.port); emitDoor(); });
  const door = createDoor({ tell: (type, d) => fromDoor(type, d), log, now, ...(doorOpts.WebSocket ? { WebSocket: doorOpts.WebSocket } : {}) });
  function fromDoor(type, d) {
    const k = d.key, [side, acct, other] = k.split("|"), l = side === "m" ? links.get(acct + "|" + Number(other)) : null;
    if (type === "open") {
      // the door took over this connection: the direct one is let go, and nothing it says counts any more
      if (via.get(k) !== "door") { via.set(k, "door"); quiet.add(k); netRaw("close", { key: k }); }
    } else if (type === "closed" || type === "error") {
      via.delete(k);
      if (l && type === "error") l.why = str(d.why, 200);
    }
    fromNet(type, d);
  }
  // the host's answer: the door's addresses and the host's half of this knock's key, when the door's open and the member
  // can use it (a member from before 0.14 sends no key half, and gets nothing)
  async function doorFor(key, mn, p) {
    // (v0.20) the tunnel's still being put up by Cloudflare: no address to give yet, and the member's told why
    if (viaTunnel() && door.isOpen && !doorInfo.urls.length) return { wt: 1 };
    if (!door.isOpen || !p.x || !doorInfo.urls.length) return {};
    try {
      const hp = await Seal.pair(), k = await Seal.secret(hp.priv, p.x, p.cid);
      door.ticket(p.cid, key, mn, k);
      return { w: doorInfo.urls.slice(0, 4), x: hp.pub };
    } catch (e) { return {}; }
  }
  // a member: the direct connection didn't come up, so knock at the host's door
  async function goDoor(l) {
    const A = l.alt; if (!A || A.tried || !l.eph) return;
    A.tried = true;
    const key = "m|" + l.acct + "|" + l.host, m = me(l.acct) || {};
    let k; try { k = await Seal.secret(l.eph.priv, A.x, A.cid); } catch (e) { return; }
    if (l.cid !== A.cid || !mnOk(m.member)) return;
    quiet.add(key); netRaw("close", { key });
    l.how = "door"; changed(l);
    door.dial(key, { urls: A.urls, cid: A.cid, mn: m.member, k });
  }
  // the addresses a member is given: the one the host typed, or the home's internet address, then the home network's
  // own (for a member in the same home)
  function doorUrls(port) {
    if (typeof doorOpts.urls === "function" && !viaTunnel()) return doorOpts.urls(port);
    // (v0.20) through the tunnel: only Cloudflare's address (never the home's, nor the home network's)
    if (viaTunnel()) return tunnel.url ? [tunnel.url.replace(/^https:/, "wss:") + DOOR_PATH] : [];
    const out = [];
    const a = String(doorConf.addr || "").trim();
    if (a) out.push(/^wss?:\/\//.test(a) ? a.replace(/\/+$/, "") + (/\/bcc$/.test(a) ? "" : DOOR_PATH) : "ws://" + a + (/:\d+$/.test(a) ? "" : ":" + port) + DOOR_PATH);
    else if (doorInfo.wan && !doorInfo.sharedAddr) out.push("ws://" + doorInfo.wan + ":" + port + DOOR_PATH);
    // (with no way in from outside, the home-network one: for a member in the same home; never otherwise, since it
    // tells members a little about the host's home network for no gain)
    if (!out.length && doorInfo.lan[0]) out.push("ws://" + doorInfo.lan[0] + ":" + port + DOOR_PATH);
    return out.slice(0, 4);
  }
  const emitDoor = () => emit({ door: doorGet() });
  function doorGet() { return { conf: { ...doorConf }, info: { ...doorInfo, lan: [...doorInfo.lan], urls: [...doorInfo.urls] }, hosting: hosted.size > 0, tunnel: tunnel ? tunnel.info() : null }; }
  // one at a time, in the order asked (0.20: before, a third ask while one ran was chained to the first, beside the second)
  function doorSync() {
    const run = () => doorSync2();
    const mine = (syncing || Promise.resolve()).then(run, run).finally(() => { if (syncing === mine) syncing = null; });
    syncing = mine;
    return mine;
  }
  async function doorSync2() {
    const want = !!doorConf.on && hosted.size > 0;
    // (v0.20) through the tunnel the door listens on this computer only (Cloudflare's program reaches it from here)
    const bind = viaTunnel() ? (doorOpts.bind || "127.0.0.1") : (doorOpts.bind || "");
    if ((!want || !viaTunnel()) && tunnel) tunnel.stop();
    if (!want || (door.isOpen && (door.port !== doorConf.port || doorBind !== bind))) {
      if (door.isOpen) { const r = router, p = door.port; door.shut(); clearInterval(renewT); renewT = null; router = null; if (r) Up.unmap(r, p).catch(() => {}); }
      doorInfo = blankInfo();
      if (!want) { emitDoor(); return; }
    }
    if (door.isOpen) { if (viaTunnel()) tunnel.start(door.port); doorInfo.urls = doorUrls(door.port); emitDoor(); return; }
    doorInfo = { ...blankInfo(), checking: true }; emitDoor();
    const r = await door.open(doorConf.port, bind || undefined);
    doorBind = bind;
    if (r.ok && viaTunnel()) {
      // no router asked and no address looked up: the tunnel is the way in
      doorInfo = { ...blankInfo(), open: true, port: r.port, router: "tunnel" };
      tunnel.start(r.port);
      doorInfo.urls = doorUrls(r.port);
      log("servers", "the second way in is open on port " + r.port + ", through the tunnel");
      emitDoor(); return;
    }
    if (!r.ok) { doorInfo = { ...blankInfo(), why: r.why }; log("servers", "the second way in didn't open: " + r.why); emitDoor(); return; }
    doorInfo.open = true; doorInfo.port = r.port;
    // the router, and the address the internet sees (asked first: a router behind a shared address isn't asked for a
    // port, since it couldn't be reached from outside anyway, and the port would only show on the provider's network)
    let rt = null;
    if (doorOpts.upnp !== false) {
      rt = await Up.find(doorOpts.routerAt ? { locations: doorOpts.routerAt } : undefined).catch(() => null);
      if (rt) doorInfo.wan = await Up.wanIp(rt).catch(() => "");
      else doorInfo.router = "none";
    }
    if (doorOpts.stun !== false) doorInfo.stun = await Up.stunIp(doorOpts.stunAt || undefined).catch(() => "");
    if (!doorInfo.wan) doorInfo.wan = doorInfo.stun;
    // (the router's address isn't the one the internet sees: the provider shares one between many homes)
    doorInfo.sharedAddr = !!doorInfo.wan && (Up.shared(doorInfo.wan) || (!!doorInfo.stun && doorInfo.stun !== doorInfo.wan));
    if (rt && doorInfo.sharedAddr) doorInfo.router = "shared";
    else if (rt) {
      const m = await Up.map(rt, r.port).catch((e) => ({ ok: false, why: String(e && e.message || e) }));
      doorInfo.router = m.ok ? "opened" : "no: " + m.why;
      if (m.ok) { router = rt; renewT = setInterval(() => { if (router) Up.map(router, door.port).catch(() => {}); }, 1800000); renewT.unref?.(); }
    }
    if (!door.isOpen) { if (router) { Up.unmap(router, r.port).catch(() => {}); router = null; clearInterval(renewT); renewT = null; } doorInfo = blankInfo(); emitDoor(); return; }
    doorInfo.lan = doorOpts.bind ? [] : Up.lanIps(rt && rt.local);
    doorInfo.urls = doorUrls(r.port);
    doorInfo.checking = false;
    log("servers", "the second way in is open on port " + r.port + (doorInfo.router === "opened" ? " (the router opened it)" : ""));
    emitDoor();
  }
  function doorSet(o) {
    if (!o || typeof o !== "object") return { ok: false, why: "nothing to change" };
    if (o.on !== undefined) doorConf.on = !!o.on;
    if (o.tunnel !== undefined) doorConf.tunnel = !!o.tunnel && !!tunnel;
    if (o.port !== undefined) { const p = Number(o.port); if (!(Number.isInteger(p) && p >= 1024 && p <= 65535)) return { ok: false, why: "a port is a number from 1024 to 65535" }; doorConf.port = p; }
    if (o.addr !== undefined) {
      const a = str(o.addr, 200).trim();
      if (a && !/^(wss?:\/\/)?[a-z0-9.-]+(:\d{2,5})?(\/[^\s]*)?$/i.test(a)) return { ok: false, why: "that doesn't look like an address (a name like home.example.net, or ws://… or wss://…)" };
      doorConf.addr = a;
    }
    writeJson(doorFile, doorConf);
    doorSync();
    return { ok: true, door: doorGet() };
  }

  // ── hosting ──
  function loadHost(acct) {
    const data = readJson(file("host", acct));
    if (!data || !mnOk(data.host)) return null;
    return startHub(acct, data);
  }
  function startHub(acct, data) {
    const h = { member: data.host, saveT: null, names: new Map(), black: new Set() };
    h.hub = createHub(data, { now, fileEv: (e) => onFileEv(acct, e), save: () => { clearTimeout(h.saveT); h.saveT = setTimeout(() => { h.saveT = null; writeJson(file("host", acct), h.hub.data()); }, 1500); }, banned: (mn) => h.black.has(mn) });
    hosted.set(acct, h);
    // the host is a member of their own server, with no connection needed
    const l = linkFor(acct, data.host, { name: data.name, local: true });
    l.status = "in";
    route(acct, h.hub.come(data.host, (me(acct) || {}).name || "", { since: l.seq || 0, key: (keys.get(acct) || {}).pub || "" }));
    if (doorConf.on) doorSync();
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
    doorSync();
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
    if (!l) { l = { acct, host: hostMn, name: "", status: "off", why: "", view: null, lines: [], dms: [], seq: 0, tries: 0, nextAt: 0, cid: "", note: "", more: false, out: [] }; links.set(k, l); }
    if (o) Object.assign(l, o);
    return l;
  }
  function loadLinks(acct) {
    const j = readJson(file("joined", acct));
    if (!j || !Array.isArray(j.list)) return;
    for (const x of j.list) if (x && mnOk(x.host)) linkFor(acct, x.host, { name: str(x.name, 40), lines: Array.isArray(x.lines) ? x.lines.slice(-KEEP_LINES) : [], dms: Array.isArray(x.dms) ? x.dms.slice(-KEEP_DMS) : [], seq: Number(x.seq) || 0, view: x.view || null, status: x.status === "no" ? "no" : "off", why: x.status === "no" ? str(x.why, 80) : "",
      out: Array.isArray(x.out) ? x.out.filter((o) => o && typeof o.text === "string").slice(-OUTBOX) : [] });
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
  const joinedList = (acct) => [...links.values()].filter((l) => l.acct === acct && !l.local).map((l) => ({ host: l.host, name: l.name, seq: l.seq, lines: l.lines.slice(-KEEP_LINES), dms: l.dms.slice(-KEEP_DMS), view: l.view, status: l.status === "no" ? "no" : "", why: l.status === "no" ? l.why : "", out: l.out || [] }));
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
    l.status = "dialing"; l.why = ""; l.cant = ""; l.answered = false; l.tunWait = false; l.tries = (l.tries || 0) + 1; l.nextAt = now() + backoff(l);
    // (v0.14) a new half of a key for the host's door, for this knock only
    clearTimeout(l.altT); l.alt = null; l.eph = null; l.via = "";
    l.ephP = Seal.pair().then((p) => { l.eph = p; return p; }, () => null);
    const key = "m|" + l.acct + "|" + l.host;
    if (via.get(key) === "door") netDo("close", { key });
    quiet.delete(key);
    const cid = l.cid;
    withIce(() => { if (l.cid === cid) netRaw("dial", { key }); });
    changed(l);
  }
  function sendTo(l, m) {
    if (l.local) { const h = hosted.get(l.acct); if (h) { if (m.t === "fget") hostFget(l.acct, h.member, m); else route(l.acct, h.hub.msg(h.member, m)); } return true; }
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
        flushOut(l);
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
      case "fget": serveShare(l, m); return;
      case "ferr": { const F = fetches.get(l.acct + "|" + l.host + "|" + str(m.id, 24)); if (F) failF(F, str(m.why, 200) || "that file can't be had just now"); return; }
      default: return;
    }
    changed(l);
  }
  // a film's state as the server sent it, checked; got = when it came, so a panel can tell where a playing film is now
  function watchIn(w) {
    if (!w || typeof w !== "object") return null;
    const url = str(w.url, 600); if (!/^https:\/\//.test(url) && !/^bccfile:[a-z0-9]{8,24}$/.test(url)) return null;
    return { url, kind: /^bccfile:/.test(url) ? "file" : ["video", "yt", "vimeo", "embed"].includes(w.kind) ? w.kind : "embed", by: Number(w.by) || 0, byName: str(w.byName, 80), playing: !!w.playing, pos: Math.max(0, Number(w.pos) || 0), started: Number(w.started) || 0, got: now() };
  }
  function merge(l, lines) {
    const by = new Map(l.lines.map((x) => [x.seq, x]));
    for (const x of lines) if (x && Number.isInteger(x.seq)) by.set(x.seq, { ...fileOf(x.file), seq: x.seq, ch: str(x.ch, 24), from: Number(x.from) || 0, name: str(x.name, 80), text: str(x.text, 2000), t: Number(x.t) || 0, del: x.del ? 1 : 0, reply: Number(x.reply) || 0, film: x.film ? 1 : 0 });
    l.lines = [...by.values()].sort((a, b) => a.seq - b.seq).slice(-KEEP_LINES * 2);
  }
  function changed(l) { saveLinks(l.acct); emit({ acct: l.acct, host: l.host }); }
  // (v0.14) lines said while a server was away go once it's back: a few at a time (a server lets a member say ten
  // things in ten seconds)
  function flushOut(l) {
    clearTimeout(l.outT);
    if (l.status !== "in" || !l.out || !l.out.length) return;
    for (const o of l.out.splice(0, 8)) sendTo(l, { t: "say", ch: o.ch, text: o.text, ...(o.reply ? { reply: o.reply } : {}) });
    if (l.out.length) { l.outT = setTimeout(() => flushOut(l), 11000); l.outT.unref?.(); }
    changed(l);
  }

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

  // ── (v0.13) files from members' own computers ──
  const shareMap = new Map();   // account -> { id: { path, size, mime, name, host, t } }
  const fetches = new Map();    // "acct|host|id" -> a file this account is fetching
  const relays = new Map();     // host: "acct|id|piece|for" -> when asked (a sharer only sends what somebody asked for)
  const stores = new Map();     // host: "acct|id" -> { got: Set, ask: Map } (a kept copy filling up)
  const sharesOf = (acct) => { let x = shareMap.get(acct); if (!x) { const j = readJson(file("shares", acct)); x = j && typeof j === "object" && !Array.isArray(j) ? j : {}; shareMap.set(acct, x); } return x; };
  const saveShares = (acct) => writeJson(file("shares", acct), sharesOf(acct));
  const storePath = (acct, id) => path.join(root, "store", safeId(acct), safeId(id));
  const cachePath = (l, id, mime) => path.join(root, "cache", safeId(l.acct), safeId((l.view && l.view.id) || l.host) + "-" + safeId(id) + (EXT[mime] || ""));
  function fileOf(f) {
    if (!f || typeof f !== "object" || !fileIdOk(f.id) || !FILE_MIME[f.mime]) return {};
    const o = { id: f.id, name: str(f.name, 120), size: Number(f.size) || 0, mime: f.mime, kind: FILE_MIME[f.mime], keep: !!f.keep };
    if (typeof f.thumb === "string" && /^data:image\/(jpeg|png|webp);base64,/.test(f.thumb)) o.thumb = str(f.thumb, 80000);
    if (f.stored) o.stored = 1;
    for (const k of ["w", "h", "dur"]) if (Number(f[k]) > 0) o[k] = Number(f[k]);
    return { file: o };
  }
  // sharing: the file stays where it is; this client remembers it, and says what it is
  function share(acct, hostMn, src) {
    const l = links.get(acct + "|" + Number(hostMn));
    if (!l || l.status !== "in" || !l.view) return { ok: false, why: "not connected to that server" };
    const F = l.view.files || {};
    if (!F.mode || F.mode === "off") return { ok: false, why: "this server doesn't take files (its host can turn them on)" };
    let p = "", name = "";
    if (src && typeof src.path === "string" && src.path) { p = path.resolve(src.path); name = path.basename(p); }
    else if (src && src.data && src.data.length) {
      // (pasted: kept here, so it can be sent while you're online)
      const buf = Buffer.from(src.data.buffer ? Buffer.from(src.data.buffer, src.data.byteOffset, src.data.byteLength) : src.data);
      const mime = sniff(buf.subarray(0, 64));
      if (!mime) return { ok: false, why: "only pictures, films and sound can be shared" };
      if (buf.length > (F.liveMB || 0) * MB) return { ok: false, why: "files on this server can be up to " + F.liveMB + " MB" };
      p = path.join(root, "pasted", safeId(acct), nodeCrypto.randomBytes(6).toString("hex") + (EXT[mime] || ""));
      try { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, buf); } catch (e) { return { ok: false, why: "couldn't keep the pasted picture" }; }
      name = str(src.name, 120) || "pasted" + (EXT[mime] || "");
    } else return { ok: false, why: "nothing to share" };
    let st; try { st = fs.statSync(p); } catch (e) { return { ok: false, why: "that file can't be read" }; }
    if (!st.isFile() || !st.size) return { ok: false, why: "that isn't a file" };
    if (st.size > (F.liveMB || 0) * MB) return { ok: false, why: "files on this server can be up to " + F.liveMB + " MB" };
    const mime = sniff(readAt(p, 0, Math.min(64, st.size)));
    if (!mime) return { ok: false, why: "only pictures, films and sound can be shared" };
    const id = nodeCrypto.randomBytes(6).toString("hex");
    sharesOf(acct)[id] = { path: p, size: st.size, mime, name: str(name, 120), host: l.host, t: now() };
    saveShares(acct);
    return { ok: true, id, name: str(name, 120), size: st.size, mime, kind: FILE_MIME[mime], url: pathToFileURL(p).href, keepOk: F.mode === "keep" && st.size <= F.keepMB * MB };
  }
  // this account shared it: a host wants pieces of it
  function serveShare(l, m) {
    const id = str(m.id, 24), sh = sharesOf(l.acct)[id];
    const forWho = m.for === "store" ? "store" : Number(m.for);
    if (!sh || sh.host !== l.host || (forWho !== "store" && !mnOk(forWho))) return;
    let st = null; try { st = fs.statSync(sh.path); } catch (e) { /* gone */ }
    if (!st || st.size !== sh.size) { sendTo(l, { t: "fgone", id }); return; }
    const n = Math.ceil(sh.size / CH), i0 = Number(m.i), cnt = Math.min(WIN, Math.max(1, Number(m.n) || 1));
    if (!Number.isInteger(i0) || i0 < 0 || i0 >= n) return;
    for (let i = i0; i < Math.min(n, i0 + cnt); i++) {
      const b = readAt(sh.path, i * CH, pieceLen(sh.size, i));
      if (!b) { sendTo(l, { t: "fgone", id }); return; }
      netDo("fsend", { key: "m|" + l.acct + "|" + l.host, head: { t: "fpart", id, i, for: forWho }, bin: b });
    }
  }
  // the host: a piece to whoever asked (the host's own panel straight in, members over their connection)
  function deliver(acct, to, head, bin) {
    const h = hosted.get(acct); if (!h) return;
    if (to === h.member) { const l = links.get(acct + "|" + h.member); if (l) gotPart(l, head, bin); return; }
    netDo("fsend", { key: "h|" + acct + "|" + to, head, bin });
  }
  function hostFget(acct, viewer, m) {
    const h = hosted.get(acct); if (!h) return;
    const id = str(m.id, 24), f = h.hub.fileFor(viewer, id);
    const no = (why) => route(acct, [[viewer, { t: "ferr", id, why }]]);
    if (!f) return no("that file isn't here any more");
    const size = f.file.size, n = Math.ceil(size / CH), i0 = Number(m.i), cnt = Math.min(WIN, Math.max(1, Number(m.n) || 1));
    if (!Number.isInteger(i0) || i0 < 0 || i0 >= n) return;
    const st = stores.get(acct + "|" + id), sp = storePath(acct, id), ask = [];
    for (let i = i0; i < Math.min(n, i0 + cnt); i++) {
      // the server's own copy, or the host's own file
      if (f.file.stored || (st && st.got.has(i))) { const b = readAt(sp, i * CH, pieceLen(size, i)); if (b) { deliver(acct, viewer, { t: "fpart", id, i }, b); continue; } }
      if (f.from === h.member) {
        const sh = sharesOf(acct)[id], b = sh && readAt(sh.path, i * CH, pieceLen(size, i));
        if (b) deliver(acct, viewer, { t: "fpart", id, i }, b); else return no("the host can't find that file any more");
        continue;
      }
      ask.push(i);
    }
    if (!ask.length) return;
    if (!f.online) { const who = (h.hub.data().members[f.from] || {}).name || "Its sharer"; return no(who + " isn't online" + (f.file.keep ? ", and the server's copy isn't finished" : ", and the server doesn't keep a copy")); }
    let mine = 0; for (const k of relays.keys()) if (k.startsWith(acct + "|") && k.endsWith("|" + viewer)) mine++;
    if (mine > WIN * 4) return;
    for (const i of ask) relays.set(acct + "|" + id + "|" + i + "|" + viewer, now());
    netDo("send", { key: "h|" + acct + "|" + f.from, text: JSON.stringify({ t: "fget", id, i: ask[0], n: ask[ask.length - 1] - ask[0] + 1, for: viewer }) });
  }
  // the host: a piece from its sharer, for whoever asked (and the server's copy, if it keeps one)
  function hostPart(acct, sharer, head, bin) {
    const h = hosted.get(acct); if (!h || head.t !== "fpart") return;
    const id = str(head.id, 24), i = Number(head.i), f = h.hub.fileFor(sharer, id);
    if (!f || f.from !== sharer || !Number.isInteger(i) || i < 0 || i * CH >= f.file.size || bin.length !== pieceLen(f.file.size, i)) return;
    const forWho = head.for === "store" ? "store" : Number(head.for);
    const k = acct + "|" + id + "|" + i + "|" + forWho;
    if (!relays.has(k)) return;
    relays.delete(k);
    if (f.file.keep && !f.file.stored) storePart(acct, id, f.file, i, bin);
    if (forWho !== "store") deliver(acct, forWho, { t: "fpart", id, i }, bin);
  }
  // the host: its sharer doesn't have it any more
  function hostFgone(acct, sharer, id) {
    const h = hosted.get(acct); if (!h) return;
    for (const k of [...relays.keys()]) {
      const [a, fid, , who] = k.split("|");
      if (a !== acct || fid !== id) continue;
      relays.delete(k);
      if (who !== "store") route(acct, [[Number(who), { t: "ferr", id, why: "its sharer doesn't have it any more" }]]);
    }
  }
  // a kept copy, filled piece by piece
  function storePart(acct, id, file, i, bin) {
    const k = acct + "|" + id; let st = stores.get(k);
    if (!st) { st = { got: new Set(), ask: new Map() }; stores.set(k, st); }
    if (st.got.has(i)) return;
    const p = storePath(acct, id);
    try {
      fs.mkdirSync(path.dirname(p), { recursive: true });
      const fd = fs.openSync(p, fs.existsSync(p) ? "r+" : "w");
      try { fs.writeSync(fd, bin, 0, bin.length, i * CH); } finally { fs.closeSync(fd); }
    } catch (e) { log("servers", "couldn't keep a piece of a shared file: " + ((e && e.message) || e)); return; }
    st.got.add(i); st.ask.delete(i);
    if (st.got.size === Math.ceil(file.size / CH)) { stores.delete(k); const h = hosted.get(acct); if (h) route(acct, h.hub.stored(id, true)); }
    else fillStore(acct, id);
  }
  function fillStore(acct, id) {
    const h = hosted.get(acct); if (!h) return;
    const f = h.hub.fileFor(h.member, id);
    if (!f || !f.file.keep || f.file.stored) return;
    if (f.from === h.member) {   // (the host's own: copied straight in)
      const sh = sharesOf(acct)[id], p = storePath(acct, id);
      try { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.copyFileSync(sh.path, p); route(acct, h.hub.stored(id, true)); } catch (e) { /* stays live */ }
      return;
    }
    if (!f.online) return;
    const k = acct + "|" + id; let st = stores.get(k);
    if (!st) { st = { got: new Set(), ask: new Map() }; stores.set(k, st); }
    const n = Math.ceil(f.file.size / CH), t = now();
    for (const [i, at] of st.ask) if (t - at > STALL) st.ask.delete(i);
    for (let i = 0; i < n && st.ask.size < WIN; i++) {
      if (st.got.has(i) || st.ask.has(i)) continue;
      st.ask.set(i, t); relays.set(acct + "|" + id + "|" + i + "|store", t);
      netDo("send", { key: "h|" + acct + "|" + f.from, text: JSON.stringify({ t: "fget", id, i, n: 1, for: "store" }) });
    }
  }
  // what the hub says of files: a new one to keep, or one that goes
  function onFileEv(acct, e) {
    if (!e || typeof e !== "object") return;
    if (e.t === "new" && e.line && e.line.file && e.line.file.keep) { setTimeout(() => fillStore(acct, e.line.file.id), 0); return; }
    if (e.t === "gone" || e.t === "unkeep") {
      stores.delete(acct + "|" + e.id);
      for (const k of [...relays.keys()]) if (k.startsWith(acct + "|" + e.id + "|") && k.endsWith("|store")) relays.delete(k);
      try { fs.rmSync(storePath(acct, e.id), { force: true }); } catch (err) { /* fine */ }
    }
  }
  // fetching: a member's own, a finished one from before, or piece by piece from the host
  function fetchFile(acct, hostMn, id) {
    const l = links.get(acct + "|" + Number(hostMn)); if (!l) return { ok: false, why: "no such server" };
    id = str(id, 24);
    const line = l.lines.find((x) => x.file && x.file.id === id && !x.del);
    if (!line) return { ok: false, why: "that file isn't here any more" };
    const f = line.file, sh = sharesOf(acct)[id];
    if (sh && sh.size === f.size && fs.existsSync(sh.path)) return { ok: true, ready: true, url: pathToFileURL(sh.path).href };
    const fin = cachePath(l, id, f.mime);
    try { if (fs.statSync(fin).size === f.size) return { ok: true, ready: true, url: pathToFileURL(fin).href }; } catch (e) { /* not yet */ }
    const k = acct + "|" + l.host + "|" + id;
    if (fetches.has(k)) { const F = fetches.get(k); return { ok: true, got: Math.min(f.size, F.got.size * CH), size: f.size }; }
    if (l.status !== "in") return { ok: false, why: "not connected to that server" };
    const F = { k, l, id, size: f.size, kind: f.kind, n: Math.ceil(f.size / CH), got: new Set(), ask: new Map(), next: 0, tries: 0, fin, part: fin + ".part", told: 0, fd: null };
    try { fs.mkdirSync(path.dirname(fin), { recursive: true }); F.fd = fs.openSync(F.part, "w"); } catch (e) { return { ok: false, why: "couldn't make room for it here" }; }
    fetches.set(k, F);
    pump(F);
    return { ok: true, got: 0, size: f.size };
  }
  function pump(F) {
    while (F.ask.size < WIN && F.next < F.n) {
      const i = F.next++;
      if (F.got.has(i)) continue;
      F.ask.set(i, now());
      sendTo(F.l, { t: "fget", id: F.id, i, n: 1 });
    }
  }
  function gotPart(l, head, bin) {
    if (!head || head.t !== "fpart") return;
    const F = fetches.get(l.acct + "|" + l.host + "|" + str(head.id, 24)); if (!F) return;
    const i = Number(head.i);
    if (!F.ask.has(i) || bin.length !== pieceLen(F.size, i)) return;
    try { fs.writeSync(F.fd, bin, 0, bin.length, i * CH); } catch (e) { return failF(F, "couldn't write it here"); }
    F.ask.delete(i); F.got.add(i); F.tries = 0;
    if (F.got.size === F.n) return finishF(F);
    if (now() - F.told > 300) { F.told = now(); emit({ acct: l.acct, host: l.host, file: { id: F.id, got: Math.min(F.size, F.got.size * CH), size: F.size } }); }
    pump(F);
  }
  function endF(F) { fetches.delete(F.k); if (F.fd !== null) { try { fs.closeSync(F.fd); } catch (e) { /* fine */ } F.fd = null; } }
  function failF(F, why) {
    endF(F);
    try { fs.rmSync(F.part, { force: true }); } catch (e) { /* fine */ }
    emit({ acct: F.l.acct, host: F.l.host, file: { id: F.id, failed: str(why, 200) } });
  }
  function finishF(F) {
    endF(F);
    const mime = sniff(readAt(F.part, 0, Math.min(64, F.size)));
    if (!mime || FILE_MIME[mime] !== F.kind) { try { fs.rmSync(F.part, { force: true }); } catch (e) { /* fine */ } return emit({ acct: F.l.acct, host: F.l.host, file: { id: F.id, failed: "that wasn't the picture, film or sound it said it was" } }); }
    try { fs.renameSync(F.part, F.fin); } catch (e) { return failF(F, "couldn't keep it here"); }
    emit({ acct: F.l.acct, host: F.l.host, file: { id: F.id, ready: true, url: pathToFileURL(F.fin).href } });
  }
  // pieces that never came are asked for again; a file that stops coming is given up on
  function fileTick() {
    const t = now();
    for (const F of [...fetches.values()]) {
      let late = false;
      for (const [i, at] of F.ask) if (t - at > STALL) { late = true; F.ask.set(i, t); sendTo(F.l, { t: "fget", id: F.id, i, n: 1 }); }
      if (late && ++F.tries > 4) failF(F, "it stopped coming (is its sharer still online?)");
    }
    for (const [k, at] of relays) if (t - at > STALL * 3) relays.delete(k);
    for (const [acct, h] of hosted) {
      route(acct, h.hub.sweep());
      for (const l of h.hub.data().lines) if (l.file && l.file.keep && !l.file.stored) fillStore(acct, l.file.id);
    }
  }
  // fetched files from more than two weeks back go
  function cleanCache() {
    const dir = path.join(root, "cache"), cut = now() - CACHE_DAYS * 864e5;
    let accts = []; try { accts = fs.readdirSync(dir); } catch (e) { return; }
    for (const a of accts) {
      let names = []; try { names = fs.readdirSync(path.join(dir, a)); } catch (e) { continue; }
      for (const n of names) { const p = path.join(dir, a, n); try { if (fs.statSync(p).mtimeMs < cut || /\.part$/.test(n)) fs.rmSync(p, { force: true }); } catch (e) { /* fine */ } }
    }
  }

  // ── for the chat panel ──
  function list(acct) {
    return [...links.values()].filter((l) => !acct || l.acct === acct).map((l) => ({ acct: l.acct, host: l.host, name: l.name || ("#" + l.host), status: l.status, why: l.why, local: !!l.local, me: l.view && l.view.me ? l.view.me : null, unread: 0, via: l.via || "", waiting: (l.out || []).length,
      // (v0.20) on the host's own server: how many are asking to be let in, and how many are knocking (still connecting)
      asks: l.local && l.view && Array.isArray(l.view.asks) ? l.view.asks.length : 0, knocks: l.local ? knocksOf(l.acct).filter((k) => k.state !== "failed").length : 0, cant: l.cant || "" }));
  }
  function get(acct, hostMn) {
    const l = links.get(acct + "|" + Number(hostMn)); if (!l) return null;
    return { acct: l.acct, host: l.host, name: l.name || ("#" + l.host), status: l.status, why: l.why, local: !!l.local, view: l.view, lines: l.lines.slice(-KEEP_LINES), dms: l.dms.slice(-KEEP_DMS), more: l.more, watch: l.watch || {}, out: l.out || [], via: l.via || "",
      knocks: l.local ? knocksOf(l.acct) : [], cant: l.cant || "" };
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
    // (v0.14) said while the server's away (one this account has been in): it waits here, and goes when it's back
    if (m.t === "say" && !l.local && l.status !== "in" && l.status !== "no" && l.view) {
      const text = str(m.text, 2000).trim(); if (!text) return { ok: false, why: "nothing to say" };
      if ((l.out || []).length >= OUTBOX) return { ok: false, why: "a lot's waiting to go already" };
      l.out = (l.out || []).concat([{ id: nodeCrypto.randomBytes(4).toString("hex"), ch: str(m.ch, 24), text, at: now(), ...(Number.isInteger(m.reply) ? { reply: m.reply } : {}) }]);
      changed(l);
      return { ok: true, waits: true };
    }
    if (m.t === "unsend") { const n = (l.out || []).length; l.out = (l.out || []).filter((o) => o.id !== str(m.id, 12)); if (l.out.length !== n) changed(l); return { ok: true }; }
    if (m.t === "more") { const first = l.lines[0]; return { ok: sendTo(l, { t: "more", before: first ? first.seq : 0, ch: str(m.ch, 24) }) }; }
    if (m.t === "fget" || m.t === "fgone") return { ok: false, why: "nothing to do" };
    if (m.t === "file") {   // (v0.13) the line about a shared file: its name, size and kind are the ones checked when it was shared
      const sh = sharesOf(acct)[str(m.id, 24)];
      if (!sh || sh.host !== l.host) return { ok: false, why: "share it again" };
      m = { t: "file", ch: str(m.ch, 24), id: str(m.id, 24), name: sh.name, size: sh.size, mime: sh.mime, thumb: str(m.thumb, 80000), keep: !!m.keep, w: m.w, h: m.h, dur: m.dur };
    }
    return sendTo(l, m) ? { ok: true } : { ok: false, why: l.status === "waiting" ? "you're still waiting to be let in" : "not connected to that server" };
  }

  // the BC blacklist of a hosting account counts as bans (the game tells us when it changes)
  function blacklist(acct, list) { const h = hosted.get(acct); if (h && Array.isArray(list)) h.black = new Set(list.filter(mnOk)); }

  // knocking again on servers that were off, now and then
  function tick() {
    const t = now();
    for (const l of links.values()) {
      // (v0.14) a knock the host never answered (their game didn't pass it on, or it came too soon after the last one)
      // gives up after a while and tries again later, instead of "saying hello" for ever
      if (!l.local && l.status === "knocking" && l.knockAt && t - l.knockAt > KNOCK_MS && via.get("m|" + l.acct + "|" + l.host) !== "door") {
        netDo("close", { key: "m|" + l.acct + "|" + l.host }); clearTimeout(l.altT);
        l.cant = l.answered ? cantWhy(l, false) : "";
        l.status = "off"; l.why = l.cant ? CANT[l.cant] : T.k("no answer from the host"); l.nextAt = t + backoff(l); changed(l); continue;
      }
      if (!l.local && l.status === "off" && l.nextAt && t >= l.nextAt && games.get(l.acct)) dial(l);
    }
  }
  const ticker = setInterval(tick, 10000);
  const fileTicker = setInterval(fileTick, 5000);

  // start: what was hosted and joined, for every account that has files here
  function boot(accts) {
    cleanCache();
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
    // host's lines said "#" and their number after a restart, a live test)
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
    stop: () => { clearInterval(ticker); clearInterval(fileTicker); const r = router, p = door.port; door.stop(); if (tunnel) tunnel.stop(); clearInterval(renewT); if (r) Up.unmap(r, p).catch(() => {}); },
    doorGet, doorSet, doorSync,
    // (v0.20) Cloudflare's program: get it (the panel asks the player first), look for a newer one, or take it away
    relayProbe,
    // (v0.21) the relay changed: new connections use it (the ones already up stay as they are)
    relayChanged: () => { iceSent = ""; },
    tunnelGet: async () => { if (!tunnel) return { ok: false, why: "no tunnel here" }; const r = await tunnel.get(); if (r.ok) doorSync(); return { ...r, door: doorGet() }; },
    tunnelCheck: async () => { if (!tunnel) return { ok: false, why: "no tunnel here" }; try { await tunnel.check(); return { ok: true, door: doorGet() }; } catch (e) { return { ok: false, why: String(e && e.message || e), door: doorGet() }; } },
    tunnelRemove: async () => { if (!tunnel) return { ok: false, why: "no tunnel here" }; doorConf.tunnel = false; writeJson(doorFile, doorConf); await tunnel.remove(); doorSync(); return { ok: true, door: doorGet() }; },
    share, fetchFile, sniff,
    // (the live test) handshakes straight between two of this client's accounts, without the game
    __loop(fn) { sendSignal = fn; },
    __me(acct, member, name) { meSet.set(acct, { member, name }); return keyFor(acct); },
    __whoIs(member) { for (const [a, m] of meSet) if (m.member === member) return a; return ""; },
  };
}

module.exports = { createServers };
