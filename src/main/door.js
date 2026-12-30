// (v0.14) THE SECOND WAY IN, for members whose network won't make a direct connection to a server's host (some phone
// carriers, some workplaces, two strict home routers: about one in five). The host's client opens a door: a port on
// this computer that members can reach over the internet. The router opens it itself where it lets programs ask
// (upnp.js), or the host does it by hand. The door's address goes out only in handshakes the game delivered, and only
// when the host has turned it on: members who come in by it see the host's home internet address.
//
// HOW IT WORKS. A member always tries the direct connection first. When the host's door is open, the host's answer
// to the handshake carries its address and the host's half of a new key (seal.js); the member's offer already carried
// the member's half. If the direct connection hasn't opened a few seconds later, the member knocks at the door: a
// WebSocket, whose first message names the handshake (its id, and the member's number). The host lets it in only for a
// handshake it answered in the last two minutes, once. Everything after that is sealed both ways (AES-GCM, numbered),
// so the door carries the same messages as the direct connection, and nobody on the way can read or change them.
//
// To servers.js the door looks like the hidden connections window: the same keys ("h|acct|member" on the host's side,
// "m|acct|host" on the member's), the same things to do (send, fsend, close) and the same news back (open, data, fdata,
// closed, error).
"use strict";
const http = require("node:http");
const nodeCrypto = require("node:crypto");
const Seal = require("../net/seal.js");

const PATH = "/bcc";
const MAX_FRAME = 9 * 1048576, MAX_MSG = 9 * 1048576;   // (a message of history with its little pictures can be big)
const TICKET_MS = 120000, HELLO_MS = 15000, PING_MS = 30000, QUIET_MS = 95000, DIAL_MS = 9000, OPEN_MAX = 40;

