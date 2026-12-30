// (v0.14) Asking the home router to open the door's port (UPnP, the way games and call apps do it), and finding out
// this home's internet address (from the router, or from the same "STUN" helper the direct connections already use).
// Nothing here is needed: when the router won't answer, the host's settings say how to open the port by hand.
//
//   find()            the router, if it answers: { ctrl, type, local } or null
//   map(r, port)      ask it to send that port (TCP) to this computer, for an hour (asked again every half hour)
//   unmap(r, port)    and to stop
//   wanIp(r)          the address the router has on the internet
//   stunIp()          the address the internet sees this computer at
//   lanIps()          this computer's addresses at home
//   shared(ip)        an address that isn't a home's own (the provider shares one between many homes: no port can
//                     be opened from inside then)
"use strict";
const dgram = require("node:dgram");
const http = require("node:http");
const os = require("node:os");
const nodeCrypto = require("node:crypto");

const SSDP = { host: "239.255.255.250", port: 1900 };
const WANTS = ["urn:schemas-upnp-org:service:WANIPConnection:2", "urn:schemas-upnp-org:service:WANIPConnection:1", "urn:schemas-upnp-org:service:WANPPPConnection:1"];
const xmlEsc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const tag = (xml, name) => { const m = new RegExp("<(?:[A-Za-z0-9]+:)?" + name + "[^>]*>([\\s\\S]*?)</(?:[A-Za-z0-9]+:)?" + name + ">", "i").exec(xml); return m ? m[1].trim() : ""; };

function shared(ip) {
  const p = String(ip || "").split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !(n >= 0 && n <= 255))) return true;
  return p[0] === 10 || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168) || (p[0] === 100 && p[1] >= 64 && p[1] <= 127) || p[0] === 127 || (p[0] === 169 && p[1] === 254) || p[0] === 0;
}
// this computer's addresses on its home network: the one the router sees first (`prefer`), and never the made-up
// networks of virtual machines and the like (WSL, Hyper-V, VirtualBox, VMware, Docker, VPN meshes), which nobody else
// could reach (a live check, Dec 29: WSL's 172.26… was offered to members)
const VIRTUAL = /vEthernet|WSL|Hyper-V|VirtualBox|VMware|VMnet|docker|Loopback|Tailscale|ZeroTier|Npcap|Bluetooth|vbox|virbr|veth|br-|utun|tun\d|tap\d/i;
function lanIps(prefer, nics = os.networkInterfaces()) {
  const out = [];
  for (const [name, list] of Object.entries(nics || {})) {
    if (VIRTUAL.test(name)) continue;
    for (const a of list || []) if (a && (a.family === "IPv4" || a.family === 4) && !a.internal && shared(a.address) && !/^169\.254\./.test(a.address)) out.push(a.address);
  }
  if (prefer && shared(prefer) && !/^127\./.test(prefer)) out.unshift(prefer);
  return [...new Set(out)];
}

// a little web request, with a time limit and a size limit
function req(url, { method = "GET", headers = {}, body = "", ms = 4000, max = 262144 } = {}) {
  return new Promise((res) => {
    let u; try { u = new URL(url); } catch (e) { return res(null); }
    if (u.protocol !== "http:") return res(null);
    const r = http.request({ host: u.hostname, port: u.port || 80, path: u.pathname + u.search, method, headers: { ...headers, "content-length": Buffer.byteLength(body) }, timeout: ms }, (rsp) => {
      const parts = []; let n = 0;
      rsp.on("data", (d) => { n += d.length; if (n > max) { r.destroy(); return res(null); } parts.push(d); });
      rsp.on("end", () => res({ status: rsp.statusCode, text: Buffer.concat(parts).toString("utf8") }));
      rsp.on("error", () => res(null));
    });
    r.on("timeout", () => { r.destroy(); res(null); });
    r.on("error", () => res(null));
    if (body) r.write(body);
    r.end();
  });
}

