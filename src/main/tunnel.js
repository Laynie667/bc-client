// The tunnel (v0.20), for a host whose internet provider shares one address between many homes (from a live test: a
// member far off couldn't get in, directly or by the door). With a shared address nothing outside can
// reach a port at home, so the second way in (door.js) can't be reached either. Cloudflare's own program, cloudflared,
// run as a "quick tunnel", calls out to Cloudflare (which a shared address allows) and gets back a public address,
// https://<words>.trycloudflare.com, that leads to the door on this computer. Members are given that address instead
// of the home's: so it also keeps the home's internet address to itself. What goes through stays locked so only the
// host and the member can read it (door.js seals it), so Cloudflare carries it without being able to read it.
//   check()   what's Cloudflare's newest cloudflared, for this computer (name, size, checksum)
//   get()     download it from Cloudflare's GitHub (only when the player says so: the panel asks first), check its
//             size and sha256 against GitHub's own record of the file, and keep it in <data>/tunnel/
//   start(p)  run it to the door on port p; its address comes back by watch(); it's started again if it stops
//   stop()    end it (the door stays as it was)
//   remove()  stop it and delete the program
// No account, no keys. Cloudflare's quick tunnels are best-effort (no uptime promise) and computers only.
"use strict";
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn, execFile } = require("node:child_process");
const { T } = require("../launcher/i18n.js");

const REPO = "cloudflare/cloudflared";
const API = "https://api.github.com/repos/" + REPO + "/releases/latest";
const FROM = "https://github.com/" + REPO + "/releases/download/";
const URL_RE = /https:\/\/[a-z0-9]+(?:-[a-z0-9]+)*\.trycloudflare\.com\b/;
const MAX_SIZE = 150 * 1048576;
const BACKOFF = [5000, 15000, 60000, 300000];
// (a new quick tunnel's name isn't in the internet's address book straight away: a minute or two, sometimes longer. A
// member who looks it up too early is told it doesn't exist, and their computer believes that for a while. So the
// address is only given out once Cloudflare routes it, asked of Cloudflare's own front door, by its numbers, so nothing
// on this computer remembers a "not yet" either. If it isn't routed after this long, a new tunnel is asked for.)
const PUBLISH_EVERY = [3000, 5000, 10000, 15000], PUBLISH_GIVE_UP = 8 * 60000;
// is the door answering through Cloudflare yet? (the door answers plain web asks with 404 "BC Client")
function probeDefault(host) {
  return require("node:dns").promises.resolve4("trycloudflare.com").catch(() => require("node:dns").promises.lookup("trycloudflare.com", { all: true }).then((a) => a.filter((x) => x.family === 4).map((x) => x.address)))
    .then((ips) => new Promise((res) => {
      if (!ips || !ips.length) return res("no Cloudflare address");
      const q = require("node:https").request({ host: ips[0], servername: host, path: "/", headers: { host, "user-agent": "BC-Client" }, timeout: 8000 }, (r) => {
        let b = ""; r.setEncoding("utf8"); r.on("data", (d) => { if (b.length < 200) b += d; }); r.on("end", () => res(r.statusCode === 404 && /BC Client/.test(b) ? "up" : String(r.statusCode)));
      });
      q.on("timeout", () => q.destroy(new Error("timed out"))); q.on("error", (e) => res(e.code || e.message)); q.end();
    }));
}