// ── a WebSocket, the host's end (RFC 6455, just what's needed: text and binary, in pieces or whole, ping, close) ──
function wsAccept(req, sock, head) {
  const key = req.headers["sec-websocket-key"];
  const up = String(req.headers.upgrade || "").toLowerCase();
  if (up !== "websocket" || typeof key !== "string" || !/^[A-Za-z0-9+/]{22}==$/.test(key)) {
    try { sock.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n"); } catch (e) { /* gone */ }
    return null;
  }
  const accept = nodeCrypto.createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
  sock.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n");
  return wsServerSide(sock, head);
}
function wsServerSide(sock, head) {
  const ev = { message: () => {}, close: () => {} };
  let chunks = head && head.length ? [Buffer.from(head)] : [], have = chunks.length ? chunks[0].length : 0;
  let frags = [], fragOp = 0, fragLen = 0, done = false;
  try { sock.setNoDelay(true); } catch (e) { /* fine */ }
  function take(n) {   // the next n bytes, from the chunks that came in
    const out = Buffer.allocUnsafe(n); let at = 0;
    while (at < n) { const c = chunks[0], k = Math.min(c.length, n - at); c.copy(out, at, 0, k); at += k; if (k === c.length) chunks.shift(); else chunks[0] = c.subarray(k); }
    have -= n; return out;
  }
  function peek(n) { return chunks.length === 1 || chunks[0].length >= n ? chunks[0].subarray(0, n) : Buffer.concat(chunks).subarray(0, n); }
  function frame(op, payload) {
    const p = payload || Buffer.alloc(0), n = p.length;
    const h = n < 126 ? Buffer.from([0x80 | op, n]) : n < 65536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255]) : Buffer.alloc(10);
    if (n >= 65536) { h[0] = 0x80 | op; h[1] = 127; h.writeUInt32BE(Math.floor(n / 4294967296), 2); h.writeUInt32BE(n >>> 0, 6); }
    try { sock.write(h); if (n) sock.write(p); } catch (e) { /* gone */ }
  }
  function end(code) {
    if (done) return; done = true;
    if (code) { const b = Buffer.alloc(2); b.writeUInt16BE(code); frame(8, b); }
    try { sock.end(); } catch (e) { /* gone */ }
    setTimeout(() => { try { sock.destroy(); } catch (e) { /* gone */ } }, 1000).unref?.();
    ev.close(code || 1000);
  }
  function parse() {
    while (!done && have >= 2) {
      const h = peek(Math.min(have, 14));
      const b0 = h[0], b1 = h[1], fin = !!(b0 & 0x80), op = b0 & 0x0f;
      if ((b0 & 0x70) || !(b1 & 0x80)) return end(1002);   // (no extensions; a member's frames are always masked)
      let len = b1 & 0x7f, off = 2;
      if (len === 126) { if (have < 4) return; len = h.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (have < 10) return; if (h.readUInt32BE(2)) return end(1009); len = h.readUInt32BE(6); off = 10; }
      if (len > MAX_FRAME) return end(1009);
      if (have < off + 4 + len) return;
      take(off); const mask = take(4), data = take(len);
      for (let i = 0; i < len; i++) data[i] ^= mask[i & 3];
      if (op >= 8) {
        if (!fin || len > 125) return end(1002);
        if (op === 8) return end(1000);
        if (op === 9) { frame(10, data); continue; }
        if (op === 10) continue;
        return end(1002);
      }
      if (op === 0) { if (!fragOp) return end(1002); }
      else { if (fragOp || (op !== 1 && op !== 2)) return end(1002); fragOp = op; }
      frags.push(data); fragLen += len;
      if (fragLen > MAX_MSG) return end(1009);
      if (fin) {
        const whole = frags.length === 1 ? frags[0] : Buffer.concat(frags), o = fragOp;
        frags = []; fragLen = 0; fragOp = 0;
        ev.message(o === 1 ? whole.toString("utf8") : whole);
      }
    }
  }
  sock.on("data", (d) => { if (done) return; chunks.push(d); have += d.length; parse(); });
  sock.on("close", () => { if (!done) { done = true; ev.close(1006); } });
  sock.on("error", () => { /* "close" comes next */ });
  setImmediate(parse);
  return {
    on(k, fn) { ev[k] = fn; },
    sendText(s) { if (!done) frame(1, Buffer.from(String(s), "utf8")); },
    sendBin(u8) { if (!done) frame(2, Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength)); },
    close(code) { end(code || 1000); },
    get open() { return !done; },
  };
}
// a member's end: the WebSocket Node (and every browser) has
function wsClientSide(url, WS) {
  const ev = { open: () => {}, message: () => {}, close: () => {} };
  let ws, done = false;
  try { ws = new WS(url); } catch (e) { setImmediate(() => { done = true; ev.close(1006, String(e && e.message || e)); }); }
  if (ws) {
    ws.binaryType = "arraybuffer";
    ws.onopen = () => ev.open();
    ws.onmessage = (e) => ev.message(typeof e.data === "string" ? e.data : new Uint8Array(e.data));
    ws.onclose = (e) => { if (!done) { done = true; ev.close(e.code || 1006, e.reason || ""); } };
    // "close" usually comes next; but Node's own WebSocket on Linux gives only "error" when nobody answers at the
    // address, so if close hasn't come in a moment it's closed here (or the knock would wait out its whole time)
    ws.onerror = () => { setTimeout(() => { if (!done) { done = true; try { ws.close(); } catch (e) { /* gone */ } ev.close(1006, ""); } }, 250).unref?.(); };
  }
  return {
    on(k, fn) { ev[k] = fn; },
    sendText(s) { if (!done && ws && ws.readyState === 1) ws.send(String(s)); },
    sendBin(u8) { if (!done && ws && ws.readyState === 1) ws.send(u8); },
    close() { if (done) return; done = true; try { ws && ws.close(1000); } catch (e) { /* gone */ } ev.close(1000, ""); },
    get open() { return !done && !!ws && ws.readyState === 1; },
  };
}

