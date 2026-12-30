// (v0.10) Player-hosted chat servers in the chat panel: a 🏠 button for each server this account is in (its channels,
// its people, private messages), and the 🏠 Servers page (host one, ask to join one). The client does the talking
// (servers.js); this only draws and asks.
// (v0.13) Files from your own computer: 📎, dropped on the lines, or a picture pasted in the box. A little picture of it
// goes with its line; the file itself only when someone opens it.
/* global h, put, bcc, toast, act, BccMedia, BccPlayers, T, document */
"use strict";

function createSrvView(x) {
  // x: { st, el, input, prefs, popup, item, closeMenu, hhmm, linkify, words (v0.15: linkify, translated when it's another language),
  //      mine (v0.16: your own line, 🌐 when it went translated), redraw, drawChans }
  const st = x.st;
  st.srv = new Map();     // account -> { list, hosting }
  st.srvData = new Map(); // "acct|host" -> what servers.js says about it (view, lines, dms…)
  st.sch = new Map();     // "acct|host" -> the channel open in it ("general", or "dm:<member>")
  st.sseen = new Map();   // "acct|host|channel" -> the last line number seen there
  st.smembers = false;
  st.shown = new Set();   // (v0.11) links clicked to show here
  st.found = new Map();   // page link -> the film's own file, looked up ({ url, note, pic, choices, embed } or { busy })
  st.picked = new Map();  // page link -> the film picked from several (an archive.org item, a Pixeldrain list)
  st.boxPick = null;      // the 📺 box's link turned out to hold several films: { ch, note, choices }
  st.watchBox = false;    // the "watch a film together" box open in the server's bar
  st.files = new Map();   // (v0.13) "acct|host|id" -> a shared file opened here: { got, size, busy, ready, url, failed, tried }
  st.fdraft = null;       // (v0.13) a file about to be shared: { acct, host, ch, id, name, size, kind, url, keepOk, keep, thumb, w, h, dur, busy }

  const isSrv = (id) => typeof id === "string" && id.startsWith("s:");
  const hostOf = (id) => Number(String(id).slice(2)) || 0;
  const key = (host) => st.acct + "|" + host;
  const data = (host) => st.srvData.get(key(host)) || null;
  const chOf = (host) => st.sch.get(key(host)) || "general";
  const mine = (host) => { const d = data(host); return d && d.view && d.view.me ? d.view.me : { role: "" }; };
  const isMod = (host) => /^(host|mod)$/.test(mine(host).role);
  const STATUS = { in: "🏠", hello: "⏳", waiting: "⏳", dialing: "⏳", knocking: "⏳", off: "⚪", no: "⛔" };
  const ABOUT = {
    dialing: T.k("Getting ready to say hello…"), knocking: T.k("Saying hello to the host, through the game…"), hello: T.k("Connected: being let in…"),
    waiting: T.k("Asked to join: waiting for the host or a moderator to let you in."), off: T.k("Not connected right now."), no: "",
  };
  // a colour for a name that stays the same (the game's own colours don't travel to servers)
  const nameColor = (mn) => "hsl(" + ((Number(mn) * 137) % 360) + " 60% 72%)";

  // ── data ──
  async function loadList(acct) {
    try { const r = await bcc.ask("srv-list", acct); st.srv.set(acct, r || { list: [], hosting: null }); } catch (e) { /* still starting */ }
  }
  async function loadOne(acct, host) {
    try { const r = await bcc.ask("srv-get", acct, host); if (r) st.srvData.set(acct + "|" + host, r); else st.srvData.delete(acct + "|" + host); } catch (e) { /* fine */ }
  }
  async function loadAll(acct) {
    await loadList(acct);
    const s = st.srv.get(acct);
    if (s) await Promise.all(s.list.map((l) => loadOne(acct, l.host)));
  }
  bcc.onSrv(async (d) => {
    if (d && d.door) { st.door = d.door; if (st.smembers) x.redraw(); return; }   // (v0.14) the second way in changed
    if (!d || !d.acct) return;
    if (d.file) { fileNews(d); return; }   // (v0.13) a file coming in, piece by piece
    // (v0.20) whichever account the window's on: a host shouldn't miss someone asking, or knocking
    if (d.ask) toast("🏠 " + T("{0} #{1} asks to join your server", d.ask.name || T("Someone"), d.ask.member), 8000);
    if (d.knock) toast("🚪 " + T("{0} #{1} is knocking at your server: connecting…", d.knock.name || T("Someone"), d.knock.member), 6000);
    if (d.dm && d.acct === st.acct && !(st.ch === "s:" + d.host && chOf(d.host) === "dm:" + d.dm.from)) toast("✉️ " + T("A private message from {0}", d.dm.name || "#" + d.dm.from), 5000);
    if (d.err && d.acct === st.acct) toast("🏠 " + d.err, 5000);
    if (d.watch && d.watch.w && d.acct === st.acct && !(W.key === d.acct + "|" + d.host + "|" + d.watch.ch)) {
      const meNow = (data(d.host) || { view: null }).view, mine = meNow && meNow.me && d.watch.w.by === meNow.me.member && d.watch.from === 0;
      // (you started it, or you're looking at that channel: you're in; otherwise a nudge)
      if (mine || (st.ch === "s:" + d.host && chOf(d.host) === d.watch.ch)) joinWatch(d.host, d.watch.ch);
      else if (!d.watch.from) toast("📺 " + T("{0} put a film on to watch together in #{1}", d.watch.w.byName || T("Someone"), d.watch.ch), 6000);
    }
    await loadList(d.acct);
    if (d.gone) st.srvData.delete(d.acct + "|" + d.host); else if (d.host) await loadOne(d.acct, d.host);
    if (d.acct !== st.acct) return;
    drawWatch();
    if (d.watch) return;   // (a film moving needs nothing else drawn)
    if (d.gone && st.ch === "s:" + d.host) st.ch = "s:+";
    x.drawChans();
    if (isSrv(st.ch) && (st.ch === "s:" + d.host || st.ch === "s:+")) x.redraw();
  });

  // ── the buttons in the channel bar ──
  function tabs() {
    const s = st.srv.get(st.acct), out = [];
    for (const l of (s && s.list) || []) {
      const d = data(l.host), seen = st.sseen.get(key(l.host) + "|*") || 0;
      const unread = st.ch === "s:" + l.host || !d ? 0 : d.lines.filter((m) => m.seq > seen && m.from !== (d.view && d.view.me && d.view.me.member) && !m.del).length;
      // (v0.20) someone asking to be let in (or knocking) shows on the server's own button, with a bell
      const waits = (l.asks || 0) + (l.knocks || 0);
      out.push({ id: "s:" + l.host, name: l.name, icon: waits ? "🔔" : STATUS[l.status] || "⚪", srv: l.host,
        about: (l.local ? T("{0} (your server).", l.name) : T("{0} (hosted by #{1}).", l.name, l.host)) + " " + T(ABOUT[l.status] || "") + (l.asks ? " " + T.n(l.asks, "{0} asking to join.", "{0} asking to join.") : ""), unread: unread + (l.asks || 0) });
    }
    out.push({ id: "s:+", name: out.length ? "" : T("Servers"), icon: "🏠＋", about: T("Host a server of your own, or ask to join someone's") });
    return out;
  }
  function seenNow(host) {
    const d = data(host); if (!d) return;
    const top = d.lines.length ? d.lines[d.lines.length - 1].seq : 0;
    st.sseen.set(key(host) + "|*", top);
  }

  // ── the list area ──
  function draw(list) {
    // (0.12.1) not while someone's typing or choosing in it (a new channel's name, a note to a host, how long lines keep):
    // a busy room redraws often, and that wiped what was half typed
    const fa = document.activeElement;
    if (fa && list.contains(fa) && fa.matches && fa.matches("select, textarea, input:not([type=checkbox]):not([type=color])")) return;
    if (st.ch === "s:+") return put(list, page());
    const host = hostOf(st.ch), d = data(host);
    if (!d) return put(list, h("div", { class: "chat-empty" }, "…"));
    seenNow(host);
    const bar = srvBar(host, d), body = [];
    // (v0.14) a server this account has been in shows its lines while it's away, and what's said waits to go
    const known = d.status !== "in" && d.status !== "no" && !d.local && d.view;
    if (d.status !== "in" && !known) body.push(h("div", { class: "chat-empty" }, statusText(d)));
    else if (st.smembers && !known) body.push(membersPane(host, d));
    else { if (known) body.push(h("div", { class: "srv-away" }, statusText(d))); body.push(...linesOf(host, d), ...waitingOf(host, d)); }
    put(list, bar, body);
    if (!st.smembers) list.scrollTop = list.scrollHeight;
  }
  // (v0.14) lines said while the server was away: they go by themselves once it's back
  function waitingOf(host, d) {
    const ch = chOf(host);
    return (d.out || []).filter((o) => o.ch === ch && !ch.startsWith("dm:")).map((o) => h("div", { class: "chat-line k-chat mine srv-waits", title: T("Waits here, and goes by itself when the server's back") },
      h("span", { class: "chat-time" }, "⏳"),
      h("span", { class: "chat-body" }, x.linkify(o.text), " ", h("button", { class: "icon", title: T("Don't send it"), onclick: () => doIt(host, { t: "unsend", id: o.id }) }, "✕"))));
  }
  function statusText(d) {
    if (d.status === "no") return [h("div", null, "⛔ " + (d.why || T("Not let in."))), h("div", { class: "row" }, h("button", { class: "btn sm", onclick: () => doIt(d.host, { t: "retry" }) }, T("Ask again")), h("button", { class: "btn sm", onclick: () => forget(d) }, T("Remove it")))];
    if (d.status === "off") return [h("div", null, "⚪ " + (d.why ? T("Not connected ({0}). It tries again by itself every so often, while this account's game is open.", T(d.why)) : T("Not connected. It tries again by itself every so often, while this account's game is open."))),
      // (v0.20) two homes whose networks can't meet: what gets round it
      d.cant === "tunnel" ? h("div", { class: "srv-warn" }, T("The host's Cloudflare tunnel was still starting up: give it a minute or two."))
        : d.cant ? h("div", { class: "srv-warn" }, T("A relay gets round this, and only one of you needs one: 🏠＋ Servers → A relay, for long distances. Or the host can turn on “A second way in” with Cloudflare's tunnel.")) : null,
      d.cant ? null : h("div", { class: "muted small" }, T("The hello goes through the game: be in the same room as the host, or friends with them both ways.")),
      h("div", { class: "row" }, h("button", { class: "btn sm", onclick: () => doIt(d.host, { t: "retry" }) }, T("Try now")), h("button", { class: "btn sm", onclick: () => forget(d) }, T("Leave it")))];
    return h("div", null, (STATUS[d.status] || "") + " " + (ABOUT[d.status] ? T(ABOUT[d.status]) : d.status));
  }
  function srvBar(host, d) {
    const ch = chOf(host), v = d.view;
    const chans = v ? v.channels.map((c) => h("button", { class: "chat-chan" + (ch === c.id && !st.smembers ? " on" : ""), title: c.topic || (c.post === "mods" ? T("#{0} (only moderators post here)", c.name) : "#" + c.name), onclick: () => { st.smembers = false; st.sch.set(key(host), c.id); x.redraw(); } }, "#" + c.name)) : [];
    const dmWith = [...new Set((d.dms || []).map((m) => (m.mine ? m.to : m.from)))].slice(-6);
    const dms = dmWith.map((mn) => h("button", { class: "chat-chan person" + (ch === "dm:" + mn && !st.smembers ? " on" : ""), title: T("Private messages with {0} (locked: only the two of you can read them)", nameIn(d, mn)), onclick: () => { st.smembers = false; st.sch.set(key(host), "dm:" + mn); x.redraw(); } }, "✉️ " + nameIn(d, mn)));
    const asks = (v && v.asks ? v.asks.length : 0) + (d.knocks || []).filter((k) => k.state !== "failed").length;
    const film = h("input", { placeholder: T("a film's link: .mp4, .mkv, a live stream, YouTube, Vimeo, archive.org, Dropbox…") });
    const startFilm = () => startFrom(host, film.value, chOf(host).startsWith("dm:") ? "general" : chOf(host));
    film.addEventListener("keydown", (e) => { if (e.key === "Enter") { film.blur(); startFilm(); } });
    const w = d.watch && d.watch[ch];
    return h("div", { class: "srv-bar" },
      h("div", { class: "row" }, h("b", { class: "grow" }, (STATUS[d.status] || "") + " " + d.name), d.local ? h("span", { class: "muted small" }, T("your server")) : h("span", { class: "muted small", title: d.via === "door" ? T("Connected by the host's second way in (the direct way wouldn't come up from here). It's locked the same: only you and the host's client can read it.")
          : d.via === "relay" ? T("Connected through a relay (the direct way wouldn't come up). It's locked the same: only you and the host's client can read it.") : "" }, "#" + host + (d.via === "door" ? " · 🚪" : d.via === "relay" ? " · 🛰️" : "")),
        d.status === "in" && !ch.startsWith("dm:") ? h("button", { class: "icon" + (st.watchBox ? " on" : ""), title: w ? (W.key === st.acct + "|" + host + "|" + ch ? T("A film's on in #{0}", ch) : T("A film's on in #{0}: join in", ch)) : T("Watch a film together in #{0}", ch),
          onclick: () => { if (w && W.key !== st.acct + "|" + host + "|" + ch) joinWatch(host, ch); else { st.watchBox = !st.watchBox; x.redraw(); } } }, w ? "📺•" : "📺") : null,
        d.status === "in" && !ch.startsWith("dm:") && filesOn(d) && canPost(host, d, ch) ? h("button", { class: "icon", title: T("Share a picture, film or sound from this computer (or drop one on the lines, or paste a picture in the box)"), onclick: () => pickFile(host) }, "📎") : null,
        h("button", { class: "icon" + (st.smembers ? " on" : ""), title: isMod(host) ? T("People, asks and settings") : T("People"), onclick: () => { st.smembers = !st.smembers; x.redraw(); } }, "👥" + (asks ? " " + asks : ""))),
      h("div", { class: "srv-chans" }, chans, dms),
      st.fdraft && st.fdraft.acct === st.acct && st.fdraft.host === host && d.status === "in" ? draftStrip(host, d) : null,
      st.watchBox && d.status === "in" ? [h("div", { class: "row" }, film, h("button", { class: "btn sm main", onclick: startFilm }, T("Watch together"))),
        st.boxPick ? h("div", { class: "srv-picks" }, h("span", { class: "muted small" }, st.boxPick.note + ": "), st.boxPick.choices.map((c) => h("button", { class: "btn sm", onclick: () => { const pk = st.boxPick; st.boxPick = null; st.watchBox = false; doIt(host, { t: "watch", ch: pk.ch, op: "start", url: c.url }); } }, c.name))) : null] : null);
  }
  const nameIn = (d, mn) => { const p = d.view && (d.view.members || []).find((q) => q.member === mn); if (p) return p.name || "#" + mn; const m = (d.dms || []).find((q) => q.from === mn && q.name); return m ? m.name : "#" + mn; };
  function linesOf(host, d) {
    const ch = chOf(host), p = x.prefs();
    if (ch.startsWith("dm:")) {
      const mn = Number(ch.slice(3)), list = (d.dms || []).filter((m) => (m.mine ? m.to : m.from) === mn);
      return list.length ? list.map((m) => h("div", { class: "chat-line k-whisper" + (m.mine ? " mine" : "") },
        p.times ? h("span", { class: "chat-time" }, x.hhmm(m.t, p.clock === "12")) : null,
        h("span", { class: "chat-body" }, m.mine ? "✉️ " + T("to {0}", nameIn(d, mn)) + ": " : "✉️ " + (m.name || nameIn(d, mn)) + ": ", m.locked ? h("i", null, m.text) : m.mine ? (x.mine || x.linkify)(m.text) : (x.words || x.linkify)(m.text))))
        : [h("div", { class: "chat-empty" }, T("Private messages with {0} show here. They're locked on your computer for them alone: the host's client passes them on but can't read them.", nameIn(d, mn)))];
    }
    const list = d.lines.filter((m) => m.ch === ch);
    const out = [];
    if (d.more || list.length >= 100) out.push(h("button", { class: "btn sm srv-more", onclick: () => doIt(host, { t: "more", ch }) }, T("Older lines")));
    if (!list.length) out.push(h("div", { class: "chat-empty" }, T("Nothing in #{0} yet. Say hello!", ch)));
    for (const m of list) {
      const me = d.view && d.view.me && m.from === d.view.me.member;
      out.push(h("div", { class: "chat-line k-chat" + (me ? " mine" : "") + (m.del ? " srv-del" : "") },
        p.times ? h("span", { class: "chat-time", title: new Date(m.t).toLocaleString() }, x.hhmm(m.t, p.clock === "12")) : null,
        h("span", { class: "chat-body" }, h("span", { class: "chat-name", style: "color:" + nameColor(m.from), title: "#" + m.from, onclick: (e) => personMenu(host, d, m.from, m.name, e.currentTarget, m) }, m.name || "#" + m.from), ": ",
          m.del ? h("i", null, T("(taken down)")) : m.film ? ["📺 " + T("put on a film to watch together:") + " ", filmName(d, m), " ", watchJoinBtn(host, d, m)] : m.file ? fileHead(m) : me ? (x.mine || x.linkify)(m.text) : (x.words || x.linkify)(m.text)),
        m.del || m.film ? null : m.file ? fileBox(host, d, m) : mediaOf(host, d, m)));
    }
    return out;
  }

  // ── (v0.11) pictures and films from links (v0.12: more sites, files with several films, live streams) ──
  function mediaOf(host, d, m) {
    const links = BccMedia.linksIn(m.text); if (!links.length) return null;
    const pref = x.prefs().media || "trusted", out = [];
    for (const raw of links) {
      let mo = BccMedia.mediaOf(raw);
      if (mo.kind === "lookup") {
        const f = st.found.get(mo.url), picked = st.picked.get(mo.url);
        if (picked) mo = { kind: "film", url: picked, site: mo.site, auto: true };
        else if (f && f.choices && f.choices.length) {
          out.push(h("div", { class: "srv-media srv-picks" }, h("span", { class: "muted small" }, (f.title ? f.title + ": " : "") + f.note + ". " + T("Which one?") + " "),
            f.choices.slice(0, 30).map((c) => h("button", { class: "btn sm", onclick: () => { st.picked.set(mo.url, c.url); x.redraw(); } }, c.name))));
          continue;
        } else if (f && f.embed) mo = { kind: "embed", url: f.embed, site: mo.site, auto: false };
        else if (!f || f.busy || !f.url) { out.push(h("div", { class: "srv-media" }, h("button", { class: "btn sm", disabled: !!(f && f.busy), onclick: () => findFilm(mo.url) }, f && f.busy ? T("Looking…") : "🎬 " + T("Find the {0} film", mo.site)), f && !f.busy && !f.url ? h("span", { class: "muted small" }, " " + f.note) : null)); continue; }
        else mo = { kind: f.pic ? "pic" : "film", url: f.url, site: mo.site, auto: true, stream: !!f.stream };
      }
      if (!mo.kind) continue;
      const show = pref === "all" || (pref === "trusted" && mo.auto) || st.shown.has(mo.url);
      if (mo.kind === "embed") {
        out.push(h("div", { class: "srv-media srv-embed" },
          st.shown.has(mo.url) ? BccPlayers.linePlayer(mo.url) : h("button", { class: "btn sm", onclick: () => { st.shown.add(mo.url); x.redraw(); } }, "▶ " + T("Play the {0} video here", mo.site)),
          h("div", { class: "row" }, watchBtn(host, m.ch, mo.url, d, mo.start), h("a", { href: "#", "data-link": raw, class: "small" }, T("open on {0}", mo.site)))));
        continue;
      }
      if (!show) { out.push(h("div", { class: "srv-media" }, h("button", { class: "btn sm", title: T("Showing it tells {0} someone's looking", mo.site), onclick: () => { st.shown.add(mo.url); x.redraw(); } }, mo.kind === "pic" ? "🖼️ " + T("Show the picture (from {0})", mo.site) : mo.stream ? "🔴 " + T("Show the stream (from {0})", mo.site) : "🎬 " + T("Show the film (from {0})", mo.site)))); continue; }
      if (mo.kind === "pic") out.push(h("div", { class: "srv-media" }, h("img", { class: "srv-pic", src: mo.url, alt: "", loading: "lazy", referrerpolicy: "no-referrer", title: T("Click to see it bigger"), onclick: () => big(mo.url), onerror: (e) => { e.target.replaceWith(h("span", { class: "muted small" }, T("(the picture wouldn't load)"))); } })));
      else out.push(h("div", { class: "srv-media" }, mo.stream ? h("span", { class: "srv-live", title: T("A live stream (or a film sent in pieces)") }, "🔴") : null,
        h("video", { class: "srv-film", src: mo.url, controls: "", preload: "metadata", playsinline: "", loop: /giphy|imgur|redgifs|tenor/.test(mo.site) ? "" : null,
          onerror: (e) => { e.target.replaceWith(h("span", { class: "muted small" }, T("(this film won't play here: its kind of file, or its site doesn't let other pages play it)"))); } }),
        watchBtn(host, m.ch, mo.url, d)));
    }
    return out.length ? out : null;
  }
  async function findFilm(url, opt) {
    st.found.set(url, { busy: true }); x.redraw();
    let r = null; try { r = await bcc.ask("media-find", url, opt || null); } catch (e) { r = null; }
    st.found.set(url, r && typeof r === "object" ? r : { url: "", note: T("it didn't answer") }); x.redraw();
    return st.found.get(url);
  }
  function big(url) {
    const o = h("div", { class: "srv-big", title: T("Click to close"), onclick: () => o.remove() }, h("img", { src: url, alt: "", referrerpolicy: "no-referrer" }));
    document.body.append(o);
  }
  function watchBtn(host, ch, url, d, start) {
    if (!BccMedia.watchable(url) || !d.view) return null;
    const c = (d.view.channels || []).find((q) => q.id === ch);
    if (!c || (c.post === "mods" && !isMod(host))) return null;
    return h("button", { class: "btn sm", title: BccMedia.syncable(url) ? T("Everyone here watches it with you: play, pause and skipping follow you") : T("Everyone here gets the same video (its own player: they press play themselves)"),
      onclick: () => doIt(host, { t: "watch", ch, op: "start", url, pos: start || 0 }) }, "📺 " + T("Watch together"));
  }
  function watchJoinBtn(host, d, m) {
    const w = d.watch && d.watch[m.ch];
    if (!w || w.url !== m.text) return null;
    return W.key === st.acct + "|" + host + "|" + m.ch ? h("span", { class: "muted small" }, T("(on now)")) : h("button", { class: "btn sm main", onclick: () => joinWatch(host, m.ch) }, T("Join in"));
  }
  // a link pasted in the server's 📺 box: made into a film to watch together, looked up or checked if it has to be
  async function startFrom(host, raw, ch) {
    const u = String(raw || "").trim(); if (!u) return;
    st.boxPick = null;
    let mo = BccMedia.mediaOf(u), start = mo.start || 0;
    if (mo.kind === "lookup" || (!mo.kind && BccMedia.okLink(u.replace(/^http:/i, "https:")))) {
      const r = await bcc.ask("media-find", mo.kind ? mo.url : u.replace(/^http:/i, "https:"), mo.kind ? null : { sniff: true }).catch(() => null);
      if (r && r.choices && r.choices.length) { st.boxPick = { ch, note: (r.title ? r.title + ": " : "") + r.note, choices: r.choices.slice(0, 30) }; x.redraw(); return; }
      if (r && r.embed) mo = { kind: "embed", url: r.embed };
      else if (r && r.url && !r.pic) mo = { kind: "film", url: r.url };
      else { toast((r && r.note) || T("No film found there")); return; }
    }
    if (!(mo.kind === "film" || mo.kind === "embed") || !BccMedia.watchable(mo.url)) { toast(T("That isn't a film that can be watched together: a link to a film's own file (.mp4, .webm, .mkv, a live stream), or YouTube, Vimeo, archive.org, Dropbox, Google Drive, Streamable, RedGIFs, Pixeldrain and the like")); return; }
    st.watchBox = false; doIt(host, { t: "watch", ch, op: "start", url: mo.url, pos: start });
  }

  // ── (v0.13) files from members' own computers ──
  const MB = 1048576, AUTO_PIC = 8 * MB;
  const sizeText = (n) => (n < MB ? Math.max(1, Math.round(n / 1024)) + " KB" : (n / MB).toFixed(n < 10 * MB ? 1 : 0) + " MB");
  const mbText = (n) => (n >= 1000 ? n / 1000 + " GB" : n + " MB");
  const mmss = (s) => { s = Math.round(s); return (s >= 3600 ? Math.floor(s / 3600) + ":" + String(Math.floor(s / 60) % 60).padStart(2, "0") : Math.floor(s / 60)) + ":" + String(s % 60).padStart(2, "0"); };
  const filesOn = (d) => !!(d.view && d.view.files && d.view.files.mode && d.view.files.mode !== "off");
  const canPost = (host, d, ch) => { const c = d.view && (d.view.channels || []).find((q) => q.id === ch); return !!c && (c.post !== "mods" || isMod(host)); };
  const progText = (s) => (s.size ? T("Loading… {0}% of {1}", Math.floor((100 * (s.got || 0)) / s.size), sizeText(s.size)) : T("Loading…") + " ");
  const KIND_ICON = { image: "🖼", video: "🎬", audio: "🔊" };
  function fileHead(m) {
    const f = m.file;
    return ["📎 ", h("b", null, f.name || T("a file")), h("span", { class: "muted small" }, " · " + sizeText(f.size) + (f.dur ? " · " + mmss(f.dur) : "") + (f.stored ? " · " + T("kept on the server") : f.keep ? "" : ""))];
  }
  function filmName(d, m) {
    const fm = /^bccfile:([a-z0-9]{8,24})$/.exec(m.text || "");
    if (!fm) return x.linkify(m.text);
    const fl = d.lines.find((l) => l.file && l.file.id === fm[1]);
    return h("b", null, fl ? fl.file.name : T("a shared film"));
  }
  function fileBox(host, d, m) {
    const f = m.file, k = key(host) + "|" + f.id, s = st.files.get(k) || {}, out = [];
    const me = d.view && d.view.me && m.from === d.view.me.member;
    // (your own open straight from your computer; small pictures by themselves, unless pictures wait for a click)
    if (!s.ready && !s.busy && !s.failed && !s.tried && (me || (f.kind === "image" && f.size <= AUTO_PIC && (x.prefs().media || "trusted") !== "click"))) {
      s.tried = true; st.files.set(k, s); setTimeout(() => loadFile(host, f.id), 0);
    }
    if (s.ready && s.url) {
      if (f.kind === "image") out.push(h("img", { class: "srv-pic", src: s.url, alt: "", title: T("Click to see it bigger"), onclick: () => big(s.url) }));
      else if (f.kind === "video") out.push(h("video", { class: "srv-film", src: s.url, controls: "", preload: "metadata", playsinline: "", poster: f.thumb || null }));
      else out.push(h("audio", { class: "srv-sound", src: s.url, controls: "", preload: "metadata" }));
    } else {
      if (f.thumb) out.push(h("img", { class: "srv-thumb", src: f.thumb, alt: "", title: T("A little picture of it: click to load it all"), onclick: () => loadFile(host, f.id) }));
      out.push(h("span", { class: "srv-fstate", "data-fid": f.id },
        s.failed ? h("span", { class: "muted small" }, "⚠ " + s.failed + " ") : null,
        s.busy ? h("span", { class: "srv-fprog muted small" }, progText(s))
          : h("button", { class: "btn sm", onclick: () => loadFile(host, f.id) }, s.failed ? T("Try again") : (KIND_ICON[f.kind] || "📎") + " " + T("Load it ({0})", sizeText(f.size)))));
    }
    if (f.kind !== "image" && canPost(host, d, m.ch)) out.push(h("button", { class: "btn sm", title: T("Everyone here watches it with you: play, pause and skipping follow you (each of them loads it first)"),
      onclick: () => doIt(host, { t: "watch", ch: m.ch, op: "start", url: "bccfile:" + f.id }) }, "📺 " + T("Watch together")));
    return h("div", { class: "srv-media srv-file" }, out);
  }
  async function loadFile(host, id, acct) {
    acct = acct || st.acct;
    const k = acct + "|" + host + "|" + id, s = st.files.get(k) || {};
    if (s.busy) return;
    Object.assign(s, { busy: true, failed: "", tried: true }); st.files.set(k, s);
    if (acct === st.acct) x.redraw();
    const r = await bcc.ask("srv-fetch", acct, host, id).catch(() => null);
    if (!r || !r.ok) Object.assign(s, { busy: false, failed: (r && r.why) || T("it didn't answer") });
    else if (r.ready) Object.assign(s, { busy: false, ready: true, url: r.url });
    else if (!s.ready && !s.failed) Object.assign(s, { got: r.got || 0, size: r.size || 0 });
    if (W.fid === id && W.acct === acct && W.host === host) drawWatch();
    if (acct === st.acct) x.redraw();
  }
  function fileNews(d) {
    const k = d.acct + "|" + d.host + "|" + d.file.id, s = st.files.get(k) || {};
    if (d.file.ready) Object.assign(s, { busy: false, ready: true, url: d.file.url, failed: "" });
    else if (d.file.failed) Object.assign(s, { busy: false, failed: d.file.failed });
    else Object.assign(s, { busy: true, got: d.file.got || 0, size: d.file.size || s.size || 0 });
    st.files.set(k, s);
    if (W.fid === d.file.id && W.acct === d.acct && W.host === d.host) drawWatch();
    if (d.acct !== st.acct || st.ch !== "s:" + d.host) return;
    if (d.file.ready || d.file.failed) { x.redraw(); return; }
    const el = x.el.list.querySelector('[data-fid="' + d.file.id + '"] .srv-fprog');   // (just the number: no redraw every moment)
    if (el) el.textContent = progText(s);
  }
  // sharing: picked, dropped or pasted -> the client checks it -> a little picture -> Share
  function pickFile(host) {
    const inp = h("input", { type: "file", accept: "image/*,video/*,audio/*", style: "display:none" });
    inp.addEventListener("change", () => { const f = inp.files && inp.files[0]; inp.remove(); if (f) startShare(host, f); });
    inp.addEventListener("cancel", () => inp.remove());
    document.body.append(inp); inp.click();
  }
  async function startShare(host, file) {
    const d = data(host), F = (d && d.view && d.view.files) || {}, ch = chOf(host);
    if (!d || d.status !== "in") return;
    if (!filesOn(d)) { toast("🏠 " + T("This server doesn't take files (its host can turn them on, under 👥)"), 5000); return; }
    if (ch.startsWith("dm:")) { toast("🏠 " + T("Files go in a channel (not private messages)")); return; }
    if (!canPost(host, d, ch)) { toast("🏠 " + T("Only moderators post in #{0}", ch)); return; }
    if (!/^(image|video|audio)\//.test(file.type || "") && !/\.(png|jpe?g|gif|webp|mp4|m4v|webm|mov|mp3|ogg|oga|opus|wav|m4a|weba)$/i.test(file.name || "")) { toast("🏠 " + T("Only pictures, films and sound can be shared")); return; }
    if (file.size > (F.liveMB || 0) * MB) { toast("🏠 " + T("Files on this server can be up to {0}", mbText(F.liveMB))); return; }
    let src = null;
    const t = await bcc.fileTicket(file).catch(() => null);
    if (t && t.ticket) src = { ticket: t.ticket };
    else if (file.size <= 25 * MB) src = { data: new Uint8Array(await file.arrayBuffer()), name: file.name || "" };   // (pasted: it isn't anywhere on the computer)
    else { toast("🏠 " + T("The client couldn't tell where that file is")); return; }
    const r = await bcc.ask("srv-share", st.acct, host, src).catch(() => null);
    if (!r || !r.ok) { toast("🏠 " + ((r && r.why) || T("couldn't share that"))); return; }
    if (st.fdraft && st.fdraft.blob) URL.revokeObjectURL(st.fdraft.blob);
    const blob = URL.createObjectURL(file);
    st.fdraft = { acct: st.acct, host, ch, id: r.id, name: r.name, size: r.size, kind: r.kind, url: r.url, keepOk: !!r.keepOk, keep: !!r.keepOk, busy: true, blob };
    st.watchBox = false; x.redraw();
    const th = await thumbOf(r.kind, blob).catch(() => ({}));
    if (st.fdraft && st.fdraft.id === r.id) { Object.assign(st.fdraft, th, { busy: false }); x.redraw(); }
  }
  function draftStrip(host, d) {
    const f = st.fdraft, F = (d.view && d.view.files) || {};
    return h("div", { class: "srv-draft" },
      f.thumb ? h("img", { class: "srv-thumb", src: f.thumb, alt: "" }) : h("span", { class: "srv-ficon" }, KIND_ICON[f.kind] || "📎"),
      h("div", { class: "grow" },
        h("div", null, h("b", null, f.name), h("span", { class: "muted small" }, " · " + sizeText(f.size) + (f.dur ? " · " + mmss(f.dur) : ""))),
        h("div", { class: "muted small" }, f.busy ? T("Making its little picture…") : S && S.phone
          ? (F.mode === "keep" && f.keepOk ? T("To #{0}. It goes from this phone when someone opens it.", f.ch) : T("To #{0}. It goes from this phone when someone opens it, while you're online.", f.ch))
          : (F.mode === "keep" && f.keepOk ? T("To #{0}. It goes from this computer when someone opens it.", f.ch) : T("To #{0}. It goes from this computer when someone opens it, while you're online.", f.ch))),
        F.mode === "keep" ? (f.keepOk ? h("label", { class: "tick" }, h("input", { type: "checkbox", checked: f.keep, onchange: (e) => { f.keep = e.target.checked; } }), " " + T.n(F.keepDays, "the server keeps a copy (it opens while you're away, for {0} day)", "the server keeps a copy (it opens while you're away, for {0} days)"))
          : h("div", { class: "muted small" }, T("Too big for the server to keep a copy (up to {0})", mbText(F.keepMB)))) : null),
      h("button", { class: "btn sm main", disabled: !!f.busy, onclick: () => sendDraft(host) }, T("Share")),
      h("button", { class: "btn sm", onclick: () => { if (f.blob) URL.revokeObjectURL(f.blob); st.fdraft = null; x.redraw(); } }, T("Cancel")));
  }
  async function sendDraft(host) {
    const f = st.fdraft; if (!f || f.busy) return;
    st.fdraft = null;
    if (f.blob) URL.revokeObjectURL(f.blob);
    st.files.set(key(host) + "|" + f.id, { ready: true, url: f.url });
    await doIt(host, { t: "file", ch: f.ch, id: f.id, thumb: f.thumb || "", keep: !!(f.keepOk && f.keep), w: f.w || 0, h: f.h || 0, dur: f.dur || 0 });
  }
  // a little picture of it (a JPEG small enough to go with its line), and how big and long it is
  function thumbOf(kind, url) {
    return new Promise((resolve) => {
      const out = {};
      let tm = 0;
      const done = () => { clearTimeout(tm); resolve(out); };
      tm = setTimeout(done, 8000);
      const draw = (src, w, ht) => {
        out.w = w; out.h = ht;
        for (const [side, q] of [[320, 0.72], [240, 0.6], [160, 0.5]]) {
          const sc = Math.min(1, side / Math.max(w, ht)), c = document.createElement("canvas");
          c.width = Math.max(1, Math.round(w * sc)); c.height = Math.max(1, Math.round(ht * sc));
          const g = c.getContext("2d"); g.fillStyle = "#1b1620"; g.fillRect(0, 0, c.width, c.height); g.drawImage(src, 0, 0, c.width, c.height);
          const u = c.toDataURL("image/jpeg", q);
          if (u.length <= 60000) { out.thumb = u; break; }
        }
      };
      if (kind === "image") {
        const im = new Image();
        im.onload = () => { try { draw(im, im.naturalWidth, im.naturalHeight); } catch (e) { /* no little picture */ } done(); };
        im.onerror = done; im.src = url;
        return;
      }
      const v = document.createElement(kind === "audio" ? "audio" : "video");
      v.muted = true; v.preload = "metadata";
      v.onloadedmetadata = () => { if (isFinite(v.duration)) out.dur = Math.round(v.duration); if (kind === "audio") { done(); return; } v.currentTime = Math.min(1, (v.duration || 0) / 4); };
      v.onseeked = () => { try { if (v.videoWidth) draw(v, v.videoWidth, v.videoHeight); } catch (e) { /* none */ } done(); };
      v.onerror = done; v.src = url;
    });
  }
  // dropped on the lines (or the box), or a picture pasted in the box, while a server's channel is open
  const dropOk = (e) => isSrv(st.ch) && st.ch !== "s:+" && e.dataTransfer && [...(e.dataTransfer.types || [])].includes("Files");
  for (const t of [x.el.list, x.input]) {
    t.addEventListener("dragover", (e) => { if (!dropOk(e)) return; e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = "copy"; });
    t.addEventListener("drop", (e) => { if (!dropOk(e)) return; e.preventDefault(); e.stopPropagation(); const f = [...(e.dataTransfer.files || [])][0]; if (f) startShare(hostOf(st.ch), f); });
  }
  x.input.addEventListener("paste", (e) => {
    if (!isSrv(st.ch) || st.ch === "s:+") return;
    const f = [...((e.clipboardData && e.clipboardData.files) || [])].find((q) => /^(image|video|audio)\//.test(q.type));
    if (!f) return;
    e.preventDefault(); startShare(hostOf(st.ch), f);
  });
  function filesPart(host, v) {
    const F = v.files || {};
    const sel = (k, opts, fmt) => h("select", { onchange: (e) => doIt(host, { t: "files", [k]: k === "mode" ? e.target.value : Number(e.target.value) }) },
      opts.map((o) => h("option", { value: String(o), selected: F[k] === o }, fmt(o))));
    return [h("div", { class: "chat-menu-head" }, T("Files from members' computers")),
      h("div", { class: "row" }, sel("mode", ["off", "live", "keep"], (o) => ({ off: T("Off"), live: T("On: sent from the sharer's computer"), keep: T("On, and your client keeps copies") })[o])),
      F.mode && F.mode !== "off" ? h("div", { class: "row" }, T.parts("Biggest file {0}", sel("liveMB", [25, 100, 250, 500, 1000, 2000], mbText))) : null,
      F.mode === "keep" ? [h("div", { class: "row" }, T.parts("Keep copies of files up to {0}", sel("keepMB", [5, 10, 25, 50, 100, 250], mbText))),
        h("div", { class: "row" }, T.parts("Keep each copy for {0}", sel("keepDays", [1, 3, 7, 30], (n) => T.n(n, "{0} day", "{0} days")))),
        h("div", { class: "row" }, T.parts("Room for copies (the oldest go first) {0}", sel("totalMB", [250, 500, 1000, 2000, 5000], mbText)))] : null,
      h("div", { class: "muted small" }, !F.mode || F.mode === "off" ? T("Off: nobody shares files here. Turned on, members can share pictures, films and sound from their own computers.") :
        F.mode === "keep" ? T("Pictures, films and sound only (checked by what's in them, not their names). A member's file goes through your client to whoever opens it; copies are kept on this computer (if the sharer says yes), so they open while the sharer's away.")
          : T("Pictures, films and sound only (checked by what's in them, not their names). A member's file goes through your client to whoever opens it, while the sharer's online."))];
  }

  // ── (v0.14) the second way in: a door on this computer for members whose network won't connect straight ──
  function doorPart() {
    if (!st.door) { st.door = { loading: true }; bcc.ask("srv-door").then((r) => { st.door = r || {}; x.redraw(); }, () => { st.door = {}; }); }
    const D = st.door || {}, C = D.conf || {}, I = D.info || {}, TU = D.tunnel || null;
    if (D.loading) return [h("div", { class: "chat-menu-head" }, T("A second way in")), h("div", { class: "muted small" }, "…")];
    const set = async (o) => { const r = await bcc.ask("srv-door", o).catch(() => null); if (r && !r.ok) toast("🚪 " + r.why); else if (r && r.door) { st.door = r.door; x.redraw(); } };
    const port = h("input", { type: "number", min: "1024", max: "65535", value: String(C.port || 47823), style: "width:7em" });
    const addr = h("input", { placeholder: T("an address of your own (optional): home.example.net, or wss://…"), value: C.addr || "", maxlength: "200" });
    const tun = !!(C.tunnel && TU);
    const state = !C.on ? T("Off.") : I.checking ? T("Opening it…") : !I.open ? "⚠ " + (I.why ? T("It didn't open: {0}", I.why) : T("It didn't open.")) :
      I.router === "tunnel" ? T("Open on this computer only, for the tunnel (port {0}).", I.port) :
      [I.router === "opened" ? "✅ " + T("Open, and your router opened port {0} for it.", I.port) :
        I.router === "none" ? T("Open on port {0}. Your router didn't answer when asked to open the port, so it may need opening by hand (below).", I.port) :
        I.router === "shared" ? T("Open on port {0}, for your home network only: the router wasn't asked to open it (see below).", I.port) :
        I.router ? T("Open on port {0}. Your router said {1}, so it may need opening by hand (below).", I.port, I.router.replace(/^no: /, "no")) : T("Open on port {0}.", I.port),
      I.sharedAddr && !C.addr ? h("div", { class: "srv-warn" }, "⚠ " + (TU && TU.can ? T("Your internet provider shares one address between many homes, so members outside your home can't reach a port here. Tick “Reach me through Cloudflare's tunnel” below: that works.")
        : T("Your internet provider shares one address between many homes, so members outside your home can't reach a port here. A tunnel would work: if you run one (Cloudflare's, playit, ngrok…), put its address in the box below."))) : null];
    return [h("div", { class: "chat-menu-head" }, T("A second way in")),
      h("div", { class: "muted small" }, T("For members whose network won't make the direct connection (some phone networks and workplaces). They come in through a door on this computer instead, still locked so only you and they can read it. They're given its address only after the game introduces you, but it's your home's internet address, so it's off to start.")),
      h("label", { class: "tick" }, h("input", { type: "checkbox", checked: !!C.on, onchange: (e) => set({ on: e.target.checked }) }), " " + T("Open a second way in, for every server this client hosts")),
      h("div", { class: "small" }, state),
      C.on && TU && TU.can ? tunnelPart(C, I, TU, set) : null,
      C.on && !tun ? [h("div", { class: "row" }, T.parts("Port {0}", port), h("button", { class: "btn sm", onclick: () => set({ port: Number(port.value) }) }, T("Use this port"))),
        h("div", { class: "row" }, addr, h("button", { class: "btn sm", onclick: () => set({ addr: addr.value }) }, T("Save"))),
        I.open && I.router !== "opened" && !I.sharedAddr ? h("div", { class: "muted small" }, I.lan && I.lan.length
          ? T("By hand: in your router's settings (often called port forwarding), send TCP port {0} to this computer ({1}). Windows may ask whether BC Client can use your network: say yes for it to work.", I.port, I.lan[0])
          : T("By hand: in your router's settings (often called port forwarding), send TCP port {0} to this computer. Windows may ask whether BC Client can use your network: say yes for it to work.", I.port)) : null] : null,
      C.on && I.urls && I.urls.length ? h("div", { class: "muted small" }, T("Members are given: {0}", I.urls.map((u) => u.replace(/\/bcc$/, "")).join(" · "))) : null];
  }
  // (v0.20) through Cloudflare's tunnel: for a home whose internet shares one address (nothing outside can reach a port
  // there). Cloudflare's own program does it; the client fetches it only when the player says yes, and checks it.
  function tunnelPart(C, I, TU, set) {
    const mb = (n) => (n / 1048576).toFixed(n >= 10485760 ? 0 : 1) + " MB";
    if (C.tunnel && !TU.have && !TU.latest && !TU.busy && !st.tunCheck) {
      st.tunCheck = true;
      bcc.ask("srv-tunnel-check").then((r) => { if (r && r.door) { st.door = r.door; x.redraw(); } else if (r && !r.ok) toast("🚪 " + r.why); }, () => {});
    }
    const getIt = async () => {
      const L = TU.latest;
      if (!L) { toast("🚪 " + T("Still asking GitHub about cloudflared: try again in a moment.")); return; }
      if (!confirm(T("Download {0} ({1}) from Cloudflare's GitHub (github.com/cloudflare/cloudflared)? It's checked against GitHub's checksum before it's kept, in this client's own folder.", TU.name + " " + L.version, mb(L.size)))) return;
      const r = await bcc.ask("srv-tunnel-get").catch((e) => ({ ok: false, why: String(e && e.message || e) }));
      if (r && r.door) st.door = r.door;
      toast("🚪 " + (r && r.ok ? T("Got cloudflared {0}.", r.version) : T("Couldn't get cloudflared: {0}", (r && r.why) || "?")), 7000);
      x.redraw();
    };
    const drop = async () => {
      if (!confirm(T("Take Cloudflare's cloudflared off this computer? The tunnel stops, and the second way in goes back to your home's address."))) return;
      const r = await bcc.ask("srv-tunnel-remove").catch(() => null); if (r && r.door) { st.door = r.door; x.redraw(); }
    };
    const host = (u) => String(u || "").replace(/^https:\/\//, "");
    const line = !C.tunnel ? null : TU.busy ? T("Downloading cloudflared… {0}%", Math.round((TU.progress || 0) * 100))
      : !TU.have ? (TU.latest ? null : T("Asking GitHub about Cloudflare's cloudflared…"))
      : TU.state === "up" ? "✅ " + T("Open through Cloudflare: {0}", host(TU.url))
      : TU.state === "starting" ? T("Starting the tunnel…")
      : TU.state === "publishing" ? T("Connected to Cloudflare, which is putting the address up (usually a minute or two). Members are given it once it's there.")
      : TU.state === "down" ? "⚠ " + T("The tunnel stopped ({0}). It starts again by itself.", T(TU.why || "?"))
      : null;
    return [h("label", { class: "tick" }, h("input", { type: "checkbox", checked: !!C.tunnel, onchange: (e) => set({ tunnel: e.target.checked }) }),
        " " + T("Reach me through Cloudflare's tunnel (for when your internet shares one address between homes)")),
      h("div", { class: "muted small" }, T("Members are given a Cloudflare address instead of your home's, and what goes through stays locked so only you and they can read it. It needs Cloudflare's own program, cloudflared, on this computer. Cloudflare's free quick tunnels come with no uptime promise.")),
      line ? h("div", { class: "small" }, line) : null,
      C.tunnel && TU.error ? h("div", { class: "srv-warn" }, "⚠ " + TU.error) : null,
      C.tunnel && !TU.have && !TU.busy && TU.latest ? h("div", { class: "row" }, h("button", { class: "btn sm main", onclick: getIt }, T("Get cloudflared ({0}, from Cloudflare's GitHub)", mb(TU.latest.size)))) : null,
      C.tunnel && TU.have && !TU.busy ? h("div", { class: "row" },
        h("span", { class: "muted small grow" }, T("cloudflared {0} on this computer", TU.version)),
        TU.newer ? h("button", { class: "btn sm", onclick: getIt }, T("Get the newer one ({0})", TU.latest.version)) : null,
        h("button", { class: "btn sm", onclick: drop }, T("Take it away"))) : null];
  }

  // ── (v0.11) watching together: one film at a time, docked at the top of the panel, in step with whoever steers it ──
  // (v0.12) through BccPlayers: a film's own file, YouTube's and Vimeo's players steered, other sites' players only shown
  const W = { key: "", acct: "", host: 0, ch: "", url: "", fid: "", p: null, beat: 0, warned: false, big: false, fold: false, autoFold: false };
  // (v0.13) what to play: a shared file is loaded here first (everyone loads their own copy), then played like any film
  function watchSrc(w) {
    W.fid = "";
    if (w.kind !== "file") return { kind: w.kind, url: w.url };
    const id = String(w.url).slice(8), s = st.files.get(W.acct + "|" + W.host + "|" + id) || {};
    W.fid = id;
    if (s.ready && s.url) return { kind: "video", url: s.url };
    if (s.failed) return { wait: "⚠ " + s.failed };
    if (!s.busy) setTimeout(() => loadFile(W.host, id, W.acct), 0);
    return { wait: s.size ? T("Loading the film first… {0}%", Math.floor((100 * (s.got || 0)) / s.size)) : T("Loading the film first…") + " " };
  }
  function joinWatch(host, ch) {
    leaveWatch(true);
    Object.assign(W, { key: st.acct + "|" + host + "|" + ch, acct: st.acct, host, ch, url: "", warned: false });
    drawWatch();
  }
  function dropPlayer() { if (W.p) { try { W.p.destroy(); } catch (e) { /* fine */ } } W.p = null; clearInterval(W.beat); W.beat = 0; }
  function leaveWatch(quiet) {
    dropPlayer();
    W.key = ""; W.url = "";
    if (x.el.watch) { x.el.watch.hidden = true; put(x.el.watch); }
    if (!quiet) x.redraw();
  }
  const watchNow = () => { const d = st.srvData.get(W.acct + "|" + W.host); return d && d.watch ? d.watch[W.ch] || null : null; };
  const steering = (w) => { const d = st.srvData.get(W.acct + "|" + W.host), me = d && d.view && d.view.me; if (!me || !w) return false; const on = (d.view.members || []).some((p) => p.member === w.by && p.on); return w.by === me.member || /^(host|mod)$/.test(me.role) || !on; };
  function drawWatch() {
    const box = x.el.watch; if (!box) return;
    if (!W.key) { box.hidden = true; return; }
    const d = st.srvData.get(W.acct + "|" + W.host), w = watchNow();
    if (!d || !w) { const was = !!W.url; leaveWatch(true); if (was) toast("📺 " + T("The film's over (it was stopped, or the server's gone)")); return; }
    if (W.acct !== st.acct) { box.hidden = true; if (W.p && W.p.playing()) W.p.pause(); return; }
    box.hidden = false;
    box.classList.toggle("big", !!W.big);
    // (0.12.1) folded to a strip by hand, or by itself once the film ended; it opens again when someone plays it
    if (W.autoFold && w.playing && !W.wasPlaying) W.fold = W.autoFold = false;
    W.wasPlaying = !!w.playing;
    box.classList.toggle("fold", !!W.fold);
    const src = watchSrc(w);
    if (src.wait) {
      if (W.url !== "wait:" + w.url) { dropPlayer(); W.url = "wait:" + w.url; put(box, h("div", { class: "srv-watch-head" }), h("div", { class: "muted small srv-watch-wait" })); }
      const wt = box.querySelector(".srv-watch-wait"); if (wt) wt.textContent = src.wait;
    } else if (W.url !== w.url) {
      dropPlayer();
      W.url = w.url;
      W.p = BccPlayers.player(src.kind, src.url, { start: w.pos, onMove: moved, onError: () => toast("📺 " + T("That film won't play here (its kind of file, or its site doesn't let other pages play it)"), 6000) });
      W.p.onReady(() => apply(watchNow()));
      W.fold = W.autoFold = false; box.classList.remove("fold");
      if (W.p.video) W.p.video.addEventListener("ended", () => { if (!W.fold) { W.fold = W.autoFold = true; drawWatch(); } });
      // (whoever steers tells the others where it's up to now and then, so nobody drifts)
      if (W.p.steer) W.beat = setInterval(() => { const ww = watchNow(); if (W.p && W.p.playing() && ww && steering(ww)) send("play", W.p.time()); }, 15000);
      put(box, h("div", { class: "srv-watch-head" }), W.p.el);
    }
    const head = box.querySelector(".srv-watch-head"), can = steering(w), steer = W.p && W.p.steer;
    put(head, h("span", { class: "grow" }, "📺 " + T("{0}'s film · #{1} on {2}", w.byName || T("Someone"), W.ch, d.name) + (!steer ? " " + T("(its own player: press play yourself)") : can ? " · " + T("you steer it") : "")),
      steer ? h("button", { class: "icon", title: T("Back to where everyone's up to"), onclick: () => apply(watchNow(), true) }, "⟲") : null,
      h("button", { class: "icon" + (W.fold ? " on" : ""), title: W.fold ? T("Show the film again") : T("Fold it to a strip (it carries on)"), onclick: () => { W.fold = !W.fold; W.autoFold = false; drawWatch(); } }, W.fold ? "▾" : "▴"),
      h("button", { class: "icon" + (W.big ? " on" : ""), title: W.big ? T("Smaller") : T("Bigger"), onclick: () => { W.big = !W.big; box.classList.toggle("big", W.big); } }, "⤢"),
      W.p && W.p.video && document.pictureInPictureEnabled ? h("button", { class: "icon", title: T("Pop it out into a little window that stays on top"), onclick: () => { const v = W.p && W.p.video; if (!v) return; (document.pictureInPictureElement === v ? document.exitPictureInPicture() : v.requestPictureInPicture()).catch(() => toast(T("It won't pop out yet: let it load first"))); } }, "⧉") : null,
      can ? h("button", { class: "icon", title: T("Stop the film for everyone"), onclick: () => doIt(W.host, { t: "watch", ch: W.ch, op: "stop" }) }, "⏹") : null,
      h("button", { class: "icon", title: T("Leave (it carries on for the others)"), onclick: () => leaveWatch() }, "×"));
    apply(w);
  }
  // the player brought to where the server says the film's up to
  function apply(w, force) {
    const p = W.p; if (!p || !w || !p.steer || !p.ready()) return;
    if (!force && Date.now() - (W.movedAt || 0) < 1500) return;   // (0.12.1) our own move is on its way to the server: don't undo it first
    const at = w.pos + (w.playing ? (Date.now() - (w.got || Date.now())) / 1000 : 0);
    if (force || Math.abs(p.time() - at) > (w.kind === "video" ? 1.5 : 2.5)) p.seek(at);
    if (w.playing && !p.playing()) p.play().catch(() => { if (!W.warned) { W.warned = true; toast("📺 " + T("Press play to join in")); } });
    else if (!w.playing && p.playing()) p.pause();
  }
  // the player moved by the person watching: sent on, if they steer it
  function moved(kind) {
    const w = watchNow(), p = W.p; if (!w || !p || !steering(w)) return;
    W.movedAt = Date.now();
    send(kind, p.time());
  }
  function send(op, pos) { bcc.ask("srv-do", W.acct, W.host, { t: "watch", ch: W.ch, op, pos: Math.round(pos * 10) / 10 }).catch(() => {}); }

  function personMenu(host, d, mn, name, anchor, line) {
    const me = d.view && d.view.me ? d.view.me : {}, them = (d.view.members || []).find((q) => q.member === mn) || {};
    const mod = isMod(host), canAct = mod && mn !== me.member && them.role !== "host" && (them.role !== "mod" || me.role === "host");
    x.popup(anchor, [
      h("div", { class: "chat-menu-head" }, (name || "#" + mn) + "  #" + mn + (them.role === "host" ? " · " + T("host") : them.role === "mod" ? " · " + T("moderator") : "")),
      mn !== me.member ? x.item("✉️ " + T("A private message"), () => { st.smembers = false; st.sch.set(key(host), "dm:" + mn); x.redraw(); x.input.focus(); }) : null,
      line && !line.del && (line.from === me.member || mod) ? x.item("🗑️ " + T("Take this line down"), () => doIt(host, { t: "del", seq: line.seq })) : null,
      canAct ? x.item("👢 " + T("Kick them (they can ask again)"), () => doIt(host, { t: "kick", member: mn })) : null,
      canAct ? x.item("⛔ " + T("Ban them"), () => doIt(host, { t: "ban", member: mn })) : null,
      me.role === "host" && mn !== me.member && them.role ? x.item(them.role === "mod" ? "⬇️ " + T("No longer a moderator") : "⭐ " + T("Make them a moderator"), () => doIt(host, { t: "role", member: mn, role: them.role === "mod" ? "member" : "mod" })) : null,
    ]);
  }
  function membersPane(host, d) {
    const v = d.view, me = v.me || {}, mod = isMod(host);
    const people = (v.members || []).slice().sort((a, b) => (b.on - a.on) || ({ host: 0, mod: 1, member: 2 }[a.role] - { host: 0, mod: 1, member: 2 }[b.role]) || String(a.name).localeCompare(String(b.name)));
    const newCh = h("input", { placeholder: T("new channel"), maxlength: "24" }), modsOnly = h("input", { type: "checkbox" });
    const rename = h("input", { value: v.name, maxlength: "40" });
    return h("div", { class: "srv-pane" },
      mod && v.asks && v.asks.length ? [h("div", { class: "chat-menu-head" }, T("Asking to join")),
        v.asks.map((a) => h("div", { class: "row" }, h("span", { class: "grow" }, (a.name || "") + " #" + a.member, a.note ? h("span", { class: "muted small" }, " · " + a.note) : null),
          h("button", { class: "btn sm main", onclick: () => doIt(host, { t: "let", member: a.member, yes: true }) }, T("Let in")),
          h("button", { class: "btn sm", onclick: () => doIt(host, { t: "let", member: a.member, yes: false }) }, T("Turn away"))))] : null,
      // (v0.20) knocks heard that haven't got in: still connecting, trying the second way in, or failed (and why)
      mod && d.knocks && d.knocks.length ? [h("div", { class: "chat-menu-head" }, T("Knocking")),
        d.knocks.map((k) => h("div", { class: "srv-knock" }, h("div", null, (k.name || "") + " #" + k.mn + " · ",
          h("span", { class: k.state === "failed" ? "" : "muted" }, k.state === "failed" ? "⚠ " + T("couldn't get in: {0}", T(k.why)) : k.state === "door" ? T("trying your second way in…") : T("connecting…"))))),
        d.knocks.some((k) => k.state === "failed") ? h("div", { class: "muted small" }, T("When two homes' networks can't meet: a relay gets round it, and only one of you needs one (🏠＋ Servers → A relay, for long distances). Or tick “Reach me through Cloudflare's tunnel” under “A second way in” below.")) : null] : null,
      h("div", { class: "chat-menu-head" }, T("People ({0} here, {1} in all)", people.filter((q) => q.on).length, people.length)),
      people.map((q) => h("div", { class: "row srv-person" }, h("span", { class: "srv-dot" + (q.on ? " on" : "") }),
        h("span", { class: "grow chat-name", style: "color:" + nameColor(q.member), onclick: (e) => personMenu(host, d, q.member, q.name, e.currentTarget) }, (q.name || "#" + q.member) + (q.member === me.member ? " " + T("(you)") : "")),
        h("span", { class: "muted small" }, (q.role === "host" ? T("host") : q.role === "mod" ? T("moderator") : "") + " #" + q.member))),
      mod && v.bans && v.bans.length ? [h("div", { class: "chat-menu-head" }, T("Banned")),
        v.bans.map((b) => h("div", { class: "row" }, h("span", { class: "grow" }, (b.name || "") + " #" + b.member), h("button", { class: "btn sm", onclick: () => doIt(host, { t: "unban", member: b.member }) }, T("Unban"))))] : null,
      mod ? [h("div", { class: "chat-menu-head" }, T("Channels")),
        v.channels.map((c) => h("div", { class: "row" }, h("span", { class: "grow" }, "#" + c.name + (c.post === "mods" ? " " + T("(moderators post)") : "")),
          v.channels.length > 1 ? h("button", { class: "btn sm", onclick: () => doIt(host, { t: "chan", op: "del", id: c.id }) }, T("Remove")) : null)),
        h("div", { class: "row" }, newCh, h("label", { class: "tick", title: T("Only moderators post in it (rules, news)") }, modsOnly, " " + T("mods post")),
          h("button", { class: "btn sm", onclick: () => { if (newCh.value.trim()) doIt(host, { t: "chan", op: "add", name: newCh.value.trim(), post: modsOnly.checked ? "mods" : "all" }); } }, T("Add")))] : null,
      me.role === "host" ? filesPart(host, v) : null,
      me.role === "host" && d.local ? doorPart() : null,
      me.role === "host" ? [h("div", { class: "chat-menu-head" }, T("Your server")),
        h("div", { class: "row" }, rename, h("button", { class: "btn sm", onclick: () => doIt(host, { t: "name", name: rename.value }) }, T("Rename"))),
        h("div", { class: "row" }, T.parts("Keep lines for {0}", h("select", { onchange: (e) => doIt(host, { t: "name", keepDays: Number(e.target.value) }) }, [1, 7, 30, 90, 365].map((n) => h("option", { value: String(n), selected: v.keepDays === n }, T.n(n, "{0} day", "{0} days")))))),
        h("div", { class: "muted small" }, T("Members join by asking from their own client with your member number (#{0}), while they're in the same room as you, or friends with you both ways. Your game blacklist counts as banned.", host)),
        h("div", { class: "row" }, h("button", { class: "btn sm", onclick: () => { if (window.confirm(T("Stop hosting {0}? Members can't connect till you host it again (nothing is thrown away).", v.name))) act(bcc.ask("srv-stop", st.acct, false)); } }, T("Stop hosting")))]
        : !d.local ? h("div", { class: "row" }, h("button", { class: "btn sm", onclick: () => forget(d) }, T("Leave this server"))) : null);
  }

  // ── (v0.21) a relay, for long distances: this client's own, for every connection it makes (host or member) ──
  function relayPart() {
    if (!st.relay) { st.relay = { loading: true }; bcc.ask("relay-get").then((r) => { st.relay = r || {}; x.redraw(); }, () => { st.relay = {}; }); }
    const R = st.relay || {};
    const head = h("div", { class: "chat-menu-head" }, "🛰️ " + T("A relay, for long distances"));
    if (R.loading) return [head, h("div", { class: "muted small" }, "…")];
    const show = st.relayShow || R.kind || "off";
    const keep = (r) => { if (r && r.info) st.relay = { ...r.info }; x.redraw(); };
    const save = async (o) => {
      const r = await bcc.ask("relay-set", o).catch((e) => ({ ok: false, why: String(e && e.message || e) }));
      if (r && !r.ok) { toast("🛰️ " + T(r.why || "?"), 7000); return false; }
      toast("🛰️ " + (o.kind === "off" ? T("The relay's off.") : T("Saved. New connections use it."))); keep(r); return true;
    };
    const pick = (e) => {
      const v = e.target.value; st.relayShow = v; st.relayTest = null;
      if (v === "off" || (v === "cloudflare" && R.cf) || (v === "own" && R.own)) save({ kind: v }); else x.redraw();
    };
    const test = async () => {
      st.relayTest = { busy: true }; x.redraw();
      const r = await bcc.ask("relay-test").catch((e) => ({ ok: false, why: String(e && e.message || e) }));
      st.relayTest = r || { ok: false, why: "?" }; if (r && r.info) st.relay = { ...r.info }; x.redraw();
    };
    const drop = async (kind) => {
      if (!window.confirm(T("Take this relay's details off this computer?"))) return;
      const r = await bcc.ask("relay-remove", kind).catch(() => null); st.relayShow = ""; st.relayTest = null; keep(r);
    };
    const field = (o) => h("input", { autocomplete: "off", spellcheck: "false", ...o });
    let form = null;
    if (show === "cloudflare") {
      const id = field({ placeholder: T("TURN key ID"), value: R.cf ? R.cf.id : "", maxlength: "64" });
      const secret = field({ type: "password", placeholder: R.cf ? T("Secret kept (ends …{0}): leave this blank to keep it", R.cf.tail) : T("The key's secret (Cloudflare shows it once, when the key's made)"), maxlength: "300" });
      form = [h("div", { class: "row" }, id), h("div", { class: "row" }, secret, h("button", { class: "btn sm main", onclick: async () => { if (await save({ kind: "cloudflare", id: id.value, secret: secret.value })) secret.value = ""; } }, T("Save"))),
        h("div", { class: "muted small" }, T("Make one in Cloudflare's dashboard: Realtime → TURN Server → Create TURN key. The first 1,000 GB each month are free, then $0.05 a GB (Cloudflare may ask for a card). The secret's kept locked on this computer and only ever sent to Cloudflare, which gives back passes good for a day."))];
    } else if (show === "own") {
      const urls = field({ placeholder: T("its address: turn:relay.example.net:3478 (more than one: spaces between)"), value: R.own ? R.own.urls.join(" ") : "", maxlength: "900" });
      const user = field({ placeholder: T("user name"), value: R.own ? R.own.user : "", maxlength: "128" });
      const pw = field({ type: "password", placeholder: R.own ? T("Password kept (ends …{0}): leave this blank to keep it", R.own.tail) : T("password"), maxlength: "256" });
      form = [h("div", { class: "row" }, urls), h("div", { class: "row" }, user, pw, h("button", { class: "btn sm main", onclick: async () => { if (await save({ kind: "own", urls: urls.value, user: user.value, password: pw.value })) pw.value = ""; } }, T("Save"))),
        h("div", { class: "muted small" }, T("A relay server of your own, or one you pay for (TURN, like coturn). The password's kept locked on this computer and only ever sent to that relay."))];
    }
    const RT = st.relayTest;
    const on = R.kind !== "off" && R.kind === show;
    return [head,
      h("div", { class: "muted small" }, T("When two homes' networks can't connect directly (far apart, or an internet that shares one address between homes), a relay passes things along, still locked so only you and they can read them. Only one side needs one: with yours set, you reach anyone and anyone reaches you. The direct way is always tried too, and used when it works.")),
      h("div", { class: "row" }, h("select", { onchange: pick }, [["off", T("Off")], ["cloudflare", T("Cloudflare's relay (your own key)")], ["own", T("Another relay server (TURN)")]].map(([v, t]) => h("option", { value: v, selected: show === v }, t)))),
      form,
      on && R.why ? h("div", { class: "srv-warn" }, "⚠ " + T(R.why)) : null,
      on && R.kind === "cloudflare" && R.until ? h("div", { class: "muted small" }, T("A pass from Cloudflare, good till {0}.", new Date(R.until).toLocaleString(T.lang(), { weekday: "short", hour: "2-digit", minute: "2-digit" }))) : null,
      on ? h("div", { class: "row" },
        h("button", { class: "btn sm", disabled: !!(RT && RT.busy), onclick: test }, RT && RT.busy ? T("Testing…") : T("Test it")),
        h("span", { class: "grow small" }, RT && !RT.busy ? (RT.ok ? "✅ " + T("The relay answered (this computer reached it by {0}).", String(RT.via || "udp").toUpperCase()) : "⚠ " + T("The relay didn't answer: {0}", T(RT.why || "?"))) : ""),
        h("button", { class: "btn sm", onclick: () => drop(R.kind) }, T("Take it away"))) : null];
  }

  // ── the Servers page ──
  function page() {
    const s = st.srv.get(st.acct) || { list: [], hosting: null };
    const name = h("input", { placeholder: T("Your server's name"), maxlength: "40" });
    const num = h("input", { type: "number", min: "1", placeholder: T("the host's member number") }), note = h("input", { placeholder: T("a note for the host (optional)"), maxlength: "200" });
    return h("div", { class: "srv-pane" },
      h("div", { class: "chat-menu-head" }, "🏠 " + T("Servers")),
      h("div", { class: "muted small" }, T("Chat servers players host themselves, right from their client: channels, private messages, and history kept for whoever was away. Clients connect straight to each other; the game carries the first hello, so nobody needs a password, and the host lets each person in.")),
      s.hosting ? h("div", { class: "row" }, h("span", { class: "grow" }, T("This account hosts {0} ({1} here)", s.hosting.name, s.hosting.online)), h("button", { class: "btn sm", onclick: () => x.pick("s:" + s.hosting.member) }, T("Open")))
        // (v0.14) a phone joins servers; hosting one is for a computer (a phone sleeps, and its server would with it)
        : S && S.phone ? h("div", { class: "muted small" }, T("Hosting a server is for BC Client on a computer. From a phone you can join any server, and lines you send while it's away wait and go when it's back."))
        : [h("div", { class: "chat-menu-head" }, T("Host a server")),
          h("div", { class: "row" }, name, h("button", { class: "btn sm main", onclick: async () => { const r = await act(bcc.ask("srv-host", st.acct, name.value)); if (r && !r.ok) toast(r.why); } }, T("Host it"))),
          h("div", { class: "muted small" }, T("It runs while this account's game is open in the client. Members ask to join with your member number."))],
      h("div", { class: "chat-menu-head" }, T("Join a server")),
      h("div", { class: "row" }, num, note, h("button", { class: "btn sm", onclick: async () => { const r = await act(bcc.ask("srv-join", st.acct, Number(num.value), note.value)); if (r && !r.ok) toast(r.why); else if (r) { await loadAll(st.acct); x.pick("s:" + Number(num.value)); } } }, T("Ask to join"))),
      h("div", { class: "muted small" }, T("Be in the same room as the host when you ask (or friends with them both ways). They see your name and member number, and let you in or not.")),
      s.list.length ? [h("div", { class: "chat-menu-head" }, T("This account's servers")),
        s.list.map((l) => h("div", { class: "row" }, h("span", { class: "grow" }, (STATUS[l.status] || "⚪") + " " + l.name + (l.local ? " " + T("(yours)") : " · #" + l.host) + (l.why ? " · " + l.why : "")),
          h("button", { class: "btn sm", onclick: () => x.pick("s:" + l.host) }, T("Open"))))] : null,
      // (v0.21) a phone joins through the host's relay, or its own later; setting one is on a computer for now
      S && S.phone ? null : relayPart());
  }

  // ── doing things ──
  async function doIt(host, m) {
    const r = await act(bcc.ask("srv-do", st.acct, host, m));
    if (r && !r.ok && r.why) toast(r.why);
  }
  async function forget(d) {
    if (!window.confirm(T("Leave {0}? Its lines go from this computer; you can ask to join again.", d.name))) return;
    await act(bcc.ask("srv-do", st.acct, d.host, { t: "forget" }));
  }
  // the line at the bottom, while a server is open
  function foot() {
    if (st.ch === "s:+") return { placeholder: S && S.phone ? T("Pick a server, or join one") : T("Pick a server, or host one"), disabled: true, label: "🏠" };
    const host = hostOf(st.ch), d = data(host), ch = chOf(host);
    const known = d && d.status !== "in" && d.status !== "no" && !d.local && d.view;
    if (known && !ch.startsWith("dm:")) return { placeholder: T("Message #{0} on {1}… (it waits, and goes when the server's back)", ch, d.name), label: "🏠⏳ #" + ch };
    if (!d || d.status !== "in" || st.smembers) return { placeholder: !d || d.status !== "in" ? T("Not connected") : T("Back to a channel to talk"), disabled: true, label: "🏠" };
    if (ch.startsWith("dm:")) { const mn = Number(ch.slice(3)); return { placeholder: T("A private message to {0}… (locked for them alone)", nameIn(d, mn)), label: "✉️ " + nameIn(d, mn) }; }
    const c = (d.view.channels || []).find((q) => q.id === ch);
    const can = c && (c.post !== "mods" || isMod(host));
    return { placeholder: can ? T("Message #{0} on {1}…", ch, d.name) : T("Only moderators post in #{0}", ch), disabled: !can, label: "🏠 #" + ch };
  }
  // (v0.16) who a line here goes to (its send language is kept under the key), and what they've said lately
  function target() {
    const host = hostOf(st.ch), d = data(host), ch = chOf(host), key = "s:" + host + "|" + ch;
    if (!d || !d.view) return { key, name: "#" + ch, recent: [] };
    const me = d.view.me && d.view.me.member;
    if (ch.startsWith("dm:")) { const mn = Number(ch.slice(3)); return { key, name: nameIn(d, mn), recent: (d.dms || []).filter((m) => !m.mine && !m.locked && m.from === mn).slice(-12).map((m) => m.text), one: true }; }
    return { key, name: "#" + ch, recent: (d.lines || []).filter((m) => m.ch === ch && m.from !== me && !m.del && !m.file && !m.film && m.text).slice(-20).map((m) => m.text) };
  }
  async function say(text) {
    const host = hostOf(st.ch), ch = chOf(host);
    if (ch.startsWith("dm:")) return bcc.ask("srv-dm", st.acct, host, Number(ch.slice(3)), text);
    return bcc.ask("srv-do", st.acct, host, { t: "say", ch, text });
  }

  return { isSrv, tabs, draw, foot, send: say, target, loadAll, seenNow, drawWatch };
}
