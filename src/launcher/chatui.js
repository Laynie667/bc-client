// (v0.9) The chat panel: docked beside the game in the client's window, or in a window of its own. Each open
// account's chat as its game showed it, in channels, coloured by who said it and how, with search, and a line to say
// things: they go through the game's own chat box or beep sender, so gags and rules still have their say.
/* global document, window, bcc, h, put, S, toast, act, ChatCore */
"use strict";

function createChatPanel(root, { mode = "dock" } = {}) {
  const C = ChatCore, KEEP = 1500;
  const st = {
    acct: "", pinned: false, lastTab: "",
    data: new Map(),     // account -> { msgs, people, me, room }
    loading: new Set(),
    ch: "all",
    dms: new Map(),      // account -> Map(member -> name): who you've whispered or beeped with, for their own tabs
    shut: new Map(),     // account -> Set of person tabs closed by hand
    seen: new Map(),     // account|channel -> the last line number seen there
    to: null,            // { kind: "whisper"|"beep", member, name }, or null for the room
    searching: false, q: "", found: null, history: [], hi: -1, menu: null, gear: false,
  };
  const prefs = () => (S && S.settings && S.settings.chat) || { farm: [260239], words: [], channels: [], times: true, font: 14, log: true, keepDays: 30, follow: true };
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
    list: h("div", { class: "chat-list" }),
    foot: h("div", { class: "chat-foot" }),
  };
  const input = h("textarea", { class: "chat-input", rows: "1", maxlength: "1000", spellcheck: "true", onkeydown: onKey, oninput: grow });
  const toBtn = h("button", { class: "chat-to", title: "Who it goes to: the room, a whisper or a beep", onclick: (e) => pickTarget(e.currentTarget) });
  const sendBtn = h("button", { class: "btn main sm", onclick: () => send() }, "Send");
  const findBox = h("input", { class: "chat-find", type: "search", placeholder: "Search this account's chat and its log…", oninput: findSoon });
  put(el.foot, toBtn, input, sendBtn);
  root.classList.add("chat-panel", "chat-" + mode);
  put(root, el.head, el.chans, el.gear, el.search, el.list, el.foot);
  el.list.addEventListener("click", (e) => {
    const a = e.target.closest && e.target.closest("a[data-link]");
    if (a) { e.preventDefault(); window.open(a.getAttribute("data-link"), "_blank"); }
  });

  // ── channels ──
  function channels() {
    const p = prefs(), list = C.CHANNELS.slice();
    for (const c of p.channels || []) list.push({ id: "c:" + c.id, name: c.name, icon: "📌", about: describe(c), people: c.people, words: c.words, own: c.id });
    const dm = st.dms.get(st.acct), shut = st.shut.get(st.acct) || new Set();
    if (dm) for (const [mn, name] of dm) if (!shut.has(mn)) list.push({ id: "p:" + mn, name, icon: "👤", about: "Your whispers and beeps with " + name + " #" + mn, person: mn });
    return list;
  }
  const describe = (c) => [c.people && c.people.length ? "from " + c.people.map((n) => "#" + n).join(", ") : "", c.words && c.words.length ? "saying " + c.words.join(", ") : ""].filter(Boolean).join(" or ");
  const chanOf = (id) => channels().find((c) => c.id === id) || C.CHANNELS[0];
  const fits = (m, c) => C.inChannel(m, c.own ? { id: c.id, people: c.people, words: c.words } : c.id, prefs());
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
      const n = c.id === st.ch || c.id === "all" || c.id === "system" ? 0 : d.msgs.reduce((k, m) => k + (nOf(m) > seen && !m.mine && !m.old && fits(m, c) ? 1 : 0), 0);
      return h("button", { class: "chat-chan" + (c.id === st.ch ? " on" : "") + (c.person ? " person" : ""), title: c.about || c.name, onclick: () => pickChan(c.id) },
        c.icon + " " + c.name, n ? h("b", null, n > 99 ? "99+" : String(n)) : null,
        c.person || c.own ? h("i", { class: "x", title: c.person ? "Close this tab" : "Remove this channel", onclick: (e) => { e.stopPropagation(); closeChan(c); } }, "×") : null);
    }));
  }
  function pickChan(id) {
    st.ch = id;
    const c = chanOf(id);
    if (c.person) aim(c.person, c.name);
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
    String(t || "").replace(URL_RX, (u, i) => { out.push(t.slice(at, i)); out.push(h("a", { href: "#", "data-link": u, title: "Opens in your browser: " + u }, u)); at = i + u.length; return u; });
    out.push(String(t || "").slice(at));
    return out;
  }
  function colorOf(mn, d) { const p = (d.people || []).find((x) => x.member === mn); return p ? p.color : ""; }
  function line(m, d) {
    const p = prefs();
    const cls = "chat-line k-" + m.k + (C.isOoc(m) ? " ooc" : "") + (m.mine ? " mine" : "") + (C.mentions(m, d.me, p.words) ? " mention" : "") + (m.old ? " old" : "");
    const nm = (n, mn, col) => (n ? h("span", { class: "chat-name", style: col ? "color:" + col : null, title: (mn ? "#" + mn + ". " : "") + "Click to whisper or beep them", onclick: (e) => personMenu(mn, n, e.currentTarget) }, n) : null);
    const bs = C.badges(m, p.farm).map((b) => h("span", { class: "chat-badge", title: b.about }, b.icon));
    const col = C.readable(m.color);
    let body;
    switch (m.k) {
      case "chat": body = [bs, nm(m.name, m.from, col), ": ", text(m.text)]; break;
      case "whisper": body = m.mine ? ["🤫 to ", bs, nm(m.toName, m.to, C.readable(colorOf(m.to, d))), ": ", text(m.text)] : ["🤫 ", bs, nm(m.name, m.from, col), ": ", text(m.text)]; break;
      case "beep": body = m.mine ? ["🔔 to ", bs, nm(m.toName, m.to, ""), ": ", m.text ? text(m.text) : h("i", null, "a beep")]
        : ["🔔 ", bs, nm(m.name, m.from, ""), m.room ? h("span", { class: "chat-where" }, " in " + m.room) : null, ": ", m.text ? text(m.text) : h("i", null, "a beep")]; break;
      case "emote": body = [bs, h("span", { style: "color:" + col }, text(m.text))]; break;
      case "action": case "activity": body = [bs, text(m.text)]; break;
      case "room": body = ["── ", m.text || "a room", " ──"]; break;
      default: body = [text(m.text)];
    }
    return h("div", { class: cls, "data-id": m.id },
      p.times ? h("span", { class: "chat-time", title: new Date(m.t).toLocaleString() }, C.hhmm(m.t)) : null,
      h("span", { class: "chat-body" }, body),
      m.orig ? h("div", { class: "chat-orig", title: "What was typed before the game changed it" }, "[" + m.orig + "]") : null);
  }
  function emptyText() {
    if (!openAccts().length) return "Open an account's game, and its chat shows here.";
    if (!st.acct) return "Pick an account up top.";
    return st.ch === "all" ? "Nothing yet. Lines show here as the game shows them." : "Nothing in " + chanOf(st.ch).name + " yet.";
  }
  function drawList() {
    const d = cur(), c = chanOf(st.ch);
    const ms = d.msgs.filter((m) => fits(m, c)).slice(-500);
    put(el.list, ms.length ? ms.map((m) => line(m, d)) : h("div", { class: "chat-empty" }, emptyText()));
    el.list.scrollTop = el.list.scrollHeight;
    markSeen();
  }
  function appendLines(fresh) {
    const d = cur(), c = chanOf(st.ch);
    const atBottom = el.list.scrollHeight - el.list.scrollTop - el.list.clientHeight < 48;
    const add = fresh.filter((m) => fits(m, c));
    if (add.length) {
      const empty = el.list.querySelector(".chat-empty"); if (empty) empty.remove();
      for (const m of add) el.list.append(line(m, d));
      while (el.list.children.length > 600) el.list.firstChild.remove();
      if (atBottom) el.list.scrollTop = el.list.scrollHeight;
    }
    if (atBottom || !add.length) markSeen();
    drawChans();
  }

  // ── who it goes to ──
  function inRoomNow(mn) { return (cur().people || []).some((p) => p.member === mn); }
  function aim(mn, name) { st.to = mn ? { kind: inRoomNow(mn) ? "whisper" : "beep", member: mn, name: name || "#" + mn } : null; drawFoot(); }
  function drawFoot() {
    const live = liveOf(st.acct);
    if (st.to && st.to.kind === "whisper" && !inRoomNow(st.to.member)) st.to.kind = "beep";
    toBtn.textContent = st.to ? (st.to.kind === "whisper" ? "🤫 " : "🔔 ") + st.to.name : live.room ? "🗨️ Room" : "🔔 Beep…";
    input.placeholder = !st.acct ? "Open a game first" : st.to ? (st.to.kind === "whisper" ? "Whisper to " : "Beep ") + st.to.name + "…  (Esc: the room)"
      : live.room ? "Say something…  (* emote, ( OOC)" : "Not in a room: pick someone to beep";
    input.title = st.to ? "Enter sends. Esc goes back to the room. Up arrow: what you sent before." : "Enter sends. * starts an emote, ( out of character, / a command. Up arrow: what you sent before.";
    input.disabled = !st.acct || (!st.to && !live.room);
    sendBtn.disabled = input.disabled;
  }
  function pickTarget(anchor) {
    const d = cur(), dm = st.dms.get(st.acct) || new Map();
    const away = [...dm].filter(([mn]) => !inRoomNow(mn)).reverse();
    const num = h("input", { type: "number", min: "1", placeholder: "member number", class: "chat-num" });
    popup(anchor, [
      liveOf(st.acct).room ? item("🗨️ The room", () => aim(0)) : null,
      (d.people || []).length ? h("div", { class: "chat-menu-head" }, "Whisper to") : null,
      (d.people || []).map((p) => item(p.name + "  #" + p.member, () => aim(p.member, p.name), C.readable(p.color))),
      away.length ? h("div", { class: "chat-menu-head" }, "Beep") : null,
      away.map(([mn, name]) => item(name + "  #" + mn, () => aim(mn, name))),
      h("div", { class: "chat-menu-head" }, "Beep someone by number"),
      h("div", { class: "row" }, num, h("button", { class: "btn sm", onclick: () => { const mn = Number(num.value); if (Number.isInteger(mn) && mn > 0) { closeMenu(); st.to = { kind: "beep", member: mn, name: "#" + mn }; drawFoot(); input.focus(); } } }, "Beep")),
    ], true);
  }
  function personMenu(mn, name, anchor) {
    if (!mn) return;
    const p = prefs();
    popup(anchor, [
      h("div", { class: "chat-menu-head" }, name + "  #" + mn),
      inRoomNow(mn) ? item("🤫 Whisper to them", () => { aim(mn, name); input.focus(); }) : null,
      item("🔔 Beep them", () => { st.to = { kind: "beep", member: mn, name }; drawFoot(); input.focus(); }),
      item("👤 Their own tab", () => { let dm = st.dms.get(st.acct); if (!dm) st.dms.set(st.acct, dm = new Map()); dm.set(mn, name); const s = st.shut.get(st.acct); if (s) s.delete(mn); pickChan("p:" + mn); }),
      (p.channels || []).some((c) => c.people.length === 1 && c.people[0] === mn) ? null
        : item("📌 A channel for everything they say", () => act(bcc.ask("chat-prefs", { channels: [...(p.channels || []), { id: "m" + mn, name: String(name).slice(0, 30), people: [mn], words: [] }] }))),
    ]);
  }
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
    if (e.key === "Escape") { if (st.to) { st.to = null; drawFoot(); } closeMenu(); return; }
    if (e.key === "ArrowUp" && st.history.length && (!input.value || st.hi >= 0)) { e.preventDefault(); st.hi = st.hi < 0 ? st.history.length - 1 : Math.max(0, st.hi - 1); input.value = st.history[st.hi]; grow(); return; }
    if (e.key === "ArrowDown" && st.hi >= 0) { e.preventDefault(); st.hi++; if (st.hi >= st.history.length) { st.hi = -1; input.value = ""; } else input.value = st.history[st.hi]; grow(); }
  }
  async function send() {
    const t = input.value.replace(/\s*\n\s*/g, " ").trim();
    if (!t || !st.acct || sendBtn.disabled) return;
    const o = st.to ? { kind: st.to.kind, to: st.to.member, text: t } : { kind: "room", text: t };
    sendBtn.disabled = true;
    try {
      const r = await bcc.ask("chat-send", st.acct, o);
      if (r && r.ok) { st.history.push(t); if (st.history.length > 50) st.history.shift(); st.hi = -1; input.value = ""; grow(); }
      else toast("Didn't go: " + ((r && r.why) || "no answer"));
    } catch (e) { toast("Didn't go: " + String(e && e.message || e)); }
    finally { drawFoot(); input.focus(); }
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
    put(el.search, h("div", { class: "row" }, findBox, h("button", { class: "icon", title: "Close the search", onclick: () => { st.searching = false; drawSearch(); drawHead(); } }, "×")),
      f == null ? h("div", { class: "muted small" }, "Two letters or more. Finds names and words, in what's here and in the chat log (if it's on).")
        : f.length ? h("div", { class: "chat-results" }, f.map((m) => { const x = line(m, d); x.prepend(h("span", { class: "chat-date" }, new Date(m.t).toLocaleDateString() + " ")); return x; }))
          : h("div", { class: "muted small" }, "Nothing found."));
  }

  // ── settings ──
  function drawGear() {
    el.gear.hidden = !st.gear;
    if (!st.gear) return;
    const p = prefs(), set = (o) => act(bcc.ask("chat-prefs", o));
    const cName = h("input", { placeholder: "Channel name", maxlength: "30" }), cWords = h("input", { placeholder: "words or #numbers, commas between" });
    put(el.gear,
      h("label", { class: "tick" }, h("input", { type: "checkbox", checked: p.times, onchange: (e) => set({ times: e.target.checked }) }), " Show the time of each line"),
      h("label", { class: "tick" }, h("input", { type: "checkbox", checked: p.log, onchange: (e) => set({ log: e.target.checked }) }), " Keep a chat log on this computer (a file a day, for search; never sent anywhere)"),
      h("div", { class: "row" }, "Keep it ", h("select", { onchange: (e) => set({ keepDays: Number(e.target.value) }) }, [7, 30, 90, 365].map((n) => h("option", { value: String(n), selected: p.keepDays === n }, n + " days"))),
        h("button", { class: "btn sm", onclick: () => act(bcc.ask("chat-folder", st.acct)) }, "Open the log folder")),
      h("div", { class: "row" }, "Text size ", h("select", { onchange: (e) => set({ font: Number(e.target.value) }) }, [12, 13, 14, 15, 16, 18, 20].map((n) => h("option", { value: String(n), selected: p.font === n }, String(n))))),
      h("label", null, "Light up lines with these words (your name always does), commas between:", h("input", { value: (p.words || []).join(", "), onchange: (e) => set({ words: e.target.value.split(",") }) })),
      h("label", { class: "tick" }, h("input", { type: "checkbox", checked: p.withRoom, onchange: (e) => set({ withRoom: e.target.checked }) }), " Beeps I send from here say which room I'm in"),
      mode === "dock" ? h("label", { class: "tick" }, h("input", { type: "checkbox", checked: p.follow, onchange: (e) => set({ follow: e.target.checked }) }), " Show the chat of the tab I'm on") : null,
      h("div", { class: "chat-menu-head" }, "Your own channels"),
      (p.channels || []).map((c) => h("div", { class: "row" }, "📌 " + c.name + " ", h("span", { class: "muted small grow" }, describe(c)), h("button", { class: "btn sm", onclick: () => set({ channels: p.channels.filter((x) => x.id !== c.id) }) }, "Remove"))),
      h("div", { class: "row" }, cName, cWords, h("button", { class: "btn sm", onclick: () => {
        const name = cName.value.trim(), bits = cWords.value.split(",").map((x) => x.trim()).filter(Boolean);
        const people = bits.filter((b) => /^#?\d+$/.test(b)).map((b) => Number(b.replace("#", ""))), words = bits.filter((b) => !/^#?\d+$/.test(b));
        if (!name || !(people.length || words.length)) { toast("A name, and some words or #member numbers"); return; }
        set({ channels: [...(p.channels || []), { id: "c" + Date.now().toString(36), name, people, words }] });
      } }, "Add")),
      h("p", { class: "muted small" }, "Lines are read from what your game shows, so a gagged voice stays garbled and a name the game hides stays hidden. What you send goes through the game's own chat box or beep, so gags and rules still apply."));
  }

  // ── the header ──
  function drawHead() {
    const accts = openAccts();
    const sel = h("select", { class: "chat-acct", title: "Whose chat", onchange: (e) => { st.acct = e.target.value; st.pinned = true; st.to = null; loadAndDraw(); } },
      accts.length ? accts.map((a) => h("option", { value: a.id, selected: a.id === st.acct }, a.label + (a.live.room ? " · " + a.live.room : ""))) : h("option", { value: "" }, "No game open"));
    put(el.head, sel, h("span", { class: "grow" }),
      h("button", { class: "icon" + (st.searching ? " on" : ""), title: "Search this account's chat (and its log)", onclick: () => { st.searching = !st.searching; drawSearch(); drawHead(); if (st.searching) findBox.focus(); } }, "🔍"),
      h("button", { class: "icon" + (st.gear ? " on" : ""), title: "Chat settings", onclick: () => { st.gear = !st.gear; drawGear(); drawHead(); } }, "⚙"),
      mode === "dock" ? h("button", { class: "icon", title: "Into a window of its own", onclick: () => act(bcc.ask("chat-pop")) }, "⇱")
        : h("button", { class: "icon", title: "Back beside the game, in the client's window", onclick: () => act(bcc.ask("chat-dock")) }, "⇲"),
      mode === "dock" ? h("button", { class: "icon", title: "Hide the chat", onclick: () => act(bcc.ask("chat-prefs", { dock: false })) }, "×") : null);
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
  async function loadAndDraw() { await load(st.acct); drawAll(); }
  function drawAll() { drawHead(); drawChans(); drawList(); drawFoot(); drawGear(); drawSearch(); }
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
  function refresh() {
    if (!S) return;
    const p = prefs();
    root.style.setProperty("--chat-font", (p.font || 14) + "px");
    const open = openAccts().map((a) => a.id), active = S.tabs && S.tabs.active;
    if (active !== st.lastTab) { st.lastTab = active; st.pinned = false; }
    let want = st.acct;
    if (mode === "dock" && p.follow && !st.pinned && open.includes(active)) want = active;
    if (!open.includes(want)) want = open.includes(active) ? active : open[0] || "";
    if (want !== st.acct) { st.acct = want; st.to = null; loadAndDraw(); return; }
    drawHead(); drawChans(); drawFoot(); if (st.gear && !el.gear.contains(document.activeElement)) drawGear();
  }
  return { refresh, focus: () => input.focus() };
}