// Cloudflare's file for this computer ("" where it makes none: phones)
function assetFor(platform, arch) {
  if (platform === "win32") return arch === "ia32" ? "cloudflared-windows-386.exe" : "cloudflared-windows-amd64.exe";   // (Windows on ARM runs the amd64 one)
  if (platform === "darwin") return arch === "arm64" ? "cloudflared-darwin-arm64.tgz" : "cloudflared-darwin-amd64.tgz";
  if (platform === "linux") return ({ x64: "cloudflared-linux-amd64", arm64: "cloudflared-linux-arm64", arm: "cloudflared-linux-arm", ia32: "cloudflared-linux-386" })[arch] || "";
  return "";
}
// what GitHub says about the newest release, for one file: checked hard, since it decides what's downloaded and run
function readRelease(j, name) {
  if (!j || typeof j !== "object" || !Array.isArray(j.assets)) throw new Error("GitHub's answer about cloudflared wasn't readable");
  const version = String(j.tag_name || "");
  if (!/^[0-9][0-9A-Za-z.+-]{0,30}$/.test(version)) throw new Error("GitHub didn't say which cloudflared is newest");
  const a = j.assets.find((x) => x && x.name === name);
  if (!a) throw new Error("Cloudflare's newest cloudflared (" + version + ") has no " + name);
  const sha = /^sha256:([0-9a-f]{64})$/.exec(String(a.digest || ""));
  if (!sha) throw new Error("GitHub gave no checksum for " + name + ", so it can't be checked");
  const size = Number(a.size);
  if (!(Number.isInteger(size) && size > 1048576 && size <= MAX_SIZE)) throw new Error(name + " is an odd size (" + a.size + ")");
  const url = String(a.browser_download_url || "");
  if (url !== FROM + encodeURIComponent(version) + "/" + name) throw new Error(name + " isn't where Cloudflare keeps its files");
  return { version, name, size, sha256: sha[1], url };
}
// (a Mac's comes as a .tgz with the program inside) unpack with the computer's own tar
function untarDefault(file, into) {
  return new Promise((res, rej) => execFile("tar", ["-xzf", file, "-C", into], { timeout: 60000 }, (e) => (e ? rej(new Error("couldn't unpack it: " + e.message)) : res())));
}
// the surroundings cloudflared runs in: the bare minimum, with a home of its own (so a config file the player keeps for
// their own tunnels, ~/.cloudflared, can't change what this one does)
function tunnelEnv(home) {
  const env = {};
  for (const k of ["SystemRoot", "SYSTEMROOT", "windir", "TEMP", "TMP", "TMPDIR", "PATH", "Path", "LANG", "LC_ALL", "SSL_CERT_FILE", "SSL_CERT_DIR", "HTTPS_PROXY", "https_proxy", "NO_PROXY", "no_proxy"])
    if (process.env[k] !== undefined) env[k] = process.env[k];
  env.HOME = home; env.USERPROFILE = home; env.XDG_CONFIG_HOME = home;
  return env;
}

