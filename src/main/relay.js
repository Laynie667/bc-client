// (v0.21) A relay, for long distances: when two homes' networks can't make a direct connection (far apart, or an
// internet that shares one address between many homes), each side sends to a relay (TURN), which passes it along. The
// connection's own lock (DTLS) still holds end to end, so the relay carries what it can't read. Only one side needs
// one: a client with a relay set reaches, and is reached by, anyone, since its relay gives the other side an address
// it can always send to.
//   Cloudflare's relay, with the player's own key (dash.cloudflare.com → Realtime → TURN Server: a key ID and a
//   secret): the secret is kept locked like an account's password and only ever sent to Cloudflare, which gives back
//   passes good for a day (asked again before they run out). Or any other relay server (TURN), with its address,
//   user name and password (the password locked the same way).
//   ice()   the servers the connections window uses for new connections: the usual address-finders (STUN), and the
//           relay when one's set and its pass is good
"use strict";
const path = require("node:path");
const { readJson, writeJson } = require("./store");
const { T } = require("../launcher/i18n.js");

const STUN = [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] }];
const CF = "https://rtc.live.cloudflare.com/v1/turn/keys/";
const TTL = 86400, RENEW_BEFORE = 2 * 3600 * 1000, RETRY = 5 * 60000;
// (of Cloudflare's addresses, the ones worth asking for: UDP on 3478 (the usual), TCP on 3478, and TLS on 443 for
// networks that only let web traffic out. Every address is a separate ask of the relay while connecting.)
const CF_PICK = [/^turn:[^?]+:3478\?transport=udp$/i, /^turn:[^?]+:3478\?transport=tcp$/i, /^turns:[^?]+:443\?transport=tcp$/i];

const urlOk = (u) => typeof u === "string" && /^(stun|turns?):[A-Za-z0-9.\-[\]:]{3,200}(\?transport=(udp|tcp))?$/i.test(u) && !/:53(\?|$)/.test(u);
// the relay addresses a player typed (spaces or commas between): turn: and turns: only, a few at most
function ownUrls(text) {
  const list = String(text || "").split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
  if (!list.length) return { ok: false, why: T.k("put in the relay's address (turn:… or turns:…)") };
  if (list.length > 4) return { ok: false, why: T.k("four addresses at most") };
  for (const u of list) if (!/^turns?:/i.test(u) || !urlOk(u)) return { ok: false, why: T.k("that doesn't look like a relay's address (turn:host:port or turns:host:port)") };
  return { ok: true, urls: list };
}
// Cloudflare's answer: { iceServers: [ {urls}, {urls, username, credential} ] } (the older form had one object)
function readCf(j) {
  const list = j && (Array.isArray(j.iceServers) ? j.iceServers : j.iceServers && typeof j.iceServers === "object" ? [j.iceServers] : []);
  for (const s of list || []) {
    if (!s || typeof s.username !== "string" || typeof s.credential !== "string" || !s.username || !s.credential) continue;
    if (s.username.length > 256 || s.credential.length > 256) continue;
    const urls = (Array.isArray(s.urls) ? s.urls : [s.urls]).filter(urlOk).filter((u) => /^turns?:/i.test(u));
    const picked = CF_PICK.map((re) => urls.find((u) => re.test(u))).filter(Boolean);
    const use = picked.length ? picked : urls.slice(0, 3);
    if (use.length) return { urls: use, username: s.username, credential: s.credential };
  }
  return null;
}

