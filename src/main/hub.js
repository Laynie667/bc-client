// (v0.10) A player-hosted chat server: the part that decides things. It lives in the host's client (main process) and
// knows nothing about connections: the client hands it what a member sent and sends on what it returns, as a list of
// [member number, message] pairs. Members are BC member numbers, vouched for by the game, which delivered the
// introduction (see servers.js). Kept to plain data so it saves as JSON and the tests can run it without a window.
//
//   come(mn, name, hello)  a member's connection is up        → welcome, or "wait" (asked) or "no" (banned)
//   gone(mn)               it's down
//   msg(mn, m)             anything a member sent (the host's own panel too, as the host's member number)
//
// Messages a member may send (m.t): say · del · more · dm · key · let · kick · ban · unban · role · chan · leave · name
// · watch (v0.11: a film watched together in a channel: start, play, pause, seek, stop) · file · files (v0.13: a
// picture, film or sound shared from a member's own computer, and the host's say on them)
//
// FILES (v0.13). A shared file stays on its sharer's computer: the line says what it is (name, size, kind, a small
// picture of it) and members fetch it from the sharer, through the host's client, while the sharer is online. The
// host picks: no files at all (to start), live only, or "keep" (the host's client keeps a copy of the small ones the
// sharer agreed to, for a few days, so they still open when the sharer's away). The bytes themselves never come here:
// servers.js carries them, and asks fileFor() whether a member may have one.
"use strict";

const Media = require("../launcher/media.js");

const MAX_TEXT = 2000, MAX_NAME = 40, MAX_CHANNELS = 30, HISTORY_SEND = 150, PAGE = 100;
const MAX_LINES = 20000, DM_HOLD = 200, ASKS_MAX = 50;
const ROLES = ["member", "mod"];
const MB = 1048576;
const FILE_MIME = { "image/png": "image", "image/jpeg": "image", "image/gif": "image", "image/webp": "image",
  "video/mp4": "video", "video/webm": "video", "video/quicktime": "video",
  "audio/mpeg": "audio", "audio/ogg": "audio", "audio/wav": "audio", "audio/mp4": "audio", "audio/webm": "audio" };