function createDoor({ tell, log = () => {}, now = () => Date.now(), WebSocket: WS = globalThis.WebSocket } = {}) {
  let server = null, port = 0, opening = null;
  const tickets = new Map();   // handshake id -> { key, mn, k (the sealing key), exp }
  const conns = new Map();     // net key -> a sealed connection
  let unproven = 0;            // knocks that haven't shown a ticket yet

  // one sealed connection, either end, once its ticket checked out
  function sealed(key, ws, w, side) {
    const c = { key, ws, w, side, last: now(), dead: false };
    const ping = setInterval(() => {
      if (now() - c.last > QUIET_MS) return kill(c, "the other end went quiet");
      put(c, Seal.packPing());
    }, PING_MS);
    ping.unref?.();
    c.stop = () => clearInterval(ping);
    return c;
  }
  function put(c, plain) {
    if (c.dead) return;
    c.w.seal(plain).then((b) => { if (!c.dead) c.ws.sendBin(b); }, () => kill(c, "couldn't seal a message"));
  }
  function got(c, bin) {
    c.w.open(bin).then((plain) => {
      if (c.dead) return;
      c.last = now();
      const m = Seal.unpack(plain);
      if (!m) return;
      if (m.text !== undefined) tell("data", { key: c.key, text: m.text, door: true });
      else if (m.head) tell("fdata", { key: c.key, head: m.head, bin: m.bin, door: true });
    }, () => kill(c, "a message that didn't open (not from the one the game introduced)"));
  }
  function kill(c, why) {
    if (c.dead) return;
    c.dead = true; c.stop();
    if (conns.get(c.key) === c) { conns.delete(c.key); tell(why ? "error" : "closed", { key: c.key, why: why || "closed", door: true }); }
    try { c.ws.close(); } catch (e) { /* gone */ }
  }

  // ── the host's side ──
  function accept(req, sock, head) {
    let url; try { url = new URL(req.url || "/", "http://x"); } catch (e) { url = null; }
    if (!url || url.pathname !== PATH || unproven >= OPEN_MAX) { try { sock.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n"); } catch (e) { /* gone */ } return; }
    const ws = wsAccept(req, sock, head); if (!ws) return;
    unproven++;
    let c = null, first = true, proven = false;
    const prove = (yes) => { if (!proven) { proven = true; unproven--; } return yes; };
    const t = setTimeout(() => { if (!c || !c.proven) { prove(); ws.close(4000); } }, HELLO_MS);
    t.unref?.();
    ws.on("message", (m) => {
      if (first) {
        first = false;
        let j = null; try { j = typeof m === "string" ? JSON.parse(m) : null; } catch (e) { j = null; }
        const T = j && j.v === 1 && typeof j.c === "string" ? tickets.get(j.c) : null;
        if (!T || T.exp < now() || T.mn !== Number(j.m)) { prove(); clearTimeout(t); return ws.close(4001); }
        tickets.delete(j.c);
        c = sealed(T.key, ws, Seal.forHost(T.k), "h");
        return;
      }
      if (!c || typeof m === "string") { prove(); return ws.close(4002); }
      if (!c.proven) {
        // the first sealed message proves it's the member the game introduced: only then does the door stand for them
        c.w.open(m).then((plain) => {
          if (c.dead) return;
          c.proven = true; prove(); clearTimeout(t);
          const old = conns.get(c.key); if (old && old !== c) kill(old);
          conns.set(c.key, c); c.last = now();
          tell("open", { key: c.key, door: true });
          const x = Seal.unpack(plain);
          if (x && x.text !== undefined) tell("data", { key: c.key, text: x.text, door: true });
          else if (x && x.head) tell("fdata", { key: c.key, head: x.head, bin: x.bin, door: true });
        }, () => { prove(); clearTimeout(t); c.dead = true; c.stop(); ws.close(4003); });
        return;
      }
      got(c, m);
    });
    ws.on("close", () => { clearTimeout(t); prove(); if (c) { if (!c.proven) { c.dead = true; c.stop(); } else kill(c); } });
  }
  // open the door on this port (0: any free one), on every network this computer is on, or only one (the tests)
  function open(p, bind) {
    if (server && (p === port || !p)) return Promise.resolve({ ok: true, port });
    if (opening) return opening;
    shut();
    opening = new Promise((res) => {
      const s = http.createServer((req, rsp) => { rsp.writeHead(404, { "content-type": "text/plain" }); rsp.end("BC Client\n"); });
      s.on("upgrade", (req, sock, head) => { sock.on("error", () => {}); accept(req, sock, head); });
      s.on("clientError", (e, sock) => { try { sock.destroy(); } catch (x) { /* gone */ } });
      s.once("error", (e) => { opening = null; res({ ok: false, why: e && e.code === "EADDRINUSE" ? "another program is using port " + p : e && e.code === "EACCES" ? "this computer won't let a program use port " + p : String(e && e.message || e) }); });
      s.listen(Number(p) || 0, bind || "0.0.0.0", () => {
        server = s; port = s.address().port; opening = null;
        s.on("error", (e) => log("servers", "the second way in: " + (e && e.message || e)));
        res({ ok: true, port });
      });
    });
    return opening;
  }
  function shut() {
    if (server) { try { server.close(); } catch (e) { /* fine */ } server = null; port = 0; }
    for (const c of [...conns.values()]) if (c.side === "h") kill(c);
  }
  // a handshake the host answered: the member it's for may come in by the door, once, for two minutes
  function ticket(cid, key, mn, k) {
    const t = now();
    for (const [id, T] of tickets) if (T.exp < t) tickets.delete(id);
    if (tickets.size > 500) tickets.delete(tickets.keys().next().value);
    tickets.set(cid, { key, mn, k, exp: t + TICKET_MS });
  }

  // ── a member's side: knock at a host's door, trying its addresses in turn ──
  function dial(key, { urls, cid, mn, k }) {
    if (typeof WS !== "function") { setImmediate(() => tell("error", { key, why: "this computer can't use the second way in", door: true })); return; }
    const list = (Array.isArray(urls) ? urls : []).filter((u) => /^wss?:\/\/[^\s]{3,200}$/.test(u)).slice(0, 4);
    const old = conns.get(key); if (old) kill(old);
    let i = 0;
    const next = (why) => {
      if (i >= list.length) return tell("error", { key, why: why || "couldn't reach the host's second way in", door: true });
      const url = list[i++], ws = wsClientSide(url, WS);
      let opened = false;
      const t = setTimeout(() => { if (!opened) ws.close(); }, DIAL_MS); t.unref?.();
      ws.on("open", () => {
        opened = true; clearTimeout(t);
        ws.sendText(JSON.stringify({ v: 1, c: cid, m: mn }));
        const c = sealed(key, ws, Seal.forMember(k), "m");
        c.proven = true;
        conns.set(key, c);
        ws.on("message", (m) => { if (typeof m === "string") return kill(c, "the door said something it shouldn't"); got(c, m); });
        ws.on("close", () => kill(c));
        tell("open", { key, door: true });
      });
      ws.on("close", (code) => { clearTimeout(t); if (!opened) next(code === 4001 ? "the host's door didn't know this knock" : ""); });
    };
    next();
  }

  // what servers.js asks of a connection on the door
  function act(type, d) {
    const c = d && conns.get(d.key); if (!c) return false;
    if (type === "send") put(c, Seal.packText(d.text));
    else if (type === "fsend") put(c, Seal.packFile(d.head, d.bin));
    else if (type === "close") kill(c);   // (and "closed" comes back, as it does from the connections window)
    return true;
  }
  return {
    open, shut, ticket, dial, act,
    has: (key) => conns.has(key),
    get port() { return port; },
    get isOpen() { return !!server; },
    stop() { shut(); for (const c of [...conns.values()]) kill(c); },
  };
}

module.exports = { createDoor, wsAccept, PATH };
