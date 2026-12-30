// (v0.9) The chat panel: docked beside the game in the client's window, or in a window of its own. Each open
// account's chat as its game showed it, in channels, coloured by who said it and how, with search, and a line to say
// things: they go through the game's own chat box or beep sender, so gags and rules still have their say.
/* global document, window, bcc, h, put, S, toast, act, ChatCore, createSrvView, BccTr, T */
"use strict";

function createChatPanel(root, { mode = "dock" } = {}) {
  const C = ChatCore, KEEP = 1500;
  const st = {
    // (0.12.1) a chat window popped out opens on the account the panel beside the game was showing
    acct: "", first: (mode !== "dock" && new URLSearchParams(window.location.search).get("acct")) || "", pinned: false, lastTab: "", lastWin: false,
    data: new Map(),     // account -> { msgs, people, me, room }
    loading: new Set(),
    ch: "all",
    dms: new Map(),      // account -> Map(member -> name): who you've whispered or beeped with, for their own tabs
    shut: new Map(),     // account -> Set of person tabs closed by hand
    seen: new Map(),     // account|channel -> the last line number seen there
    to: null,            // { kind: "whisper"|"beep", member, name }, or null for the room
    toBy: new Map(),     // (0.12.4) account -> who you were writing to there, put back when you come back to it
    stuck: true,         // (0.12.2) following the newest line: changed only by your own scrolling, not by the panel changing size
    searching: false, q: "", found: null, history: [], hi: -1, menu: null, gear: false,
    parts: new Set(["look"]), look: "",   // (the settings parts left open; what the lines were last drawn with)
  };
  const prefs = () => (S && S.settings && S.settings.chat) || { farm: [260239], words: [], channels: [], times: true, font: 14, log: true, keepDays: 30, follow: true,
    hidden: [], colors: {}, people: {}, muted: [], nameColors: true, enter: true, badges: false, clock: "24", compact: false, hideGame: true };
  const bgOf = (p) => (p.colors && p.colors.bg) || "#211b25";
  const openAccts = () => (S ? S.accounts.filter((a) => a.live && a.live.open) : []);
  const acctOf = (id) => (S ? S.accounts.find((a) => a.id === id) : null);
  const liveOf = (id) => ((acctOf(id) || {}).live || {});
  const cur = () => st.data.get(st.acct) || { msgs: [], people: [], me: null, room: "" };
  const nOf = (m) => Number(String(m.id || "").split(":").pop()) || 0;

  // ── the parts ──
  const el = {
    head: h("div", { class: "chat-head" }),
    chans: h("div", { class: "chat-chans" }),
    gear: h("div", { class: "chat-gear", hidden: true }),
    search: h("div", { class: "chat-search", hidden: true }),
    watch: h("div", { class: "chat-watch", hidden: true }),   // (v0.11) a film watched together, over the lines
    list: h("div", { class: "chat-list" }),
    foot: h("div", { class: "chat-foot" }),
  };
  const input = h("textarea", { class: "chat-input", rows: "1", maxlength: "1000", spellcheck: "true", onkeydown: onKey, oninput: grow });
  const toBtn = h("button", { class: "chat-to", title: T("Who it goes to: the room, a whisper or a beep"), "data-t-title": "Who it goes to: the room, a whisper or a beep", onclick: (e) => pickTarget(e.currentTarget) });
  const sendBtn = h("button", { class: "btn main sm", "data-t": "Send", onclick: () => send() }, T("Send"));
  const findBox = h("input", { class: "chat-find", type: "search", placeholder: T("Search this account's chat and its log…"), "data-t-placeholder": "Search this account's chat and its log…", oninput: findSoon });
  // (v0.16) the language what you type goes in, for whoever it goes to (shown when translating's on)
  const trBtn = h("button", { class: "chat-to chat-trsend", hidden: true, onclick: (e) => pickSendLang(e.currentTarget) }, "🌐");
  put(el.foot, toBtn, trBtn, input, sendBtn);
  // (v0.15) lines in other languages, in yours (chattr.js; the translating is done in the client, on this computer)
  const tr = window.BccTr ? BccTr.createTr({ ask: (...a) => bcc.ask(...a), prefs: () => prefs(), h, onLangs: () => { if (st.gear) drawGear(); if (prefs().translate && prefs().translate.on) drawList(); },
    onWant: () => { st.gear = true; st.parts.add("tr"); drawGear(); drawHead(); setTimeout(() => { const t = el.gear.querySelector(".chat-part[data-part=tr]"); if (t) t.scrollIntoView({ block: "start" }); }, 0); } }) : null;
  const words = (t) => (tr ? tr.words(t, text) : text(t));
  const trGets = new Map();   // pair -> what's got of it so far, while it comes
  bcc.onSrv((d) => {
    if (!tr || !d || !d.tr) return;
    const t = d.tr;
    if (t.busy) {
      const fresh = !trGets.has(t.pair);
      trGets.set(t.pair, t);
      if (fresh && st.gear) drawGear();   // (a download that just started: its row says so)
      for (const e of document.querySelectorAll('[data-trget~="' + t.pair + '"]')) e.textContent = T("Getting… {0}%", t.size ? Math.floor(100 * t.done / t.size) : 0);
      return;
    }
    trGets.delete(t.pair);   // (the list is asked for again, and drawn when it comes)
    if (t.failed && t.failed !== "stopped") toast("🌐 " + T("A language didn't come: {0}", t.failed), 6000);
    tr.news(d);
  });
  // (v0.10) player-hosted chat servers: their buttons in the channel bar, their lines, people and private messages
  const srv = createSrvView({ st, el, input, prefs: () => prefs(), popup: (...a) => popup(...a), item: (...a) => item(...a), closeMenu: () => closeMenu(),
    hhmm: (t, twelve) => C.hhmm(t, twelve), linkify: (t) => text(t), words: (t) => words(t), mine: (t) => (tr ? tr.mine(t, text) : text(t)), redraw: () => { drawList(); drawFoot(); drawChans(); }, drawChans: () => drawChans(), pick: (id) => pickChan(id) });
  root.classList.add("chat-panel", "chat-" + mode);
  put(root, el.head, el.chans, el.gear, el.search, el.watch, el.list, el.foot);
  // (0.12.2) whether the list follows the newest line is yours to say, by scrolling: the film box coming back above it
  // (or a menu, or a smaller window) squeezes the list, and that used to look like you'd scrolled up
  const gap = () => el.list.scrollHeight - el.list.scrollTop - el.list.clientHeight;
  el.list.addEventListener("scroll", () => { if (el.list.clientHeight > 0) st.stuck = gap() < 48; });
  if (typeof ResizeObserver === "function") new ResizeObserver(() => { if (st.stuck && el.list.clientHeight > 0) el.list.scrollTop = el.list.scrollHeight; }).observe(el.list);
  el.list.addEventListener("click", (e) => {
    const a = e.target.closest && e.target.closest("a[data-link]");
    if (a) { e.preventDefault(); window.open(a.getAttribute("data-link"), "_blank"); }
  });

  // ── channels ──
  function channels() {
    const p = prefs(), hid = new Set(p.hidden || []), list = C.CHANNELS.filter((c) => c.id === "all" || !hid.has(c.id)).map((c) => ({ ...c, name: T(c.name), about: T(c.about) }));
    for (const c of p.channels || []) list.push({ id: "c:" + c.id, name: c.name, icon: c.priv ? "🔒" : "📌", about: c.priv ? T("Private: what you send here is whispered to {0} (a beep to anyone not in the room)", c.people.map(nameFor).join(", ")) : describe(c), people: c.people, words: c.words, own: c.id, priv: !!c.priv });
    const dm = st.dms.get(st.acct), shut = st.shut.get(st.acct) || new Set();
    if (dm) for (const [mn, name] of dm) if (!shut.has(mn)) list.push({ id: "p:" + mn, name, icon: "👤", about: T("Your whispers and beeps with {0} #{1}", name, mn), person: mn });
    list.push(...srv.tabs());
    return list;
  }
  const describe = (c) => {
    const from = c.people && c.people.length ? c.people.map((n) => "#" + n).join(", ") : "", saying = c.words && c.words.length ? c.words.join(", ") : "";
    return from && saying ? T("from {0} or saying {1}", from, saying) : from ? T("from {0}", from) : saying ? T("saying {0}", saying) : "";
  };
  const chanOf = (id) => channels().find((c) => c.id === id) || C.CHANNELS[0];
  // (v0.9.1) people whose lines you've hidden here, and comings and goings if you'd rather not see them
  const shown = (m, p) => !(m.from && !m.mine && (p.muted || []).includes(m.from)) && !(m.k === "enter" && p.enter === false);
  const fits = (m, c) => { const p = prefs(); return shown(m, p) && C.inChannel(m, c.own ? { id: c.id, people: c.people, words: c.words, priv: c.priv } : c.id, p); };
  function nameFor(mn) { const x = (cur().people || []).find((q) => q.member === mn); if (x) return x.name; const dm = st.dms.get(st.acct); return (dm && dm.get(mn)) || "#" + mn; }
  // (v0.9.1) the open channel decides who hears you (Laynie, Dec 27: "when i select a channel, even a private channel, it
  // should send to the open channel. So if I have a whisper open with alexia, and i send her a a message in our whisper
  // channel, only she gets it. or if im whispering multiple people in the same private channel"). A person's tab and a
  // private group are locked to their people: whispered, or beeped to anyone not in the room; never the room.
  function locked() {
    const c = chanOf(st.ch);
    if (c.person) return { group: false, label: c.name, members: [{ member: c.person, name: c.name }] };
    if (c.own && c.priv && c.people.length) return { group: c.people.length > 1, label: c.name, members: c.people.map((mn) => ({ member: mn, name: nameFor(mn) })) };
    return null;
  }
  function lastPartner(kind) {
    const ms = cur().msgs;
    for (let i = ms.length - 1; i >= 0; i--) { const m = ms[i], mn = C.partner(m); if (m.k === kind && mn) return { member: mn, name: C.partnerName(m) || nameFor(mn) }; }
    return null;
  }
  function noteDm(acct, m) {
    const mn = C.partner(m); if (!mn) return;
    let dm = st.dms.get(acct); if (!dm) st.dms.set(acct, dm = new Map());
    const name = C.partnerName(m) || (dm.get(mn)) || "#" + mn;
    dm.delete(mn); dm.set(mn, name);   // (the latest last)
    while (dm.size > 12) dm.delete(dm.keys().next().value);
    if (!m.old) { const shut = st.shut.get(acct); if (shut && !m.mine) shut.delete(mn); }
  }
  function markSeen() {
    const d = cur(); if (!d.msgs.length) return;
    const top = nOf(d.msgs[d.msgs.length - 1]);
    const ids = st.ch === "all" ? channels().map((c) => c.id) : [st.ch];
    for (const id of ids) st.seen.set(st.acct + "|" + id, top);
  }
  function drawChans() {
    const d = cur();
    put(el.chans, channels().map((c) => {
      const seen = st.seen.get(st.acct + "|" + c.id) || 0;
      const n = srv.isSrv(c.id) ? (c.unread || 0) : c.id === st.ch || c.id === "all" || c.id === "system" ? 0 : d.msgs.reduce((k, m) => k + (nOf(m) > seen && !m.mine && !m.old && fits(m, c) ? 1 : 0), 0);
      return h("button", { class: "chat-chan" + (c.id === st.ch ? " on" : "") + (c.person ? " person" : ""), title: c.about || c.name, onclick: () => pickChan(c.id) },
        c.icon + " " + c.name, n ? h("b", null, n > 99 ? "99+" : String(n)) : null,
        c.person || c.own ? h("i", { class: "x", title: c.person ? T("Close this tab") : T("Remove this channel"), onclick: (e) => { e.stopPropagation(); closeChan(c); } }, "×") : null);
    }));
  }
  function pickChan(id) {
    st.ch = id;
    const c = chanOf(id);
    // (each channel's own way of talking: its people, the last one you whispered or beeped, or the room)
    if (c.person || (c.own && c.priv)) st.to = null;
    else if (id === "whisper") { const p = lastPartner("whisper"); if (p) st.to = { kind: inRoomNow(p.member) ? "whisper" : "beep", ...p, auto: true }; }
    else if (id === "beep") { const p = lastPartner("beep"); if (p) st.to = { kind: "beep", ...p }; }
    else if (id === "room" || id === "emote" || id === "ooc" || srv.isSrv(id)) st.to = null;
    drawChans(); drawList(); drawFoot();
  }
  function closeChan(c) {
    if (c.person) { let s = st.shut.get(st.acct); if (!s) st.shut.set(st.acct, s = new Set()); s.add(c.person); if (st.to && st.to.member === c.person) st.to = null; }
    else if (c.own) act(bcc.ask("chat-prefs", { channels: prefs().channels.filter((x) => x.id !== c.own) }));
    if (st.ch === c.id) st.ch = "all";
    drawChans(); drawList(); drawFoot();
  }

  // ── lines ──
  const URL_RX = /\bhttps:\/\/[^\s<>"']+/g;
  function text(t) {
    const out = []; let at = 0;
    String(t || "").replace(URL_RX, (u, i) => { out.push(t.slice(at, i)); out.push(h("a", { href: "#", "data-link": u, title: T("Opens in your browser: {0}", u) }, u)); at = i + u.length; return u; });
    out.push(String(t || "").slice(at));
    return out;
  }
  // (v0.9.1) the same words whispered (or beeped) to several people at once show as one line: "🤫 to Alexia, Pip: …"
  const joins = (a, b) => !!(a && b && a.mine && b.mine && (a.k === "whisper" || a.k === "beep") && (b.k === "whisper" || b.k === "beep") && a.text === b.text && Math.abs(b.t - a.t) < 6000 && C.partner(a) !== C.partner(b));
  function groups(ms) { const out = []; for (const m of ms) { const g = out[out.length - 1]; if (g && joins(g[g.length - 1], m)) g.push(m); else out.push([m]); } return out; }
  const lineFor = (g, d) => line(g[0], d, g.length > 1 ? g : null);
  function line(m, d, grp) {
    const p = prefs();
    const cls = "chat-line k-" + m.k + (C.isOoc(m) ? " ooc" : "") + (m.mine ? " mine" : "") + (C.mentions(m, d.me, p.words) ? " mention" : "") + (m.old ? " old" : "");
    const nm = (n, mn, col) => (n ? h("span", { class: "chat-name", style: col ? "color:" + col : null, title: (mn ? "#" + mn + ". " : "") + T("Click to whisper or beep them"), onclick: (e) => personMenu(mn, n, e.currentTarget) }, n) : null);
    const bs = !p.badges ? [] : C.badges(m, p.farm).map((b) => h("span", { class: "chat-badge", title: T(b.about) }, b.icon));
    const nameCol = (mn, game) => { const mine = p.people && p.people[String(mn)]; return mine ? C.readable(mine, bgOf(p)) : p.nameColors === false ? "" : game ? C.readable(game, bgOf(p)) : ""; };
    const col = nameCol(m.from, m.color);
    const colorOf = (mn, dd) => { const x = (dd.people || []).find((q) => q.member === mn); return x ? x.color : ""; };
    const say = (t) => (m.mine ? (tr ? tr.mine(t, text) : text(t)) : words(t));
    let body;
    if (grp) body = ["🤫 ", T.parts("to {0}", grp.map((x, i) => [i ? ", " : "", x.k === "beep" ? "🔔" : "", nm(x.toName, x.to, nameCol(x.to, colorOf(x.to, d)))])), ": ", say(m.text)];
    else switch (m.k) {
      case "chat": body = [bs, nm(m.name, m.from, col), ": ", say(m.text)]; break;
      case "whisper": body = m.mine ? ["🤫 ", T.parts("to {0}", [bs, nm(m.toName, m.to, nameCol(m.to, colorOf(m.to, d)))]), ": ", say(m.text)] : ["🤫 ", bs, nm(m.name, m.from, col), ": ", say(m.text)]; break;
      case "beep": body = m.mine ? ["🔔 ", T.parts("to {0}", [bs, nm(m.toName, m.to, nameCol(m.to, ""))]), ": ", m.text ? say(m.text) : h("i", null, T("a beep"))]
        : ["🔔 ", bs, nm(m.name, m.from, nameCol(m.from, "")), m.room ? h("span", { class: "chat-where" }, " " + T("in {0}", m.room)) : null, ": ", m.text ? say(m.text) : h("i", null, T("a beep"))]; break;
      case "emote": body = [bs, h("span", { class: "chat-emote", style: col && !(p.colors && p.colors.emote) ? "color:" + col : null }, say(m.text))]; break;
      case "action": case "activity": body = [bs, text(m.text)]; break;
      case "room": body = ["── ", m.text || T("a room"), " ──"]; break;
      default: body = [text(m.text)];
    }
    return h("div", { class: cls, "data-id": m.id },
      p.times ? h("span", { class: "chat-time", title: new Date(m.t).toLocaleString() }, C.hhmm(m.t, p.clock === "12")) : null,
      h("span", { class: "chat-body" }, body),
      m.orig ? h("div", { class: "chat-orig", title: T("What was typed before the game changed it") }, "[" + m.orig + "]") : null);
  }
  function emptyText() {
    if (!openAccts().length) return T("Open an account's game, and its chat shows here.");
    if (!st.acct) return T("Pick an account up top.");
    return st.ch === "all" ? T("Nothing yet. Lines show here as the game shows them.") : T("Nothing in {0} yet.", chanOf(st.ch).name);
  }
  function drawList() {
    if (srv.isSrv(st.ch)) { st.tail = null; srv.draw(el.list); return; }
    const d = cur(), c = chanOf(st.ch);
    const ms = d.msgs.filter((m) => fits(m, c)).slice(-500), gs = groups(ms);
    put(el.list, gs.length ? gs.map((g) => lineFor(g, d)) : h("div", { class: "chat-empty" }, emptyText()));
    st.tail = gs.length ? { el: el.list.lastElementChild, g: gs[gs.length - 1] } : null;
    el.list.scrollTop = el.list.scrollHeight; st.stuck = true;
    markSeen();
  }
  function appendLines(fresh) {
    if (srv.isSrv(st.ch)) { drawChans(); return; }
    const d = cur(), c = chanOf(st.ch);
    const atBottom = st.stuck;
    const add = fresh.filter((m) => fits(m, c));
    if (add.length) {
      const empty = el.list.querySelector(".chat-empty"); if (empty) empty.remove();
      for (const m of add) {
        const t = st.tail;
        if (t && t.el.isConnected && joins(t.g[t.g.length - 1], m)) { t.g.push(m); const ne = lineFor(t.g, d); t.el.replaceWith(ne); t.el = ne; }
        else { const ne = line(m, d); el.list.append(ne); st.tail = { el: ne, g: [m] }; }
      }
      while (el.list.children.length > 600) el.list.firstChild.remove();
      if (atBottom) el.list.scrollTop = el.list.scrollHeight;
    }
    if (atBottom || !add.length) markSeen();
    drawChans();
  }

  // ── who it goes to ──
  function inRoomNow(mn) { return (cur().people || []).some((p) => p.member === mn); }
  function aim(mn, name) { st.to = mn ? { kind: inRoomNow(mn) ? "whisper" : "beep", member: mn, name: name || "#" + mn, auto: true } : null; drawFoot(); }
  function drawFoot() { drawFoot0(); drawTrBtn(); }
  function drawFoot0() {
    if (srv.isSrv(st.ch)) {
      const f = srv.foot();
      toBtn.textContent = f.label; input.placeholder = f.placeholder; input.title = T("Enter sends. Up arrow: what you sent before.");
      input.disabled = !st.acct || !!f.disabled; sendBtn.disabled = input.disabled || !!st.sending;
      return;
    }
    const live = liveOf(st.acct), lock = locked();
    if (lock) {
      const away = lock.members.filter((x) => !inRoomNow(x.member));
      toBtn.textContent = "🔒 " + (lock.group ? "👥 " + lock.label : (away.length ? "🔔 " : "🤫 ") + lock.label);
      const names = lock.members.map((x) => x.name).join(", ");
      input.placeholder = !st.acct ? T("Open a game first") : lock.group ? (away.length ? T("Whisper to {0} (a beep to {1})…", names, away.map((x) => x.name).join(", ")) : T("Whisper to {0}…", names))
        : away.length ? T("Beep {0}… (only them)", lock.label) : T("Whisper to {0}… (only them)", lock.label);
      input.title = T("This channel only ever sends to {0}. Open Room or All to talk to the room.", names);
      input.disabled = !st.acct; sendBtn.disabled = input.disabled || !!st.sending;
      return;
    }
    // a beep while they're out of the room, and (0.12.2) a whisper again when they come back in (a pick of "Beep them" stays a beep)
    if (st.to && st.to.auto) st.to.kind = inRoomNow(st.to.member) ? "whisper" : "beep";
    else if (st.to && st.to.kind === "whisper" && !inRoomNow(st.to.member)) st.to.kind = "beep";
    toBtn.textContent = st.to ? (st.to.kind === "whisper" ? "🤫 " : "🔔 ") + st.to.name : live.room ? "🗨️ " + T("Room") : "🔔 " + T("Beep…");
    input.placeholder = !st.acct ? T("Open a game first") : st.to ? (st.to.kind === "whisper" ? T("Whisper to {0}…  (Esc: the room)", st.to.name) : T("Beep {0}…  (Esc: the room)", st.to.name))
      : live.room ? T("Say something…  (* emote, ( OOC)") : T("Not in a room: pick someone to beep");
    input.title = st.to ? T("Enter sends. Esc goes back to the room. Up arrow: what you sent before.") : T("Enter sends. * starts an emote, ( out of character, / a command. Up arrow: what you sent before.");
    input.disabled = !st.acct || (!st.to && !live.room);
    sendBtn.disabled = input.disabled;
  }
  // ── (v0.16) sending in someone else's language ──
  // who a line goes to (the key its language is kept under), and what they've said lately (for the suggestion)
  function sendTarget() {
    if (srv.isSrv(st.ch)) return srv.target();
    const lock = locked(), ms = cur().msgs || [];
    const said = (m) => !m.mine && (m.k === "chat" || m.k === "whisper" || m.k === "beep" || m.k === "emote") && m.text;
    const from = (mn) => ms.filter((m) => said(m) && m.from === mn).slice(-12).map((m) => m.text);
    if (lock && !lock.group) return { key: "p:" + lock.members[0].member, name: lock.label, recent: from(lock.members[0].member), one: true };
    if (lock) return { key: "c:" + st.ch, name: lock.label, recent: ms.filter((m) => said(m) && lock.members.some((x) => x.member === m.from)).slice(-15).map((m) => m.text) };
    if (st.to) return { key: "p:" + st.to.member, name: st.to.name, recent: from(st.to.member), one: true };
    const room = liveOf(st.acct).room || "";
    let at = 0; for (let i = ms.length - 1; i >= 0; i--) if (ms[i].k === "room") { at = i; break; }
    return { key: "room:" + room.slice(0, 60), name: room ? T("the room ({0})", room) : T("the room"), recent: ms.slice(at).filter((m) => said(m) && (m.k === "chat" || m.k === "emote")).slice(-20).map((m) => m.text) };
  }
  const langName = (c) => (window.BccLangs ? BccLangs.full(c) : c);
  const shortName = (c) => (window.BccLangs ? BccLangs.name(c) : c);
  const codeOf = (c) => (window.BccLangs ? BccLangs.short(c) : String(c).toUpperCase());
  function drawTrBtn() {
    const c = tr && tr.conf(), L = tr && tr.langs();
    if (tr && c.on && L === null) tr.refresh();
    const on = !!(tr && c.on && st.acct && (tr.online() || (L && L.length)));
    trBtn.hidden = !on;
    if (!on) return;
    const tg = sendTarget(), lang = c.sendIn[tg.key] || "", g = lang ? "" : tr.guess(tg.recent, tg.one ? 1 : 2);
    trBtn.classList.toggle("on", !!lang); trBtn.classList.toggle("hint", !!g);
    trBtn.textContent = lang ? "🌐 " + codeOf(lang) : g ? "🌐 " + codeOf(g) + "?" : "🌐";
    trBtn.title = lang ? T("What you type to {0} goes in {1} (translated here, on this computer). Click to change.", tg.name, shortName(lang))
      : g ? T("{0} writes in {1}. Click to send yours in {1}.", tg.name.replace(/^./, (x) => x.toUpperCase()), shortName(g))
        : T("What you type goes as you type it. Click to send it to {0} in another language.", tg.name);
  }
  function setSend(key, lang) {
    const t = prefs().translate || {}, c = tr.conf(), sendIn = { ...c.sendIn };
    delete sendIn[key];
    if (lang) sendIn[key] = lang;
    const keys = Object.keys(sendIn); for (const k of keys.slice(0, Math.max(0, keys.length - 100))) delete sendIn[k];
    return act(bcc.ask("chat-prefs", { translate: { ...t, sendIn } }));
  }
  // get what a language needs, and say so
  function getFor(lang, why) {
    if (tr.online()) return;
    const L = tr.langs() || [], pairs = new Map(); for (const x of L) { pairs.set(x.into.pair, x.into); pairs.set(x.out.pair, x.out); }
    const need = (tr.route(tr.conf().to, lang) || []).map((p) => pairs.get(p)).filter((x) => x && !x.got);
    if (!need.length) return;
    for (const x of need) { trGets.set(x.pair, { pair: x.pair, done: 0, size: x.size }); bcc.ask("tr-get", x.pair).then((r) => { if (!r || !r.ok || r.got) { trGets.delete(x.pair); if (r && !r.ok) toast("🌐 " + (r.why || T("It couldn't be got")), 5000); tr.refresh(); } }, () => { trGets.delete(x.pair); tr.refresh(); }); }
    const megs = Math.round(need.reduce((n, x) => n + x.size, 0) / 1048576);
    toast("🌐 " + (why ? T("Getting {0} ({1} MB, once): {2}. The ⚙ → 🌐 Translate list shows how far it is.", shortName(lang), megs, why) : T("Getting {0} ({1} MB, once). The ⚙ → 🌐 Translate list shows how far it is.", shortName(lang), megs)), 6000);
  }
  function pickSendLang(anchor) {
    const c = tr.conf(), tg = sendTarget(), lang = c.sendIn[tg.key] || "", g = tr.guess(tg.recent, tg.one ? 1 : 2), mineL = c.to;
    const pick = (L) => { setSend(tg.key, L); if (L && !tr.can(mineL, L)) getFor(L, T("what you send waits until it's here")); input.focus(); };
    const row = (L) => item((L === lang ? "✓ " : "　") + langName(L) + (tr.can(mineL, L) ? "" : "  · " + T("get it first")) + (L === g ? "  " + T("(they write in it)") : ""), () => pick(L));
    // (v0.17) the ones you use (or have) first, and the rest in a list: 57 rows would bury them
    const all = window.BccLangs ? BccLangs.CODES : [], LGs = tr.langs() || [];
    const near = [...new Set([lang, ...Object.values(c.sendIn), ...c.keep, ...LGs.filter((x) => x.into.got || x.out.got).map((x) => x.code)])].filter((L) => L && all.includes(L) && L !== mineL && L !== g);
    const rest = all.filter((L) => L !== mineL && L !== g && !near.includes(L)).sort((a, b) => shortName(a).localeCompare(shortName(b)));
    popup(anchor, [
      h("div", { class: "chat-menu-head" }, T("What you type to {0} goes in…", tg.name)),
      item((lang ? "　" : "✓ ") + T("As you type it ({0})", shortName(mineL)), () => pick("")),
      g && g !== lang ? row(g) : null,
      near.map(row),
      rest.length ? h("select", { class: "chat-menu-select", onchange: (e) => { const v = e.target.value; if (v) { closeMenu(); pick(v); } } },
        h("option", { value: "" }, T("Another language…")), rest.map((L) => h("option", { value: L }, langName(L)))) : null,
      h("div", { class: "chat-menu-head" }, T("Lines that go translated")),
      item((c.mark ? "☑ " : "☐ ") + T("End them with 🌐 (so they know)"), () => act(bcc.ask("chat-prefs", { translate: { ...(prefs().translate || {}), mark: !c.mark } }))),
      h("div", { class: "muted small chat-menu-note" }, tr.online()
        ? T("Translated by Google, from {0} (your language, in ⚙ → 🌐 Translate). Commands (/…) go as they are; an emote's * and (OOC) brackets stay.", shortName(mineL))
        : T("Translated here, on this computer, from {0} (your language, in ⚙ → 🌐 Translate). Commands (/…) go as they are; an emote's * and (OOC) brackets stay.", shortName(mineL))),
    ], true);
  }
  function pickTarget(anchor) {
    if (srv.isSrv(st.ch)) return;
    const lock = locked();
    if (lock) {
      popup(anchor, [h("div", { class: "chat-menu-head" }, T("This channel sends only to")), lock.members.map((x) => h("div", { class: "chat-menu-item" }, (inRoomNow(x.member) ? "🤫 " : "🔔 ") + x.name + "  #" + x.member)),
        item("🗨️ " + T("Talk to the room instead (opens Room)"), () => pickChan("room"))], true);
      return;
    }
    const d = cur(), dm = st.dms.get(st.acct) || new Map();
    const away = [...dm].filter(([mn]) => !inRoomNow(mn)).reverse();
    const num = h("input", { type: "number", min: "1", placeholder: T("member number"), class: "chat-num" });
    popup(anchor, [
      liveOf(st.acct).room ? item("🗨️ " + T("The room"), () => aim(0)) : null,
      (d.people || []).length ? h("div", { class: "chat-menu-head" }, T("Whisper to")) : null,
      (d.people || []).map((p) => item(p.name + "  #" + p.member, () => aim(p.member, p.name), C.readable(p.color))),
      away.length ? h("div", { class: "chat-menu-head" }, T("Beep")) : null,
      away.map(([mn, name]) => item(name + "  #" + mn, () => aim(mn, name))),
      h("div", { class: "chat-menu-head" }, T("Beep someone by number")),
      h("div", { class: "row" }, num, h("button", { class: "btn sm", onclick: () => { const mn = Number(num.value); if (Number.isInteger(mn) && mn > 0) { closeMenu(); st.to = { kind: "beep", member: mn, name: "#" + mn }; drawFoot(); input.focus(); } } }, T("Beep"))),
    ], true);
  }
  function personMenu(mn, name, anchor) {
    if (!mn) return;
    const p = prefs();
    popup(anchor, [
      h("div", { class: "chat-menu-head" }, name + "  #" + mn),
      inRoomNow(mn) ? item("🤫 " + T("Whisper to them"), () => { aim(mn, name); input.focus(); }) : null,
      item("🔔 " + T("Beep them"), () => { st.to = { kind: "beep", member: mn, name }; drawFoot(); input.focus(); }),
      item("👤 " + T("Their own tab"), () => { let dm = st.dms.get(st.acct); if (!dm) st.dms.set(st.acct, dm = new Map()); dm.set(mn, name); const s = st.shut.get(st.acct); if (s) s.delete(mn); pickChan("p:" + mn); }),
      (p.channels || []).filter((c) => c.priv && !c.people.includes(mn) && c.people.length < 10).map((c) => item("👥 " + T("Add them to {0}", c.name), () => act(bcc.ask("chat-prefs", { channels: p.channels.map((x) => (x.id === c.id ? { ...x, people: [...x.people, mn] } : x)) })))),
      item("👥 " + T("A new private group with them"), () => { const id = "g" + Date.now().toString(36); act(bcc.ask("chat-prefs", { channels: [...(p.channels || []), { id, name: ("Group: " + name).slice(0, 30), people: [mn], words: [], priv: true }] })).then(() => setTimeout(() => pickChan("c:" + id), 300)); }),
      (p.channels || []).some((c) => !c.priv && c.people.length === 1 && c.people[0] === mn) ? null
        : item("📌 " + T("A channel for everything they say"), () => act(bcc.ask("chat-prefs", { channels: [...(p.channels || []), { id: "m" + mn, name: String(name).slice(0, 30), people: [mn], words: [] }] }))),
      h("div", { class: "chat-menu-head" }, T("Their name here")),
      h("div", { class: "row" }, h("input", { type: "color", value: (p.people && p.people[String(mn)]) || colorNow(mn) || "#e0609e", title: T("A colour of your own for their name (only here)"),
        onchange: (e) => act(bcc.ask("chat-prefs", { people: { ...(p.people || {}), [String(mn)]: e.target.value } })) }),
        p.people && p.people[String(mn)] ? h("button", { class: "btn sm", onclick: () => { closeMenu(); const o = { ...p.people }; delete o[String(mn)]; act(bcc.ask("chat-prefs", { people: o })); } }, T("Their own colour")) : h("span", { class: "muted small" }, " " + T("a colour just for them"))),
      (p.muted || []).includes(mn) ? item("👁️ " + T("Show their lines again"), () => act(bcc.ask("chat-prefs", { muted: p.muted.filter((x) => x !== mn) })))
        : item("🙈 " + T("Hide their lines here"), () => act(bcc.ask("chat-prefs", { muted: [...(p.muted || []), mn] }))),
    ]);
  }
  function colorNow(mn) { const x = (cur().people || []).find((q) => q.member === mn); const c = x && String(x.color || ""); return /^#[0-9a-f]{6}$/i.test(c) ? c : ""; }
  const item = (label, fn, color) => h("button", { class: "chat-menu-item", style: color ? "color:" + color : null, onclick: () => { closeMenu(); fn(); } }, label);
  function popup(anchor, items, up) {
    closeMenu();
    const r = anchor.getBoundingClientRect(), rr = root.getBoundingClientRect();
    const m = h("div", { class: "chat-menu" }, items);
    m.style.left = Math.max(4, Math.min(r.left - rr.left, rr.width - 230)) + "px";
    if (up) m.style.bottom = Math.max(4, rr.bottom - r.top + 4) + "px"; else m.style.top = Math.max(4, r.bottom - rr.top + 2) + "px";
    root.append(m); st.menu = m;
    setTimeout(() => document.addEventListener("mousedown", outside), 0);
  }
  function outside(e) { if (st.menu && !st.menu.contains(e.target)) closeMenu(); }
  function closeMenu() { if (st.menu) { st.menu.remove(); st.menu = null; } document.removeEventListener("mousedown", outside); }

  // ── saying things ──
  function grow() { input.style.height = "auto"; input.style.height = Math.min(120, input.scrollHeight) + "px"; input.style.overflowY = input.scrollHeight > 120 ? "auto" : "hidden"; }
  function onKey(e) {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); return; }
    if (e.key === "Escape") { if (st.to && !locked()) { st.to = null; drawFoot(); } closeMenu(); return; }
    if (e.key === "ArrowUp" && st.history.length && (!input.value || st.hi >= 0)) { e.preventDefault(); st.hi = st.hi < 0 ? st.history.length - 1 : Math.max(0, st.hi - 1); input.value = st.history[st.hi]; grow(); return; }
    if (e.key === "ArrowDown" && st.hi >= 0) { e.preventDefault(); st.hi++; if (st.hi >= st.history.length) { st.hi = -1; input.value = ""; } else input.value = st.history[st.hi]; grow(); }
  }
  async function send() {
    const t = input.value.replace(/\s*\n\s*/g, " ").trim();
    if (!t || !st.acct || sendBtn.disabled || st.sending) return;
    // (v0.16) in their language, when one's picked for whoever it goes to
    let say = t;
    const c = tr && tr.conf(), lang = c && c.on ? c.sendIn[sendTarget().key] || "" : "";
    if (lang) {
      st.sending = true; sendBtn.disabled = true;
      let r;
      try { r = await tr.out(t, lang); } finally { st.sending = false; }
      if (!r.ok) {
        if (r.need && r.need.length) getFor(lang, T("your line is still here, to send when it's come"));
        else toast("🌐 " + T("Couldn't put it in {0}: {1}. It wasn't sent.", shortName(lang), r.why), 6000);
        drawFoot(); input.focus(); return;
      }
      if (r.text.length > 1000) { toast("🌐 " + T("It's too long once it's in {0} ({1} letters; the game takes 1000). It wasn't sent.", shortName(lang), r.text.length)); drawFoot(); input.focus(); return; }
      say = r.text;
    }
    if (srv.isSrv(st.ch)) {
      sendBtn.disabled = true;
      try {
        const r = await srv.send(say);
        if (r && r.ok) { st.history.push(t); if (st.history.length > 50) st.history.shift(); st.hi = -1; input.value = ""; grow(); }
        else toast(T("Didn't go: {0}", (r && r.why) || T("no answer")));
      } catch (e) { toast(T("Didn't go: {0}", String(e && e.message || e))); }
      finally { drawFoot(); input.focus(); }
      return;
    }
    const lock = locked();
    if (lock) return sendTo(lock, say, t);
    const o = st.to ? { kind: st.to.kind, to: st.to.member, text: say } : { kind: "room", text: say };
    sendBtn.disabled = true;
    try {
      const r = await bcc.ask("chat-send", st.acct, o);
      if (r && r.ok) { st.history.push(t); if (st.history.length > 50) st.history.shift(); st.hi = -1; input.value = ""; grow(); }
      else toast(T("Didn't go: {0}", (r && r.why) || T("no answer")));
    } catch (e) { toast(T("Didn't go: {0}", String(e && e.message || e))); }
    finally { drawFoot(); input.focus(); }
  }

  // to a person's tab or a private group: a whisper to each (a beep to anyone not in the room), a moment apart so the game
  // never sees a flood; never the room
  async function sendTo(lock, say, t) {
    sendBtn.disabled = true; st.sending = true;
    const bad = []; let went = 0;
    try {
      for (const [i, x] of lock.members.slice(0, 10).entries()) {
        if (i) await new Promise((r) => setTimeout(r, 350));
        try {
          const r = await bcc.ask("chat-send", st.acct, { kind: inRoomNow(x.member) ? "whisper" : "beep", to: x.member, text: say });
          if (r && r.ok) went++; else bad.push(x.name + ": " + ((r && r.why) || T("no answer")));
        } catch (e) { bad.push(x.name + ": " + String(e && e.message || e)); }
      }
      if (went) { st.history.push(t); if (st.history.length > 50) st.history.shift(); st.hi = -1; input.value = ""; grow(); }
      if (bad.length) toast(went ? T("Didn't reach {0}", bad.join("; ")) : T("Didn't go: {0}", bad.join("; ")));
    } finally { st.sending = false; drawFoot(); input.focus(); }
  }

  // ── search ──
  let findTimer = 0;
  function findSoon() { clearTimeout(findTimer); findTimer = setTimeout(find, 300); }
  async function find() {
    const q = findBox.value.trim(); st.q = q;
    if (q.length < 2 || !st.acct) { st.found = null; drawSearch(); return; }
    try { st.found = await bcc.ask("chat-search", st.acct, q); } catch (e) { st.found = []; }
    if (st.q === q) drawSearch();
  }
  function drawSearch() {
    el.search.hidden = !st.searching;
    if (!st.searching) return;
    const d = cur(), f = st.found;
    put(el.search, h("div", { class: "row" }, findBox, h("button", { class: "icon", title: T("Close the search"), onclick: () => { st.searching = false; drawSearch(); drawHead(); } }, "×")),
      f == null ? h("div", { class: "muted small" }, T("Two letters or more. Finds names and words, in what's here and in the chat log (if it's on)."))
        : f.length ? h("div", { class: "chat-results" }, f.map((m) => { const x = line(m, d); x.prepend(h("span", { class: "chat-date" }, new Date(m.t).toLocaleDateString() + " ")); return x; }))
          : h("div", { class: "muted small" }, T("Nothing found.")));
  }

  // ── settings (v0.9.1: in parts, with the look, the channels and the people; Laynie, Dec 27: "additional settings like
  // hiding certain channels, choosing colors, some customization options") ──
  function drawGear() {
    el.gear.hidden = !st.gear;
    if (!st.gear) return;
    const p = prefs(), set = (o) => act(bcc.ask("chat-prefs", o));
    const tick = (on, label, o) => h("label", { class: "tick" }, h("input", { type: "checkbox", checked: !!on, onchange: (e) => set(o(e.target.checked)) }), " " + label);
    const part = (id, title, kids) => h("details", { class: "chat-part", "data-part": id, open: st.parts.has(id) || null, ontoggle: (e) => { if (e.target.open) st.parts.add(id); else st.parts.delete(id); } }, h("summary", null, title), h("div", { class: "chat-part-body" }, kids));
    const cName = h("input", { placeholder: T("Channel name"), maxlength: "30" }), cWords = h("input", { placeholder: T("#numbers (and words), commas between") });
    const cKind = h("select", { title: T("What kind of channel") }, h("option", { value: "priv" }, "🔒 " + T("Private group")), h("option", { value: "watch" }, "📌 " + T("Watch")));
    const colors = p.colors || {};
    const theme = Object.entries(C.THEMES).find(([, t]) => C.COLOR_KEYS.every(([k]) => (t[k] || "") === (colors[k] || "")));
    const swatch = (k, label) => h("div", { class: "chat-swatch" },
      h("input", { type: "color", value: colors[k] || defaultColor(k), title: label, onchange: (e) => set({ colors: { ...colors, [k]: e.target.value } }) }),
      h("span", { class: "grow" }, label),
      colors[k] ? h("button", { class: "icon", title: T("Back to the usual"), onclick: () => { const o = { ...colors }; delete o[k]; set({ colors: o }); } }, "↺") : null);
    const hidden = new Set(p.hidden || []);
    const muted = p.muted || [], named = Object.entries(p.people || {});
    const keep = el.gear.scrollTop;   // (drawn again where you were)
    setTimeout(() => { el.gear.scrollTop = keep; }, 0);
    const nameOf = (mn) => { const x = (cur().people || []).find((q) => q.member === mn); if (x) return x.name; for (const dm of st.dms.values()) if (dm.has(mn)) return dm.get(mn); return ""; };
    put(el.gear,
      part("look", "🎨 " + T("Look"), [
        h("div", { class: "row" }, T("Theme") + " ", h("select", { onchange: (e) => { const t = C.THEMES[e.target.value]; if (t) set({ colors: { ...t } }); } },
          !theme ? h("option", { value: "", selected: true }, T("Your own colours")) : null,
          Object.keys(C.THEMES).map((n) => h("option", { value: n, selected: theme && theme[0] === n }, T(n))))),
        h("div", { class: "chat-swatches" }, C.COLOR_KEYS.map(([k, label]) => swatch(k, T(label)))),
        h("div", { class: "row" }, T("Text size") + " ", h("select", { onchange: (e) => set({ font: Number(e.target.value) }) }, [12, 13, 14, 15, 16, 18, 20, 22].map((n) => h("option", { value: String(n), selected: p.font === n }, String(n))))),
        tick(p.nameColors !== false, T("Names in each person's own colour from the game"), (v) => ({ nameColors: v })),
        tick(!!p.badges, T("Badges by names (owner 👑, lover 💞, keyholder 🔑, yours ⛓️, friend ⭐, the farm girl 🌾)"), (v) => ({ badges: v })),
        tick(p.times, T("The time of each line"), (v) => ({ times: v })),
        p.times ? h("div", { class: "row" }, T("Clock") + " ", h("select", { onchange: (e) => set({ clock: e.target.value }) }, h("option", { value: "24", selected: p.clock !== "12" }, T("24 hours (21:05)")), h("option", { value: "12", selected: p.clock === "12" }, T("12 hours (9:05pm)")))) : null,
        tick(p.compact, T("Compact lines (more on the screen)"), (v) => ({ compact: v })),
      ]),
      part("chans", "🗂️ " + T("Channels"), [
        h("div", { class: "muted small" }, T("Which channel buttons show (All always does; the lines still come in, and All still has them):")),
        h("div", { class: "chat-ticks" }, C.CHANNELS.filter((c) => c.id !== "all").map((c) => tick(!hidden.has(c.id), c.icon + " " + T(c.name), (v) => ({ hidden: v ? [...hidden].filter((x) => x !== c.id) : [...hidden, c.id] })))),
        tick(p.enter !== false, T("Show comings and goings (someone entered, left)"), (v) => ({ enter: v })),
        h("div", { class: "chat-menu-head" }, T("Your own channels")),
        h("div", { class: "muted small" }, T("🔒 A private group: what you send in it is whispered to each of its people (a beep to anyone not in the room), and it shows only your whispers and beeps with them. 📌 A watch channel: lines from some people, or saying some words; you talk to the room from it.")),
        (p.channels || []).map((c) => h("div", { class: "row" }, (c.priv ? "🔒 " : "📌 ") + c.name + " ",
          c.priv ? h("span", { class: "grow" }, c.people.map((mn) => h("span", { class: "chat-who" }, nameFor(mn), c.people.length > 1 ? h("i", { class: "x", title: T("Take them out of this group"), onclick: () => set({ channels: p.channels.map((x) => (x.id === c.id ? { ...x, people: x.people.filter((n) => n !== mn) } : x)) }) }, "×") : null)))
            : h("span", { class: "muted small grow" }, describe(c)),
          h("button", { class: "btn sm", onclick: () => set({ channels: p.channels.filter((x) => x.id !== c.id) }) }, T("Remove")))),
        h("div", { class: "row" }, cKind, cName, cWords, h("button", { class: "btn sm", onclick: () => {
          const name = cName.value.trim(), bits = cWords.value.split(",").map((x) => x.trim()).filter(Boolean), priv = cKind.value === "priv";
          const people = bits.filter((b) => /^#?\d+$/.test(b)).map((b) => Number(b.replace("#", ""))), words = bits.filter((b) => !/^#?\d+$/.test(b));
          if (priv && !people.length) { toast(T("A private group needs #member numbers (or click a name in the chat: A new private group with them)")); return; }
          if (!name || !(people.length || words.length)) { toast(T("A name, and some words or #member numbers")); return; }
          set({ channels: [...(p.channels || []), { id: "c" + Date.now().toString(36), name, people: people.slice(0, 10), words: priv ? [] : words, priv }] });
        } }, T("Add"))),
        h("label", null, T("Light up lines with these words (your name always does), commas between:"), h("input", { value: (p.words || []).join(", "), onchange: (e) => set({ words: e.target.value.split(",") }) })),
      ]),
      part("people", "👥 " + T("People"), [
        h("div", { class: "muted small" }, T("Click a name in the chat for these: a colour just for them, or hiding their lines here (only here; it changes nothing in the game).")),
        named.length ? h("div", { class: "chat-menu-head" }, T("Names in your colours")) : null,
        named.map(([mn, c]) => h("div", { class: "row" }, h("span", { class: "chat-dot", style: "background:" + c }), h("span", { class: "grow" }, (nameOf(Number(mn)) || "") + " #" + mn),
          h("button", { class: "btn sm", onclick: () => { const o = { ...p.people }; delete o[mn]; set({ people: o }); } }, T("Their own colour")))),
        muted.length ? h("div", { class: "chat-menu-head" }, T("Lines hidden here")) : null,
        muted.map((mn) => h("div", { class: "row" }, h("span", { class: "grow" }, "🙈 " + (nameOf(mn) || "") + " #" + mn), h("button", { class: "btn sm", onclick: () => set({ muted: muted.filter((x) => x !== mn) }) }, T("Show again")))),
        !named.length && !muted.length ? h("div", { class: "muted small" }, T("Nobody yet.")) : null,
      ]),
      part("game", "🖥️ " + T("The game and sending"), [
        mode === "phone" ? null : tick(p.hideGame !== false, T("While this is open, hide the game's own chat and give the room its space (its buttons stay, above the room)"), (v) => ({ hideGame: v })),
        mode === "dock" ? tick(p.follow, T("Show the chat of the tab I'm on"), (v) => ({ follow: v })) : null,
        tick(p.withRoom, T("Beeps I send from here say which room I'm in"), (v) => ({ withRoom: v })),
        tick(p.farWhisper !== false, T("Whisper and be whispered across a map room, with others on the BC Client who have this on too (gags and rules still apply; being deafened still counts)"), (v) => ({ farWhisper: v })),
      ]),
      tr ? part("tr", "🌐 " + T("Translate"), trPart(p, set, tick)) : null,
      part("srv", "🏠 " + T("Servers"), [
        h("label", null, T("Pictures and films from links on chat servers"), h("select", { onchange: (e) => set({ media: e.target.value }) },
          [["trusted", T("Show them from sites people share on (Imgur, Giphy, Tenor, RedGIFs, Discord…); the rest on a click")], ["all", T("Show them from any site")], ["click", T("Only when I click")]]
            .map(([v, t]) => h("option", { value: v, selected: (p.media || "trusted") === v }, t)))),
        h("div", { class: "muted small" }, T("Showing a picture tells the site it's on that someone's looking (like opening it in a browser would).")),
      ]),
      mode === "phone" ? h("p", { class: "muted small" }, T("On a phone the chat keeps the last lines while the game is open (no log on the phone; the computer client keeps one).")) : part("log", "📜 " + T("Chat log"), [
        tick(p.log, T("Keep a chat log on this computer (a file a day, for search; never sent anywhere)"), (v) => ({ log: v })),
        h("div", { class: "row" }, T("Keep it") + " ", h("select", { onchange: (e) => set({ keepDays: Number(e.target.value) }) }, [7, 30, 90, 365].map((n) => h("option", { value: String(n), selected: p.keepDays === n }, T.n(n, "{0} day", "{0} days")))),
          h("button", { class: "btn sm", onclick: () => act(bcc.ask("chat-folder", st.acct)) }, T("Open the log folder"))),
      ]),
      h("p", { class: "muted small" }, T("Lines are read from what your game shows, so a gagged voice stays garbled and a name the game hides stays hidden. What you send goes through the game's own chat box or beep, so gags and rules still apply.")));
  }
  // (v0.15) the 🌐 Translate part of the settings: on or off, your language, and the languages on this computer
  // (v0.17) and how: online (Google, the default; nothing to get) or on this computer (the languages you have or
  // added, with an "Add a language…" list rather than a row for each of the 57); and a warning when another translator
  // add-on is on for this account, since it would translate what's sent from here again
  let trOthers = { acct: "", list: [], at: 0 }, trKeyInfo = null, trKeyAsked = 0;
  function trPart(p, set, tick) {
    const t = p.translate || {}, to = t.to || (window.BccI18n && BccI18n.lang()) || "en", LG = window.BccLangs, L = tr.langs(), how = ["local", "deepl", "microsoft"].includes(t.how) ? t.how : "online";
    const keep = Array.isArray(t.keep) ? t.keep : [];
    const MB = (n) => (n / 1048576).toFixed(n < 10485760 ? 1 : 0) + " MB";
    const conf = (o) => set({ translate: { ...t, to, ...o } });
    const codes = LG ? LG.CODES.slice().sort((a, b) => (a === "en" ? -1 : b === "en" ? 1 : LG.name(a).localeCompare(LG.name(b)))) : ["en"];
    const phone = Array.isArray(L) && !L.length;   // (a phone: Google only)
    const online = how !== "local" || phone;
    if (st.acct && (trOthers.acct !== st.acct || Date.now() - trOthers.at > 30000)) {
      trOthers = { acct: st.acct, list: trOthers.acct === st.acct ? trOthers.list : [], at: Date.now() };
      const was = trOthers;
      bcc.ask("tr-others", st.acct).then((l) => { const list = Array.isArray(l) ? l.map(String) : [], ch = JSON.stringify(list) !== JSON.stringify(was.list); was.list = list; if (ch && st.gear) drawGear(); }, () => {});
    }
    const out = [
      h("div", { class: "muted small" }, T("Lines people write in another language, shown in yours (🌐 by them; click it for what they wrote), and a 🌐 by Send to write to someone in theirs.")),
      tick(t.on, T("Translate chat"), (v) => ({ translate: { ...t, on: v, to } })),
      h("div", { class: "row" }, T("My language") + " ", h("select", { onchange: (e) => { e.target.blur(); conf({ to: e.target.value }); } },
        codes.map((c) => h("option", { value: c, selected: c === to }, LG ? LG.full(c) : c)))),
      phone ? null : h("div", { class: "row" }, T("Translate with") + " ", h("select", { onchange: (e) => { e.target.blur(); conf({ how: e.target.value }); } },
        h("option", { value: "online", selected: how === "online" }, T("Google, online (nothing to download)")),
        h("option", { value: "deepl", selected: how === "deepl" }, T("DeepL, with your own key")),
        h("option", { value: "microsoft", selected: how === "microsoft" }, T("Microsoft, with your own key")),
        h("option", { value: "local", selected: how === "local" }, T("This computer (private; a download a language)")))),
      h("div", { class: "muted small" }, how === "local" && !phone
        ? T("Mozilla's translator (the one Firefox uses) does it here, on this computer: the chat never goes anywhere to be translated. Each language is a download, once, from Firefox's own files, only when you click Read or Write.")
        : how === "deepl" || how === "microsoft" ? T("Only lines in another language go (Firefox's language spotter tells which, right here), so chat in your own language never leaves. A language {0} can't do, and lines once its month's allowance is used up, go to Google instead (the 🌐 on the line says who did it).", how === "deepl" ? "DeepL" : "Microsoft")
        : T("Only lines in another language go to Google to be translated (Firefox's language spotter tells which, right here), so chat in your own language never leaves. It's Google's free route, the one most BC translator add-ons use; if Google asks for a rest, lines are translated again a minute later.")),
      phone ? null : trKeyRows(how),
      tick(t.auto !== false, T("Translate them as they come (off: a 🌐 button by each, to translate it when you want)"), (v) => ({ translate: { ...t, to, auto: v } })),
      tick(t.mark !== false, T("End lines I send translated with 🌐, so they know it's a translation"), (v) => ({ translate: { ...t, to, mark: v } })),
    ];
    if (trOthers.acct === st.acct && trOthers.list.length) out.push(h("div", { class: "chat-trwarn small" }, "⚠ " + T.n(trOthers.list.length, "{1} also translates chat on this account. What you send translated from here goes through the game's chat box, where it can be translated again: turn its sending translation off while you use the 🌐 by Send.",
      "{1} also translate chat on this account. What you send translated from here goes through the game's chat box, where it can be translated again: turn its sending translation off while you use the 🌐 by Send.", trOthers.list.join(" " + T("and") + " "))));
    if (online) return out;
    if (L === null) { tr.refresh(); out.push(h("div", { class: "muted small" }, T("Looking at what's on this computer…"))); return out; }
    // a row a language you have (or added): reading it (its lines in yours) and writing it (yours in it), through English
    const pairs = new Map(); for (const x of L) { pairs.set(x.into.pair, x.into); pairs.set(x.out.pair, x.out); }
    const said = new Set(Object.values(t.sendIn || {}));
    const busyP = (x) => x.busy || trGets.has(x.pair);
    const listed = L.filter((x) => [x.into, x.out].some((y) => y.got || y.old || busyP(y)) || keep.includes(x.code) || said.has(x.code)).map((x) => x.code);
    const rows = (to === "en" ? [] : ["en"]).concat(listed.sort((x, y) => shortName(x).localeCompare(shortName(y)))).filter((c) => c !== to);
    const via = (from, into) => (tr.route(from, into) || []).map((k) => pairs.get(k)).filter(Boolean);
    const own = (c) => (c === "en" ? ["en_" + to, to + "_en"] : [c + "_en", "en_" + c]).map((k) => pairs.get(k)).filter((x) => x && (x.got || x.old));
    out.push(h("div", { class: "chat-menu-head" }, T("Languages (read: their lines in {0}; write: yours in theirs, with 🌐 by Send)", shortName(to))));
    let used = 0; for (const x of pairs.values()) if (x.got) used += x.size;
    const cell = (ps, word) => {
      const miss = ps.filter((x) => !x.got), busy = ps.filter(busyP), old = miss.some((x) => x.old);
      if (busy.length) return h("span", { class: "muted small chat-trcell", "data-trget": busy.map((x) => x.pair).join(" ") }, T("Getting…"));
      if (!miss.length) return h("span", { class: "muted small chat-trcell" }, "✓ " + word);
      return h("button", { class: "btn sm chat-trcell", title: (old ? T("A newer, better version.") + " " : "") + T("Downloads {0} from Firefox's own files (Mozilla), checked against its fingerprint", miss.map((x) => x.pair.split("_").map(shortName).join(" → ")).join(" " + T("and") + " ")), onclick: () => {
        for (const x of miss) {
          trGets.set(x.pair, { pair: x.pair, done: 0, size: x.size });
          bcc.ask("tr-get", x.pair).then((r) => { if (!r || !r.ok || r.got) { trGets.delete(x.pair); if (r && !r.ok) toast("🌐 " + (r.why || T("It couldn't be got")), 5000); tr.refresh(); } },
            (e) => { trGets.delete(x.pair); toast("🌐 " + ((e && e.message) || e), 5000); tr.refresh(); });
        }
        drawGear();
      } }, (old ? T("Update {0}", word) : word.replace(/^./, (x) => x.toUpperCase())) + " · " + MB(miss.reduce((n, x) => n + x.size, 0)));
    };
    for (const c of rows) {
      const rd = via(c, to), wr = via(to, c), all = [...rd, ...wr], busy = all.filter(busyP), mine = own(c);
      const unkeep = () => { if (keep.includes(c)) conf({ keep: keep.filter((k) => k !== c) }); };
      out.push(h("div", { class: "row chat-trrow" }, h("span", { class: "grow" }, langName(c)),
        cell(rd, T("read")), cell(wr, T("write")),
        busy.length ? h("button", { class: "btn sm", onclick: () => { for (const x of busy) act(bcc.ask("tr-cancel", x.pair)); } }, T("Stop")) : null,
        mine.length && !busy.length ? h("button", { class: "icon", title: c === "en" ? T("Remove it from this computer ({0}): every other language needs it too", MB(mine.filter((x) => x.got).reduce((n, x) => n + x.size, 0))) : T("Remove it from this computer ({0})", MB(mine.filter((x) => x.got).reduce((n, x) => n + x.size, 0))), onclick: () => { for (const x of mine) act(bcc.ask("tr-drop", x.pair)); unkeep(); } }, "🗑")
          : !busy.length && keep.includes(c) ? h("button", { class: "icon", title: T("Take it off this list"), onclick: unkeep }, "✕") : h("span", { class: "chat-trbin" })));
    }
    const more = codes.filter((c) => c !== to && c !== "en" && !rows.includes(c));
    if (more.length) out.push(h("div", { class: "row" }, h("select", { onchange: (e) => { const v = e.target.value; e.target.blur(); if (v) conf({ keep: [...keep, v] }); } },
      h("option", { value: "" }, T("Add a language…")), more.map((c) => h("option", { value: c }, LG ? LG.full(c) : c)))));
    if (to !== "en") out.push(h("div", { class: "muted small" }, T("Every language goes through English, so the others also take English ↔ {0} (got once, for all of them).", shortName(to))));
    out.push(h("div", { class: "muted small" }, used ? T("On this computer: {0}. A language holds 150-450 MB of memory while it's in use; the translator lets go of it after 10 quiet minutes.", MB(used)) : T("None on this computer yet.")));
    return out;
  }
  // (v0.18) your own key for DeepL or Microsoft: kept locked by the client (never shown again in full), a Test button
  // that sends one made-up line through it alone, and how to get one
  function trKeyRows(how) {
    if (how !== "deepl" && how !== "microsoft") return null;
    if (!trKeyInfo || Date.now() - trKeyAsked > 60000) {
      trKeyAsked = Date.now();
      bcc.ask("tr-key-info").then((i) => { const was = JSON.stringify(trKeyInfo); trKeyInfo = i && typeof i === "object" ? i : {}; if (was !== JSON.stringify(trKeyInfo) && st.gear) drawGear(); }, () => {});
    }
    const NAME = how === "deepl" ? "DeepL" : "Microsoft", ki = trKeyInfo && trKeyInfo[how];
    const SAMPLE = "Good morning, how are you?";   // (Test's own line, which goes in English)
    const keyIn = h("input", { type: "password", class: "chat-trkey", placeholder: T("Paste your {0} key", NAME), autocomplete: "off", spellcheck: "false" });
    const regIn = how === "microsoft" ? h("input", { type: "text", class: "chat-trregion", placeholder: T("Region (like westeurope)"), value: (ki && ki.region) || "", autocomplete: "off", spellcheck: "false" }) : null;
    const save = (key, region) => bcc.ask("tr-key-set", how, key, region).then((r) => {
      if (r && r.ok) { trKeyInfo = r.info || trKeyInfo; toast("🌐 " + (key ? T("Your {0} key is kept, locked on this computer. Try Test.", NAME) : T("Your {0} key is gone from this computer.", NAME)), 5000); drawGear(); }
      else toast("🌐 " + ((r && r.why) || T("It wasn't kept")), 6000);
    }, (e) => toast("🌐 " + ((e && e.message) || e), 6000));
    return [
      h("div", { class: "row chat-trkeyrow" }, h("span", { class: "grow" }, ki ? T("Your {0} key: ••••{1}", NAME, ki.tail) + (how === "deepl" ? (ki.free ? " " + T("(free plan)") : " (Pro)") : ki.region ? " (" + ki.region + ")" : "") : T("No {0} key yet: lines go to Google till there is.", NAME)),
        ki ? h("button", { class: "btn sm", title: T("Sends one made-up line ({0}) to {1} alone, into German", SAMPLE, NAME), onclick: (e) => {
          const b = e.currentTarget; b.disabled = true; b.textContent = T("Testing…");
          bcc.ask("tr-key-test", how).then((r) => toast(r && r.ok ? "🌐 ✓ " + T("{0} works: “{1}” → “{2}”", NAME, SAMPLE, r.text) : "🌐 ✗ " + ((r && r.why) || T("it didn't answer")), 7000), (er) => toast("🌐 ✗ " + ((er && er.message) || er), 7000))
            .then(() => { b.disabled = false; b.textContent = T("Test"); });
        } }, T("Test")) : null,
        ki ? h("button", { class: "btn sm", onclick: () => save("", "") }, T("Remove")) : null),
      h("div", { class: "row" }, keyIn, regIn, h("button", { class: "btn sm", onclick: () => { const k = keyIn.value.trim(); if (!k) { keyIn.focus(); return; } save(k, regIn ? regIn.value.trim() : ""); keyIn.value = ""; } }, ki ? T("Replace") : T("Save"))),
      h("div", { class: "muted small" }, how === "deepl"
        ? T("DeepL's free API plan gives 500,000 characters a month (a lot of chat). Make one at deepl.com/pro-api (DeepL asks for a card to check it's you), then copy the key from your account's API Keys page. It's kept locked on this computer and only ever goes to DeepL. On the free plan, DeepL may keep what it translates for a while; its paid plan doesn't.")
        : T("Microsoft's free tier gives 2 million characters a month. In the Azure portal, make a Translator resource on the free (F0) plan; its Keys and Endpoint page has the key and its region (put the region in too). It's kept locked on this computer and only ever goes to Microsoft.")),
    ];
  }
  // the usual colour of each kind, for the colour pickers (the stylesheet has the same)
  function defaultColor(k) { return { bg: "#211b25", text: "#ece6ef", emote: "#e8c8f0", action: "#b9a6c6", whisper: "#f0a8e4", beep: "#f3d08a", ooc: "#a99bb3", farm: "#b8d4a0", system: "#8f8398", mention: "#e0609e" }[k] || "#ece6ef"; }
  // put the chosen colours on the panel
  function applyLook(p) {
    const colors = p.colors || {};
    for (const [k] of C.COLOR_KEYS) { if (colors[k]) root.style.setProperty("--c-" + k, colors[k]); else root.style.removeProperty("--c-" + k); }
    root.classList.toggle("compact", !!p.compact);
    root.classList.toggle("light", C.isLight(bgOf(p)));
  }

  // ── the header ──
  function drawHead() {
    // (0.12.1) not while its list is open or being chosen from: a busy room redraws this several times a second, and the
    // open list was swapped out from under the pick (it then never took)
    const fa = document.activeElement; if (fa && fa.classList && fa.classList.contains("chat-acct") && el.head.contains(fa)) return;
    const accts = openAccts();
    const sel = h("select", { class: "chat-acct", title: T("Whose chat"), onchange: (e) => { e.target.blur(); switchAcct(e.target.value); st.pinned = true; loadAndDraw(); } },
      accts.length ? accts.map((a) => h("option", { value: a.id, selected: a.id === st.acct }, a.label + (a.live.room ? " · " + a.live.room : ""))) : h("option", { value: "" }, T("No game open")));
    // (v0.14) on a phone the chat covers the game: the way back to it comes first
    put(el.head, mode === "phone" ? h("button", { class: "icon chat-back", title: T("Back to the game"), onclick: () => act(bcc.ask("chat-hide")) }, "⬅") : null, sel, h("span", { class: "grow" }),
      h("button", { class: "icon" + (st.searching ? " on" : ""), title: T("Search this account's chat (and its log)"), onclick: () => { st.searching = !st.searching; drawSearch(); drawHead(); if (st.searching) findBox.focus(); } }, "🔍"),
      h("button", { class: "icon" + (st.gear ? " on" : ""), title: T("Chat settings"), onclick: () => { st.gear = !st.gear; drawGear(); drawHead(); } }, "⚙"),
      mode === "phone" ? null : mode === "dock" ? h("button", { class: "icon", title: T("Into a window of its own"), onclick: () => act(bcc.ask("chat-pop", st.acct)) }, "⇱")
        : h("button", { class: "icon", title: T("Back beside the game, in the client's window"), onclick: () => act(bcc.ask("chat-dock")) }, "⇲"),
      mode === "dock" ? h("button", { class: "icon", title: T("Hide the chat"), onclick: () => act(bcc.ask("chat-prefs", { dock: false })) }, "×") : null);
  }

  // ── data ──
  async function load(acct) {
    if (!acct || st.data.has(acct) || st.loading.has(acct)) return;
    st.loading.add(acct);
    try {
      const r = await bcc.ask("chat-get", acct);
      st.data.set(acct, { msgs: (r && r.msgs) || [], people: (r && r.people) || [], me: r && r.me, room: (r && r.room) || "" });
      for (const m of st.data.get(acct).msgs) noteDm(acct, m);
      const top = st.data.get(acct).msgs.slice(-1)[0];
      if (top) for (const c of channels()) if (!st.seen.has(acct + "|" + c.id)) st.seen.set(acct + "|" + c.id, nOf(top));
    } catch (e) { /* the client's still starting */ }
    st.loading.delete(acct);
  }
  async function loadAndDraw() { await Promise.all([load(st.acct), srv.loadAll(st.acct)]); drawAll(); tell(); }
  // (v0.9.1) tell the client whose chat is up here, so that game hides its own and the room takes the space
  let told = null;
  function tell() {
    const showing = (mode !== "dock" || !root.hidden) && st.acct ? st.acct : "";
    if (showing === told) return;
    told = showing;
    bcc.ask("chat-showing", showing).catch(() => { told = null; });
  }
  function drawAll() { drawHead(); drawChans(); drawList(); drawFoot(); drawGear(); drawSearch(); srv.drawWatch(); }
  bcc.onChat((acct, d) => {
    const x = st.data.get(acct); if (!x) return;
    const fresh = Array.isArray(d.msgs) ? d.msgs : [];
    x.msgs.push(...fresh); if (x.msgs.length > KEEP) x.msgs.splice(0, x.msgs.length - KEEP);
    if (Array.isArray(d.people)) x.people = d.people;
    if (d.me) x.me = d.me;
    if (typeof d.room === "string") x.room = d.room;
    for (const m of fresh) noteDm(acct, m);
    if (acct === st.acct) { appendLines(fresh); drawFoot(); }
  });

  // the client's state moved: which games are open, which tab is up, the chat settings
  // (0.12.4) to another account's chat: who you were whisperin' to here is kept for when you come back (it went back to the
  // room every time you looked at another tab)
  function switchAcct(a) {
    if (st.acct) st.toBy.set(st.acct, st.to);
    st.acct = a;
    st.to = st.toBy.get(a) || null;
  }
  function refresh() {
    if (!S) return;
    const p = prefs();
    root.style.setProperty("--chat-font", (p.font || 14) + "px");
    applyLook(p);
    // (a change to how lines look, or which show, draws them again)
    const look = JSON.stringify([p.hidden, p.colors, p.people, p.muted, p.nameColors, p.enter, p.badges, p.clock, p.times, p.words, p.farm, p.channels, p.media, p.translate, T.lang()]);
    const relook = look !== st.look; st.look = look;
    const open = openAccts().map((a) => a.id), active = S.tabs && S.tabs.active;
    if (active !== st.lastTab) { st.lastTab = active; st.pinned = false; }
    // (0.12.1) back beside the game after a window of its own: follow the tab again, not a pick from before it popped out
    if (mode === "dock") { const win = !!S.chatWin; if (st.lastWin && !win) st.pinned = false; st.lastWin = win; }
    let want = st.acct;
    if (!want && st.first) { want = st.first; st.first = ""; }
    if (mode === "dock" && p.follow && !st.pinned && open.includes(active)) want = active;
    if (!open.includes(want)) want = open.includes(active) ? active : open[0] || "";
    if (want !== st.acct) { switchAcct(want); loadAndDraw(); return; }
    if (relook) { if (!channels().some((c) => c.id === st.ch)) st.ch = "all"; drawList(); }
    // (the settings drawn again too, unless you're typing in one of its boxes)
    const a = document.activeElement, typing = el.gear.contains(a) && a.matches && a.matches("textarea, select, input:not([type=checkbox]):not([type=color])");
    drawHead(); drawChans(); drawFoot(); if (st.gear && !typing) drawGear();
    tell();
  }
  return { refresh, tell, focus: () => input.focus() };
}
