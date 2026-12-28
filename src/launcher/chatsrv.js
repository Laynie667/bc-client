// (v0.10) Player-hosted chat servers in the chat panel: a 🏠 button for each server this account is in (its channels,
// its people, private messages), and the 🏠 Servers page (host one, ask to join one). The client does the talking
// (servers.js); this only draws and asks.
/* global h, put, bcc, toast, act */
"use strict";

function createSrvView(x) {
  // x: { st, el, input, prefs, popup, item, closeMenu, hhmm, linkify, redraw, drawChans }
  const st = x.st;
  st.srv = new Map();     // account -> { list, hosting }
  st.srvData = new Map(); // "acct|host" -> what servers.js says about it (view, lines, dms…)
  st.sch = new Map();     // "acct|host" -> the channel open in it ("general", or "dm:<member>")
  st.sseen = new Map();   // "acct|host|channel" -> the last line number seen there
  st.smembers = false;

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
    await loadList(d.acct);
    if (d.gone) st.srvData.delete(d.acct + "|" + d.host); else if (d.host) await loadOne(d.acct, d.host);
    if (d.acct !== st.acct) return;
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
    return h("div", { class: "srv-bar" },
      h("div", { class: "row" }, h("b", { class: "grow" }, (STATUS[d.status] || "") + " " + d.name), d.local ? h("span", { class: "muted small" }, "your server") : h("span", { class: "muted small" }, "#" + host),
        h("button", { class: "icon" + (st.smembers ? " on" : ""), title: "People" + (isMod(host) ? ", asks and settings" : ""), onclick: () => { st.smembers = !st.smembers; x.redraw(); } }, "👥" + (asks ? " " + asks : ""))),
      h("div", { class: "srv-chans" }, chans, dms));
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
          m.del ? h("i", null, "(taken down)") : x.linkify(m.text))));
    }
    return out;
  }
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
  async function send(text) {
    const host = hostOf(st.ch), ch = chOf(host);
    if (ch.startsWith("dm:")) return bcc.ask("srv-dm", st.acct, host, Number(ch.slice(3)), text);
    return bcc.ask("srv-do", st.acct, host, { t: "say", ch, text });
  }

  return { isSrv, tabs, draw, foot, send, loadAll, seenNow };
}
