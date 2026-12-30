// (v0.10) The client's hidden connections window: direct connections (WebRTC data channels) between clients, for
// player-hosted chat servers. It holds no rules and keeps nothing: the client (servers.js) says whom to dial or answer
// and what to send, and hears back what arrives. Each connection has a key the client picks.
//
//   client → here:  ice {servers} · dial {key} · offer {key, sdp} · answer {key, sdp} · send {key, text} · close {key}
//   here → client:  ready · signal {key, kind, sdp} · open {key, path} · data {key, text} · closed {key, why} · error {key, why}
// (v0.21) open says which way it went: path "relay" when either end's relay carries it, "direct" otherwise. And
//   client → here:  probe {id, servers}          here → client:  probe {id, ok, via, why}
// asks the relay in servers for an address of its own (nothing else is sent), to tell whether the relay answers.
//
// A handshake (offer, answer) goes squeezed (deflate, base64) so it fits a beep. A message over 60,000 characters goes
// in pieces and is put back together on the other side; anything over 4 MB put together is dropped.
//
// (v0.13) FILES go on a second channel of their own ("bccf"), so a film on its way never holds up a line of chat. Each
// message there is one piece of a file: a little header (what it is, as JSON) and the bytes, as they are.
//   client → here:  fsend {key, head, bin}          here → client:  fdata {key, head, bin} · fno {key, head, why}
// A piece waits here while the channel's own queue is full, so the client can send as fast as members ask.
"use strict";
const N = window.bccNet;
const pcs = new Map();   // key -> { pc, dc, parts }
let ICE = [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] }];
const PIECE = 60000, MAX_WHOLE = 4 * 1048576, MARK = "\u0001";
const F_HIGH = 8 * 1048576, F_LOW = 1048576, F_HEAD = 2048, F_QUEUE = 64;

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
  try { if (o.fdc) o.fdc.close(); } catch (e) { /* gone */ }
  try { o.pc.close(); } catch (e) { /* gone */ }
  N.tell("closed", { key, why: String(why || "") });
}
// (v0.21) the way the connection went: through a relay (this end's or the other's), or straight
async function pathOf(pc) {
  try {
    const st = await pc.getStats(); let pair = null;
    st.forEach((r) => { if (r.type === "transport" && r.selectedCandidatePairId && !pair) pair = st.get(r.selectedCandidatePairId); });
    if (!pair) st.forEach((r) => { if (r.type === "candidate-pair" && r.nominated && r.state === "succeeded" && !pair) pair = r; });
    if (!pair) return "";
    const a = st.get(pair.localCandidateId), b = st.get(pair.remoteCandidateId);
    return (a && a.candidateType === "relay") || (b && b.candidateType === "relay") ? "relay" : "direct";
  } catch (e) { return ""; }
}
function wire(key, o, dc) {
  o.dc = dc;
  dc.onopen = async () => { const path = await pathOf(o.pc); if (pcs.get(key) === o) N.tell("open", { key, path }); };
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
// (v0.13) the files channel: one piece a message, [header length (4 bytes)][header JSON][the bytes]
function wireF(key, o, dc) {
  o.fdc = dc; o.fq = [];
  dc.binaryType = "arraybuffer";
  dc.bufferedAmountLowThreshold = F_LOW;
  dc.onbufferedamountlow = () => flushF(key, o);
  dc.onmessage = (e) => {
    if (!(e.data instanceof ArrayBuffer) || e.data.byteLength < 4) return;
    const v = new DataView(e.data), hl = v.getUint32(0);
    if (hl > F_HEAD || 4 + hl > e.data.byteLength) return;
    let head; try { head = JSON.parse(new TextDecoder().decode(new Uint8Array(e.data, 4, hl))); } catch (err) { return; }
    if (!head || typeof head !== "object") return;
    N.tell("fdata", { key, head, bin: new Uint8Array(e.data, 4 + hl) });
  };
}
function frame(head, bin) {
  const h = new TextEncoder().encode(JSON.stringify(head));
  const b = bin instanceof Uint8Array ? bin : new Uint8Array(0);
  const out = new Uint8Array(4 + h.length + b.length);
  new DataView(out.buffer).setUint32(0, h.length);
  out.set(h, 4); out.set(b, 4 + h.length);
  return out.buffer;
}
function flushF(key, o) {
  while (o.fq.length && o.fdc && o.fdc.readyState === "open" && o.fdc.bufferedAmount < F_HIGH) o.fdc.send(o.fq.shift());
}
function fsend(key, head, bin) {
  const o = pcs.get(key);
  if (!head || typeof head !== "object") return;
  // (a client from before 0.13 has no files channel)
  if (!o || !o.fdc || o.fdc.readyState !== "open") { N.tell("fno", { key, head, why: o && o.dc && o.dc.readyState === "open" ? "old" : "not connected" }); return; }
  if (o.fq.length >= F_QUEUE) { N.tell("fno", { key, head, why: "busy" }); return; }
  o.fq.push(frame(head, bin));
  flushF(key, o);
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
  // (v0.21) does the relay answer? It's asked for an address of its own; nothing else is sent
  async probe(d) {
    let pc = null; const errs = [];
    try {
      pc = new RTCPeerConnection({ iceServers: Array.isArray(d.servers) ? d.servers : [], iceTransportPolicy: "relay" });
      pc.createDataChannel("probe");
      const got = new Promise((res) => {
        const t = setTimeout(() => res(""), 12000);
        pc.onicecandidate = (e) => {
          const c = e.candidate && e.candidate.candidate;
          // (relayProtocol: how this computer reached the relay: udp, tcp, or tls)
          if (c && / typ relay /.test(c + " ")) { clearTimeout(t); res(String(e.candidate.relayProtocol || "udp")); }
          if (!e.candidate) { clearTimeout(t); res(""); }
        };
        pc.onicecandidateerror = (e) => { errs.push((e.errorCode || "") + " " + String(e.errorText || "").slice(0, 80)); };
      });
      await pc.setLocalDescription(await pc.createOffer());
      const via = await got;
      N.tell("probe", { id: d.id, ok: !!via, via, why: via ? "" : errs.find((x) => /^(401|403)/.test(x)) ? "the relay didn't accept the user name or password" : errs[0] ? "the relay said " + errs[0].trim() : "no answer from the relay" });
    } catch (e) { N.tell("probe", { id: d.id, ok: false, via: "", why: String(e && e.message || e).slice(0, 200) }); }
    finally { try { if (pc) pc.close(); } catch (e) { /* gone */ } }
  },
  async dial(d) {
    const o = make(d.key);
    wire(d.key, o, o.pc.createDataChannel("bcc", { ordered: true }));
    wireF(d.key, o, o.pc.createDataChannel("bccf", { ordered: true }));
    await o.pc.setLocalDescription(await o.pc.createOffer());
    await gathered(o.pc);
    if (pcs.get(d.key) !== o) return;
    N.tell("signal", { key: d.key, kind: "offer", sdp: await squeeze(o.pc.localDescription.sdp) });
  },
  async offer(d) {
    const o = make(d.key);
    o.pc.ondatachannel = (e) => (e.channel.label === "bccf" ? wireF(d.key, o, e.channel) : wire(d.key, o, e.channel));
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
  fsend(d) { fsend(d.key, d.head, d.bin); },
  close(d) { close(d.key, "closed here"); },
};
N.on((type, d) => {
  const f = DO[type]; if (!f || !d || typeof d !== "object") return;
  Promise.resolve().then(() => f(d)).catch((e) => { N.tell("error", { key: d.key, why: String(e && e.message || e).slice(0, 200) }); if (d.key && type !== "send" && type !== "fsend") close(d.key, "error"); });
});
N.tell("ready", {});
