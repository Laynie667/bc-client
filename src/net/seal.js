// (v0.14) Sealed messages for the second way in (src/main/door.js, and the phone's chat): what goes through a
// host's door is locked so nobody between the two can read it, change it, play it again or put it out of order.
//
// HOW. Each knock makes a new pair of keys on both sides (ECDH P-256). The member's half goes to the host in the
// handshake the game delivered, the host's half comes back the same way, so the two keys that meet are the ones the
// game introduced. From the two halves each side works out the same secret (HKDF over the handshake's own id) and
// seals every message with it (AES-GCM). Messages are numbered by both sides, never sent: the number is the seal's
// nonce, so a message that's missing, repeated or out of order won't open, and the connection ends.
//
// Inside a sealed message, its first byte says what it is: 0 a line of text (JSON), 1 a piece of a file (a header
// and the bytes, as on the direct connection's files channel), 2 a "still here" (nothing else).
//
// Plain WebCrypto, so the same file runs in the client (Node) and in a phone's chat page.
"use strict";
(function (root, make) {
  if (typeof module === "object" && module.exports) module.exports = make();
  else root.BCCSeal = make();
})(typeof self !== "undefined" ? self : this, function () {
  const S = globalThis.crypto.subtle;
  const TEXT = 0, FILE = 1, PING = 2, HEAD_MAX = 2048;
  const TO_MEMBER = 1, TO_HOST = 2;

  function b64(u8) {
    let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function unb64(s) {
    const bin = atob(String(s || "")), u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }
  const u8of = (x) => (x instanceof Uint8Array ? x : x instanceof ArrayBuffer ? new Uint8Array(x) : ArrayBuffer.isView(x) ? new Uint8Array(x.buffer, x.byteOffset, x.byteLength) : new Uint8Array(0));

  // a new pair of keys for one knock: the public half as text (the 65 bytes of the point, base64), the private one kept
  async function pair() {
    const k = await S.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
    return { pub: b64(new Uint8Array(await S.exportKey("raw", k.publicKey))), priv: k.privateKey };
  }
  // the secret both sides work out: from my private half, their public half, and the handshake's id
  async function secret(priv, theirPub, cid) {
    const raw = unb64(theirPub);
    if (raw.length !== 65 || raw[0] !== 4) throw new Error("that isn't a key");
    const pub = await S.importKey("raw", raw, { name: "ECDH", namedCurve: "P-256" }, false, []);
    const bits = await S.deriveBits({ name: "ECDH", public: pub }, priv, 256);
    const base = await S.importKey("raw", bits, "HKDF", false, ["deriveKey"]);
    const enc = new TextEncoder();
    return S.deriveKey({ name: "HKDF", hash: "SHA-256", salt: enc.encode("bcc-door:" + String(cid || "")), info: enc.encode("BC Client second way in, v1") },
      base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }
  // the nonce for message n going one way: [way, 0, 0, 0, n as 8 bytes]
  function nonce(way, n) {
    const iv = new Uint8Array(12); iv[0] = way;
    const v = new DataView(iv.buffer); v.setUint32(4, Math.floor(n / 4294967296)); v.setUint32(8, n >>> 0);
    return iv;
  }
  // one way of a connection: seal() and open() each keep their own count, and do their work strictly in turn
  function way(key, out, inn) {
    let nOut = 0, nIn = 0, qOut = Promise.resolve(), qIn = Promise.resolve();
    return {
      seal(u8) { const n = nOut++; return (qOut = qOut.then(async () => new Uint8Array(await S.encrypt({ name: "AES-GCM", iv: nonce(out, n) }, key, u8)))); },
      open(u8) { const n = nIn++; return (qIn = qIn.catch(() => {}).then(async () => new Uint8Array(await S.decrypt({ name: "AES-GCM", iv: nonce(inn, n) }, key, u8of(u8))))); },
    };
  }
  const forHost = (key) => way(key, TO_MEMBER, TO_HOST);
  const forMember = (key) => way(key, TO_HOST, TO_MEMBER);

  // what goes inside
  function packText(text) { const b = new TextEncoder().encode(String(text)); const o = new Uint8Array(1 + b.length); o[0] = TEXT; o.set(b, 1); return o; }
  function packFile(head, bin) {
    const h = new TextEncoder().encode(JSON.stringify(head || {})), b = u8of(bin);
    const o = new Uint8Array(5 + h.length + b.length);
    o[0] = FILE; new DataView(o.buffer).setUint32(1, h.length); o.set(h, 5); o.set(b, 5 + h.length);
    return o;
  }
  const packPing = () => new Uint8Array([PING]);
  // → { text } · { head, bin } · { ping: true } · null (not one of ours)
  function unpack(u8) {
    u8 = u8of(u8);
    if (!u8.length) return null;
    if (u8[0] === TEXT) return { text: new TextDecoder().decode(u8.subarray(1)) };
    if (u8[0] === PING) return { ping: true };
    if (u8[0] === FILE && u8.length >= 5) {
      const hl = new DataView(u8.buffer, u8.byteOffset + 1, 4).getUint32(0);
      if (hl > HEAD_MAX || 5 + hl > u8.length) return null;
      let head; try { head = JSON.parse(new TextDecoder().decode(u8.subarray(5, 5 + hl))); } catch (e) { return null; }
      if (!head || typeof head !== "object") return null;
      return { head, bin: u8.slice(5 + hl) };
    }
    return null;
  }
  return { pair, secret, forHost, forMember, packText, packFile, packPing, unpack, b64, unb64 };
});