function createRelay({ dir, safeStorage, fetchImpl = (...a) => globalThis.fetch(...a), now = () => Date.now(), log = () => {} } = {}) {
  const file = path.join(dir, "relay.json");
  const data = (() => { const d = readJson(file); return d && typeof d === "object" ? d : {}; })();
  if (!["off", "cloudflare", "own"].includes(data.kind)) data.kind = "off";
  const save = () => writeJson(file, data, 50);
  const canLock = () => { try { return !!safeStorage && safeStorage.isEncryptionAvailable(); } catch (e) { return false; } };
  const lock = async (s) => (await safeStorage.encryptStringAsync(s)).toString("base64");
  const unlock = async (b) => safeStorage.decryptStringAsync(Buffer.from(String(b || ""), "base64"));
  let pass = null, passUntil = 0, why = "", failedAt = 0, asking = null;   // Cloudflare's pass (this run only)
  const tail = (s) => String(s || "").slice(-4);

  function info() {
    const cf = data.cf || null, own = data.own || null;
    return { kind: data.kind, canLock: canLock(),
      cf: cf ? { id: cf.id, tail: cf.tail } : null,
      own: own ? { urls: own.urls, user: own.user, tail: own.tail } : null,
      ready: data.kind === "own" ? !!own : data.kind === "cloudflare" ? !!(pass && passUntil > now()) : false,
      until: data.kind === "cloudflare" && pass ? passUntil : 0, why };
  }
  // o: { kind } and, for Cloudflare, { id, secret } (a blank secret keeps the one kept); for another relay,
  // { urls, user, password } (a blank password keeps the one kept)
  async function set(o) {
    o = o && typeof o === "object" ? o : {};
    const kind = String(o.kind || "");
    if (!["off", "cloudflare", "own"].includes(kind)) return { ok: false, why: T.k("no such relay") };
    if (kind === "cloudflare" && (o.id !== undefined || o.secret !== undefined)) {
      const id = String(o.id ?? (data.cf && data.cf.id) ?? "").trim(), secret = String(o.secret || "").trim();
      if (!/^[A-Za-z0-9_-]{16,64}$/.test(id)) return { ok: false, why: T.k("that doesn't look like a TURN key ID (Cloudflare shows it beside the key)") };
      if (secret && !/^[A-Za-z0-9_.~+/=-]{20,300}$/.test(secret)) return { ok: false, why: T.k("that doesn't look like a TURN key's secret") };
      if (!secret && !(data.cf && data.cf.secret)) return { ok: false, why: T.k("put in the key's secret too (Cloudflare shows it once, when the key's made)") };
      if (secret && !canLock()) return { ok: false, why: T.k("this computer can't lock it away (no keyring), so it isn't kept") };
      const same = !secret && data.cf && data.cf.id === id;
      data.cf = { id, secret: secret ? await lock(secret) : data.cf.secret, tail: secret ? tail(secret) : data.cf.tail };
      if (!same) { pass = null; passUntil = 0; why = ""; failedAt = 0; }   // (a new key: a new pass)
    }
    if (kind === "own" && (o.urls !== undefined || o.user !== undefined || o.password !== undefined)) {
      const u = ownUrls(o.urls ?? (data.own && data.own.urls || []).join(" "));
      if (!u.ok) return u;
      const user = String(o.user ?? (data.own && data.own.user) ?? "").trim(), pw = String(o.password || "");
      if (!user || user.length > 128 || /[\u0000-\u001f]/.test(user)) return { ok: false, why: T.k("put in the relay's user name") };
      if (pw.length > 256) return { ok: false, why: T.k("that password is too long") };
      if (!pw && !(data.own && data.own.secret)) return { ok: false, why: T.k("put in the relay's password") };
      if (pw && !canLock()) return { ok: false, why: T.k("this computer can't lock it away (no keyring), so it isn't kept") };
      data.own = { urls: u.urls, user, secret: pw ? await lock(pw) : data.own.secret, tail: pw ? tail(pw) : data.own.tail };
    }
    if (kind === "cloudflare" && !data.cf) return { ok: false, why: T.k("put in the key's ID and secret first") };
    if (kind === "own" && !data.own) return { ok: false, why: T.k("put in the relay's address, user name and password first") };
    data.kind = kind; save();
    return { ok: true, info: info() };
  }
  // take a relay's details away (the choice goes back to off if it was that one)
  function remove(kind) {
    if (kind === "cloudflare") { delete data.cf; pass = null; passUntil = 0; why = ""; }
    else if (kind === "own") delete data.own;
    else return { ok: false, why: T.k("no such relay") };
    if (data.kind === kind) data.kind = "off";
    save();
    return { ok: true, info: info() };
  }
  // a pass from Cloudflare (one ask at a time; not asked again for a while after one fails)
  async function cfPass(fresh) {
    if (!fresh && pass && passUntil - now() > RENEW_BEFORE) return pass;
    if (!fresh && failedAt && now() - failedAt < RETRY) return pass && passUntil > now() ? pass : null;
    // still good for a while: used now, and a new one's asked for meanwhile (a connection doesn't wait on Cloudflare)
    if (!fresh && pass && passUntil - now() > 10 * 60 * 1000) { if (!asking) cfPass(true).catch(() => {}); return pass; }
    if (asking) return asking;
    asking = (async () => {
      try {
        const cf = data.cf; if (!cf) throw new Error(T.k("no key kept"));
        const secret = await unlock(cf.secret);
        const r = await fetchImpl(CF + encodeURIComponent(cf.id) + "/credentials/generate-ice-servers", {
          method: "POST", headers: { authorization: "Bearer " + secret, "content-type": "application/json", "user-agent": "BC-Client" },
          body: JSON.stringify({ ttl: TTL }), signal: AbortSignal.timeout(10000) });
        if (r.status === 401 || r.status === 403 || r.status === 404) throw new Error(T.k("Cloudflare didn't accept that key (check the key ID and secret)"));
        if (!r.ok) throw new Error("Cloudflare said " + r.status);
        const p = readCf(await r.json());
        if (!p) throw new Error(T.k("Cloudflare's answer had no relay in it"));
        pass = p; passUntil = now() + TTL * 1000; why = ""; failedAt = 0;
        log("servers", "got a relay pass from Cloudflare");
        return pass;
      } catch (e) {
        why = String(e && e.message || e).slice(0, 200); failedAt = now();
        log("servers", "no relay pass: " + why);
        return pass && passUntil > now() ? pass : null;
      } finally { asking = null; }
    })();
    return asking;
  }
  // the servers for new connections
  async function ice(o) {
    const fresh = !!(o && o.fresh);
    if (data.kind === "cloudflare") { const p = await cfPass(fresh); return p ? [...STUN, p] : STUN; }
    if (data.kind === "own" && data.own) {
      let pw = ""; try { pw = await unlock(data.own.secret); } catch (e) { why = T.k("the kept password couldn't be unlocked"); return STUN; }
      return [...STUN, { urls: data.own.urls, username: data.own.user, credential: pw }];
    }
    return STUN;
  }
  return { info, set, remove, ice };
}

module.exports = { createRelay, readCf, ownUrls, STUN };
