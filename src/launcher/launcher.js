// The home window. Everything shown here that came from outside (names, rooms, add-on text, errors) goes in as plain
// text, never as markup.
/* global bcc, document, window, T, BccI18n */
"use strict";

let tab = "accounts";
let reportFor = "";
let reportText = "";

// (a dialog over a game tab takes the game out of the way till it's closed: the game sits above this page)
function modal(...content) { const m = $("#modal"), b = $("#modal-box"); put(b, content); m.hidden = false; if (S && S.tabs && S.tabs.active !== "home") bcc.ask("cover", true); }
function closeModal() { $("#modal").hidden = true; $("#modal-box").replaceChildren(); bcc.ask("cover", false); }
$("#modal").addEventListener("mousedown", (e) => { if (e.target.id === "modal") closeModal(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#modal").hidden) closeModal(); });

// ── tabs ─────────────────────────────────────────────────────────
for (const b of document.querySelectorAll("#side > button")) b.addEventListener("click", () => show(b.dataset.tab));
function show(t, acct) {
  tab = t;
  if (acct) reportFor = acct;
  for (const b of document.querySelectorAll("#side > button")) b.classList.toggle("on", b.dataset.tab === t);
  for (const s of document.querySelectorAll(".tab")) s.classList.toggle("on", s.id === "tab-" + t);
  render(true);
}
bcc.onTab((t, acct) => show(t, acct));
// (v0.18) the client's language comes with its state: a change redraws everything, the strip too
const follow = () => { if (!BccI18n.follow(S)) return false; stripSig = ""; return true; };
bcc.onChange((s) => { S = s; render(follow()); if (chatPanel) chatPanel.refresh(); });
bcc.onTabs((t) => { if (!S) return; S.tabs = t; drawStrip(); layout(true); });

// ── the strip: Home, then a tab for each open game (and studio page); popped-out games on the right ──
const isGame = (id) => !!(S && S.accounts.some((a) => a.id === id));
const tabLabel = (id) => { const a = S.accounts.find((x) => x.id === id); if (a) return a.label; const t = (S.toolTabs || []).find((x) => x.id === id); return t ? t.label : id; };
let stripSig = "";
function drawStrip() {
  const tb = S.tabs || { active: "home", strip: [], popped: [] };
  const lives = tb.strip.concat(tb.popped).map((id) => { const a = S.accounts.find((x) => x.id === id); return a ? [a.label, dotKind(a.live), a.live.room || a.live.screen || "", (S.unread || {})[id] || 0] : [tabLabel(id)]; });
  const sig = JSON.stringify([tb, lives, S.client.version, chatShown(), !!S.chatWin]);
  if (sig === stripSig) return;
  stripSig = sig;
  const one = (id) => {
    const a = S.accounts.find((x) => x.id === id), on = tb.active === id;
    const sub = a ? (a.live.room ? a.live.room : a.live.screen === "Login" ? T("sign-in") : a.live.screen || T("loading…")) : "";
    return h("div", { class: "tab-btn" + (on ? " on" : ""), title: a ? `${a.label}${a.live.member ? ` — ${a.live.name} #${a.live.member}` : ""}\n${sub}\n${T("Right-click for its menu. Middle-click closes it.")}` : tabLabel(id),
      onclick: () => bcc.ask("tab", id), oncontextmenu: (e) => { e.preventDefault(); bcc.ask("tab-menu", id); }, onauxclick: (e) => { if (e.button === 1) bcc.ask("tab-close", id); } },
      a ? h("i", { class: "dot " + dotKind(a.live) }) : h("span", { class: "tab-ico" }, "🎨"),
      h("span", { class: "tab-name" }, tabLabel(id)), sub ? h("small", null, sub) : null,
      (S.unread || {})[id] && !on ? h("span", { class: "count", title: T("Alerts from its add-ons you haven't seen") }, String(S.unread[id])) : null,
      h("button", { class: "tab-x", title: T("Close"), onclick: (e) => { e.stopPropagation(); bcc.ask("tab-close", id); } }, "×"));
  };
  put($("#strip"),
    h("div", { class: "tab-btn home" + (tb.active === "home" ? " on" : ""), title: T("The client's home: accounts, add-ons, quick bar, health…"), onclick: () => bcc.ask("tab", "home") }, h("span", { class: "mark sm" }, "BC"), h("span", { class: "tab-name" }, T("Home"))),
    tb.strip.map(one),
    h("button", { class: "tab-add", title: T("Open an account, or a studio page"), onclick: () => bcc.ask("open-menu") }, "+"),
    h("span", { class: "grow" }),
    h("button", { class: "strip-chat" + (chatShown() || S.chatWin ? " on" : ""), title: T("Chat: beside the game (on a game's tab), or in a window of its own (from Home, or if it's popped out). Right-click: in its own window."),
      onclick: () => chatButton(), oncontextmenu: (e) => { e.preventDefault(); act(bcc.ask("chat-pop")); } }, "💬"),
    tb.popped.length ? h("span", { class: "muted small" }, T("In their own windows:")) : null,
    tb.popped.map((id) => h("button", { class: "tab-popped", title: T("Bring its window up"), onclick: () => bcc.ask("tab", id) }, "⇱ " + tabLabel(id))));
}

// (v0.9) the chat panel, docked to the right of the game (drag its edge to size it), or in a window of its own
let chatPanel = null;
const chatShown = () => !!(S && S.settings && S.settings.chat && S.settings.chat.dock && !S.chatWin);
function dock(onGame) {
  const show = onGame && chatShown();
  $("#chatdock").hidden = !show; $("#chatgrip").hidden = !show;
  if (!show) { if (chatPanel) chatPanel.tell(); return; }
  document.body.style.setProperty("--dockw", (S.settings.chat.dockW || 380) + "px");
  if (!chatPanel) chatPanel = createChatPanel($("#chatdock"), { mode: "dock" });
  chatPanel.refresh();
}
function chatButton() {
  const T = S.tabs || { active: "home" };
  if (S.chatWin || T.active === "home" || !isGame(T.active)) { act(bcc.ask("chat-pop")); return; }
  act(bcc.ask("chat-prefs", { dock: !chatShown() })).then(() => { if (chatPanel && chatShown()) chatPanel.focus(); });
}
(function chatGrip() {
  const grip = $("#chatgrip"); if (!grip) return;
  grip.addEventListener("mousedown", (e) => {
    e.preventDefault();
    const startX = e.clientX, startW = $("#chatdock").getBoundingClientRect().width;
    let w = startW;
    grip.classList.add("drag");
    bcc.ask("cover", true).catch(() => {});   // (the game sits over the page: out of the way while dragging, or the mouse is lost over it)
    const move = (ev) => { w = Math.max(260, Math.min(900, Math.min(window.innerWidth - 300, startW + (startX - ev.clientX)))); document.body.style.setProperty("--dockw", w + "px"); };
    const up = () => {
      window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up);
      grip.classList.remove("drag");
      bcc.ask("cover", false).catch(() => {});
      act(bcc.ask("chat-prefs", { dockW: Math.round(w) }));
    };
    window.addEventListener("mousemove", move); window.addEventListener("mouseup", up);
  });
})();

// Home shows the client's pages; a game tab shows its quick bar, and the game itself sits in the stage below it
let restage = null;
function layout(force) {
  const T = S.tabs || { active: "home" };
  const game = T.active !== "home";
  document.body.classList.toggle("gametab", game);
  $("#homeui").hidden = game;
  $("#stage").hidden = !game;
  $("#gamerow").hidden = !game;
  dock(game && isGame(T.active));
  $("#quick").hidden = !game || !isGame(T.active);
  if (game && isGame(T.active)) drawQuick($("#quick"), T.active, { force });
  if (game) { if (!restage) restage = watchStage(); else restage(); }
}

function render(force) {
  if (!S) return;
  drawStrip();
  layout(false);
  if (S.tabs && S.tabs.active !== "home" && !force) return;   // (Home isn't showing: nothing more to draw)
  $("#ver").textContent = "v" + S.client.version;
  $("#game-line").textContent = S.game.newest ? (S.game.checkedAt ? T("Game: {0} · checked {1}", S.game.newest, ago(S.game.checkedAt)) : T("Game: {0}", S.game.newest)) : T("Game: not checked yet");
  $("#upd-dot").hidden = !(S.compat && S.compat.mods.some((m) => m.verdict === "likely broken" || m.verdict === "check it"));
  const unread = Object.values(S.unread || {}).reduce((a, b) => a + b, 0);
  $("#farm-dot").hidden = !unread; $("#farm-dot").textContent = unread > 99 ? "99+" : String(unread);
  const sec = $("#tab-" + tab);
  // (don't pull a form out from under someone typing in it)
  if (!force && sec.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) return;
  if (!force && (tab === "report" || tab === "settings")) return;
  if (!force && tab === "quickbar") return;
  const draw = { accounts: drawAccounts, farm: drawFarm, addons: drawAddons, quickbar: drawQuickbar, studio: drawStudio, health: drawHealth, update: drawUpdate, report: drawReport, settings: drawSettings }[tab];
  const keepScroll = document.querySelector("main").scrollTop;
  put(sec, draw());
  document.querySelector("main").scrollTop = keepScroll;
}

// ── Accounts ─────────────────────────────────────────────────────
function drawAccounts() {
  const out = [h("div", { class: "row" }, h("div", { class: "grow" }, h("h1", null, T("Accounts")),
    h("p", { class: "lead" }, T("Each account opens in a tab of its own (or its own window: pop it out), with its own storage, so several can be signed in at once. None of them slow down when you're not looking at them."))),
    h("button", { class: "btn main", onclick: () => editAccount(null) }, T("Add an account")))];
  if (!S.accounts.length) out.push(h("div", { class: "card" }, h("p", null, T("No accounts yet. Add one, then open it: you sign in on the game's own screen, the same as in a browser."))));
  for (const a of S.accounts) {
    const L = a.live;
    const names = a.addons.map((id) => (S.addons.find((x) => x.id === id) || { name: id }).name);
    const viaFusam = new Set((L.skipped || []).filter((s) => s.fusam).map((s) => s.id));
    out.push(h("div", { class: "card" + (L.open ? " live" : "") },
      h("div", { class: "row" },
        h("div", { class: "grow" },
          h("h3", null, a.label, a.member ? h("span", { class: "muted small" }, `  ${a.name || ""} #${a.member}`) : null),
          h("div", { class: "chips" }, where(L), L.open && L.safe ? chip(T("safe mode: no add-ons"), "warn") : null,
            L.open && L.mem ? chip(mb(L.mem), L.mem > S.settings.memWarnMB ? "warn" : null) : null,
            L.open && L.crashes ? chip(T.n(L.crashes, "{0} crash lately", "{0} crashes lately"), "bad") : null,
            a.autoRelog ? chip(T("auto relog"), "info") : null, a.site !== "elementfx" ? chip(a.site) : null)),
        L.open ? [h("button", { class: "btn", onclick: () => act(bcc.ask("focus", a.id)) }, T("Show")),
          L.popped ? h("button", { class: "btn", title: T("Put it back in the client's tabs"), onclick: () => act(bcc.ask("pop-in", a.id)) }, T("Back to tabs"))
            : h("button", { class: "btn", title: T("Pop it out into a window of its own"), onclick: () => act(bcc.ask("pop-out", a.id)) }, T("Pop out")),
          h("button", { class: "btn", onclick: () => act(bcc.ask("reload", a.id, {}), T("Reloading…")) }, T("Reload")),
          L.safe ? h("button", { class: "btn", onclick: () => act(bcc.ask("reload", a.id, { safe: false }), T("Reloading with add-ons…")) }, T("With add-ons"))
            : h("button", { class: "btn", onclick: () => act(bcc.ask("reload", a.id, { safe: true }), T("Reloading in safe mode…")) }, T("Safe mode")),
          h("button", { class: "btn", onclick: () => act(bcc.ask("close", a.id)) }, T("Close"))]
          : [h("button", { class: "btn main", onclick: () => act(bcc.ask("open", a.id, {}), T("Opening…")) }, T("Open")),
            h("button", { class: "btn", title: T("Open with no add-ons at all"), onclick: () => act(bcc.ask("open", a.id, { safe: true }), T("Opening in safe mode…")) }, T("Safe mode"))],
        h("button", { class: "btn", onclick: () => editAccount(a) }, T("Settings")),
        h("button", { class: "btn sm", title: T("Move up"), onclick: () => bcc.ask("acct-move", a.id, -1) }, "↑"),
        h("button", { class: "btn sm", title: T("Move down"), onclick: () => bcc.ask("acct-move", a.id, 1) }, "↓")),
      h("div", { class: "row small", style: "margin-top:8px" }, h("span", { class: "muted" }, T("Add-ons:") + " "),
        names.length ? names.map((n, i) => viaFusam.has(a.addons[i]) ? chip(T("{0} · FUSAM loads it", n), "info") : chip(n)) : h("span", { class: "muted" }, T("none")),
        h("button", { class: "btn sm", onclick: () => pickAddons(a) }, T("Choose…")),
        L.open && names.length ? h("span", { class: "muted" }, " " + T("(changes take effect on the next reload)")) : null),
      a.addons.includes("fusam") && !(L.open && L.safe) ? fusamRow(a, L) : null,
      clashList(a.clashes)));
  }
  return out;
}

// (v0.8) add-ons that don't get on (or need one that isn't on): said, never switched off
const CLASH_MARK = { clash: ["⚠", "bad"], twice: ["⚠", "bad"], watch: ["◐", "warn"], needs: ["＋", "warn"] };
function clashList(list) {
  if (!list || !list.length) return null;
  return h("div", { class: "clashes small", style: "margin-top:6px" },
    list.map((c) => { const [m, k] = CLASH_MARK[c.level] || CLASH_MARK.watch; return h("div", { class: "clash " + k }, h("b", null, m + " "), c.text); }));
}

// what this account picked in FUSAM: its account picks (kept on the game's server, known once you've signed in) and
// this device's (kept in the window), and how each one loaded
function fusamRow(a, L) {
  const f = L.open && L.fusam ? L.fusam : null;
  const device = f ? f.device || [] : [], account = f ? f.account || [] : a.fusamAccount || [], loaded = f ? f.loaded || {} : {};
  const all = [...new Set([...account, ...device, ...Object.keys(loaded)])];
  const odd = (id) => loaded[id] && !/^(loaded|loading)$/.test(loaded[id]);
  return h("div", { class: "row small", style: "margin-top:6px" }, h("span", { class: "muted" }, T("Picked in FUSAM:") + " "),
    all.length ? all.map((id) => chip(id + (device.includes(id) && !account.includes(id) ? " " + T("(this device)") : "") + (odd(id) ? " · " + loaded[id] : ""), odd(id) ? "bad" : null))
      : h("span", { class: "muted" }, T("nothing yet.")),
    h("span", { class: "muted" }, " " + T("Pick them with FUSAM's Addon Manager button, on the game's sign-in screen or on the main Preferences page.")));
}

function editAccount(a) {
  const isNew = !a;
  a = a || { label: "", site: S.settings.site, loginName: "", hasPassword: false, autoRelog: false, autoLogin: false, rejoin: true, fullSpeed: true };
  const f = {
    label: h("input", { type: "text", value: a.label, placeholder: T("What you call it, e.g. {0} or Farm bot", "Laynie"), maxlength: 60 }),
    site: h("select", null, h("option", { value: "elementfx", selected: a.site === "elementfx" }, T("{0} (the usual)", "bondageprojects.elementfx.com")), h("option", { value: "europe", selected: a.site === "europe" }, "bondage-europe.com")),
    loginName: h("input", { type: "text", value: a.loginName, placeholder: T("Your account name (what you type on the sign-in screen)"), autocomplete: "off", spellcheck: "false" }),
    pw: h("input", { type: "password", value: "", placeholder: a.hasPassword ? T("A password is kept. Type a new one to change it.") : T("Only if you want auto relog"), autocomplete: "new-password", disabled: !S.canEncrypt }),
    autoRelog: h("input", { type: "checkbox", checked: a.autoRelog }),
    autoLogin: h("input", { type: "checkbox", checked: a.autoLogin }),
    rejoin: h("input", { type: "checkbox", checked: a.rejoin }),
    fullSpeed: h("input", { type: "checkbox", checked: a.fullSpeed }),
  };
  const check = (el, title, sub) => h("label", { class: "check" }, el, h("span", null, title, sub ? h("small", null, sub) : null));
  modal(
    h("h1", null, isNew ? T("Add an account") : T("Account settings")),
    h("label", { class: "field" }, h("span", null, T("Name for it")), f.label),
    h("label", { class: "field" }, h("span", null, T("Game site")), f.site),
    h("h2", null, T("Signing back in (optional)")),
    h("p", { class: "muted small" }, S.canEncrypt
      ? T("If you keep your password here, the client can sign you back in after a drop or a crash. It's locked by {0}, it never leaves this computer, and it's only ever given to the game's own sign-in, in this account's own window. Leave it empty to always type it yourself.", PFM().store)
      : PFM().noKeyring ? T("This desktop has no keyring (GNOME Keyring or KWallet) for the client to lock a password with, so it won't keep one (and auto relog stays off). Install one, sign out and back in, and this changes.")
      : PFM().mac ? T("The Mac's keychain won't lock a password for this user right now, so the client won't keep one (and auto relog stays off).")
      : T("Windows can't encrypt a password for this user right now, so the client won't keep one (and auto relog stays off).")),
    h("label", { class: "field" }, h("span", null, T("Account name")), f.loginName),
    h("label", { class: "field" }, h("span", null, T("Password")), f.pw),
    a.hasPassword ? h("button", { class: "btn sm bad", onclick: async () => { await act(bcc.ask("acct-password", a.id, ""), T("Forgotten.")); closeModal(); } }, T("Forget the kept password")) : null,
    check(f.autoRelog, T("Sign me back in after a drop or a crash"), T("Only with a kept password. If an add-on already signs you in (the farm bot does), leave this off for that account.")),
    check(f.autoLogin, T("Sign in as soon as the window opens")),
    check(f.rejoin, T("After a crash, walk back into the room I was in"), T("Within 15 minutes of the crash. A drop the game handles itself already puts you back.")),
    check(f.fullSpeed, T("Keep running at full speed in the background"), T("On: timers, drawing and the connection never slow down when the window is hidden or behind others.")),
    h("div", { class: "row", style: "margin-top:14px" },
      !isNew ? h("button", { class: "btn bad", onclick: () => removeAccount(a) }, T("Remove…")) : null,
      h("span", { class: "grow" }),
      h("button", { class: "btn", onclick: closeModal }, T("Cancel")),
      h("button", { class: "btn main", onclick: async () => {
        const fields = { label: f.label.value.trim() || "Account", site: f.site.value, loginName: f.loginName.value.trim(),
          autoRelog: f.autoRelog.checked, autoLogin: f.autoLogin.checked, rejoin: f.rejoin.checked, fullSpeed: f.fullSpeed.checked };
        let acc = a;
        if (isNew) acc = await act(bcc.ask("acct-add", { label: fields.label, site: fields.site }));
        if (!acc) return;
        if (f.pw.value) { const r = await act(bcc.ask("acct-password", acc.id, f.pw.value)); f.pw.value = ""; if (r && !r.ok) { toast(r.why, 6000); } }
        await act(bcc.ask("acct-update", acc.id, fields), isNew ? T("Added.") : T("Saved."));
        closeModal();
      } }, isNew ? T("Add") : T("Save"))));
  f.label.focus();
}

function removeAccount(a) {
  const forget = h("input", { type: "checkbox" });
  modal(h("h1", null, T("Remove {0}?", a.label)),
    h("p", null, T("The account itself stays on the game's server, of course: this only takes it out of the client.")),
    h("label", { class: "check" }, forget, h("span", null, T("Also forget everything the client kept for it"), h("small", null, T("Its add-ons' settings, its logs, and the game's saved data in its window. This can't be undone.")))),
    h("div", { class: "row" }, h("span", { class: "grow" }), h("button", { class: "btn", onclick: closeModal }, T("Keep it")),
      h("button", { class: "btn main", onclick: async () => { await act(bcc.ask("acct-remove", a.id, forget.checked), T("Removed.")); closeModal(); } }, T("Remove"))));
}

function pickAddons(a) {
  if (!S.addons.length) { modal(h("h1", null, T("No add-ons yet")), h("p", null, T("Put some in on the Add-ons tab first.")), h("div", { class: "row" }, h("span", { class: "grow" }), h("button", { class: "btn main", onclick: () => { closeModal(); show("addons"); } }, T("Go there")))); return; }
  const boxes = S.addons.map((x) => ({ x, el: h("input", { type: "checkbox", checked: a.addons.includes(x.id) }) }));
  const warn = h("div", null, clashList(a.clashes));
  const recheck = async () => { const r = await bcc.ask("clash-check", a.id, boxes.filter((b) => b.el.checked).map((b) => b.x.id)); warn.replaceChildren(...[clashList(r)].filter(Boolean)); };
  for (const b of boxes) b.el.addEventListener("change", recheck);
  modal(h("h1", null, T("Add-ons for {0}", a.label)),
    h("p", { class: "muted small" }, T("They go into the game in this order, each time the window opens or reloads.")),
    warn,
    boxes.map(({ x, el }) => h("label", { class: "check" }, el, h("span", null, x.name + (x.version ? " " + x.version : ""),
      h("small", null, x.botOnly ? T("Only on the farm's bot account.") + " " : "", x.fusamId ? T("Also on FUSAM's list: if FUSAM is on here and you pick it there, FUSAM's copy loads and the client's stays off.") + " " : "", x.description || x.about || "")))),
    h("div", { class: "row" }, h("span", { class: "grow" }), h("button", { class: "btn", onclick: closeModal }, T("Cancel")),
      h("button", { class: "btn main", onclick: async () => {
        for (const { x, el } of boxes) if (el.checked !== a.addons.includes(x.id)) await bcc.ask("addon-for", x.id, a.id, el.checked);
        toast(a.live.open ? T("Saved. Reload the window to use them.") : T("Saved.")); closeModal();
      } }, T("Save"))));
}

// ── Add-ons ──────────────────────────────────────────────────────
// (v0.4) a look before one goes in: what it says it is, where it comes from, what addresses its code names, and
// anything worth knowing (it runs code it downloads, it puts other scripts in the page, its @match skips the game)
async function lookAtLink(input) {
  const r = await act(bcc.ask("addon-look", input.value.trim()));
  if (r) { input.value = ""; lookModal(r); }
}
function lookModal(r) {
  const name = h("input", { type: "text", value: r.name, maxlength: "80", "aria-label": T("Its name here") });
  const row = (k, v) => v ? h("tr", null, h("th", null, k), h("td", null, v)) : null;
  const from = r.from === "file" ? T("the file {0}", r.path) : r.from === "paste" ? T("pasted code") : r.url;
  const how = r.known ? (r.known.locked ? T("As the client's list has it: only the copy that was checked loads, and a changed file waits for a client update.") : T("As the client's list has it."))
    : r.from === "file" ? T("Read fresh from the file each time a window opens, so you can edit it and just reload.")
    : r.from === "paste" ? (r.updates ? T("Kept as it is, and updated from the address in its own header.") : T("Kept as it is. It doesn't update itself: paste the new one when there is one."))
    : r.kind === "script" ? T("It has no userscript header, so it goes in as a plain script and loads fresh from {0} every time (always its newest).", hostOf(r.url))
    : r.updates ? T("A copy is kept here, and checked for updates.") : T("A copy is kept here, and checked for updates at this address.");
  const notes = [].concat(
    !r.forGame ? [T("Its @match doesn't take the game's sites, so it won't run in the game.")] : [],
    r.module ? [T("It's a module script, and goes in as one.")] : [],
    (r.flags || []).map((f) => f.text));
  modal(h("h1", null, r.dup ? T("Already in, as {0}", r.dup.name) : T("Add {0}?", r.name)),
    r.note ? h("p", { class: "small muted" }, r.note) : null,
    r.known && !r.dup ? h("p", { class: "small" }, r.known.locked ? T("That's {0} from the client's own list, so it goes in the list's way: locked to the copy that was checked.", r.known.name) : T("That's {0} from the client's own list, so it goes in the list's way.", r.known.name)) : null,
    h("table", { class: "look" },
      r.dup ? null : row(T("Its name here"), name),
      row(T("Version"), r.version || (r.header ? T("not given") : null)),
      row(T("By"), r.author),
      row(T("It says"), r.description),
      row(T("From"), from),
      row(T("Size"), T("{0} KB", r.sizeKB)),
      row(T("How it's kept"), how),
      row(T("Addresses in its code"), r.hosts && r.hosts.length ? r.hosts.join(", ") + (r.moreHosts ? " " + T("and {0} more", r.moreHosts) : "") : T("none")),
      row(T("Asks to talk to"), r.connect && r.connect.length ? r.connect.join(", ") : null),
      row(T("Pulls in"), r.require && r.require.length ? r.require.join(", ") : null)),
    notes.length ? h("ul", { class: "look-notes" }, notes.map((n) => h("li", null, n))) : null,
    h("p", { class: "small muted" }, T("An add-on can do anything in the game that you can. Only add ones you trust.")),
    h("div", { class: "row" }, h("span", { class: "grow" }),
      h("button", { class: "btn", onclick: closeModal }, r.dup ? T("Close") : T("Cancel")),
      r.dup ? null : h("button", { class: "btn main", onclick: async () => {
        const a = await act(bcc.ask("addon-add", r.token, { name: name.value }), (x) => T("{0} is in. Tick the accounts that should use it.", x.name));
        if (a) closeModal();
      } }, T("Add it"))));
}
function pasteModal() {
  const ta = h("textarea", { rows: "14", spellcheck: "false", "aria-label": T("The script's code"), placeholder: T("Paste the script here: a whole userscript (// ==UserScript== …) or plain JavaScript."), style: "width:100%;font-family:monospace;font-size:12px" });
  modal(h("h1", null, T("Paste code")),
    h("p", { class: "small muted" }, T("For a script somebody sent you as text. It's kept as it is, and you see what it is before it goes in.")),
    ta,
    h("div", { class: "row" }, h("span", { class: "grow" }), h("button", { class: "btn", onclick: closeModal }, T("Cancel")),
      h("button", { class: "btn main", onclick: async () => { const r = await act(bcc.ask("addon-look-code", ta.value)); if (r) lookModal(r); } }, T("Look at it"))));
  setTimeout(() => ta.focus(), 0);
}
// (v0.4) a .js file or a link dropped anywhere on the window: a look at it, on the Add-ons tab. (Text dropped in a
// box still goes in the box.)
document.addEventListener("dragover", (e) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = "copy"; });
document.addEventListener("drop", async (e) => {
  const dt = e.dataTransfer; if (!dt) return;
  const files = [...(dt.files || [])];
  if (!files.length && e.target && e.target.closest && e.target.closest("input, textarea")) return;
  e.preventDefault();
  if (files.length) {
    const f = files.find((x) => /\.m?js$/i.test(x.name));
    if (!f) { toast(T("Only .js files go in as add-ons.")); return; }
    const p = bcc.pathOf(f);
    if (!p) { toast(T("The client couldn't tell where that file is: use From a file… instead.")); return; }
    if (tab !== "addons") show("addons");
    const r = await act(bcc.ask("addon-look-file", p)); if (r) lookModal(r);
    return;
  }
  const text = (dt.getData("text/uri-list") || "").split(/\r?\n/).find((l) => l && !l.startsWith("#")) || dt.getData("text/plain") || "";
  if (!text.trim()) return;
  if (tab !== "addons") show("addons");
  const r = await act(bcc.ask("addon-look", text.trim())); if (r) lookModal(r);
});

function drawAddons() {
  const fusamOn = S.accounts.filter((a) => a.addons.includes("fusam"));
  const url = h("input", { type: "text", placeholder: T("https://… a script, a GitHub page for one, or a bookmarklet (javascript:…)"), id: "addon-url", spellcheck: "false",
    onkeydown: (e) => { if (e.key === "Enter") lookAtLink(url); } });
  const out = [h("h1", null, T("Add-ons")),
    h("p", { class: "lead" }, T("No Tampermonkey needed: userscripts run here with everything they expect (their own storage, menu commands, web requests). Pick which account uses which on the Accounts tab, or right here."))];
  out.push(h("div", { class: "row" }, h("h2", { class: "grow" }, T("Yours")),
    h("button", { class: "btn", onclick: () => act(bcc.ask("addon-update", ""), (r) => r && r.some((x) => x.to) ? T("{0}: updated.", r.filter((x) => x.to).map((x) => x.name + " " + x.to).join(", ")) : T("All up to date.")) }, T("Check for updates"))));
  if (!S.addons.length) out.push(h("p", { class: "muted" }, T("None yet. Pick from the list below, or add one by its address or from a file.")));
  else out.push(h("table", null, h("tr", null, h("th", null, T("Add-on")), h("th", null, T("Version")), h("th", null, T("Used by")), h("th", null, "")),
    S.addons.map((x) => h("tr", null,
      h("td", null, x.name, h("div", { class: "sub" }, x.source === "file" ? T("File: {0} (read fresh every time a window opens)", x.path) : x.source === "paste" ? (x.updateURL ? T("Pasted; updates from {0}", hostOf(x.updateURL)) : T("Pasted, kept as it is")) : x.kind === "script" ? (x.integrity ? T("Loads from {0}, only the copy that was checked (a changed file waits for a client update)", hostOf(x.url)) : T("Loads from {0} each time (always its newest)", hostOf(x.url))) : T("Kept copy from {0}", hostOf(x.url))),
        x.gone ? h("div", { class: "sub warn" }, T("Not loaded: {0} Remove it whenever you like.", x.gone)) : null,
        x.hosts && x.hosts.length ? h("div", { class: "sub" }, T("Has talked to: {0}", x.hosts.join(", "))) : null,
        x.id === "fusam" ? h("div", { class: "sub" }, T("Pick your add-ons with its Addon Manager button: on the game's sign-in screen, and on the main Preferences page.")) : null,
        x.fusamId && fusamOn.some((a) => a.addons.includes(x.id)) ? h("div", { class: "sub" }, T("FUSAM is on for {0} too: if you switch {1} on in FUSAM, FUSAM's copy loads and this one stays off.", fusamOn.filter((a) => a.addons.includes(x.id)).map((a) => a.label).join(", "), x.fusamId)) : null),
      h("td", null, x.version || h("span", { class: "muted" }, x.kind === "script" ? (x.integrity ? T("checked copy") : T("newest")) : "?"), x.updated ? h("div", { class: "sub" }, T("updated {0}", ago(x.updated))) : null),
      h("td", null, S.accounts.length ? S.accounts.map((a) => h("label", { class: "check small", style: "margin:2px 0" },
        h("input", { type: "checkbox", checked: a.addons.includes(x.id), onchange: (e) => act(bcc.ask("addon-for", x.id, a.id, e.target.checked), a.live.open ? T("Saved. Reload {0} to use it.", a.label) : null) }), h("span", null, a.label))) : h("span", { class: "muted" }, T("no accounts"))),
      h("td", null, h("div", { class: "row" },
        x.kind === "userscript" && x.source !== "file" && (x.source !== "paste" || x.updateURL) ? h("button", { class: "btn sm", onclick: () => act(bcc.ask("addon-update", x.id), (r) => r && r[0] && r[0].to ? T("Updated to {0}.", r[0].to) : r && r[0] && r[0].error ? r[0].error : T("Up to date.")) }, T("Update")) : null,
        x.home ? h("button", { class: "btn sm", onclick: () => bcc.ask("open-external", x.home) }, T("Home page")) : null,
        h("button", { class: "btn sm bad", onclick: () => modal(h("h1", null, T("Take out {0}?", x.name)), h("p", null, T("It comes off every account. Its saved settings stay, in case you put it back.")),
          h("div", { class: "row" }, h("span", { class: "grow" }), h("button", { class: "btn", onclick: closeModal }, T("Keep it")), h("button", { class: "btn main", onclick: async () => { await act(bcc.ask("addon-remove", x.id), T("Taken out.")); closeModal(); } }, T("Take it out")))) }, T("Remove"))))))));
  out.push(h("h2", null, T("Add one of your own")),
    h("div", { class: "row" }, h("div", { class: "grow" }, url),
      h("button", { class: "btn main", onclick: () => lookAtLink(url) }, T("Look at it")),
      h("button", { class: "btn", onclick: async () => { const r = await act(bcc.ask("addon-look-file")); if (r) lookModal(r); } }, T("From a file…")),
      h("button", { class: "btn", onclick: pasteModal }, T("Paste code…"))),
    h("p", { class: "muted small" }, T("The box takes a link to a script, a GitHub or GitLab page for one, or a bookmarklet (javascript:…). Or drop a .js file or a link anywhere on this window. Either way you see what it is before it goes in.")),
    h("p", { class: "muted small" }, T("Only add things you trust: an add-on can do anything in the game that you can.")));
  const groups = new Map();
  for (const c of S.catalog) { const g = groups.get(c.group) || []; g.push(c); groups.set(c.group, g); }
  for (const [g, list] of groups) {
    out.push(h("h2", null, T(g)), h("div", { class: "addon-pick" }, list.map((c) => h("div", { class: "card" },
      h("div", { class: "row" }, h("b", { class: "grow" }, c.name), c.installed ? chip(T("in"), "good") : h("button", { class: "btn sm main", onclick: () => act(bcc.ask("addon-known", c.id), T("{0} is in. Tick the accounts that should use it.", c.name)) }, T("Add"))),
      h("div", { class: "small muted", style: "margin-top:4px" }, T(c.about)),
      c.needs && c.needs.length ? h("div", { class: "small", style: "margin-top:4px" }, T("Needs {0}.", c.needs.map((n) => (Array.isArray(n) ? n : [n]).map((x) => (S.catalog.find((k) => k.id === x) || { name: x }).name).join(" " + T("or") + " ")).join(", "))) : null,
      h("div", { class: "small", style: "margin-top:4px" }, h("a", { href: "#", onclick: (e) => { e.preventDefault(); bcc.ask("open-external", c.home); } }, hostOf(c.home)))))));
  }
  return out;
}
const hostOf = (u) => { try { return new URL(u).host; } catch (e) { return u || ""; } };

// ── Quick bar ────────────────────────────────────────────────────
let QK = null;   // the kinds of buttons, their room actions, screens and studio pages (asked once)
// (v0.3) the system this runs on: ⌘ on a Mac, Ctrl elsewhere, and where passwords are locked
const PFM = () => (S && S.platform) || { os: "win32", name: "Windows", mac: false, mod: "Ctrl", store: T("Windows, for your Windows user"), priority: true };
const M = (t) => (PFM().mac ? String(t).replace(/Ctrl\+(?!Tab|Shift\+Tab)/g, "⌘") : t);   // a key written the client's way, as this system names it
// a hotkey as it's shown: on a Mac, ⌘ ⌥ ⇧ the way Mac menus write them
const keyLabel = (k) => (k && PFM().mac ? String(k).replace(/^Ctrl\+/, "⌘").replace(/Alt\+/, "⌥").replace(/Shift\+/, "⇧") : k || "");
function quickSave(q, msg) {
  return act(bcc.ask("quick-config", q).then((back) => {
    // (a hotkey the client refused comes back missing)
    const lost = Object.keys(q.keys || {}).filter((k) => q.keys[k] && !back.keys[k]);
    if (lost.length) toast(T("That hotkey can't be used: it's taken by the client (switching tabs, reload, zoom…) or by every text box (copy, paste, undo…), already on another button, or it needs {0}.", PFM().mac ? T("⌘ or ⌥") : T("Ctrl or Alt")), 6500);
    else if (msg) toast(msg);
    S.settings.quick = back; render(true); return back;
  }));
}
// the hotkey box: press the keys you want
function keyBox(value, onSet) {
  const el = h("input", { type: "text", value: keyLabel(value), placeholder: T("none"), readonly: true, class: "keybox", title: T("Click, then press the keys ({0} with a letter or number, or an F key). Backspace clears it.", PFM().mac ? T("⌘ or ⌥") : T("Ctrl or Alt")) });
  el.addEventListener("keydown", (e) => {
    e.preventDefault();
    if (e.key === "Backspace" || e.key === "Delete" || e.key === "Escape") { el.value = ""; onSet(""); return; }
    const m = /^Key([A-Z])$/.exec(e.code) || /^(?:Digit|Numpad)([0-9])$/.exec(e.code);
    const k = m ? m[1] : /^F([1-9]|1[0-2])$/.test(e.code) ? e.code : { Backquote: "`", Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]", Semicolon: ";", Quote: "'", Comma: ",", Period: ".", Slash: "/" }[e.code];
    if (!k) return;
    const text = ((PFM().mac ? e.metaKey : e.ctrlKey || e.metaKey) ? "Ctrl+" : "") + (e.altKey ? "Alt+" : "") + (e.shiftKey ? "Shift+" : "") + k;
    el.value = keyLabel(text); onSet(text);
  });
  return el;
}
function drawQuickbar() {
  if (!QK) bcc.ask("quick-kinds").then((k) => { QK = k; if (tab === "quickbar") render(true); });
  const q = JSON.parse(JSON.stringify(S.settings.quick || { auto: true, hide: [], names: {}, keys: {}, order: [], custom: [] }));
  const seen = S.settings.quickSeen || {};
  // every button there can be: the add-on pages seen in any tab so far, FUSAM, your own
  const all = [...Object.entries(seen).map(([id, label]) => ({ id: "ext:" + id, label, auto: true, kind: "ext" })),
    { id: "fusam", label: "FUSAM", auto: true, kind: "fusam" }, ...q.custom.map((c) => ({ ...c, auto: false }))];
  const at = (b) => { const i = q.order.indexOf(b.id); return i < 0 ? 1e6 + all.indexOf(b) : i; };
  all.sort((a, b) => at(a) - at(b));
  const move = (b, dir) => { const ids = all.map((x) => x.id); const i = ids.indexOf(b.id), j = i + dir; if (j < 0 || j >= ids.length) return; [ids[i], ids[j]] = [ids[j], ids[i]]; q.order = ids; quickSave(q); };
  const what = (b) => b.kind === "ext" ? T("The add-on's own page") : b.kind === "fusam" ? T("FUSAM's Addon Manager (where FUSAM is on)") : describeButton(b);
  const out = [h("h1", null, T("Quick bar")),
    h("p", { class: "lead" }, T("The row of buttons over each game. The client puts up a button for every add-on that has its own page in the game (the ones under Preferences → Extensions), and FUSAM's Addon Manager where FUSAM is on. ✕ Close backs out of all of that to where you were. Add your own below: something to say, a room button, a game screen, an add-on's command, another tab, a page.")),
    h("label", { class: "check" }, h("input", { type: "checkbox", checked: q.auto, onchange: (e) => { q.auto = e.target.checked; quickSave(q, T("Saved.")); } }),
      h("span", null, T("A button for every add-on's own page"), h("small", null, T("They come and go with the add-ons loaded in each tab.")))),
    h("div", { class: "row" }, h("h2", { class: "grow" }, T("Buttons")), h("button", { class: "btn main", onclick: () => editButton(q, null) }, T("Add a button"))),
    all.length ? h("table", null, h("tr", null, h("th", null, T("Show")), h("th", null, T("Name")), h("th", null, T("What it does")), h("th", null, T("Hotkey")), h("th", null, "")),
      all.map((b, i) => h("tr", null,
        h("td", null, h("input", { type: "checkbox", checked: !q.hide.includes(b.id), onchange: (e) => { q.hide = e.target.checked ? q.hide.filter((x) => x !== b.id) : q.hide.concat(b.id); quickSave(q); } })),
        h("td", null, b.auto ? h("input", { type: "text", value: q.names[b.id] || "", placeholder: b.label, maxlength: 40, onchange: (e) => { const v = e.target.value.trim(); if (v) q.names[b.id] = v; else delete q.names[b.id]; quickSave(q, T("Renamed.")); } })
          : h("span", null, b.icon ? b.icon + " " : "", b.label)),
        h("td", { class: "small" }, what(b), b.only && b.only.length ? h("div", { class: "sub" }, T("Only over {0}", b.only.map((id) => (S.accounts.find((a) => a.id === id) || { label: "?" }).label).join(", "))) : null),
        h("td", null, keyBox(q.keys[b.id], (k) => { if (k) q.keys[b.id] = k; else delete q.keys[b.id]; quickSave(q, k ? T("Hotkey set: {0}.", keyLabel(k)) : T("Hotkey cleared.")); })),
        h("td", null, h("div", { class: "row" },
          h("button", { class: "btn sm", title: T("Earlier in the bar"), disabled: i === 0, onclick: () => move(b, -1) }, "↑"),
          h("button", { class: "btn sm", title: T("Later in the bar"), disabled: i === all.length - 1, onclick: () => move(b, 1) }, "↓"),
          !b.auto ? h("button", { class: "btn sm", onclick: () => editButton(q, b) }, T("Change")) : null,
          !b.auto ? h("button", { class: "btn sm bad", onclick: () => { q.custom = q.custom.filter((c) => c.id !== b.id); delete q.keys[b.id]; q.order = q.order.filter((x) => x !== b.id); quickSave(q, T("Taken out.")); } }, T("Remove")) : null)))))
      : h("p", { class: "muted" }, T("None yet.")),
    !Object.keys(seen).length ? h("p", { class: "small muted" }, T("No add-on pages seen yet: open a game with your add-ons and sign in, and their buttons turn up here and over the game.")) : null,
    h("p", { class: "small muted" }, PFM().mac
      ? T("Hotkeys work while the game has the keyboard. The client keeps Ctrl+Tab, ⌘1–9, ⌘⇧[ and ], ⌘R, ⌘= / - / 0, ⌥⌘I, F5, F11 and F12 for itself, and copy, paste, undo, ⌘Q, ⌘W, ⌘H, ⌘M and ⌘, stay the Mac's.")
      : T("Hotkeys work while the game has the keyboard. The client keeps Ctrl+Tab, Ctrl+1–9, Ctrl+R, Ctrl+= / - / 0, F5, F11 and F12 for itself, and copy, paste and undo stay every text box's."))];
  return out;
}
function describeButton(b) {
  const K = QK || { room: {}, screens: {}, tools: {} };
  switch (b.kind) {
    case "say": return T("Says: {0}", b.text.slice(0, 80) + (b.text.length > 80 ? "…" : ""));
    case "fill": return T("Puts in the chat box: {0}", b.text.slice(0, 80) + (b.text.length > 80 ? "…" : ""));
    case "room": return T("Room button: {0}", K.room[b.action] ? T(K.room[b.action]) : b.action);
    case "screen": return T("Opens {0}", K.screens[b.screen] ? T(K.screens[b.screen]) : b.screen);
    case "ext": return T("Opens {0}'s page", (S.settings.quickSeen || {})[b.ext] || b.ext);
    case "command": return b.addon + ": " + b.caption;
    case "tab": return T("Goes to {0}'s tab", (S.accounts.find((a) => a.id === b.acct) || { label: T("an account") }).label);
    case "url": return T("Opens {0}", b.url);
    case "tool": return T("Opens the {0}", K.tools[b.tool] ? T(K.tools[b.tool]) : b.tool);
  }
  return "";
}
function editButton(q, b) {
  if (!QK) { bcc.ask("quick-kinds").then((k) => { QK = k; editButton(q, b); }); return; }
  const isNew = !b;
  b = b ? { ...b } : { kind: "say", label: "", icon: "", text: "", only: [] };
  const f = {
    kind: h("select", null, Object.entries(QK.kinds).map(([k, v]) => h("option", { value: k, selected: b.kind === k }, T(v)))),
    label: h("input", { type: "text", value: b.label || "", maxlength: 40, placeholder: T("What the button says") }),
    icon: h("input", { type: "text", value: b.icon || "", maxlength: 4, placeholder: T("e.g. 🐄"), style: "width:90px" }),
  };
  const extra = h("div");
  const val = {};
  const sel = (key, opts, cur, tr) => { const el = h("select", null, opts.map(([k, v]) => h("option", { value: k, selected: cur === k }, tr ? T(v) : v))); val[key] = () => el.value; return el; };
  const commands = [];
  for (const a of S.accounts) for (const c of (a.live.commands || [])) if (!commands.some((x) => x.addonName === c.addonName && x.caption === c.caption)) commands.push(c);
  const drawExtra = () => {
    for (const k of Object.keys(val)) delete val[k];
    const k = f.kind.value;
    let body = null;
    if (k === "say" || k === "fill") { const t = h("textarea", { style: "min-height:70px", placeholder: k === "say" ? T("What to say (a /command works too, e.g. /bcx … or the farm's ?moo)") : T("What to put in the chat box") }, ""); t.value = b.text || ""; val.text = () => t.value; body = h("label", { class: "field" }, h("span", null, T("Text")), t); }
    else if (k === "room") body = h("label", { class: "field" }, h("span", null, T("Which room button")), sel("action", Object.entries(QK.room), b.action, true));
    else if (k === "screen") body = h("label", { class: "field" }, h("span", null, T("Which screen")), sel("screen", Object.entries(QK.screens), b.screen, true));
    else if (k === "ext") { const seen = Object.entries(S.settings.quickSeen || {}); body = seen.length ? h("label", { class: "field" }, h("span", null, T("Which add-on's page")), sel("ext", seen, b.ext)) : h("p", { class: "muted small" }, T("No add-on pages seen yet: open a game with your add-ons and sign in first.")); }
    else if (k === "command") body = commands.length ? h("label", { class: "field" }, h("span", null, T("Which command")), sel("cmd", commands.map((c) => [c.addonName + "\u0001" + c.caption, c.addonName + ": " + c.caption]), b.addon ? b.addon + "\u0001" + b.caption : ""))
      : h("p", { class: "muted small" }, T("No add-on commands seen: they show once a game with that add-on is open."));
    else if (k === "tab") body = h("label", { class: "field" }, h("span", null, T("Which account")), sel("acct", S.accounts.map((a) => [a.id, a.label]), b.acct));
    else if (k === "url") { const u = h("input", { type: "url", value: b.url || "", placeholder: "https://…" }); val.url = () => u.value.trim(); body = h("label", { class: "field" }, h("span", null, T("Address (opens in your browser)")), u); }
    else if (k === "tool") body = h("label", { class: "field" }, h("span", null, T("Which studio page")), sel("tool", Object.entries(QK.tools), b.tool, true));
    put(extra, body || "");
  };
  f.kind.addEventListener("change", drawExtra);
  drawExtra();
  const only = S.accounts.map((a) => ({ a, el: h("input", { type: "checkbox", checked: (b.only || []).includes(a.id) }) }));
  modal(h("h1", null, isNew ? T("Add a button") : T("Change this button")),
    h("label", { class: "field" }, h("span", null, T("What it does")), f.kind),
    extra,
    h("div", { class: "row" }, h("label", { class: "field grow" }, h("span", null, T("Name")), f.label), h("label", { class: "field" }, h("span", null, T("Icon (optional)")), f.icon)),
    S.accounts.length > 1 ? [h("h2", null, T("Over which games")), h("p", { class: "muted small" }, T("None ticked: over all of them.")),
      h("div", { class: "row" }, only.map(({ a, el }) => h("label", { class: "check" }, el, h("span", null, a.label))))] : null,
    h("div", { class: "row", style: "margin-top:12px" }, h("span", { class: "grow" }), h("button", { class: "btn", onclick: closeModal }, T("Cancel")),
      h("button", { class: "btn main", onclick: async () => {
        const nb = { id: b.id, kind: f.kind.value, label: f.label.value.trim(), icon: f.icon.value.trim(), only: only.filter((x) => x.el.checked).map((x) => x.a.id) };
        if (val.text) nb.text = val.text();
        if (val.action) nb.action = val.action();
        if (val.screen) nb.screen = val.screen();
        if (val.ext) nb.ext = val.ext();
        if (val.cmd) { const [addon, caption] = val.cmd().split("\u0001"); nb.addon = addon; nb.caption = caption; }
        if (val.acct) nb.acct = val.acct();
        if (val.url) nb.url = val.url();
        if (val.tool) nb.tool = val.tool();
        const before = q.custom.length;
        q.custom = isNew ? q.custom.concat(nb) : q.custom.map((c) => (c.id === b.id ? nb : c));
        const back = await quickSave(q);
        if (!back) return;
        if (back.custom.length < (isNew ? before + 1 : before)) { toast(T("That button isn't finished: it needs its text, address or pick."), 5000); return; }
        toast(isNew ? T("Added.") : T("Saved.")); closeModal();
      } }, isNew ? T("Add") : T("Save"))));
  f.label.focus();
}

// ── Health ───────────────────────────────────────────────────────
function drawHealth() {
  const out = [h("h1", null, T("Health")), h("p", { class: "lead" }, T("Memory, crashes and what each add-on costs, for every open window. The client measures each add-on's own time inside the game's functions through the mod SDK."))];
  const open = S.accounts.filter((a) => a.live.open);
  const P = S.power || {};
  out.push(h("div", { class: "card" }, h("div", { class: "row" },
    h("div", { class: "grow small" }, h("b", null, T("The whole client:") + " "), T("{0} in all", mb(P.total || 0)), S.gpu && S.gpu.card ? (/^no graphics card/.test(S.gpu.card) ? ` · ${S.gpu.card}` : " · " + T("drawing on {0}", S.gpu.card)) : "", P.gpuMem ? " " + T("(that part: {0}, {1}% of the processor)", mb(P.gpuMem), P.gpuCpu || 0) : ""),
    S.settings.boost ? chip(T("front tab first"), "ok") : null),
    (S.fits || []).some((f) => f.count > 0) ? h("div", { class: "small muted", style: "margin-top:6px" }, T("The drawn body's fitted pieces, kept once for all your accounts (the Farmhand Companion): {0}. What one account fits, the others pick up.", S.fits.filter((f) => f.count > 0).map((f) => f.count + " (" + T("{0} MB", f.mb) + ")").join(", "))) : null));
  if (!open.length) out.push(h("div", { class: "card" }, h("p", { class: "muted" }, T("No games open."))));
  for (const a of open) {
    const L = a.live, max = Math.max(1, ...L.cost.map((c) => c.perMin));
    out.push(h("div", { class: "card live" },
      h("div", { class: "row" }, h("h3", { class: "grow" }, a.label), where(L), L.safe ? chip(T("safe mode"), "warn") : null, h("span", { class: "muted small" }, L.ver)),
      h("div", { class: "row", style: "margin-top:10px" },
        h("div", { class: "grow" }, h("div", { class: "small muted" }, T("Memory: {0} (warns at {1})", mb(L.mem || 0), mb(S.settings.memWarnMB)) + (L.heap ? " · " + (L.heapMax ? T("the page's own: {0} of {1} it can hold", mb(L.heap), mb(L.heapMax)) : T("the page's own: {0}", mb(L.heap))) : "")),
          h("div", { class: "bar" }, h("i", { style: `width:${Math.min(100, Math.round((L.mem || 0) / S.settings.memWarnMB * 100))}%` }))),
        h("span", { class: "small muted" }, L.crashes ? T.n(L.crashes, "{0} crash in the last 10 minutes", "{0} crashes in the last 10 minutes") : T("no recent crashes"))),
      h("div", { class: "small muted", style: "margin-top:6px" }, [
        L.cpu != null ? T("Processor: {0}%", L.cpu) : null,
        L.fps && L.fps.now ? T("drawing {0} frames a second", L.fps.now) : null,
        L.fps ? T("the game's own caps: {0} while you look, {1} while you don't", L.fps.max ? T("{0} a second", L.fps.max) : T("none"), L.fps.unfocused ? T("{0} a second", L.fps.unfocused) : T("no cap")) : null,
        L.seen === false ? T("not on screen right now") : null].filter(Boolean).join(" · ")),
      L.fps && L.fps.unfocused && L.fps.unfocused < 30 ? h("p", { class: "small", style: "color:var(--warn);margin:4px 0 0" }, T("The game itself is set to slow down to {0} frames a second whenever its window isn't the one you're typing in (Preferences → Graphics, in the game). With games side by side or in tabs, that slows every game but the one you clicked last. The client leaves the game's settings alone; change it there if you like.", L.fps.unfocused)) : null,
      h("h2", null, T("What each add-on costs")),
      L.cost.length ? h("table", null, h("tr", null, h("th", null, T("Add-on")), h("th", null, T("Time a minute")), h("th", null, "")),
        L.cost.map((c) => h("tr", null, h("td", null, c.mod), h("td", null, T("{0} ms", c.perMin)), h("td", { style: "width:40%" }, h("div", { class: "bar" }, h("i", { style: `width:${Math.round(c.perMin / max * 100)}%` }))))))
        : h("p", { class: "muted small" }, L.safe ? T("Safe mode: no add-ons running.") : T("Nothing measured yet (it comes in every 15 seconds, once add-ons have hooked the game).")),
      h("h2", null, T("Loaded")),
      h("div", { class: "chips" }, L.injected.length ? L.injected.map((x) => chip(x.name + (x.version ? " " + x.version : ""))) : chip(T("none"))),
      L.fusam && Object.keys(L.fusam.loaded || {}).length ? h("div", { class: "chips" }, h("span", { class: "muted small" }, T("Through FUSAM:") + " "),
        Object.entries(L.fusam.loaded).map(([id, st]) => chip(id + (/^(loaded|loading)$/.test(st) ? "" : " · " + st), /^(loaded|loading)$/.test(st) ? null : "bad"))) : null,
      L.skipped.filter((s) => s.fusam).length ? h("p", { class: "small muted" }, T("FUSAM loads these, so the client's copies stay off: {0}.", L.skipped.filter((s) => s.fusam).map((s) => s.name).join(", "))) : null,
      L.skipped.filter((s) => !s.fusam).length ? h("p", { class: "small", style: "color:var(--warn)" }, T("Not loaded: {0}", L.skipped.filter((s) => !s.fusam).map((s) => s.name + " (" + s.why + ")").join("; "))) : null,
      h("div", { class: "row", style: "margin-top:10px" },
        h("button", { class: "btn", onclick: () => act(bcc.ask("reload", a.id, {}), T("Reloading…")) }, T("Reload")),
        h("button", { class: "btn", onclick: () => show("report", a.id) }, T("Make a bug report")))));
  }
  out.push(h("h2", null, T("What happened lately")), drawEvents(S.events));
  return out;
}
function drawEvents(list) {
  if (!list.length) return h("p", { class: "muted" }, T("Nothing yet."));
  const label = (id) => (S.accounts.find((a) => a.id === id) || {}).label || "";
  return h("div", { class: "events" }, list.slice().reverse().map((e) => h("div", null, h("time", null, when(e.at)), e.acct ? h("b", null, label(e.acct) + ": ") : null, e.text)));
}

// ── Farm ─────────────────────────────────────────────────────────
// what the farm's add-ons (or any add-on that talks to the client) hand over, for every open game: a little status,
// their settings, and their alerts. A change goes through the add-on itself, so its locks hold as in the game.

async function provDo(p, okText) {
  const r = await act(p);
  if (r && r.ok === false) toast(T("It said no: {0}", r.why || T("not now")), 5000);
  else if (r && okText) toast(okText);
  return r;
}
function settingControl(acct, pid, x) {
  const set = (v) => provDo(bcc.ask("provider-set", acct, pid, x.key, v), T("Done."));
  const dis = x.locked;
  const tip = x.locked ? (x.why || T("Locked")) : x.help || "";
  if (x.type === "bool") return h("label", { class: "check", title: tip }, h("input", { type: "checkbox", checked: x.value, disabled: dis, onchange: (e) => set(e.target.checked) }), h("span", null, x.label, x.locked ? h("small", null, "🔒 " + (x.why || T("locked"))) : x.help ? h("small", null, x.help) : null));
  if (x.type === "button") return h("div", { class: "prov-row" }, h("button", { class: "btn", disabled: dis, title: tip, onclick: () => set(true) }, x.label), x.help ? h("small", { class: "muted" }, x.help) : null);
  const input = x.type === "choice" ? h("select", { disabled: dis, onchange: (e) => set(e.target.value) }, (x.choices || []).map(([v, t]) => h("option", { value: v, selected: String(x.value) === v }, t)))
    : h("input", { type: x.type === "number" ? "number" : "text", value: x.value, min: x.min, max: x.max, disabled: dis, onchange: (e) => set(x.type === "number" ? Number(e.target.value) : e.target.value) });
  return h("label", { class: "field", title: tip }, h("span", null, x.label, x.locked ? "  🔒" : ""), input, x.locked && x.why ? h("small", { class: "muted" }, x.why) : x.help ? h("small", { class: "muted" }, x.help) : null);
}
function drawProvider(acct, p) {
  const groups = new Map();
  for (const x of p.settings) { const g = x.group || "Settings"; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(x); }
  const muted = !!(S.settings.alertsMute || {})[p.id];
  return h("div", { class: "prov" },
    h("div", { class: "row" }, h("h3", { class: "grow" }, p.name, p.version ? h("span", { class: "muted small" }, "  " + p.version) : null), p.state.badge ? chip(p.state.badge, "info") : null,
      h("label", { class: "check inline", title: T("Its desktop alerts, for every account") }, h("input", { type: "checkbox", checked: !muted, onchange: (e) => act(bcc.ask("alerts-mute", p.id, !e.target.checked), e.target.checked ? T("Its alerts are on.") : T("Its alerts are muted.")) }), h("span", null, T("Alerts")))),
    p.state.cards.length ? h("div", { class: "prov-cards" }, p.state.cards.map((c) => h("div", { class: "card prov-card" + (c.kind ? " k-" + c.kind : "") }, c.title ? h("b", null, c.title) : null,
      c.rows.length ? h("table", { class: "kv" }, c.rows.map(([k, v, kind]) => h("tr", null, h("td", { class: "muted" }, k), h("td", { class: kind ? "k-" + kind : "" }, v)))) : null,
      c.note ? h("p", { class: "small muted" }, c.note) : null))) : null,
    p.acts.length ? h("div", { class: "row" }, p.acts.map(([name, label]) => h("button", { class: "btn", onclick: () => provDo(bcc.ask("provider-act", acct, p.id, name), T("Done.")) }, label))) : null,
    [...groups].map(([g, list]) => h("details", { class: "prov-group", open: groups.size <= 2 ? true : null, "data-key": acct + "|" + p.id + "|" + g }, h("summary", null, (g === "Settings" ? T("Settings") : g) + " (" + list.length + ")"), list.map((x) => settingControl(acct, p.id, x)))));
}
const farmOpen = new Set();   // (which setting groups you've opened stay open across redraws)
function drawFarm() {
  const open = S.accounts.filter((a) => a.live.open);
  const withPages = open.filter((a) => (a.live.provided || []).length);
  const al = (S.alerts || []).slice().reverse();
  const out = [h("div", { class: "row" }, h("div", { class: "grow" }, h("h1", null, T("Farm")),
    h("p", { class: "lead" }, T("What the farm's add-ons show and let you change, for every open game, without opening their panels. A change goes through the add-on itself, so whatever it refuses in the game (hardcore, a keyholder's lock) it refuses here too. Their alerts reach you on the desktop when you're looking at something else."))),
    al.some((a) => !a.read) ? h("button", { class: "btn", onclick: () => act(bcc.ask("alerts-read", ""), "") }, T("Mark all read")) : null)];
  out.push(h("h2", null, T("Alerts")), al.length ? h("div", { class: "events alerts" }, al.slice(0, 40).map((a) => h("div", { class: a.read ? "" : "unread" },
    h("time", null, when(a.at)), a.who ? h("b", null, a.who + " · ") : null, h("span", { class: "muted" }, a.name + ": "), a.important ? "❗ " : "", a.title, a.body ? h("span", { class: "muted" }, " — " + a.body) : null,
    S.accounts.some((x) => x.id === a.acct && x.live.open) ? h("button", { class: "link", onclick: () => bcc.ask("tab", a.acct) }, T("go there")) : null)))
    : h("p", { class: "muted small" }, T("None yet.")));
  if (!open.length) out.push(h("div", { class: "card" }, h("p", { class: "muted" }, T("No games open."))));
  else if (!withPages.length) out.push(h("div", { class: "card" }, h("p", null, T("None of the open games has an add-on that talks to the client yet.")),
    h("p", { class: "small muted" }, T("The Farmhand Companion and the Dispensary show up here from their next versions on, once you're signed in. Any add-on can: it calls window.__bccAgent.provide(…) (see the client's docs/addon-api.md)."))));
  for (const a of withPages) out.push(h("div", { class: "card live" }, h("div", { class: "row" }, h("h2", { class: "grow", style: "margin:0" }, a.label), where(a.live),
    h("button", { class: "btn", onclick: () => bcc.ask("tab", a.id) }, T("Go to its tab"))), a.live.provided.map((p) => drawProvider(a.id, p))));
  // keep open groups open
  setTimeout(() => { for (const d of document.querySelectorAll("#tab-farm details.prov-group")) { const k = d.getAttribute("data-key"); if (farmOpen.has(k)) d.open = true; d.ontoggle = () => { if (d.open) farmOpen.add(k); else farmOpen.delete(k); }; } }, 0);
  return out;
}

// ── Studio ───────────────────────────────────────────────────────
// the farm's studio pages, as tabs: the client runs the farm's own studio server (or uses one already running)
const STUDIO_PAGES = [["studio", T.k("Outfit studio"), T.k("Fit outfits and body parts on a model, with the game's own drawing; save the fits the Companion reads.")],
  ["map", T.k("Map studio"), T.k("Lay out the farm's map: rooms, spots, zones and layouts the bot loads with ?layout.")],
  ["trance", T.k("Trance editor"), T.k("Write and order trance sessions, and publish them for the conditioning trance and the visor.")]];
function drawStudio() {
  const st = S.studio || { state: "off", out: [] }, P = st.pack;
  const label = { up: st.ours ? T("Running (the client started it)") : T("Running (started outside the client)"), starting: T("Starting…"), stopping: T("Stopping…"), off: T("Not running") }[st.state] || st.state;
  const kind = { up: "ok", starting: "info", stopping: "info" }[st.state] || "";
  const kb = (n) => n >= 1048576 ? mb(Math.round(n / 104857.6) / 10) : T("{0} KB", Math.max(1, Math.round(n / 1024)));
  const from = st.state === "up" && st.ours ? (st.from === "pack" ? T("from the farm's studio pack {0}, fenced", st.runningVersion) : T("from the farm folder")) : "";
  // the pack (v0.19): for anyone without the farm's folder
  const packCard = !P ? null : h("div", { class: "card" },
    h("div", { class: "row" }, h("b", { class: "grow" }, T("The farm's studio pack")),
      P.have ? chip(T("version {0}", P.version) + (P.newer ? " · " + T("a newer one's out ({0})", P.newest) : ""), P.newer ? "info" : "ok") : chip(T("not on this computer"))),
    h("p", { class: "small", style: "margin:6px 0 0" }, T("The outfit studio, the map studio and the trance editor, downloaded from the B&B Farm's GitHub and kept up to date. It runs on this computer only, fenced: it can read only its own folder and the folder it saves in, and it can't start other programs. What you make in it stays on this computer.")),
    P.busy ? h("p", { class: "small", style: "color:var(--info);margin:6px 0 0" }, T("Getting it… {0}", P.progress || "")) : null,
    P.error && !P.busy ? h("p", { class: "small", style: "color:var(--warn);margin:6px 0 0" }, T("Couldn't get it: {0}", P.error)) : null,
    P.have ? h("div", { class: "small muted", style: "margin-top:6px" }, T("{0} files, {1}, got {2}", P.count, kb(P.size), ago(P.at)) + (P.checkedAt ? " · " + T("checked {0}", ago(P.checkedAt)) : "")) : null,
    h("div", { class: "row", style: "margin-top:10px" },
      !P.have ? h("button", { class: "btn main", disabled: P.busy, onclick: () => act(bcc.ask("studio-pack-get"), (r) => r && r.ok ? T("The farm's studio {0} is here. Open a page below.", r.version) : r && r.why ? T("Couldn't get it: {0}", r.why) : "") }, T("Turn it on")) : null,
      P.have && P.newer ? h("button", { class: "btn main", disabled: P.busy, onclick: () => act(bcc.ask("studio-pack-get"), (r) => r && r.ok ? (r.restartToUse ? T("Got {0}: Restart the studio to use it.", r.version) : T("Got {0}.", r.version)) : r && r.why ? T("Couldn't get it: {0}", r.why) : "") }, T("Get {0}", P.newest)) : null,
      P.have ? h("button", { class: "btn", disabled: P.busy, onclick: () => act(bcc.ask("studio-pack-check"), (r) => r && r.ok ? (r.newer ? T("{0} is out: Get it above.", r.version) : T("It's the newest.")) : r && r.why ? T("Couldn't check: {0}", r.why) : "") }, T("Look for a newer one")) : null,
      P.have ? h("button", { class: "btn", onclick: () => bcc.ask("studio-data-open") }, T("Open the folder it saves in")) : null,
      P.have ? h("button", { class: "btn", disabled: P.busy, onclick: () => { if (confirm(T("Turn off the farm's studio? It's taken off this computer; what you saved in it stays in its folder, for if you turn it on again."))) act(bcc.ask("studio-pack-remove"), T("Turned off. What you saved is still in its folder.")); } }, T("Turn it off")) : null));
  // the farm's own folder: for whoever has the farm on this computer
  const folderCard = h("div", { class: "card" },
    h("div", { class: "row" }, h("b", { class: "grow" }, T("The farm folder"))),
    h("div", { class: "small muted", style: "margin-top:6px" }, st.folder ? (st.set ? T("Farm folder: {0}", st.folder) : T("Farm folder: {0} (found by itself)", st.folder)) : T("The farm folder (the one with studio in it) wasn't found.")),
    h("div", { class: "row", style: "margin-top:10px" },
      h("button", { class: "btn", onclick: () => act(bcc.ask("studio-folder"), (r) => r && r.ok ? T("Farm folder: {0}", r.dir) : r && r.why ? r.why : "") }, st.folder ? T("Change the folder…") : T("Pick the farm folder…")),
      st.set ? h("button", { class: "btn", onclick: () => act(bcc.ask("studio-folder-clear"), T("The client looks for it by itself again.")) }, T("Find it by itself")) : null));
  const both = st.folder && P && P.have;
  return [h("h1", null, T("Studio")),
    h("p", { class: "lead" }, T("The farm's studio pages, as tabs here (or popped out into their own windows): the outfit studio, the map studio and the trance editor, run on this computer only with the live game's files. With the farm's own folder on this computer, the client runs the studio from there; anyone else can turn on the farm's studio pack below. If you've already started a studio from its .bat, the client uses that one.")),
    h("div", { class: "card" },
      h("div", { class: "row" }, h("b", { class: "grow" }, T("The studio")), chip(label, kind),
        st.state === "off" ? h("button", { class: "btn", disabled: !st.canRun, onclick: () => act(bcc.ask("studio-start"), (r) => r && r.ok ? T("The studio is up.") : "") }, T("Start it")) : null,
        st.ours && st.state === "up" ? h("button", { class: "btn", onclick: () => act(bcc.ask("studio-restart"), (r) => r && r.ok ? T("Restarted.") : "") }, T("Restart")) : null,
        st.ours && st.state === "up" ? h("button", { class: "btn", onclick: () => act(bcc.ask("studio-stop"), T("Stopped.")) }, T("Stop")) : null),
      h("div", { class: "small muted", style: "margin-top:6px" }, (from ? from + " · " : st.will === "pack" ? T("runs from the farm's studio pack") + " · " : st.will === "farm" ? T("runs from the farm folder") + " · " : "") + T("port {0}", st.port) + " · http://localhost:" + st.port),
      both ? h("label", { class: "row small", style: "margin-top:8px" }, T("Run it from:"), h("select", { onchange: (e) => act(bcc.ask("studio-from", e.target.value), T("Saved. It's used the next time the studio starts.")) },
        [["", T("The farm folder, when it's here")], ["farm", T("The farm folder")], ["pack", T("The farm's studio pack")]].map(([v, t]) => h("option", { value: v, selected: (st.fromSet || "") === v }, t)))) : null,
      st.why ? h("p", { class: "small", style: "color:var(--warn);margin:6px 0 0" }, T(st.why)) : null),
    !st.folder && !st.set && P && !P.have ? packCard : null,   // (nothing to run yet: turning it on comes first)
    h("div", { class: "studio-cards" }, STUDIO_PAGES.map(([k, name, about]) => {
      const tab = (S.toolTabs || []).find((t) => t.tool === k);
      return h("div", { class: "card studio-card" }, h("h3", null, T(name)), h("p", { class: "small muted" }, T(about).replace(/\?(?=[a-z])/g, "?\u2060")),   // (?layout stays whole)
        h("button", { class: "btn main", disabled: !st.canRun && st.state !== "up", onclick: () => act(bcc.ask("studio-open", k), (r) => r && r.ok ? "" : r && r.why ? T("Couldn't open it: {0}", r.why) : "") }, tab ? T("Go to its tab") : T("Open")));
    })),
    st.folder || st.set ? [folderCard, packCard] : [P && !P.have ? null : packCard, h("details", null, h("summary", { class: "small muted" }, T("Have the farm's own folder on this computer?")), folderCard)],
    h("p", { class: "small muted" }, T("Also from the + at the end of the tabs, and from your own quick-bar buttons (Quick bar → Add a button → Open a studio page). The studio's pages keep their own storage, apart from your accounts'. A studio the client started stops when the client closes.")),
    st.out && st.out.length ? [h("h2", null, T("What the studio said")), h("div", { class: "events mono" }, st.out.map((l) => h("div", null, l)))] : null];
}

// ── Update check ─────────────────────────────────────────────────
function drawUpdate() {
  const G = S.game, R = S.compat;
  const out = [h("h1", null, T("Update check")),
    h("p", { class: "lead" }, T("When the game puts out a new version, the client reads every function in the old and the new one, sees which changed, and checks that against what each of your add-ons hooks and patches. Add-ons that are likely to have trouble come first.")),
    h("div", { class: "card" }, h("div", { class: "row" },
      h("div", { class: "grow" }, h("b", null, G.newest ? T("The site's newest: {0}", G.newest) : T("Not checked yet")), h("div", { class: "small muted" }, (G.checkedAt ? T("Checked {0}", ago(G.checkedAt)) : "") + (G.lastSeen ? " · " + T("last version seen: {0}", G.lastSeen) : "")),
        G.checking ? h("div", { class: "small", style: "color:var(--info)" }, G.progress || T("Checking…")) : null,
        G.error ? h("div", { class: "small", style: "color:var(--warn)" }, T("Couldn't finish: {0}", G.error)) : null),
      h("button", { class: "btn", disabled: G.checking, onclick: () => act(bcc.ask("game-check"), (v) => v ? T("The site's newest is {0}.", v) : T("Couldn't reach the site.")) }, T("Check the site now")),
      h("button", { class: "btn main", disabled: G.checking, onclick: () => act(bcc.ask("compat-run", {}), (r) => r ? T("Done.") : "") }, T("Check my add-ons"))))];
  if (!R) { out.push(h("p", { class: "muted" }, T("No check yet. It runs by itself on update day; you can run one now."))); return out; }
  out.push(h("h2", null, `${R.from} → ${R.to}`),
    h("p", null, T("The game changed {0} functions, added {1} and took out {2}. Checked {3}.", R.counts.changed, R.counts.added, R.counts.removed, ago(R.at))),
    !R.hooksFrom ? h("p", { class: "small", style: "color:var(--warn)" }, T("None of your add-ons have said what they hook yet: open a game window with your add-ons, give it a minute after you sign in, and the check runs again by itself.")) : null);
  const verdict = { "likely broken": T("likely broken"), "check it": T("check it"), "probably fine": T("probably fine"), untouched: T("untouched") };
  for (const m of R.mods) {
    const items = [
      ...m.notApplied.map((x) => T("Its patch on {0} no longer fits the game (the mod SDK said so).", x.name)),
      ...m.gone.map((x) => T("It hooks {0}, which the game took out.", x)),
      ...m.patchChanged.map((x) => T("It patches the text of {0}, which changed{1}.", x.name, note(x))),
      ...m.hookChanged.map((x) => T("It hooks {0}, which changed{1}.", x.name, note(x))),
      ...m.replaced.map((x) => T("{0} was swapped out behind the mod SDK's back, so hooks on it can be skipped.", x)),
    ];
    out.push(h("div", { class: "card" }, h("div", { class: "row" }, h("b", { class: "grow" }, m.fullName + (m.version ? " " + m.version : "")),
      h("span", { class: "verdict " + m.verdict.replace(/ /g, "-") }, verdict[m.verdict] || m.verdict)),
      items.length ? h("ul", { class: "tight small" }, items.slice(0, 40).map((t) => h("li", null, t)), items.length > 40 ? h("li", { class: "muted" }, T("and {0} more", items.length - 40)) : null) : null));
  }
  for (const c of R.codeHits) out.push(h("div", { class: "card" }, h("b", null, c.name), h("p", { class: "small" }, T("Its code still mentions {0}, taken out of the game.", c.mentions.join(", ")))));
  if (R.orphanPatches.length) out.push(h("div", { class: "card" }, h("b", null, T("Patches that no longer fit")), h("p", { class: "small" }, T("{0} (the SDK didn't say whose).", R.orphanPatches.join(", ")))));
  if (R.removed.length) out.push(h("h2", null, T("Taken out of the game")), h("p", { class: "small" }, R.removed.join(", ")));
  if (R.emptied && R.emptied.length) out.push(h("h2", null, T("Emptied (the name's still there, but nothing happens when it's called)")), h("p", { class: "small" }, R.emptied.join(", ")));
  if (R.argsChanged.length) out.push(h("h2", null, T("Functions whose parameters changed ({0})", R.argsChanged.length)), h("ul", { class: "tight small" }, R.argsChanged.slice(0, 80).map((x) => h("li", null, `${x.name} (${x.was}) → (${x.now})`, x.breaking ? h("span", { style: "color:var(--warn)" }, "  " + T("old calls break")) : h("span", { class: "muted" }, "  " + T("a new optional one"))))));
  out.push(h("div", { class: "row", style: "margin-top:12px" }, h("button", { class: "btn", onclick: () => act(bcc.ask("copy", R.text), T("Copied.")) }, T("Copy as text"))));
  return out;
}

function note(x) {
  if (x.emptied) return " " + T("(the game emptied it: nothing happens when it's called now, so a hook on it never runs)");
  if (x.argsBreaking) return " " + T("(parameters too: ({0}) → ({1}))", x.argsWas, x.argsNow);
  if (x.argsChanged) return " " + T("(it gained an optional parameter: ({0}) → ({1}))", x.argsWas, x.argsNow);
  return "";
}

// ── Bug report ───────────────────────────────────────────────────
function drawReport() {
  const accts = S.accounts.slice().sort((a, b) => (b.live.open ? 1 : 0) - (a.live.open ? 1 : 0));
  if (!reportFor && accts[0]) reportFor = accts[0].id;
  const pick = h("select", { onchange: (e) => { reportFor = e.target.value; } }, accts.map((a) => h("option", { value: a.id, selected: a.id === reportFor }, a.label + (a.live.open ? " " + T("(open)") : ""))));
  const about = h("textarea", { style: "min-height:90px", placeholder: T("What were you doing, what did you expect, and what happened instead?") });
  const hide = h("input", { type: "checkbox", checked: true });
  const text = h("textarea", { value: reportText, placeholder: T("The report shows up here. Read it and change anything you like before you share it.") });
  text.addEventListener("input", () => { reportText = text.value; });
  return [h("h1", null, T("Bug report")),
    h("p", { class: "lead" }, T("The client puts together what the people fixing it need: versions, your add-ons, recent errors (with which add-on threw them), crashes, and the update check. Nothing is sent anywhere. You read it, change it, then copy it or save it and post it where that add-on's makers take reports.")),
    !accts.length ? h("p", { class: "muted" }, T("Add an account first.")) : null,
    h("label", { class: "field" }, h("span", null, T("From which window")), pick),
    h("label", { class: "field" }, h("span", null, T("What happened")), about),
    h("label", { class: "check" }, hide, h("span", null, T("Hide member numbers and names"), h("small", null, T("They become #1, Player and so on.")))),
    h("div", { class: "row" }, h("button", { class: "btn main", disabled: !accts.length, onclick: async () => {
      const r = await act(bcc.ask("report", reportFor, { about: about.value.trim(), hide: hide.checked }));
      if (r != null) { reportText = r; text.value = r; }
    } }, T("Put it together"))),
    h("label", { class: "field" }, h("span", null, T("The report")), text),
    h("div", { class: "row" },
      h("button", { class: "btn", onclick: () => act(bcc.ask("copy", text.value), T("Copied.")) }, T("Copy")),
      h("button", { class: "btn", onclick: () => act(bcc.ask("save-text", text.value, "bc-bug-report.md"), (p) => p ? T("Saved: {0}", p) : "") }, T("Save as a file…")))];
}

// ── Settings ─────────────────────────────────────────────────────
function drawSettings() {
  const s = S.settings;
  const num = (k, min, max) => h("input", { type: "number", min, max, value: s[k], onchange: (e) => save({ [k]: Math.max(min, Math.min(max, Number(e.target.value) || 0)) }) });
  const box = (k, title, sub) => h("label", { class: "check" }, h("input", { type: "checkbox", checked: s[k], onchange: (e) => save({ [k]: e.target.checked }) }), h("span", null, title, sub ? h("small", null, sub) : null));
  const save = (f) => act(bcc.ask("settings", f), T("Saved."));
  // (v0.18) the client's own words: the game's language unless one's picked here
  const L = BccI18n.NAMES;
  const auto = S.gameLang && L[S.gameLang] ? T("Same as the game ({0})", L[S.gameLang]) : T("Same as the game (none has said yet, so this computer's till then)");
  return [h("h1", null, T("Settings")),
    h("label", { class: "field" }, h("span", null, "🌐 " + T("The client's language")),
      h("select", { onchange: (e) => save({ uiLang: e.target.value }) }, h("option", { value: "", selected: !s.uiLang }, auto),
        BccI18n.LANGS.map((c) => h("option", { value: c, selected: s.uiLang === c }, L[c])))),
    h("p", { class: "small muted" }, T("Its menus, settings and chat panel. The game's own language is picked on its sign-in screen; the client follows that unless you pick one here.")),
    h("label", { class: "field" }, h("span", null, T("Game site for new accounts and the update check")),
      h("select", { onchange: (e) => save({ site: e.target.value }) }, h("option", { value: "elementfx", selected: s.site === "elementfx" }, "bondageprojects.elementfx.com"), h("option", { value: "europe", selected: s.site === "europe" }, "bondage-europe.com"))),
    h("label", { class: "field" }, h("span", null, T("Look for a new game version every (minutes)")), num("gameCheckMin", 5, 1440)),
    box("autoUpdateAddons", T("Update userscript add-ons by themselves"), T("Checked every few hours; a new version is used the next time a window opens or reloads. (Add-ons that load from their own site are always their newest anyway.)")),
    h("label", { class: "field" }, h("span", null, T("Check add-ons for updates every (hours)")), num("addonCheckHours", 1, 168)),
    h("h2", null, T("Crashes")),
    box("crashReload", T("Reload a crashed window by itself"), T("After three crashes in 10 minutes it stops and asks, and offers safe mode.")),
    h("label", { class: "field" }, h("span", null, T("Restart a window that's been stuck this many seconds (0: never)")), num("hangReloadSec", 0, 3600)),
    h("label", { class: "field" }, h("span", null, T("Warn when a window passes (MB)")), num("memWarnMB", 500, 32000)),
    h("h2", null, T("Tabs and windows")),
    h("label", { class: "field" }, h("span", null, T("Open games in")),
      h("select", { onchange: (e) => save({ openIn: e.target.value }) }, h("option", { value: "tabs", selected: s.openIn !== "windows" }, T("Tabs, in this window (pop any out when you like)")),
        h("option", { value: "windows", selected: s.openIn === "windows" }, T("Their own windows")))),
    h("label", { class: "field" }, h("span", null, T("Tabs you aren't looking at (and minimized windows) draw at")),
      h("select", { onchange: (e) => save({ bgFps: Number(e.target.value) }) }, [[60, T("Full speed: up to 60 frames a second")], [30, T("Up to 30 a second")], [15, T("Up to 15 a second")], [0, T("The browser's own way (about 2 a second)")]]
        .map(([v, t]) => h("option", { value: v, selected: s.bgFps === v }, t)))),
    h("p", { class: "small muted" }, T("A browser all but stops a page nobody can see: the game then crawls along at about 2 frames a second, and so does every add-on that works frame by frame. The client keeps the frames coming instead. The game's own frame caps (Preferences → Graphics) still apply, and an account set to slow down in the background is left to the browser.")),
    h("p", { class: "small muted" }, T("Ctrl+Tab and Ctrl+Shift+Tab step through the tabs{0}; {1} to {2} pick one, {3} the last. A game popped out remembers that and opens in its own window next time.", PFM().mac ? " " + T("(so do ⌘⇧[ and ⌘⇧])") : "", M("Ctrl+1"), M("Ctrl+8"), M("Ctrl+9"))),
    h("h2", null, T("Alerts")),
    h("label", { class: "field" }, h("span", null, T("Desktop alerts from add-ons (the Farm page lists them all either way)")),
      h("select", { onchange: (e) => save({ alerts: e.target.value }) }, [["all", T("When I'm looking at something else, and the ones that matter always")], ["away", T("Only when I'm looking at something else")], ["off", T("Never")]]
        .map(([v, t]) => h("option", { value: v, selected: s.alerts === v }, t)))),
    box("alertsPrivate", T("Keep what they say off the desktop"), T("The alert only says which game and which add-on; the rest is on the Farm page. For streaming or sharing your screen.")),
    h("h2", null, T("Power")),
    h("label", { class: "field" }, h("span", null, T("Graphics card")),
      h("select", { onchange: (e) => save({ gpu: e.target.value }) }, [["high", T("The fast one (on a laptop with two, the gaming card)")], ["auto", PFM().mac ? T("Let the Mac choose") : PFM().os === "linux" ? T("Let the system choose") : T("Let Windows choose")], ["low", T("The power-saving one (longer battery)")], ["off", T("None: draw on the processor (only if the game shows a black or broken screen)")]]
        .map(([v, t]) => h("option", { value: v, selected: s.gpu === v }, t)))),
    h("p", { class: "small muted" }, (S.gpu && S.gpu.card ? (/^no graphics card/.test(S.gpu.card) ? T("There's {0}.", S.gpu.card) + " " : T("Drawing on: {0}.", S.gpu.card) + " ") : "") + (S.gpu && S.gpu.started !== s.gpu ? T("The new choice takes effect when the client starts again.") + " " : "") + (PFM().os === "linux" ? T("On a Linux laptop with two, the client asks Mesa for the second card (DRI_PRIME); an NVIDIA card that needs its own offload is set up in the system's settings.") : PFM().mac ? T("A MacBook with two graphics chips draws on the power-saving one unless asked; the game draws faster on the other. Apple's own chips have just one, so this changes nothing there.") : T("Windows picks the power-saving card for most programs; the game draws noticeably faster on the other one."))),
    S.gpu && S.gpu.started !== s.gpu ? h("div", { class: "row" }, h("button", { class: "btn main", onclick: () => act(bcc.ask("restart"), "") }, T("Restart the client now"))) : null,
    PFM().priority ? box("boost", T("Put the game you're looking at first in line"), T("Its tab (and the graphics work) get a higher priority on the processor than the games you aren't looking at and the rest of the computer's background programs. Nothing is taken from the game you're playing."))
      : h("p", { class: "small muted" }, T("Putting the game you're looking at first in line on the processor is Windows only: on {0} only an administrator may raise a program's priority.", PFM().name)),
    h("p", { class: "small muted" }, T("Each game page can hold up to about 4 GB (Electron's own limit, the same as Chrome's; it can't be raised). The farm's add-ons and the game's pictures use most of it. Health shows how full each page is.")),
    h("h2", null, T("About")),
    h("p", { class: "small muted" }, `BC Client ${S.client.version} · Electron ${S.client.electron} · Chromium ${S.client.chrome}`),
    h("p", { class: "small muted" }, T("The client loads the game from its own site and never changes it. Your data stays on this computer, in the client's data folder.")),
    h("button", { class: "btn", onclick: () => bcc.ask("open-data") }, T("Open the data folder"))];
}

bcc.ask("state").then((s) => { S = s; follow(); render(true); });