// (what a running program is called, by its process number: "" when there's none)
function procNameDefault(pid, platform = process.platform) {
  return new Promise((res) => {
    const done = (e, out) => res(e ? "" : String(out || ""));
    if (platform === "win32") execFile("tasklist", ["/FI", "PID eq " + pid, "/FO", "CSV", "/NH"], { windowsHide: true, timeout: 10000 }, (e, out) => done(e, (/^"([^"]+)"/m.exec(String(out || "")) || [])[1]));
    else execFile("ps", ["-p", String(pid), "-o", "comm="], { timeout: 10000 }, (e, out) => done(e, path.basename(String(out || "").trim())));
  });
}

function createTunnel({ dir, fetchImpl = (...a) => globalThis.fetch(...a), spawnImpl = spawn, untar = untarDefault, platform = process.platform, arch = process.arch, log = () => {}, now = () => Date.now(), backoff = BACKOFF,
  procName = (pid) => procNameDefault(pid, platform), killImpl = (pid) => process.kill(pid), probe = probeDefault, publishEvery = PUBLISH_EVERY, publishGiveUp = PUBLISH_GIVE_UP } = {}) {
  const root = path.join(dir, "tunnel");
  const exe = path.join(root, platform === "win32" ? "cloudflared.exe" : "cloudflared");
  const metaFile = path.join(root, "current.json");
  // (the one this client is running, by its process number: if the client was ended without stopping it (a crash, Task
  // Manager), it'd run on by itself, so the next start ends it, once it's sure that number is still cloudflared)
  const pidFile = path.join(root, "running.json");
  const left = (() => { try { const p = JSON.parse(fs.readFileSync(pidFile, "utf8")).pid; return Number.isInteger(p) && p > 0 && p !== process.pid ? p : 0; } catch (e) { return 0; } })();
  const leftover = !left ? Promise.resolve(false) : Promise.resolve().then(() => procName(left)).then((n) => {
    if (!/^cloudflared(\.exe)?$/i.test(String(n || ""))) return false;
    try { killImpl(left); log("servers", "ended a tunnel left running from before"); return true; } catch (e) { return false; }
  }).catch(() => false);
  const home = path.join(root, "home");
  const name = assetFor(platform, arch);
  const S = { busy: false, got: 0, total: 0, error: "", latest: null, checkedAt: 0, state: "off", url: "", why: "", child: null, port: 0, tries: 0, timer: null, pending: "", pubAt: 0, pubT: null, gaveUp: false };
  const watchers = new Set();
  const told = () => { for (const fn of watchers) { try { fn(info()); } catch (e) { /* fine */ } } };
  const readMeta = () => { try { const m = JSON.parse(fs.readFileSync(metaFile, "utf8")); return m && typeof m === "object" ? m : null; } catch (e) { return null; } };
  const have = () => { const m = readMeta(); return !!(m && fs.existsSync(exe)) ? m : null; };

  function info() {
    const m = have(), L = S.latest;
    return { can: !!name, name, have: !!m, version: m ? m.version : "", size: m ? m.size : 0, latest: L ? { version: L.version, size: L.size } : null,
      newer: !!(m && L && L.version !== m.version), busy: S.busy, progress: S.total ? Math.min(1, S.got / S.total) : 0, error: S.error,
      state: S.state, url: S.url, why: S.why, waiting: S.state === "publishing" ? Math.max(0, now() - S.pubAt) : 0 };
  }
  async function check() {
    if (!name) throw new Error("Cloudflare makes no cloudflared for this computer");
    const r = await fetchImpl(API, { headers: { accept: "application/vnd.github+json", "user-agent": "BC-Client" }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error("GitHub said " + r.status + " when asked about cloudflared");
    S.latest = readRelease(await r.json(), name); S.checkedAt = now();
    return S.latest;
  }
  // download it, check it, keep it: one at a time, and nothing changes unless all of it is right
  async function get() {
    if (S.busy) return { ok: false, why: "it's downloading already" };
    S.busy = true; S.error = ""; S.got = 0; S.total = 0; told();
    const part = exe + ".part", tmp = path.join(root, "unpack");
    try {
      const L = await check();
      await fsp.mkdir(root, { recursive: true });
      const r = await fetchImpl(L.url, { headers: { "user-agent": "BC-Client" }, redirect: "follow", signal: AbortSignal.timeout(15 * 60000) });
      if (!r.ok || !r.body) throw new Error("GitHub said " + r.status + " for " + L.name);
      S.total = L.size;
      const hash = crypto.createHash("sha256"), out = fs.createWriteStream(part);
      let last = 0;
      try {
        for await (const chunk of r.body) {
          const b = Buffer.from(chunk);
          S.got += b.length;
          if (S.got > L.size) throw new Error(L.name + " came bigger than GitHub said");
          hash.update(b);
          if (!out.write(b)) await new Promise((res) => out.once("drain", res));
          if (now() - last > 400) { last = now(); told(); }
        }
      } finally { await new Promise((res) => out.end(res)); }
      if (S.got !== L.size) throw new Error(L.name + " came short (" + S.got + " of " + L.size + " bytes)");
      if (hash.digest("hex") !== L.sha256) throw new Error(L.name + " didn't match its checksum, so it wasn't kept");
      stop();
      if (/\.tgz$/.test(L.name)) {
        await fsp.rm(tmp, { recursive: true, force: true }); await fsp.mkdir(tmp, { recursive: true });
        await untar(part, tmp);
        const inside = path.join(tmp, "cloudflared");
        if (!fs.existsSync(inside)) throw new Error("there was no cloudflared inside " + L.name);
        await fsp.rm(exe, { force: true }); await fsp.rename(inside, exe);
        await fsp.rm(part, { force: true });
      } else { await fsp.rm(exe, { force: true }); await fsp.rename(part, exe); }
      if (platform !== "win32") await fsp.chmod(exe, 0o755);
      const meta = { version: L.version, name: L.name, size: L.size, sha256: L.sha256, at: now() };
      await fsp.writeFile(metaFile + ".tmp", JSON.stringify(meta)); await fsp.rename(metaFile + ".tmp", metaFile);
      log("servers", "got Cloudflare's cloudflared " + L.version);
      return { ok: true, version: L.version };
    } catch (e) {
      S.error = String(e && e.message || e).slice(0, 300);
      await fsp.rm(part, { force: true }).catch(() => {});
      return { ok: false, why: S.error };
    } finally {
      await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
      S.busy = false; told();
    }
  }

  // run it to the door on this port; it's started again (a little later each time) if it stops while wanted
  function start(port) {
    port = Number(port);
    if (!(Number.isInteger(port) && port > 0 && port < 65536)) return { ok: false, why: "no door to lead to" };
    if (S.port === port && (S.child || S.timer)) return { ok: true };
    stop();
    if (!have()) { S.state = "need"; S.why = ""; told(); return { ok: false, why: "cloudflared isn't on this computer yet" }; }
    S.port = port; S.tries = 0;
    run();
    return { ok: true };
  }
  function run() {
    clearTimeout(S.timer); S.timer = null;
    if (!S.port) return;
    try { fs.mkdirSync(home, { recursive: true }); } catch (e) { /* run anyway */ }
    S.state = "starting"; S.url = ""; S.why = ""; told();
    let child;
    try {
      child = spawnImpl(exe, ["tunnel", "--no-autoupdate", "--url", "http://127.0.0.1:" + S.port], { cwd: root, env: tunnelEnv(home), windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    } catch (e) { return ended(null, "couldn't start cloudflared: " + (e && e.message || e)); }
    S.child = child;
    if (child.pid) { try { fs.writeFileSync(pidFile, JSON.stringify({ pid: child.pid, at: now() })); } catch (e) { /* fine */ } }
    let lastErr = "", buf = "";
    const read = (d) => {
      buf = (buf + String(d)).slice(-8000);
      const lines = buf.split(/\r?\n/); buf = lines.pop();
      for (const line of lines) {
        const m = URL_RE.exec(line);
        if (m && S.child === child && S.pending !== m[0] && S.url !== m[0]) { S.pending = m[0]; S.url = ""; S.state = "publishing"; S.pubAt = now(); S.why = ""; log("servers", "the tunnel is connected; waiting for Cloudflare to put its address up"); told(); published(child, m[0], 0); }
        if (/\b(ERR|error|failed)\b/i.test(line)) lastErr = line.replace(/^\S+\s+(ERR|INF|WRN)\s+/, "").trim().slice(0, 200);
      }
    };
    child.stdout && child.stdout.on("data", read);
    child.stderr && child.stderr.on("data", read);
    child.on("error", (e) => ended(child, "cloudflared: " + (e && e.message || e)));
    child.on("exit", (code) => ended(child, lastErr || "cloudflared stopped (" + code + ")"));
  }
  const forget = () => { try { fs.rmSync(pidFile, { force: true }); } catch (e) { /* fine */ } };
  // ask Cloudflare's front door till the door answers through it; then the address is given out
  function published(child, url, n) {
    clearTimeout(S.pubT);
    S.pubT = setTimeout(async () => {
      if (S.child !== child || S.pending !== url) return;
      let r = ""; try { r = await probe(url.replace(/^https:\/\//, "")); } catch (e) { r = String(e && e.message || e); }
      if (S.child !== child || S.pending !== url) return;
      if (r === "up") { S.url = url; S.pending = ""; S.state = "up"; S.tries = 0; S.why = ""; log("servers", "the tunnel is up (" + Math.round((now() - S.pubAt) / 1000) + " s after it connected)"); told(); return; }
      if (now() - S.pubAt >= publishGiveUp) { log("servers", "Cloudflare didn't put the tunnel's address up; asking for a new one"); S.pending = ""; S.gaveUp = true; try { child.kill(); } catch (e) { /* gone */ } return; }
      published(child, url, n + 1);
    }, publishEvery[Math.min(n, publishEvery.length - 1)]);
    S.pubT.unref?.();
  }
  function ended(child, why) {
    if (child && S.child !== child) return;
    S.child = null; S.url = ""; S.pending = ""; clearTimeout(S.pubT); forget();
    if (S.gaveUp) { S.gaveUp = false; why = T.k("Cloudflare didn't put its address up in time; a new one's asked for"); S.tries = 0; }
    if (!S.port) { S.state = "off"; S.why = ""; told(); return; }
    const wait = backoff[Math.min(S.tries, backoff.length - 1)]; S.tries++;
    S.state = "down"; S.why = str(why); told();
    log("servers", "the tunnel stopped: " + S.why);
    S.timer = setTimeout(run, wait); S.timer.unref?.();
  }
  function stop() {
    S.port = 0; clearTimeout(S.timer); S.timer = null;
    const c = S.child; S.child = null; S.url = ""; S.pending = ""; clearTimeout(S.pubT);
    if (c) { try { c.kill(); } catch (e) { /* gone */ } forget(); }
    if (S.state !== "off") { S.state = "off"; S.why = ""; told(); }
  }
  async function remove() {
    stop();
    await fsp.rm(root, { recursive: true, force: true });
    told();
    return { ok: true };
  }
  return { info, check, get, start, stop, remove, leftover, watch: (fn) => { watchers.add(fn); return () => watchers.delete(fn); }, get url() { return S.url; } };
}
const str = (v) => String(v || "").slice(0, 300);

module.exports = { createTunnel, assetFor, readRelease, tunnelEnv, URL_RE };
