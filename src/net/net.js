// (v0.10) The client's hidden connections window: direct connections (WebRTC data channels) between clients, for
// player-hosted chat servers. It holds no rules and keeps nothing: the client (servers.js) says whom to dial or answer
// and what to send, and hears back what arrives. Each connection has a key the client picks.
//
//   client → here:  ice {servers} · dial {key} · offer {key, sdp} · answer {key, sdp} · send {key, text} · close {key}
//   here → client:  ready · signal {key, kind, sdp} · open {key} · data {key, text} · closed {key, why} · error {key, why}
//
// A handshake (offer, answer) goes squeezed (deflate, base64) so it fits a beep. A message over 60,000 characters goes
// in pieces and is put back together on the other side; anything over 4 MB put together is dropped.
"use strict";
const N = window.bccNet;
const pcs = new Map();   // key -> { pc, dc, parts }
let ICE = [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] }];
const PIECE = 60000, MAX_WHOLE = 4 * 1048576, MARK = "\u0001";

async function squeeze(text) {
  const s = new Blob([text]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  const b = new Uint8Array(await new Response(s).arrayBuffer());
  let bin = ""; for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return btoa(bin);
}
async function unsqueeze(b64) {
  const bin = atob(String(b64 || "")), b = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
  const s = new Blob([b]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const out = await new Response(s).text();
  if (out.length > 20000) throw new Error("that handshake is too long");
  return out;
}
// the offer or answer, once every way to reach this computer is in it (or after a few seconds, with what there is)
function gathered(pc, ms) {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((res) => {
    const t = setTimeout(res, ms || 4000);
    pc.addEventListener("icegatheringstatechange", () => { if (pc.iceGatheringState === "complete") { clearTimeout(t); res(); } });
  });
}
function close(key, why) {
  const o = pcs.get(key); if (!o) return;
  pcs.delete(key);
  try { if (o.dc) o.dc.close(); } catch (e) { /* gone */ }
  try { o.pc.close(); } catch (e) { /* gone */ }
  N.tell("closed", { key, why: String(why || "") });
}
function wire(key, o, dc) {
  o.dc = dc;
  dc.onopen = () => N.tell("open", { key });
  dc.onclose = () => close(key, "closed");
  dc.onmessage = (e) => {
    if (typeof e.data !== "string") return;
    let text = e.data;
    if (text.charCodeAt(0) === 1) {
      // a piece: MARK id MARK i MARK n MARK body
      const [, id, i, n, body] = text.split(MARK);
      const p = o.parts.get(id) || { got: [], len: 0 };
      p.got[Number(i)] = body; p.len += body.length; o.parts.set(id, p);
      if (p.len > MAX_WHOLE) { o.parts.delete(id); return; }
      if (p.got.filter((x) => x !== undefined).length < Number(n)) return;
      o.parts.delete(id); text = p.got.join("");
    }
    N.tell("data", { key, text });
  };
}
function make(key) {
  close(key, "replaced");
  const pc = new RTCPeerConnection({ iceServers: ICE });
  const o = { pc, dc: null, parts: new Map() };
  pcs.set(key, o);
  pc.addEventListener("connectionstatechange", () => { if (pc.connectionState === "failed" || pc.connectionState === "closed") close(key, pc.connectionState); });
  return o;
}
let pieceN = 0;
function send(key, text) {
  const o = pcs.get(key);
  if (!o || !o.dc || o.dc.readyState !== "open") { N.tell("error", { key, why: "not connected" }); return; }
  text = String(text);
  if (text.length <= PIECE) { o.dc.send(text); return; }
  const id = (++pieceN).toString(36), n = Math.ceil(text.length / PIECE);
  for (let i = 0; i < n; i++) o.dc.send(MARK + id + MARK + i + MARK + n + MARK + text.slice(i * PIECE, (i + 1) * PIECE));
}

const DO = {
  ice(d) { if (Array.isArray(d.servers) && d.servers.length) ICE = d.servers; },
  async dial(d) {
    const o = make(d.key);
    wire(d.key, o, o.pc.createDataChannel("bcc", { ordered: true }));
    await o.pc.setLocalDescription(await o.pc.createOffer());
    await gathered(o.pc);
    if (pcs.get(d.key) !== o) return;
    N.tell("signal", { key: d.key, kind: "offer", sdp: await squeeze(o.pc.localDescription.sdp) });
  },
  async offer(d) {
    const o = make(d.key);
    o.pc.ondatachannel = (e) => wire(d.key, o, e.channel);
    await o.pc.setRemoteDescription({ type: "offer", sdp: await unsqueeze(d.sdp) });
    await o.pc.setLocalDescription(await o.pc.createAnswer());
    await gathered(o.pc);
    if (pcs.get(d.key) !== o) return;
    N.tell("signal", { key: d.key, kind: "answer", sdp: await squeeze(o.pc.localDescription.sdp) });
  },
  async answer(d) {
    const o = pcs.get(d.key);
    if (!o || o.pc.signalingState !== "have-local-offer") return;
    await o.pc.setRemoteDescription({ type: "answer", sdp: await unsqueeze(d.sdp) });
  },
  send(d) { send(d.key, d.text); },
  close(d) { close(d.key, "closed here"); },
};
N.on((type, d) => {
  const f = DO[type]; if (!f || !d || typeof d !== "object") return;
  Promise.resolve().then(() => f(d)).catch((e) => { N.tell("error", { key: d.key, why: String(e && e.message || e).slice(0, 200) }); if (d.key && type !== "send") close(d.key, "error"); });
});
N.tell("ready", {});
