// (v0.9) The chat panel's side in the client: each account's chat as its game showed it (read by the helper from the
// game's own chat log and beep log), the last 1,500 lines kept in memory, and, if the chat log is on, written to this
// computer, one file a day for each account (userData/chat/<account>/<date>.jsonl). Nothing here leaves the computer:
// not in bug reports, not anywhere else.
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const KEEP = 1500;
const KINDS = new Set(["chat", "emote", "action", "activity", "whisper", "local", "server", "beep", "room", "enter"]);
const BADGES = new Set(["owner", "lover", "key", "yours", "friend"]);
const str = (v, n) => (typeof v === "string" ? v : v == null ? "" : String(v)).slice(0, n);
const num = (v) => (Number.isInteger(v) && v > 0 && v < 1e9 ? v : 0);
const color = (v) => (typeof v === "string" && /^#[0-9a-f]{3,8}$/i.test(v.trim()) ? v.trim() : "");
const day = (t) => { const d = new Date(t); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
const safeId = (id) => String(id || "").replace(/[^a-z0-9_-]/gi, "_").slice(0, 60) || "_";

// one line from the helper, made safe (only these fields, only these sizes)
function clean(m, now) {
  if (!m || typeof m !== "object" || !KINDS.has(m.k)) return null;
  const text = str(m.text, 4000);
  if (!text && m.k !== "beep" && m.k !== "room") return null;
  return {
    t: Number.isFinite(m.t) && Math.abs(m.t - now) < 864e5 ? Math.round(m.t) : now,
    k: m.k, from: num(m.from), name: str(m.name, 80), to: num(m.to), toName: str(m.toName, 80),
    color: color(m.color), text, orig: str(m.orig, 4000), mine: !!m.mine, room: str(m.room, 80), old: !!m.old,
    b: Array.isArray(m.b) ? m.b.filter((x) => BADGES.has(x)).slice(0, 4) : [],
  };
}
// (0.12.4) the game's own line for a beep, "(Beep from Moo (700) in room "Barn": hi)", beside the beep itself: the
// panel showed every beep twice, and the search found it twice. A beep with no words, or a line with no beep beside it,
// stays.
const BEEP_ECHO = /^\(Beep (?:from|to) [\s\S]*?\((\d+)\)(?: in room "[^"]*")?: ([\s\S]*)\)$/;
function beepEcho(m, list) {
  if (!m || m.k !== "local") return false;
  const r = BEEP_ECHO.exec(m.text);
  if (!r) return false;
  const mn = Number(r[1]), said = r[2].trim();
  return list.some((x) => x !== m && x.k === "beep" && (x.from === mn || x.to === mn) && Math.abs(x.t - m.t) < 5000 && String(x.text).trim() === said);
}
const sameLine = (a, b) => a.k === b.k && a.from === b.from && a.to === b.to && a.text === b.text && Math.abs(a.t - b.t) < 6e5;

function createChat(dir, { now = () => Date.now() } = {}) {
  const root = path.join(dir, "chat");
  const per = new Map();   // account id -> { msgs, seq, people, me, room }
  const pending = new Map();   // file -> lines waiting to be written
  let writeTimer = 0;
  const of = (acct) => { let c = per.get(acct); if (!c) per.set(acct, c = { msgs: [], seq: 0, people: [], me: null, room: "" }); return c; };

  function flush() {
    writeTimer = 0;
    for (const [file, lines] of pending) {
      pending.delete(file);
      try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, lines.join("\n") + "\n"); } catch (e) { /* a full disk: the panel still has them */ }
    }
  }
  function logLine(acct, m) {
    const file = path.join(root, safeId(acct), day(m.t) + ".jsonl");
    const { id, ...rest } = m;
    if (!pending.has(file)) pending.set(file, []);
    pending.get(file).push(JSON.stringify(rest));
    if (!writeTimer) writeTimer = setTimeout(flush, 1500);
  }

  // a batch from one account's game: { msgs: [...], people?: [...], me?: {member, name}, room?: string }
  // returns the new lines (with ids) for the pages, or [] if nothing new
  function add(acct, batch, { log = false } = {}) {
    if (!batch || typeof batch !== "object") return [];
    const c = of(acct), t = now(), out = [];
    if (Array.isArray(batch.people)) c.people = batch.people.slice(0, 120).map((p) => p && typeof p === "object" ? { member: num(p.member), name: str(p.name, 80), color: color(p.color), b: Array.isArray(p.b) ? p.b.filter((x) => BADGES.has(x)).slice(0, 4) : [] } : null).filter((p) => p && p.member);
    if (batch.me && typeof batch.me === "object") c.me = { member: num(batch.me.member), name: str(batch.me.name, 80) };
    if (typeof batch.room === "string") c.room = str(batch.room, 80);
    const ms = (Array.isArray(batch.msgs) ? batch.msgs.slice(0, 300) : []).map((raw) => clean(raw, t)).filter(Boolean);
    const near = c.msgs.slice(-40).concat(ms);
    for (const m of ms) {
      if (beepEcho(m, near)) continue;
      // (lines the game already had when the helper came to it: only if they're not here yet)
      if (m.old && c.msgs.slice(-300).some((x) => sameLine(x, m))) continue;
      m.id = acct + ":" + (++c.seq);
      c.msgs.push(m); out.push(m);
      if (log) logLine(acct, m);
    }
    if (c.msgs.length > KEEP) c.msgs.splice(0, c.msgs.length - KEEP);
    return out;
  }
  function get(acct, { since = 0 } = {}) {
    const c = of(acct);
    return { msgs: since ? c.msgs.filter((m) => m.t > since) : c.msgs.slice(), people: c.people.slice(), me: c.me, room: c.room };
  }
  // the panel's search: what's in memory, then the log files back to `days` ago, newest first, at most `max`
  function search(acct, q, { days = 30, max = 200 } = {}) {
    const needle = String(q || "").trim().toLowerCase();
    if (needle.length < 2) return [];
    const hit = (m) => (m.text + " " + m.name + " " + m.toName).toLowerCase().includes(needle);
    const out = of(acct).msgs.filter(hit).reverse();
    const seen = new Set(out.map((m) => m.t + "|" + m.text));
    const folder = path.join(root, safeId(acct));
    let files = [];
    try { files = fs.readdirSync(folder).filter((f) => /^\d{4}-\d\d-\d\d\.jsonl$/.test(f)).sort().reverse().slice(0, days); } catch (e) { files = []; }
    for (const f of files) {
      if (out.length >= max) break;
      let lines = [];
      try { lines = fs.readFileSync(path.join(folder, f), "utf8").split("\n"); } catch (e) { continue; }
      for (let i = lines.length - 1; i >= 0 && out.length < max; i--) {
        let m = null; try { m = clean(JSON.parse(lines[i]), now()); } catch (e) { m = null; }
        if (!m || !hit(m) || seen.has(m.t + "|" + m.text)) continue;
        seen.add(m.t + "|" + m.text); out.push({ ...m, id: "log:" + f + ":" + i });
      }
    }
    return out.filter((m) => !beepEcho(m, out)).slice(0, max);
  }
  // log files older than `days` go (and an account's folder when it's empty)
  function prune(days = 30) {
    const cut = day(now() - days * 864e5);
    let gone = 0;
    let accts = [];
    try { accts = fs.readdirSync(root); } catch (e) { return 0; }
    for (const a of accts) {
      const folder = path.join(root, a);
      let files = [];
      try { files = fs.readdirSync(folder); } catch (e) { continue; }
      for (const f of files) if (/^\d{4}-\d\d-\d\d\.jsonl$/.test(f) && f.slice(0, 10) < cut) { try { fs.unlinkSync(path.join(folder, f)); gone++; } catch (e) { /* in use */ } }
      try { if (!fs.readdirSync(folder).length) fs.rmdirSync(folder); } catch (e) { /* fine */ }
    }
    return gone;
  }
  function forget(acct) { per.delete(acct); }
  function meta(acct) { const c = of(acct); return { people: c.people.slice(), me: c.me, room: c.room }; }
  return { add, get, meta, search, prune, forget, flush, folder: (acct) => (acct ? path.join(root, safeId(acct)) : root) };
}

module.exports = { createChat, clean, day };