// the routers on this network that answer, by where their description is
function search(ms = 2500) {
  return new Promise((res) => {
    const found = new Set();
    let s; try { s = dgram.createSocket({ type: "udp4", reuseAddr: true }); } catch (e) { return res([]); }
    const end = () => { try { s.close(); } catch (e) { /* fine */ } res([...found]); };
    s.on("error", end);
    s.on("message", (b) => { const m = /^location:\s*(\S+)/im.exec(b.toString("utf8")); if (m && /^http:\/\//i.test(m[1]) && found.size < 8) found.add(m[1]); });
    s.bind(0, () => {
      for (const st of ["urn:schemas-upnp-org:device:InternetGatewayDevice:1", "urn:schemas-upnp-org:service:WANIPConnection:1"]) {
        const msg = Buffer.from("M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\nST: " + st + "\r\n\r\n");
        try { s.send(msg, SSDP.port, SSDP.host); } catch (e) { /* fine */ }
      }
    });
    setTimeout(end, ms).unref?.();
  });
}
// from a router's description, where to ask for ports
async function control(location) {
  const r = await req(location);
  if (!r || r.status !== 200) return null;
  const base = tag(r.text, "URLBase") || location;
  const services = r.text.split(/<(?:[A-Za-z0-9]+:)?service>/i).slice(1);
  for (const want of WANTS) {
    for (const sv of services) {
      if (tag(sv, "serviceType") !== want) continue;
      const c = tag(sv, "controlURL"); if (!c) continue;
      let ctrl; try { ctrl = new URL(c, base).href; } catch (e) { continue; }
      const u = new URL(location);
      return { ctrl, type: want, host: u.hostname };
    }
  }
  return null;
}
async function soap(r, action, args) {
  const body = '<?xml version="1.0"?>\r\n<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body>' +
    "<u:" + action + ' xmlns:u="' + r.type + '">' + Object.entries(args || {}).map(([k, v]) => "<" + k + ">" + xmlEsc(v) + "</" + k + ">").join("") + "</u:" + action + "></s:Body></s:Envelope>";
  const x = await req(r.ctrl, { method: "POST", body, headers: { "content-type": 'text/xml; charset="utf-8"', soapaction: '"' + r.type + "#" + action + '"' } });
  if (!x) return { ok: false, why: "the router didn't answer" };
  if (x.status !== 200) return { ok: false, why: tag(x.text, "errorDescription") || "the router said no (" + (tag(x.text, "errorCode") || x.status) + ")", code: Number(tag(x.text, "errorCode")) || 0 };
  return { ok: true, text: x.text };
}
// which of this computer's addresses the router sees (the one on the router's own network)
function localFor(host) {
  return new Promise((res) => {
    let s; try { s = dgram.createSocket("udp4"); } catch (e) { return res(""); }
    s.on("error", () => { try { s.close(); } catch (e) { /* fine */ } res(""); });
    s.connect(1900, host, () => { let a = ""; try { a = s.address().address; } catch (e) { a = ""; } try { s.close(); } catch (e) { /* fine */ } res(a); });
  });
}

async function find({ locations } = {}) {
  for (const loc of locations || await search()) {
    const r = await control(loc);
    if (!r) continue;
    r.local = await localFor(r.host);
    if (r.local) return r;
  }
  return null;
}
async function map(r, port, lease = 3600) {
  const args = { NewRemoteHost: "", NewExternalPort: port, NewProtocol: "TCP", NewInternalPort: port, NewInternalClient: r.local, NewEnabled: 1, NewPortMappingDescription: "BC Client chat server", NewLeaseDuration: lease };
  let x = await soap(r, "AddPortMapping", args);
  // (some routers only take mappings that never end)
  if (!x.ok && x.code === 725) x = await soap(r, "AddPortMapping", { ...args, NewLeaseDuration: 0 });
  return x.ok ? { ok: true } : { ok: false, why: x.code === 718 ? "the router already sends that port to another computer" : x.why };
}
const unmap = (r, port) => soap(r, "DeletePortMapping", { NewRemoteHost: "", NewExternalPort: port, NewProtocol: "TCP" });
async function wanIp(r) { const x = await soap(r, "GetExternalIPAddress", {}); return x.ok ? tag(x.text, "NewExternalIPAddress") : ""; }

// the internet's view of this computer, from a STUN helper (the same one the direct connections use)
function stunIp({ host = "stun.cloudflare.com", port = 3478, ms = 3000 } = {}) {
  return new Promise((res) => {
    let s; try { s = dgram.createSocket("udp4"); } catch (e) { return res(""); }
    const id = nodeCrypto.randomBytes(12);
    const done = (ip) => { clearTimeout(t); try { s.close(); } catch (e) { /* fine */ } res(ip || ""); };
    const t = setTimeout(() => done(""), ms); t.unref?.();
    s.on("error", () => done(""));
    s.on("message", (b) => done(stunRead(b, id)));
    const msg = Buffer.alloc(20); msg.writeUInt16BE(0x0001, 0); msg.writeUInt16BE(0, 2); msg.writeUInt32BE(0x2112a442, 4); id.copy(msg, 8);
    s.send(msg, port, host, (e) => { if (e) done(""); });
  });
}
// the address in a STUN answer (XOR-MAPPED-ADDRESS, or the old MAPPED-ADDRESS), for the question we asked
function stunRead(b, id) {
  if (!b || b.length < 20 || b.readUInt16BE(0) !== 0x0101 || b.readUInt32BE(4) !== 0x2112a442 || (id && !b.subarray(8, 20).equals(id))) return "";
  const end = Math.min(b.length, 20 + b.readUInt16BE(2));
  let at = 20, plain = "";
  while (at + 4 <= end) {
    const type = b.readUInt16BE(at), len = b.readUInt16BE(at + 2), v = at + 4;
    if (v + len > end) break;
    if ((type === 0x0020 || type === 0x8020) && len >= 8 && b[v + 1] === 1) {
      const x = b.readUInt32BE(v + 4) ^ 0x2112a442;
      return [x >>> 24, (x >>> 16) & 255, (x >>> 8) & 255, x & 255].join(".");
    }
    if (type === 0x0001 && len >= 8 && b[v + 1] === 1) plain = [b[v + 4], b[v + 5], b[v + 6], b[v + 7]].join(".");
    at = v + len + ((4 - (len % 4)) % 4);
  }
  return plain;
}

module.exports = { find, map, unmap, wanIp, stunIp, stunRead, lanIps, shared, control, search };