const FILE_OPTS = { mode: ["off", "live", "keep"], liveMB: [25, 100, 250, 500, 1000, 2000], keepMB: [5, 10, 25, 50, 100, 250], keepDays: [1, 3, 7, 30], totalMB: [250, 500, 1000, 2000, 5000] };
const FILE_DEFAULTS = { mode: "off", liveMB: 250, keepMB: 25, keepDays: 7, totalMB: 1000 };
const fileIdOk = (s) => typeof s === "string" && /^[a-z0-9]{8,24}$/.test(s);
const fileName = (s) => str(s, 120).replace(/[\\/:*?"<>|]+/g, "_").replace(/^[.\s]+/, "").trim() || "file";
const intIn = (v, max) => (Number.isInteger(v) && v > 0 && v <= max ? v : 0);
const str = (v, n) => (typeof v === "string" ? v : v == null ? "" : String(v)).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").slice(0, n);
const mnOk = (v) => Number.isInteger(v) && v > 0 && v < 1e9;
const chanId = (s) => str(s, 24).toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");

function blank(o) {
  const t = o.now || Date.now();
  return {
    v: 1, id: str(o.id, 24), name: str(o.name, MAX_NAME) || "My server", host: o.host, created: t, keepDays: 30,
    members: { [o.host]: { name: str(o.hostName, 80), role: "host", joined: t, seen: t } },
    asks: {}, bans: {}, keys: {}, dmq: {}, seq: 0, lines: [],
    channels: [{ id: "general", name: "general", topic: "", post: "all" }],
    files: { ...FILE_DEFAULTS },
  };
}

function createHub(data, { now = () => Date.now(), save = () => {}, banned = () => false, fileEv = () => {} } = {}) {
  const d = data;
  // (v0.13) what the host allows of files (a server from before has none: off)
  d.files = { ...FILE_DEFAULTS, ...(d.files && typeof d.files === "object" ? d.files : {}) };
  for (const k of Object.keys(FILE_OPTS)) if (!FILE_OPTS[k].includes(d.files[k])) d.files[k] = FILE_DEFAULTS[k];
  const online = new Set();
  const rate = new Map();   // member -> times of recent posts
  // (v0.11) films watched together, one a channel, never kept: { url, kind, by, byName, playing, pos, at }; kind (v0.12) is
  // how it's kept in step: "video" (its own file), "yt" / "vimeo" (their players, steered from the page), "embed" (only shared)
  const watches = new Map(), wrate = new Map();
  const posNow = (w) => Math.max(0, w.pos + (w.playing ? (now() - w.at) / 1000 : 0));
  const watchOut = (w) => (w ? { url: w.url, kind: w.kind, by: w.by, byName: w.byName, playing: w.playing, pos: Math.round(posNow(w) * 10) / 10, started: w.started } : null);
  const watchAll = () => { const o = {}; for (const [ch, w] of watches) o[ch] = watchOut(w); return o; };
  const canSteer = (mn, w) => w.by === mn || isMod(mn) || !online.has(w.by);
  const role = (mn) => (d.members[mn] ? d.members[mn].role : "");
  const isMod = (mn) => role(mn) === "host" || role(mn) === "mod";
  const chan = (id) => d.channels.find((c) => c.id === id) || null;
  const canPost = (mn, c) => !!c && !!d.members[mn] && (c.post !== "mods" || isMod(mn));
  const out = [];
  const to = (mn, m) => out.push([mn, m]);
  const toAll = (m, except) => { for (const mn of online) if (mn !== except && d.members[mn]) to(mn, m); };
  const toMods = (m) => { for (const mn of online) if (isMod(mn)) to(mn, m); };
  const take = () => out.splice(0, out.length);

  function trim() {
    const cut = now() - d.keepDays * 864e5;
    let i = 0; while (i < d.lines.length && (d.lines[i].t < cut || d.lines.length - i > MAX_LINES)) i++;
    if (i) for (const l of d.lines.splice(0, i)) if (l.file) fileEv({ t: "gone", id: l.file.id });
  }
  trim();

  function people() {
    return Object.entries(d.members).map(([mn, x]) => ({ member: Number(mn), name: x.name, role: x.role, on: online.has(Number(mn)), key: d.keys[mn] || "" }));
  }
  function view(mn) {
    return { id: d.id, name: d.name, host: d.host, keepDays: d.keepDays, files: { ...d.files }, me: { member: mn, role: role(mn) },
      channels: d.channels.map((c) => ({ ...c })), members: people(),
      asks: isMod(mn) ? Object.entries(d.asks).map(([m, a]) => ({ member: Number(m), name: a.name, at: a.at, note: a.note || "" })) : [],
      bans: isMod(mn) ? Object.entries(d.bans).map(([m, b]) => ({ member: Number(m), name: b.name || "", at: b.at })) : [] };
  }
  function welcome(mn, since) {
    const s = Number(since) || 0;
    let lines = d.lines.filter((l) => l.seq > s);
    if (lines.length > HISTORY_SEND) lines = lines.slice(-HISTORY_SEND);
    to(mn, { t: "welcome", view: view(mn), lines, seq: d.seq, more: d.lines.length > lines.length && (!lines.length || lines[0].seq > (d.lines[0] || {}).seq), watch: watchAll() });
    const held = d.dmq[mn];
    if (held && held.length) { to(mn, { t: "dms", list: held }); delete d.dmq[mn]; save(); }
  }
  const membersChanged = () => { for (const mn of online) to(mn, { t: "members", members: people() }); };
  const viewChanged = () => { for (const mn of online) to(mn, { t: "view", view: view(mn) }); };

  // a member's connection is up (the host's own panel counts as always up)
  function come(mn, name, hello) {
    if (!mnOk(mn)) return [];
    hello = hello && typeof hello === "object" ? hello : {};
    if (d.bans[mn] || (mn !== d.host && banned(mn))) { to(mn, { t: "no", why: "banned" }); return take(); }
    // (0.12.4) no name given (the host's own server starts before its game has signed in) keeps the one it had
    const nm = str(name, 80) || (d.members[mn] && d.members[mn].name) || "#" + mn;
    if (d.members[mn]) {
      d.members[mn].name = nm; d.members[mn].seen = now();
      online.add(mn);
      if (typeof hello.key === "string" && hello.key && hello.key.length < 400 && d.keys[mn] !== hello.key) d.keys[mn] = hello.key;
      welcome(mn, hello.since);
      membersChanged(); save();
      return take();
    }
    // not in yet: they wait for a moderator's yes (their lock for private messages kept with the ask)
    const key = typeof hello.key === "string" && hello.key.length < 400 ? hello.key : "";
    if (d.asks[mn] && key) d.asks[mn].key = key;
    if (!d.asks[mn]) {
      const keys = Object.keys(d.asks);
      if (keys.length >= ASKS_MAX) delete d.asks[keys.sort((a, b) => d.asks[a].at - d.asks[b].at)[0]];
      d.asks[mn] = { name: nm, at: now(), note: str(hello.note, 200), key };
      save();
      toMods({ t: "ask", member: mn, name: nm, note: d.asks[mn].note });
    }
    online.add(mn);
    to(mn, { t: "wait", name: d.name });
    return take();
  }
  function gone(mn) {
    if (!online.delete(mn)) return [];
    if (d.members[mn]) { d.members[mn].seen = now(); save(); membersChanged(); }
    return take();
  }

  // (v0.13) files: may this member have it, who has it, and what the host's client keeps
  function fileFor(mn, id) {
    if (!d.members[mn] || !fileIdOk(id)) return null;
    const l = d.lines.find((x) => x.file && x.file.id === id && !x.del);
    if (!l || !chan(l.ch)) return null;
    return { from: l.from, file: l.file, online: online.has(l.from), ch: l.ch, seq: l.seq };
  }
  function lineChanged(l) { for (const o of online) if (d.members[o]) to(o, { t: "line", line: l }); }
  function unkeep(l) {
    if (!l.file || !l.file.keep) return;
    const was = l.file.stored;
    l.file.keep = false; delete l.file.stored;
    fileEv({ t: "unkeep", id: l.file.id });
    lineChanged(l); save();
    return was;
  }
  // the host's client has the whole of a kept file now (or lost it)
  function stored(id, yes) {
    const l = d.lines.find((x) => x.file && x.file.id === id && !x.del);
    if (!l || !l.file.keep || !!l.file.stored === !!yes) return take();
    if (yes) l.file.stored = 1; else delete l.file.stored;
    save(); lineChanged(l);
    return take();
  }
  // kept copies past their days go, and the oldest go first when they come to more than the host allows in all
  function sweep() {
    const cut = now() - d.files.keepDays * 864e5;
    for (const l of d.lines) if (l.file && l.file.keep && l.t < cut) unkeep(l);
    let total = 0;
    for (let i = d.lines.length - 1; i >= 0; i--) { const l = d.lines[i]; if (l.file && l.file.keep) { total += l.file.size; if (total > d.files.totalMB * MB) unkeep(l); } }
    return take();
  }

  function msg(mn, m) {
    if (!m || typeof m !== "object" || typeof m.t !== "string") return [];
    const me = d.members[mn];
    if (!me && m.t !== "leave") { to(mn, { t: "err", why: "you're not in yet" }); return take(); }
    switch (m.t) {
      case "say": {
        const c = chan(str(m.ch, 24)), text = str(m.text, MAX_TEXT).trim();
        if (!text) break;
        if (!canPost(mn, c)) { to(mn, { t: "err", why: c ? "only moderators post in #" + c.name : "no such channel" }); break; }
        const ts = (rate.get(mn) || []).filter((x) => now() - x < 10000);
        if (ts.length >= 10 && !isMod(mn)) { to(mn, { t: "err", why: "slow down a little" }); break; }
        ts.push(now()); rate.set(mn, ts);
        const line = { seq: ++d.seq, ch: c.id, from: mn, name: me.name, text, t: now() };
        if (m.reply && Number.isInteger(m.reply)) line.reply = m.reply;
        d.lines.push(line); trim(); save();
        for (const o of online) if (d.members[o]) to(o, { t: "line", line });
        break;
      }
      case "del": {
        const l = d.lines.find((x) => x.seq === m.seq);
        if (!l || l.del) break;
        if (l.from !== mn && !isMod(mn)) { to(mn, { t: "err", why: "only your own lines, or a moderator" }); break; }
        l.del = mn; l.text = "";
        if (l.file) { fileEv({ t: "gone", id: l.file.id }); delete l.file; }
        save();
        toAll({ t: "del", seq: l.seq });
        break;
      }
      case "more": {
        const before = Number(m.before) || Infinity, c = str(m.ch, 24);
        const older = d.lines.filter((l) => l.seq < before && (!c || l.ch === c));
        to(mn, { t: "older", lines: older.slice(-PAGE), done: older.length <= PAGE });
        break;
      }
      case "dm": {
        // a private message, locked by the sender for the one it's to: passed on (or held for them), never read
        const t = Number(m.to), box = str(m.box, 12000);
        if (!d.members[t] || !box) { to(mn, { t: "err", why: "they're not on this server" }); break; }
        const dts = (rate.get("dm" + mn) || []).filter((x) => now() - x < 10000);
        if (dts.length >= 10 && mn !== d.host) { to(mn, { t: "err", why: "slow down a little" }); break; }
        dts.push(now()); rate.set("dm" + mn, dts);
        const item = { from: mn, name: me.name, box, t: now(), id: str(m.id, 24) };
        if (online.has(t)) to(t, { ...item, t: "dm", at: item.t });   // (its time as "at": "t" says what kind of message it is)
        else { const q = d.dmq[t] = d.dmq[t] || []; q.push(item); if (q.length > DM_HOLD) q.shift(); save(); }
        to(mn, { t: "dmok", id: item.id, held: !online.has(t) });
        break;
      }
      case "key": {
        const k = str(m.key, 400);
        if (!k || d.keys[mn] === k) break;
        d.keys[mn] = k; save(); membersChanged();
        break;
      }
      case "let": {
        if (!isMod(mn)) break;
        const t = Number(m.member), a = d.asks[t];
        if (!a) break;
        delete d.asks[t];
        if (m.yes) {
          d.members[t] = { name: a.name, role: "member", joined: now(), seen: now() };
          if (a.key) d.keys[t] = a.key;
          if (online.has(t)) welcome(t, 0);
          membersChanged();
        } else if (online.has(t)) to(t, { t: "no", why: "not let in" });
        save(); viewChanged();
        break;
      }
      case "kick": case "ban": {
        const t = Number(m.member);
        if (!mnOk(t) || t === d.host || t === mn || !isMod(mn) || (role(t) === "mod" && role(mn) !== "host")) { to(mn, { t: "err", why: "you can't do that to them" }); break; }
        const name = (d.members[t] || d.asks[t] || {}).name || "";
        delete d.members[t]; delete d.asks[t]; delete d.keys[t]; delete d.dmq[t];
        if (m.t === "ban") d.bans[t] = { at: now(), by: mn, name, why: str(m.why, 200) };
        if (online.has(t)) to(t, { t: "no", why: m.t === "ban" ? "banned" : "kicked" });
        save(); membersChanged(); viewChanged();
        break;
      }
      case "unban": {
        if (!isMod(mn)) break;
        if (d.bans[Number(m.member)]) { delete d.bans[Number(m.member)]; save(); viewChanged(); }
        break;
      }
      case "role": {
        const t = Number(m.member);
        if (role(mn) !== "host" || !d.members[t] || t === d.host || !ROLES.includes(m.role)) break;
        d.members[t].role = m.role; save(); membersChanged(); viewChanged();
        break;
      }
      case "chan": {
        if (!isMod(mn)) break;
        const id = chanId(m.id || m.name), c = chan(id);
        if (m.op === "add") {
          if (!id || c || d.channels.length >= MAX_CHANNELS) { to(mn, { t: "err", why: c ? "there's a #" + id + " already" : "that can't be a channel name" }); break; }
          d.channels.push({ id, name: id, topic: str(m.topic, 200), post: m.post === "mods" ? "mods" : "all" });
        } else if (m.op === "edit" && c) {
          if (typeof m.topic === "string") c.topic = str(m.topic, 200);
          if (m.post === "mods" || m.post === "all") c.post = m.post;
        } else if (m.op === "del" && c && d.channels.length > 1) {
          d.channels = d.channels.filter((x) => x !== c);
          if (watches.delete(c.id)) toAll({ t: "watch", ch: c.id, w: null });
        } else break;
        save(); viewChanged();
        break;
      }
      case "name": {   // the host renames the server, or sets how long lines are kept
        if (role(mn) !== "host") break;
        if (typeof m.name === "string" && str(m.name, MAX_NAME).trim()) d.name = str(m.name, MAX_NAME).trim();
        if ([1, 7, 30, 90, 365].includes(m.keepDays)) { d.keepDays = m.keepDays; trim(); }
        save(); viewChanged();
        break;
      }
      case "file": {   // (v0.13) a picture, film or sound from the sharer's own computer: the line about it (the bytes go by servers.js)
        const F = d.files, c = chan(str(m.ch, 24));
        if (F.mode === "off") { to(mn, { t: "err", why: "this server doesn't take files (its host can turn them on)" }); break; }
        if (!canPost(mn, c)) { to(mn, { t: "err", why: c ? "only moderators post in #" + c.name : "no such channel" }); break; }
        const ts = (rate.get(mn) || []).filter((x) => now() - x < 10000);
        if (ts.length >= 10 && !isMod(mn)) { to(mn, { t: "err", why: "slow down a little" }); break; }
        const id = str(m.id, 24), mime = str(m.mime, 40), kind = FILE_MIME[mime], size = m.size;
        if (!fileIdOk(id) || d.lines.some((x) => x.file && x.file.id === id)) { to(mn, { t: "err", why: "that file was shared already" }); break; }
        if (!kind) { to(mn, { t: "err", why: "only pictures, films and sound can be shared here" }); break; }
        if (!Number.isInteger(size) || size <= 0 || size > F.liveMB * MB) { to(mn, { t: "err", why: "files here can be up to " + F.liveMB + " MB" }); break; }
        ts.push(now()); rate.set(mn, ts);
        const thumb = typeof m.thumb === "string" && m.thumb.length <= 80000 && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(m.thumb) ? m.thumb : "";
        const file = { id, name: fileName(m.name), size, mime, kind, thumb, keep: F.mode === "keep" && !!m.keep && size <= F.keepMB * MB };
        const w = intIn(m.w, 20000), h = intIn(m.h, 20000), dur = Math.min(86400, Math.max(0, Number(m.dur) || 0));
        if (w && h) { file.w = w; file.h = h; }
        if (dur) file.dur = Math.round(dur * 10) / 10;
        const line = { seq: ++d.seq, ch: c.id, from: mn, name: me.name, text: file.name, t: now(), file };
        d.lines.push(line); trim(); save();
        for (const o of online) if (d.members[o]) to(o, { t: "line", line });
        fileEv({ t: "new", line });
        break;
      }
      case "files": {   // (v0.13) the host's say on files: off, live only, or keep copies; and how big and how long
        if (role(mn) !== "host") break;
        let any = false;
        for (const k of Object.keys(FILE_OPTS)) if (m[k] !== undefined && FILE_OPTS[k].includes(m[k]) && d.files[k] !== m[k]) { d.files[k] = m[k]; any = true; }
        if (!any) break;
        // copies the server can't keep any more go (the files stay shared live)
        for (const l of d.lines) if (l.file && l.file.keep && (d.files.mode !== "keep" || l.file.size > d.files.keepMB * MB)) unkeep(l);
        sweep();
        save(); viewChanged();
        break;
      }
      case "watch": {   // (v0.11) a film watched together
        const c = chan(str(m.ch, 24)); if (!c) break;
        const ts = (wrate.get(mn) || []).filter((x) => now() - x < 10000);
        if (ts.length >= 20) break;
        ts.push(now()); wrate.set(mn, ts);
        const w = watches.get(c.id), pos = Math.min(864000, Math.max(0, Number(m.pos) || 0));
        if (m.op === "start") {
          if (!canPost(mn, c)) { to(mn, { t: "err", why: "only moderators post in #" + c.name }); break; }
          if (w && !canSteer(mn, w)) { to(mn, { t: "err", why: (w.byName || "someone") + " has a film on in #" + c.name + " (a moderator can stop it)" }); break; }
          const url = str(m.url, 600);
          // (v0.13) a film or sound shared here from somebody's own computer, by its id: everyone fetches it, then it's kept in step
          const fm = /^bccfile:([a-z0-9]{8,24})$/.exec(url), ff = fm && fileFor(mn, fm[1]);
          const kind = fm ? (ff && (ff.file.kind === "video" || ff.file.kind === "audio") ? "file" : "") : Media.syncKind(url);
          if (!kind) { to(mn, { t: "err", why: "that isn't a film that can be watched together" }); break; }
          const nw = { url, kind, by: mn, byName: me.name, playing: false, pos, at: now(), started: now() };
          watches.set(c.id, nw);
          const line = { seq: ++d.seq, ch: c.id, from: mn, name: me.name, text: url, t: now(), film: 1 };
          d.lines.push(line); trim(); save();
          for (const o of online) if (d.members[o]) { to(o, { t: "line", line }); to(o, { t: "watch", ch: c.id, w: watchOut(nw) }); }
          break;
        }
        if (!w) break;
        if (!canSteer(mn, w)) { to(mn, { t: "err", why: "only " + (w.byName || "whoever started it") + " (or a moderator) steers this film" }); break; }
        if (m.op === "stop") { watches.delete(c.id); toAll({ t: "watch", ch: c.id, w: null }); break; }
        if (m.op === "play") { w.pos = m.pos == null ? posNow(w) : pos; w.playing = true; }
        else if (m.op === "pause") { w.pos = m.pos == null ? posNow(w) : pos; w.playing = false; }
        else if (m.op === "seek") { w.pos = pos; }
        else break;
        w.at = now();
        if (w.by !== mn && !online.has(w.by)) { w.by = mn; w.byName = me.name; }   // (whoever steers once its starter's gone has it now)
        toAll({ t: "watch", ch: c.id, w: watchOut(w), from: mn });
        break;
      }
      case "leave": {
        if (mn === d.host) break;
        delete d.members[mn]; delete d.asks[mn]; delete d.keys[mn]; delete d.dmq[mn];
        save(); online.delete(mn); membersChanged();
        to(mn, { t: "no", why: "left" });
        break;
      }
    }
    return take();
  }

  return { come, gone, msg, view, data: () => d, online: () => [...online], isMember: (mn) => !!d.members[mn], isBanned: (mn) => !!d.bans[mn], watches: watchAll,
    fileFor, stored, sweep };
}

module.exports = { createHub, blank, chanId, LIMITS: { MAX_TEXT, MAX_CHANNELS, HISTORY_SEND }, FILE_MIME, FILE_OPTS, fileIdOk };
