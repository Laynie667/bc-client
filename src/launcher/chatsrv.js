// (v0.10) Player-hosted chat servers in the chat panel: a 🏠 button for each server this account is in (its channels,
// its people, private messages), and the 🏠 Servers page (host one, ask to join one). The client does the talking
// (servers.js); this only draws and asks.
/* global h, put, bcc, toast, act, BccMedia, BccPlayers, document */
"use strict";

function createSrvView(x) {
  // x: { st, el, input, prefs, popup, item, closeMenu, hhmm, linkify, redraw, drawChans }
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

  const isSrv = (id) => typeof id === "string" && id.startsWith("s:");
  const hostOf = (id) => Number(String(id).slice(2)) || 0;
  const key = (host) => st.acct + "|" + host;
  const data = (host) => st.srvData.get(key(host)) || null;
  const chOf = (host) => st.sch.get(key(host)) || "general";
  const mine = (host) => { const d = data(host); return d && d.view && d.view.me ? d.view.me : { role: "" }; };
  const isMod = (host) => /^(host|mod)$/.test(mine(host).role);
  const STATUS = { in: "🏠", hello: "⏳", waiting: "⏳", dialing: "⏳", knocking: "⏳", off: "⚪", no: "⛔" };
  const ABOUT = {
    dialing: "Getting ready to say hello…", knocking: "Saying hello to the host, through the game…", hello: "Connected: being let in…",
    waiting: "Asked to join: waiting for the host or a moderator to let you in.", off: "Not connected right now.", no: "",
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
    if (!d || !d.acct) return;
    if (d.ask && d.acct === st.acct) toast("🏠 " + (d.ask.name || "Someone") + " #" + d.ask.member + " asks to join your server", 6000);
    if (d.dm && d.acct === st.acct && !(st.ch === "s:" + d.host && chOf(d.host) === "dm:" + d.dm.from)) toast("✉️ A private message from " + (d.dm.name || "#" + d.dm.from), 5000);
    if (d.err && d.acct === st.acct) toast("🏠 " + d.err, 5000);
    if (d.watch && d.watch.w && d.acct === st.acct && !(W.key === d.acct + "|" + d.host + "|" + d.watch.ch)) {
      const meNow = (data(d.host) || { view: null }).view, mine = meNow && meNow.me && d.watch.w.by === meNow.me.member && d.watch.from === 0;
      // (you started it, or you're looking at that channel: you're in; otherwise a nudge)
      if (mine || (st.ch === "s:" + d.host && chOf(d.host) === d.watch.ch)) joinWatch(d.host, d.watch.ch);
      else if (!d.watch.from) toast("📺 " + (d.watch.w.byName || "Someone") + " put a film on to watch together in #" + d.watch.ch, 6000);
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
      out.push({ id: "s:" + l.host, name: l.name, icon: STATUS[l.status] || "⚪", srv: l.host, about: l.name + (l.local ? " (your server)" : " (hosted by #" + l.host + ")") + ". " + (ABOUT[l.status] || ""), unread });
    }
    out.push({ id: "s:+", name: out.length ? "" : "Servers", icon: "🏠＋", about: "Host a server of your own, or ask to join someone's" });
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
    if (d.status !== "in") body.push(h("div", { class: "chat-empty" }, statusText(d)));
    else if (st.smembers) body.push(membersPane(host, d));
    else body.push(...linesOf(host, d));
    put(list, bar, body);
    if (!st.smembers) list.scrollTop = list.scrollHeight;
  }
  function statusText(d) {
    const why = d.why ? " (" + d.why + ")" : "";
    if (d.status === "no") return [h("div", null, "⛔ " + (d.why || "Not let in.")), h("div", { class: "row" }, h("button", { class: "btn sm", onclick: () => doIt(d.host, { t: "retry" }) }, "Ask again"), h("button", { class: "btn sm", onclick: () => forget(d) }, "Remove it"))];
    if (d.status === "off") return [h("div", null, "⚪ Not connected" + why + ". It tries again by itself every so often, while this account's game is open."),
      h("div", { class: "muted small" }, "The hello goes through the game: be in the same room as the host, or friends with them both ways."),
      h("div", { class: "row" }, h("button", { class: "btn sm", onclick: () => doIt(d.host, { t: "retry" }) }, "Try now"), h("button", { class: "btn sm", onclick: () => forget(d) }, "Leave it"))];
    return h("div", null, (STATUS[d.status] || "") + " " + (ABOUT[d.status] || d.status));
  }
  function srvBar(host, d) {
    const ch = chOf(host), v = d.view;
    const chans = v ? v.channels.map((c) => h("button", { class: "chat-chan" + (ch === c.id && !st.smembers ? " on" : ""), title: c.topic || "#" + c.name + (c.post === "mods" ? " (only moderators post here)" : ""), onclick: () => { st.smembers = false; st.sch.set(key(host), c.id); x.redraw(); } }, "#" + c.name)) : [];
    const dmWith = [...new Set((d.dms || []).map((m) => (m.mine ? m.to : m.from)))].slice(-6);
    const dms = dmWith.map((mn) => h("button", { class: "chat-chan person" + (ch === "dm:" + mn && !st.smembers ? " on" : ""), title: "Private messages with " + nameIn(d, mn) + " (locked: only the two of you can read them)", onclick: () => { st.smembers = false; st.sch.set(key(host), "dm:" + mn); x.redraw(); } }, "✉️ " + nameIn(d, mn)));
    const asks = v && v.asks ? v.asks.length : 0;
    const film = h("input", { placeholder: "a film's link: .mp4, .mkv, a live stream, YouTube, Vimeo, archive.org, Dropbox…" });
    const startFilm = () => startFrom(host, film.value, chOf(host).startsWith("dm:") ? "general" : chOf(host));
    film.addEventListener("keydown", (e) => { if (e.key === "Enter") { film.blur(); startFilm(); } });
    const w = d.watch && d.watch[ch];
    return h("div", { class: "srv-bar" },
      h("div", { class: "row" }, h("b", { class: "grow" }, (STATUS[d.status] || "") + " " + d.name), d.local ? h("span", { class: "muted small" }, "your server") : h("span", { class: "muted small" }, "#" + host),
        d.status === "in" && !ch.startsWith("dm:") ? h("button", { class: "icon" + (st.watchBox ? " on" : ""), title: w ? "A film's on in #" + ch + (W.key === st.acct + "|" + host + "|" + ch ? "" : ": join in") : "Watch a film together in #" + ch,
          onclick: () => { if (w && W.key !== st.acct + "|" + host + "|" + ch) joinWatch(host, ch); else { st.watchBox = !st.watchBox; x.redraw(); } } }, w ? "📺•" : "📺") : null,
        h("button", { class: "icon" + (st.smembers ? " on" : ""), title: "People" + (isMod(host) ? ", asks and settings" : ""), onclick: () => { st.smembers = !st.smembers; x.redraw(); } }, "👥" + (asks ? " " + asks : ""))),
      h("div", { class: "srv-chans" }, chans, dms),
      st.watchBox && d.status === "in" ? [h("div", { class: "row" }, film, h("button", { class: "btn sm main", onclick: startFilm }, "Watch together")),
        st.boxPick ? h("div", { class: "srv-picks" }, h("span", { class: "muted small" }, st.boxPick.note + ": "), st.boxPick.choices.map((c) => h("button", { class: "btn sm", onclick: () => { const pk = st.boxPick; st.boxPick = null; st.watchBox = false; doIt(host, { t: "watch", ch: pk.ch, op: "start", url: c.url }); } }, c.name))) : null] : null);
  }
  const nameIn = (d, mn) => { const p = d.view && (d.view.members || []).find((q) => q.member === mn); if (p) return p.name || "#" + mn; const m = (d.dms || []).find((q) => q.from === mn && q.name); return m ? m.name : "#" + mn; };
  function linesOf(host, d) {
    const ch = chOf(host), p = x.prefs();
    if (ch.startsWith("dm:")) {
      const mn = Number(ch.slice(3)), list = (d.dms || []).filter((m) => (m.mine ? m.to : m.from) === mn);
      return list.length ? list.map((m) => h("div", { class: "chat-line k-whisper" + (m.mine ? " mine" : "") },
        p.times ? h("span", { class: "chat-time" }, x.hhmm(m.t, p.clock === "12")) : null,
        h("span", { class: "chat-body" }, m.mine ? "✉️ to " + nameIn(d, mn) + ": " : "✉️ " + (m.name || nameIn(d, mn)) + ": ", m.locked ? h("i", null, m.text) : x.linkify(m.text))))
        : [h("div", { class: "chat-empty" }, "Private messages with " + nameIn(d, mn) + " show here. They're locked on your computer for them alone: the host's client passes them on but can't read them.")];
    }
    const list = d.lines.filter((m) => m.ch === ch);
    const out = [];
    if (d.more || list.length >= 100) out.push(h("button", { class: "btn sm srv-more", onclick: () => doIt(host, { t: "more", ch }) }, "Older lines"));
    if (!list.length) out.push(h("div", { class: "chat-empty" }, "Nothing in #" + ch + " yet. Say hello!"));
    for (const m of list) {
      const me = d.view && d.view.me && m.from === d.view.me.member;
      out.push(h("div", { class: "chat-line k-chat" + (me ? " mine" : "") + (m.del ? " srv-del" : "") },
        p.times ? h("span", { class: "chat-time", title: new Date(m.t).toLocaleString() }, x.hhmm(m.t, p.clock === "12")) : null,
        h("span", { class: "chat-body" }, h("span", { class: "chat-name", style: "color:" + nameColor(m.from), title: "#" + m.from, onclick: (e) => personMenu(host, d, m.from, m.name, e.currentTarget, m) }, m.name || "#" + m.from), ": ",
          m.del ? h("i", null, "(taken down)") : m.film ? ["📺 put on a film to watch together: ", x.linkify(m.text), " ", watchJoinBtn(host, d, m)] : x.linkify(m.text)),
        m.del || m.film ? null : mediaOf(host, d, m)));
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
          out.push(h("div", { class: "srv-media srv-picks" }, h("span", { class: "muted small" }, (f.title ? f.title + ": " : "") + f.note + ". Which one? "),
            f.choices.slice(0, 30).map((c) => h("button", { class: "btn sm", onclick: () => { st.picked.set(mo.url, c.url); x.redraw(); } }, c.name))));
          continue;
        } else if (f && f.embed) mo = { kind: "embed", url: f.embed, site: mo.site, auto: false };
        else if (!f || f.busy || !f.url) { out.push(h("div", { class: "srv-media" }, h("button", { class: "btn sm", disabled: !!(f && f.busy), onclick: () => findFilm(mo.url) }, f && f.busy ? "Looking…" : "🎬 Find the " + mo.site + " film"), f && !f.busy && !f.url ? h("span", { class: "muted small" }, " " + f.note) : null)); continue; }
        else mo = { kind: f.pic ? "pic" : "film", url: f.url, site: mo.site, auto: true, stream: !!f.stream };
      }
      if (!mo.kind) continue;
      const show = pref === "all" || (pref === "trusted" && mo.auto) || st.shown.has(mo.url);
      if (mo.kind === "embed") {
        out.push(h("div", { class: "srv-media srv-embed" },
          st.shown.has(mo.url) ? BccPlayers.linePlayer(mo.url) : h("button", { class: "btn sm", onclick: () => { st.shown.add(mo.url); x.redraw(); } }, "▶ Play the " + mo.site + " video here"),
          h("div", { class: "row" }, watchBtn(host, m.ch, mo.url, d, mo.start), h("a", { href: "#", "data-link": raw, class: "small" }, "open on " + mo.site))));
        continue;
      }
      if (!show) { out.push(h("div", { class: "srv-media" }, h("button", { class: "btn sm", title: "Showing it tells " + mo.site + " someone's looking", onclick: () => { st.shown.add(mo.url); x.redraw(); } }, (mo.kind === "pic" ? "🖼️ Show the picture" : mo.stream ? "🔴 Show the stream" : "🎬 Show the film") + " (from " + mo.site + ")"))); continue; }
      if (mo.kind === "pic") out.push(h("div", { class: "srv-media" }, h("img", { class: "srv-pic", src: mo.url, alt: "", loading: "lazy", referrerpolicy: "no-referrer", title: "Click to see it bigger", onclick: () => big(mo.url), onerror: (e) => { e.target.replaceWith(h("span", { class: "muted small" }, "(the picture wouldn't load)")); } })));
      else out.push(h("div", { class: "srv-media" }, mo.stream ? h("span", { class: "srv-live", title: "A live stream (or a film sent in pieces)" }, "🔴") : null,
        h("video", { class: "srv-film", src: mo.url, controls: "", preload: "metadata", playsinline: "", loop: /giphy|imgur|redgifs|tenor/.test(mo.site) ? "" : null,
          onerror: (e) => { e.target.replaceWith(h("span", { class: "muted small" }, "(this film won't play here: its kind of file, or its site doesn't let other pages play it)")); } }),
        watchBtn(host, m.ch, mo.url, d)));
    }
    return out.length ? out : null;
  }
  async function findFilm(url, opt) {
    st.found.set(url, { busy: true }); x.redraw();
    let r = null; try { r = await bcc.ask("media-find", url, opt || null); } catch (e) { r = null; }
    st.found.set(url, r && typeof r === "object" ? r : { url: "", note: "it didn't answer" }); x.redraw();
    return st.found.get(url);
  }
  function big(url) {
    const o = h("div", { class: "srv-big", title: "Click to close", onclick: () => o.remove() }, h("img", { src: url, alt: "", referrerpolicy: "no-referrer" }));
    document.body.append(o);
  }
  function watchBtn(host, ch, url, d, start) {
    if (!BccMedia.watchable(url) || !d.view) return null;
    const c = (d.view.channels || []).find((q) => q.id === ch);
    if (!c || (c.post === "mods" && !isMod(host))) return null;
    return h("button", { class: "btn sm", title: BccMedia.syncable(url) ? "Everyone here watches it with you: play, pause and skipping follow you" : "Everyone here gets the same video (its own player: they press play themselves)",
      onclick: () => doIt(host, { t: "watch", ch, op: "start", url, pos: start || 0 }) }, "📺 Watch together");
  }
  function watchJoinBtn(host, d, m) {
    const w = d.watch && d.watch[m.ch];
    if (!w || w.url !== m.text) return null;
    return W.key === st.acct + "|" + host + "|" + m.ch ? h("span", { class: "muted small" }, "(on now)") : h("button", { class: "btn sm main", onclick: () => joinWatch(host, m.ch) }, "Join in");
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
      else { toast((r && r.note) || "No film found there"); return; }
    }
    if (!(mo.kind === "film" || mo.kind === "embed") || !BccMedia.watchable(mo.url)) { toast("That isn't a film that can be watched together: a link to a film's own file (.mp4, .webm, .mkv, a live stream), or YouTube, Vimeo, archive.org, Dropbox, Google Drive, Streamable, RedGIFs, Pixeldrain and the like"); return; }
    st.watchBox = false; doIt(host, { t: "watch", ch, op: "start", url: mo.url, pos: start });
  }

  // ── (v0.11) watching together: one film at a time, docked at the top of the panel, in step with whoever steers it ──
  // (v0.12) through BccPlayers: a film's own file, YouTube's and Vimeo's players steered, other sites' players only shown
  const W = { key: "", acct: "", host: 0, ch: "", url: "", p: null, beat: 0, warned: false, big: false, fold: false, autoFold: false };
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
    if (!d || !w) { const was = !!W.url; leaveWatch(true); if (was) toast("📺 The film's over (it was stopped, or the server's gone)"); return; }
    if (W.acct !== st.acct) { box.hidden = true; if (W.p && W.p.playing()) W.p.pause(); return; }
    box.hidden = false;
    box.classList.toggle("big", !!W.big);
    // (0.12.1) folded to a strip by hand, or by itself once the film ended; it opens again when someone plays it
    if (W.autoFold && w.playing && !W.wasPlaying) W.fold = W.autoFold = false;
    W.wasPlaying = !!w.playing;
    box.classList.toggle("fold", !!W.fold);
    if (W.url !== w.url) {
      dropPlayer();
      W.url = w.url;
      W.p = BccPlayers.player(w.kind, w.url, { start: w.pos, onMove: moved, onError: () => toast("📺 That film won't play here (its kind of file, or its site doesn't let other pages play it)", 6000) });
      W.p.onReady(() => apply(watchNow()));
      W.fold = W.autoFold = false; box.classList.remove("fold");
      if (W.p.video) W.p.video.addEventListener("ended", () => { if (!W.fold) { W.fold = W.autoFold = true; drawWatch(); } });
      // (whoever steers tells the others where it's up to now and then, so nobody drifts)
      if (W.p.steer) W.beat = setInterval(() => { const ww = watchNow(); if (W.p && W.p.playing() && ww && steering(ww)) send("play", W.p.time()); }, 15000);
      put(box, h("div", { class: "srv-watch-head" }), W.p.el);
    }
    const head = box.querySelector(".srv-watch-head"), can = steering(w), steer = W.p && W.p.steer;
    put(head, h("span", { class: "grow" }, "📺 " + (w.byName || "Someone") + "'s film · #" + W.ch + " on " + d.name + (!steer ? " (its own player: press play yourself)" : can ? " · you steer it" : "")),
      steer ? h("button", { class: "icon", title: "Back to where everyone's up to", onclick: () => apply(watchNow(), true) }, "⟲") : null,
      h("button", { class: "icon" + (W.fold ? " on" : ""), title: W.fold ? "Show the film again" : "Fold it to a strip (it carries on)", onclick: () => { W.fold = !W.fold; W.autoFold = false; drawWatch(); } }, W.fold ? "▾" : "▴"),
      h("button", { class: "icon" + (W.big ? " on" : ""), title: W.big ? "Smaller" : "Bigger", onclick: () => { W.big = !W.big; box.classList.toggle("big", W.big); } }, "⤢"),
      W.p && W.p.video && document.pictureInPictureEnabled ? h("button", { class: "icon", title: "Pop it out into a little window that stays on top", onclick: () => { const v = W.p && W.p.video; if (!v) return; (document.pictureInPictureElement === v ? document.exitPictureInPicture() : v.requestPictureInPicture()).catch(() => toast("It won't pop out yet: let it load first")); } }, "⧉") : null,
      can ? h("button", { class: "icon", title: "Stop the film for everyone", onclick: () => doIt(W.host, { t: "watch", ch: W.ch, op: "stop" }) }, "⏹") : null,
      h("button", { class: "icon", title: "Leave (it carries on for the others)", onclick: () => leaveWatch() }, "×"));
    apply(w);
  }
  // the player brought to where the server says the film's up to
  function apply(w, force) {
    const p = W.p; if (!p || !w || !p.steer || !p.ready()) return;
    if (!force && Date.now() - (W.movedAt || 0) < 1500) return;   // (0.12.1) our own move is on its way to the server: don't undo it first
    const at = w.pos + (w.playing ? (Date.now() - (w.got || Date.now())) / 1000 : 0);
    if (force || Math.abs(p.time() - at) > (w.kind === "video" ? 1.5 : 2.5)) p.seek(at);
    if (w.playing && !p.playing()) p.play().catch(() => { if (!W.warned) { W.warned = true; toast("📺 Press play to join in"); } });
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
      h("div", { class: "chat-menu-head" }, (name || "#" + mn) + "  #" + mn + (them.role === "host" ? " · host" : them.role === "mod" ? " · moderator" : "")),
      mn !== me.member ? x.item("✉️ A private message", () => { st.smembers = false; st.sch.set(key(host), "dm:" + mn); x.redraw(); x.input.focus(); }) : null,
      line && !line.del && (line.from === me.member || mod) ? x.item("🗑️ Take this line down", () => doIt(host, { t: "del", seq: line.seq })) : null,
      canAct ? x.item("👢 Kick them (they can ask again)", () => doIt(host, { t: "kick", member: mn })) : null,
      canAct ? x.item("⛔ Ban them", () => doIt(host, { t: "ban", member: mn })) : null,
      me.role === "host" && mn !== me.member && them.role ? x.item(them.role === "mod" ? "⬇️ No longer a moderator" : "⭐ Make them a moderator", () => doIt(host, { t: "role", member: mn, role: them.role === "mod" ? "member" : "mod" })) : null,
    ]);
  }
  function membersPane(host, d) {
    const v = d.view, me = v.me || {}, mod = isMod(host);
    const people = (v.members || []).slice().sort((a, b) => (b.on - a.on) || ({ host: 0, mod: 1, member: 2 }[a.role] - { host: 0, mod: 1, member: 2 }[b.role]) || String(a.name).localeCompare(String(b.name)));
    const newCh = h("input", { placeholder: "new channel", maxlength: "24" }), modsOnly = h("input", { type: "checkbox" });
    const rename = h("input", { value: v.name, maxlength: "40" });
    return h("div", { class: "srv-pane" },
      mod && v.asks && v.asks.length ? [h("div", { class: "chat-menu-head" }, "Asking to join"),
        v.asks.map((a) => h("div", { class: "row" }, h("span", { class: "grow" }, (a.name || "") + " #" + a.member, a.note ? h("span", { class: "muted small" }, " · " + a.note) : null),
          h("button", { class: "btn sm main", onclick: () => doIt(host, { t: "let", member: a.member, yes: true }) }, "Let in"),
          h("button", { class: "btn sm", onclick: () => doIt(host, { t: "let", member: a.member, yes: false }) }, "Turn away")))] : null,
      h("div", { class: "chat-menu-head" }, "People (" + people.filter((q) => q.on).length + " here, " + people.length + " in all)"),
      people.map((q) => h("div", { class: "row srv-person" }, h("span", { class: "srv-dot" + (q.on ? " on" : "") }),
        h("span", { class: "grow chat-name", style: "color:" + nameColor(q.member), onclick: (e) => personMenu(host, d, q.member, q.name, e.currentTarget) }, (q.name || "#" + q.member) + (q.member === me.member ? " (you)" : "")),
        h("span", { class: "muted small" }, (q.role === "host" ? "host" : q.role === "mod" ? "moderator" : "") + " #" + q.member))),
      mod && v.bans && v.bans.length ? [h("div", { class: "chat-menu-head" }, "Banned"),
        v.bans.map((b) => h("div", { class: "row" }, h("span", { class: "grow" }, (b.name || "") + " #" + b.member), h("button", { class: "btn sm", onclick: () => doIt(host, { t: "unban", member: b.member }) }, "Unban")))] : null,
      mod ? [h("div", { class: "chat-menu-head" }, "Channels"),
        v.channels.map((c) => h("div", { class: "row" }, h("span", { class: "grow" }, "#" + c.name + (c.post === "mods" ? " (moderators post)" : "")),
          v.channels.length > 1 ? h("button", { class: "btn sm", onclick: () => doIt(host, { t: "chan", op: "del", id: c.id }) }, "Remove") : null)),
        h("div", { class: "row" }, newCh, h("label", { class: "tick", title: "Only moderators post in it (rules, news)" }, modsOnly, " mods post"),
          h("button", { class: "btn sm", onclick: () => { if (newCh.value.trim()) doIt(host, { t: "chan", op: "add", name: newCh.value.trim(), post: modsOnly.checked ? "mods" : "all" }); } }, "Add"))] : null,
      me.role === "host" ? [h("div", { class: "chat-menu-head" }, "Your server"),
        h("div", { class: "row" }, rename, h("button", { class: "btn sm", onclick: () => doIt(host, { t: "name", name: rename.value }) }, "Rename")),
        h("div", { class: "row" }, "Keep lines for ", h("select", { onchange: (e) => doIt(host, { t: "name", keepDays: Number(e.target.value) }) }, [1, 7, 30, 90, 365].map((n) => h("option", { value: String(n), selected: v.keepDays === n }, n + (n === 1 ? " day" : " days"))))),
        h("div", { class: "muted small" }, "Members join by asking from their own client with your member number (#" + host + "), while they're in the same room as you, or friends with you both ways. Your game blacklist counts as banned."),
        h("div", { class: "row" }, h("button", { class: "btn sm", onclick: () => { if (window.confirm("Stop hosting " + v.name + "? Members can't connect till you host it again (nothing is thrown away).")) act(bcc.ask("srv-stop", st.acct, false)); } }, "Stop hosting"))]
        : !d.local ? h("div", { class: "row" }, h("button", { class: "btn sm", onclick: () => forget(d) }, "Leave this server")) : null);
  }

  // ── the Servers page ──
  function page() {
    const s = st.srv.get(st.acct) || { list: [], hosting: null };
    const name = h("input", { placeholder: "Your server's name", maxlength: "40" });
    const num = h("input", { type: "number", min: "1", placeholder: "the host's member number" }), note = h("input", { placeholder: "a note for the host (optional)", maxlength: "200" });
    return h("div", { class: "srv-pane" },
      h("div", { class: "chat-menu-head" }, "🏠 Servers"),
      h("div", { class: "muted small" }, "Chat servers players host themselves, right from their client: channels, private messages, and history kept for whoever was away. Clients connect straight to each other; the game carries the first hello, so nobody needs a password, and the host lets each person in."),
      s.hosting ? h("div", { class: "row" }, h("span", { class: "grow" }, "This account hosts " + s.hosting.name + " (" + s.hosting.online + " here)"), h("button", { class: "btn sm", onclick: () => x.pick("s:" + s.hosting.member) }, "Open"))
        : [h("div", { class: "chat-menu-head" }, "Host a server"),
          h("div", { class: "row" }, name, h("button", { class: "btn sm main", onclick: async () => { const r = await act(bcc.ask("srv-host", st.acct, name.value)); if (r && !r.ok) toast(r.why); } }, "Host it")),
          h("div", { class: "muted small" }, "It runs while this account's game is open in the client. Members ask to join with your member number.")],
      h("div", { class: "chat-menu-head" }, "Join a server"),
      h("div", { class: "row" }, num, note, h("button", { class: "btn sm", onclick: async () => { const r = await act(bcc.ask("srv-join", st.acct, Number(num.value), note.value)); if (r && !r.ok) toast(r.why); else if (r) { await loadAll(st.acct); x.pick("s:" + Number(num.value)); } } }, "Ask to join")),
      h("div", { class: "muted small" }, "Be in the same room as the host when you ask (or friends with them both ways). They see your name and member number, and let you in or not."),
      s.list.length ? [h("div", { class: "chat-menu-head" }, "This account's servers"),
        s.list.map((l) => h("div", { class: "row" }, h("span", { class: "grow" }, (STATUS[l.status] || "⚪") + " " + l.name + (l.local ? " (yours)" : " · #" + l.host) + (l.why ? " · " + l.why : "")),
          h("button", { class: "btn sm", onclick: () => x.pick("s:" + l.host) }, "Open")))] : null);
  }

  // ── doing things ──
  async function doIt(host, m) {
    const r = await act(bcc.ask("srv-do", st.acct, host, m));
    if (r && !r.ok && r.why) toast(r.why);
  }
  async function forget(d) {
    if (!window.confirm("Leave " + d.name + "? Its lines go from this computer; you can ask to join again.")) return;
    await act(bcc.ask("srv-do", st.acct, d.host, { t: "forget" }));
  }
  // the line at the bottom, while a server is open
  function foot() {
    if (st.ch === "s:+") return { placeholder: "Pick a server, or host one", disabled: true, label: "🏠" };
    const host = hostOf(st.ch), d = data(host), ch = chOf(host);
    if (!d || d.status !== "in" || st.smembers) return { placeholder: !d || d.status !== "in" ? "Not connected" : "Back to a channel to talk", disabled: true, label: "🏠" };
    if (ch.startsWith("dm:")) { const mn = Number(ch.slice(3)); return { placeholder: "A private message to " + nameIn(d, mn) + "… (locked for them alone)", label: "✉️ " + nameIn(d, mn) }; }
    const c = (d.view.channels || []).find((q) => q.id === ch);
    const can = c && (c.post !== "mods" || isMod(host));
    return { placeholder: can ? "Message #" + ch + " on " + d.name + "…" : "Only moderators post in #" + ch, disabled: !can, label: "🏠 #" + ch };
  }
  async function say(text) {
    const host = hostOf(st.ch), ch = chOf(host);
    if (ch.startsWith("dm:")) return bcc.ask("srv-dm", st.acct, host, Number(ch.slice(3)), text);
    return bcc.ask("srv-do", st.acct, host, { t: "say", ch, text });
  }

  return { isSrv, tabs, draw, foot, send: say, loadAll, seenNow, drawWatch };
}
