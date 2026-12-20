// The home window. Everything shown here that came from outside (names, rooms, add-on text, errors) goes in as plain
// text, never as markup.
/* global bcc, document, window */
"use strict";

let S = null;            // the latest state from the client
let tab = "accounts";
let reportFor = "";
let reportText = "";

// ── tiny helpers ─────────────────────────────────────────────────
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else if (k === "checked") el.checked = !!v;
    else if (k === "style") el.style.cssText = v;   // (through the DOM: the window's security policy blocks style attributes)
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return el;
}
const $ = (s) => document.querySelector(s);
const ago = (t) => { if (!t) return "never"; const s = Math.round((Date.now() - t) / 1000); return s < 60 ? "just now" : s < 3600 ? Math.round(s / 60) + " min ago" : s < 86400 ? Math.round(s / 3600) + " h ago" : Math.round(s / 86400) + " d ago"; };
const when = (t) => new Date(t).toLocaleString();
const mb = (n) => n >= 1024 ? (n / 1024).toFixed(1) + " GB" : n + " MB";
const chip = (text, kind) => h("span", { class: "chip" + (kind ? " " + kind : "") }, text);
function toast(text, ms = 3500) { const t = $("#toast"); t.textContent = text; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, ms); }
async function act(p, ok) { try { const r = await p; if (ok) toast(typeof ok === "function" ? ok(r) : ok); return r; } catch (e) { toast("That didn't work: " + String(e && e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""), 6000); return null; } }
function modal(...content) { const m = $("#modal"), b = $("#modal-box"); b.replaceChildren(...content); m.hidden = false; }
function closeModal() { $("#modal").hidden = true; $("#modal-box").replaceChildren(); }
$("#modal").addEventListener("mousedown", (e) => { if (e.target.id === "modal") closeModal(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#modal").hidden) closeModal(); });

function where(live) {
  if (!live || !live.open) return chip("closed");
  if (live.hung) return chip("not answering", "bad");
  if (!live.screen) return chip("loading…", "info");
  if (live.screen === "Login") return chip(live.loginPaused ? "sign-in screen (auto sign-in stopped)" : "on the sign-in screen", live.loginPaused ? "warn" : "info");
  if (live.screen === "Relog") return chip("dropped: waiting to sign back in", "warn");
  if (live.room) return chip("in " + live.room, "good");
  return chip(live.screen, "good");
}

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
bcc.onChange((s) => { S = s; render(false); });

function render(force) {
  if (!S) return;
  $("#ver").textContent = "v" + S.client.version;
  $("#game-line").textContent = S.game.newest ? `Game: ${S.game.newest}${S.game.checkedAt ? " · checked " + ago(S.game.checkedAt) : ""}` : "Game: not checked yet";
  $("#upd-dot").hidden = !(S.compat && S.compat.mods.some((m) => m.verdict === "likely broken" || m.verdict === "check it"));
  const sec = $("#tab-" + tab);
  // (don't pull a form out from under someone typing in it)
  if (!force && sec.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) return;
  if (!force && (tab === "report" || tab === "settings")) return;
  const draw = { accounts: drawAccounts, addons: drawAddons, health: drawHealth, update: drawUpdate, report: drawReport, settings: drawSettings }[tab];
  const keepScroll = document.querySelector("main").scrollTop;
  sec.replaceChildren(...draw().flat(Infinity).filter((x) => x != null && x !== false));
  document.querySelector("main").scrollTop = keepScroll;
}

// ── Accounts ─────────────────────────────────────────────────────
function drawAccounts() {
  const out = [h("div", { class: "row" }, h("div", { class: "grow" }, h("h1", null, "Accounts"),
    h("p", { class: "lead" }, "Each account opens in its own window with its own storage, so several can be signed in at once. None of them slow down in the background.")),
    h("button", { class: "btn main", onclick: () => editAccount(null) }, "Add an account"))];
  if (!S.accounts.length) out.push(h("div", { class: "card" }, h("p", null, "No accounts yet. Add one, then open it: you sign in on the game's own screen, the same as in a browser.")));
  for (const a of S.accounts) {
    const L = a.live;
    const names = a.addons.map((id) => (S.addons.find((x) => x.id === id) || { name: id }).name);
    const viaFusam = new Set((L.skipped || []).filter((s) => s.fusam).map((s) => s.id));
    out.push(h("div", { class: "card" + (L.open ? " live" : "") },
      h("div", { class: "row" },
        h("div", { class: "grow" },
          h("h3", null, a.label, a.member ? h("span", { class: "muted small" }, `  ${a.name || ""} #${a.member}`) : null),
          h("div", { class: "chips" }, where(L), L.open && L.safe ? chip("safe mode: no add-ons", "warn") : null,
            L.open && L.mem ? chip(mb(L.mem), L.mem > S.settings.memWarnMB ? "warn" : null) : null,
            L.open && L.crashes ? chip(L.crashes + " crash" + (L.crashes > 1 ? "es" : "") + " lately", "bad") : null,
            a.autoRelog ? chip("auto relog", "info") : null, a.site !== "elementfx" ? chip(a.site) : null)),
        L.open ? [h("button", { class: "btn", onclick: () => act(bcc.ask("focus", a.id)) }, "Show"),
          h("button", { class: "btn", onclick: () => act(bcc.ask("reload", a.id, {}), "Reloading…") }, "Reload"),
          L.safe ? h("button", { class: "btn", onclick: () => act(bcc.ask("reload", a.id, { safe: false }), "Reloading with add-ons…") }, "With add-ons")
            : h("button", { class: "btn", onclick: () => act(bcc.ask("reload", a.id, { safe: true }), "Reloading in safe mode…") }, "Safe mode"),
          h("button", { class: "btn", onclick: () => act(bcc.ask("close", a.id)) }, "Close")]
          : [h("button", { class: "btn main", onclick: () => act(bcc.ask("open", a.id, {}), "Opening…") }, "Open"),
            h("button", { class: "btn", title: "Open with no add-ons at all", onclick: () => act(bcc.ask("open", a.id, { safe: true }), "Opening in safe mode…") }, "Safe mode")],
        h("button", { class: "btn", onclick: () => editAccount(a) }, "Settings"),
        h("button", { class: "btn sm", title: "Move up", onclick: () => bcc.ask("acct-move", a.id, -1) }, "↑"),
        h("button", { class: "btn sm", title: "Move down", onclick: () => bcc.ask("acct-move", a.id, 1) }, "↓")),
      h("div", { class: "row small", style: "margin-top:8px" }, h("span", { class: "muted" }, "Add-ons: "),
        names.length ? names.map((n, i) => viaFusam.has(a.addons[i]) ? chip(n + " · FUSAM loads it", "info") : chip(n)) : h("span", { class: "muted" }, "none"),
        h("button", { class: "btn sm", onclick: () => pickAddons(a) }, "Choose…"),
        L.open && names.length ? h("span", { class: "muted" }, " (changes take effect on the next reload)") : null),
      a.addons.includes("fusam") && !(L.open && L.safe) ? fusamRow(a, L) : null));
  }
  return out;
}

// what this account picked in FUSAM: its account picks (kept on the game's server, known once you've signed in) and
// this device's (kept in the window), and how each one loaded
function fusamRow(a, L) {
  const f = L.open && L.fusam ? L.fusam : null;
  const device = f ? f.device || [] : [], account = f ? f.account || [] : a.fusamAccount || [], loaded = f ? f.loaded || {} : {};
  const all = [...new Set([...account, ...device, ...Object.keys(loaded)])];
  const odd = (id) => loaded[id] && !/^(loaded|loading)$/.test(loaded[id]);
  return h("div", { class: "row small", style: "margin-top:6px" }, h("span", { class: "muted" }, "Picked in FUSAM: "),
    all.length ? all.map((id) => chip(id + (device.includes(id) && !account.includes(id) ? " (this device)" : "") + (odd(id) ? " · " + loaded[id] : ""), odd(id) ? "bad" : null))
      : h("span", { class: "muted" }, "nothing yet."),
    h("span", { class: "muted" }, " Pick them with FUSAM's Addon Manager button, on the game's sign-in screen or on the main Preferences page."));
}

function editAccount(a) {
  const isNew = !a;
  a = a || { label: "", site: S.settings.site, loginName: "", hasPassword: false, autoRelog: false, autoLogin: false, rejoin: true, fullSpeed: true };
  const f = {
    label: h("input", { type: "text", value: a.label, placeholder: "What you call it, e.g. Laynie or Farm bot", maxlength: 60 }),
    site: h("select", null, h("option", { value: "elementfx", selected: a.site === "elementfx" }, "bondageprojects.elementfx.com (the usual)"), h("option", { value: "europe", selected: a.site === "europe" }, "bondage-europe.com")),
    loginName: h("input", { type: "text", value: a.loginName, placeholder: "Your account name (what you type on the sign-in screen)", autocomplete: "off", spellcheck: "false" }),
    pw: h("input", { type: "password", value: "", placeholder: a.hasPassword ? "A password is kept. Type a new one to change it." : "Only if you want auto relog", autocomplete: "new-password", disabled: !S.canEncrypt }),
    autoRelog: h("input", { type: "checkbox", checked: a.autoRelog }),
    autoLogin: h("input", { type: "checkbox", checked: a.autoLogin }),
    rejoin: h("input", { type: "checkbox", checked: a.rejoin }),
    fullSpeed: h("input", { type: "checkbox", checked: a.fullSpeed }),
  };
  const check = (el, title, sub) => h("label", { class: "check" }, el, h("span", null, title, sub ? h("small", null, sub) : null));
  modal(
    h("h1", null, isNew ? "Add an account" : "Account settings"),
    h("label", { class: "field" }, h("span", null, "Name for it"), f.label),
    h("label", { class: "field" }, h("span", null, "Game site"), f.site),
    h("h2", null, "Signing back in (optional)"),
    h("p", { class: "muted small" }, S.canEncrypt
      ? "If you keep your password here, the client can sign you back in after a drop or a crash. It's encrypted by Windows for your Windows user, it never leaves this computer, and it's only ever given to the game's own sign-in, in this account's own window. Leave it empty to always type it yourself."
      : "Windows can't encrypt a password for this user right now, so the client won't keep one (and auto relog stays off)."),
    h("label", { class: "field" }, h("span", null, "Account name"), f.loginName),
    h("label", { class: "field" }, h("span", null, "Password"), f.pw),
    a.hasPassword ? h("button", { class: "btn sm bad", onclick: async () => { await act(bcc.ask("acct-password", a.id, ""), "Forgotten."); closeModal(); } }, "Forget the kept password") : null,
    check(f.autoRelog, "Sign me back in after a drop or a crash", "Only with a kept password. If an add-on already signs you in (the farm bot does), leave this off for that account."),
    check(f.autoLogin, "Sign in as soon as the window opens"),
    check(f.rejoin, "After a crash, walk back into the room I was in", "Within 15 minutes of the crash. A drop the game handles itself already puts you back."),
    check(f.fullSpeed, "Keep running at full speed in the background", "On: timers, drawing and the connection never slow down when the window is hidden or behind others."),
    h("div", { class: "row", style: "margin-top:14px" },
      !isNew ? h("button", { class: "btn bad", onclick: () => removeAccount(a) }, "Remove…") : null,
      h("span", { class: "grow" }),
      h("button", { class: "btn", onclick: closeModal }, "Cancel"),
      h("button", { class: "btn main", onclick: async () => {
        const fields = { label: f.label.value.trim() || "Account", site: f.site.value, loginName: f.loginName.value.trim(),
          autoRelog: f.autoRelog.checked, autoLogin: f.autoLogin.checked, rejoin: f.rejoin.checked, fullSpeed: f.fullSpeed.checked };
        let acc = a;
        if (isNew) acc = await act(bcc.ask("acct-add", { label: fields.label, site: fields.site }));
        if (!acc) return;
        if (f.pw.value) { const r = await act(bcc.ask("acct-password", acc.id, f.pw.value)); f.pw.value = ""; if (r && !r.ok) { toast(r.why, 6000); } }
        await act(bcc.ask("acct-update", acc.id, fields), isNew ? "Added." : "Saved.");
        closeModal();
      } }, isNew ? "Add" : "Save")));
  f.label.focus();
}

function removeAccount(a) {
  const forget = h("input", { type: "checkbox" });
  modal(h("h1", null, "Remove " + a.label + "?"),
    h("p", null, "The account itself stays on the game's server, of course: this only takes it out of the client."),
    h("label", { class: "check" }, forget, h("span", null, "Also forget everything the client kept for it", h("small", null, "Its add-ons' settings, its logs, and the game's saved data in its window. This can't be undone."))),
    h("div", { class: "row" }, h("span", { class: "grow" }), h("button", { class: "btn", onclick: closeModal }, "Keep it"),
      h("button", { class: "btn main", onclick: async () => { await act(bcc.ask("acct-remove", a.id, forget.checked), "Removed."); closeModal(); } }, "Remove")));
}

function pickAddons(a) {
  if (!S.addons.length) { modal(h("h1", null, "No add-ons yet"), h("p", null, "Put some in on the Add-ons tab first."), h("div", { class: "row" }, h("span", { class: "grow" }), h("button", { class: "btn main", onclick: () => { closeModal(); show("addons"); } }, "Go there"))); return; }
  const boxes = S.addons.map((x) => ({ x, el: h("input", { type: "checkbox", checked: a.addons.includes(x.id) }) }));
  modal(h("h1", null, "Add-ons for " + a.label),
    h("p", { class: "muted small" }, "They go into the game in this order, each time the window opens or reloads."),
    boxes.map(({ x, el }) => h("label", { class: "check" }, el, h("span", null, x.name + (x.version ? " " + x.version : ""),
      h("small", null, x.botOnly ? "Only on the farm's bot account. " : "", x.fusamId ? "Also on FUSAM's list: if FUSAM is on here and you pick it there, FUSAM's copy loads and the client's stays off. " : "", x.description || x.about || "")))),
    h("div", { class: "row" }, h("span", { class: "grow" }), h("button", { class: "btn", onclick: closeModal }, "Cancel"),
      h("button", { class: "btn main", onclick: async () => {
        for (const { x, el } of boxes) if (el.checked !== a.addons.includes(x.id)) await bcc.ask("addon-for", x.id, a.id, el.checked);
        toast(a.live.open ? "Saved. Reload the window to use them." : "Saved."); closeModal();
      } }, "Save")));
}

// ── Add-ons ──────────────────────────────────────────────────────
function drawAddons() {
  const fusamOn = S.accounts.filter((a) => a.addons.includes("fusam"));
  const url = h("input", { type: "url", placeholder: "https://… a .user.js, or an add-on's own script", id: "addon-url" });
  const out = [h("h1", null, "Add-ons"),
    h("p", { class: "lead" }, "No Tampermonkey needed: userscripts run here with everything they expect (their own storage, menu commands, web requests). Pick which account uses which on the Accounts tab, or right here.")];
  out.push(h("div", { class: "row" }, h("h2", { class: "grow" }, "Yours"),
    h("button", { class: "btn", onclick: () => act(bcc.ask("addon-update", ""), (r) => r && r.some((x) => x.to) ? r.filter((x) => x.to).map((x) => x.name + " " + x.to).join(", ") + ": updated." : "All up to date.") }, "Check for updates")));
  if (!S.addons.length) out.push(h("p", { class: "muted" }, "None yet. Pick from the list below, or add one by its address or from a file."));
  else out.push(h("table", null, h("tr", null, h("th", null, "Add-on"), h("th", null, "Version"), h("th", null, "Used by"), h("th", null, "")),
    S.addons.map((x) => h("tr", null,
      h("td", null, x.name, h("div", { class: "sub" }, x.source === "file" ? "File: " + x.path + " (read fresh every time a window opens)" : x.kind === "script" ? "Loads from " + hostOf(x.url) + " each time (always its newest)" : "Kept copy from " + hostOf(x.url)),
        x.hosts && x.hosts.length ? h("div", { class: "sub" }, "Has talked to: " + x.hosts.join(", ")) : null,
        x.id === "fusam" ? h("div", { class: "sub" }, "Pick your add-ons with its Addon Manager button: on the game's sign-in screen, and on the main Preferences page.") : null,
        x.fusamId && fusamOn.some((a) => a.addons.includes(x.id)) ? h("div", { class: "sub" }, "FUSAM is on for " + fusamOn.filter((a) => a.addons.includes(x.id)).map((a) => a.label).join(", ") + " too: if you switch " + x.fusamId + " on in FUSAM, FUSAM's copy loads and this one stays off.") : null),
      h("td", null, x.version || h("span", { class: "muted" }, x.kind === "script" ? "newest" : "?"), x.updated ? h("div", { class: "sub" }, "updated " + ago(x.updated)) : null),
      h("td", null, S.accounts.length ? S.accounts.map((a) => h("label", { class: "check small", style: "margin:2px 0" },
        h("input", { type: "checkbox", checked: a.addons.includes(x.id), onchange: (e) => act(bcc.ask("addon-for", x.id, a.id, e.target.checked), a.live.open ? "Saved. Reload " + a.label + " to use it." : null) }), h("span", null, a.label))) : h("span", { class: "muted" }, "no accounts")),
      h("td", null, h("div", { class: "row" },
        x.kind === "userscript" && x.source !== "file" ? h("button", { class: "btn sm", onclick: () => act(bcc.ask("addon-update", x.id), (r) => r && r[0] && r[0].to ? "Updated to " + r[0].to + "." : r && r[0] && r[0].error ? r[0].error : "Up to date.") }, "Update") : null,
        x.home ? h("button", { class: "btn sm", onclick: () => bcc.ask("open-external", x.home) }, "Home page") : null,
        h("button", { class: "btn sm bad", onclick: () => modal(h("h1", null, "Take out " + x.name + "?"), h("p", null, "It comes off every account. Its saved settings stay, in case you put it back."),
          h("div", { class: "row" }, h("span", { class: "grow" }), h("button", { class: "btn", onclick: closeModal }, "Keep it"), h("button", { class: "btn main", onclick: async () => { await act(bcc.ask("addon-remove", x.id), "Taken out."); closeModal(); } }, "Take it out"))) }, "Remove")))))));
  out.push(h("h2", null, "Add one by its address, or from a file"),
    h("div", { class: "row" }, h("div", { class: "grow" }, url),
      h("button", { class: "btn main", onclick: async () => { const r = await act(bcc.ask("addon-url", url.value.trim()), (a) => a.name + " is in. Tick the accounts that should use it."); if (r) url.value = ""; } }, "Add"),
      h("button", { class: "btn", onclick: () => act(bcc.ask("addon-file"), (a) => a ? a.name + " is in. The file is read fresh every time a window opens, so you can edit it and just reload." : "") }, "From a file…")),
    h("p", { class: "muted small" }, "Only add things you trust: an add-on can do anything in the game that you can."));
  const groups = new Map();
  for (const c of S.catalog) { const g = groups.get(c.group) || []; g.push(c); groups.set(c.group, g); }
  for (const [g, list] of groups) {
    out.push(h("h2", null, g), h("div", { class: "addon-pick" }, list.map((c) => h("div", { class: "card" },
      h("div", { class: "row" }, h("b", { class: "grow" }, c.name), c.installed ? chip("in", "good") : h("button", { class: "btn sm main", onclick: () => act(bcc.ask("addon-known", c.id), c.name + " is in. Tick the accounts that should use it.") }, "Add")),
      h("div", { class: "small muted", style: "margin-top:4px" }, c.about),
      h("div", { class: "small", style: "margin-top:4px" }, h("a", { href: "#", onclick: (e) => { e.preventDefault(); bcc.ask("open-external", c.home); } }, hostOf(c.home)))))));
  }
  return out;
}
const hostOf = (u) => { try { return new URL(u).host; } catch (e) { return u || ""; } };

// ── Health ───────────────────────────────────────────────────────
function drawHealth() {
  const out = [h("h1", null, "Health"), h("p", { class: "lead" }, "Memory, crashes and what each add-on costs, for every open window. The client measures each add-on's own time inside the game's functions through the mod SDK.")];
  const open = S.accounts.filter((a) => a.live.open);
  if (!open.length) out.push(h("div", { class: "card" }, h("p", { class: "muted" }, "No game windows open.")));
  for (const a of open) {
    const L = a.live, max = Math.max(1, ...L.cost.map((c) => c.perMin));
    out.push(h("div", { class: "card live" },
      h("div", { class: "row" }, h("h3", { class: "grow" }, a.label), where(L), L.safe ? chip("safe mode", "warn") : null, h("span", { class: "muted small" }, L.ver)),
      h("div", { class: "row", style: "margin-top:10px" },
        h("div", { class: "grow" }, h("div", { class: "small muted" }, `Memory: ${mb(L.mem || 0)} (warns at ${mb(S.settings.memWarnMB)})${L.heap ? ` · the page's own: ${mb(L.heap)}` : ""}`),
          h("div", { class: "bar" }, h("i", { style: `width:${Math.min(100, Math.round((L.mem || 0) / S.settings.memWarnMB * 100))}%` }))),
        h("span", { class: "small muted" }, L.crashes ? `${L.crashes} crash${L.crashes > 1 ? "es" : ""} in the last 10 minutes` : "no recent crashes")),
      h("h2", null, "What each add-on costs"),
      L.cost.length ? h("table", null, h("tr", null, h("th", null, "Add-on"), h("th", null, "Time a minute"), h("th", null, "")),
        L.cost.map((c) => h("tr", null, h("td", null, c.mod), h("td", null, c.perMin + " ms"), h("td", { style: "width:40%" }, h("div", { class: "bar" }, h("i", { style: `width:${Math.round(c.perMin / max * 100)}%` }))))))
        : h("p", { class: "muted small" }, L.safe ? "Safe mode: no add-ons running." : "Nothing measured yet (it comes in every 15 seconds, once add-ons have hooked the game)."),
      h("h2", null, "Loaded"),
      h("div", { class: "chips" }, L.injected.length ? L.injected.map((x) => chip(x.name + (x.version ? " " + x.version : ""))) : chip("none")),
      L.fusam && Object.keys(L.fusam.loaded || {}).length ? h("div", { class: "chips" }, h("span", { class: "muted small" }, "Through FUSAM: "),
        Object.entries(L.fusam.loaded).map(([id, st]) => chip(id + (/^(loaded|loading)$/.test(st) ? "" : " · " + st), /^(loaded|loading)$/.test(st) ? null : "bad"))) : null,
      L.skipped.filter((s) => s.fusam).length ? h("p", { class: "small muted" }, "FUSAM loads these, so the client's copies stay off: " + L.skipped.filter((s) => s.fusam).map((s) => s.name).join(", ") + ".") : null,
      L.skipped.filter((s) => !s.fusam).length ? h("p", { class: "small", style: "color:var(--warn)" }, "Not loaded: " + L.skipped.filter((s) => !s.fusam).map((s) => s.name + " (" + s.why + ")").join("; ")) : null,
      h("div", { class: "row", style: "margin-top:10px" },
        h("button", { class: "btn", onclick: () => act(bcc.ask("reload", a.id, {}), "Reloading…") }, "Reload"),
        h("button", { class: "btn", onclick: () => show("report", a.id) }, "Make a bug report"))));
  }
  out.push(h("h2", null, "What happened lately"), drawEvents(S.events));
  return out;
}
function drawEvents(list) {
  if (!list.length) return h("p", { class: "muted" }, "Nothing yet.");
  const label = (id) => (S.accounts.find((a) => a.id === id) || {}).label || "";
  return h("div", { class: "events" }, list.slice().reverse().map((e) => h("div", null, h("time", null, when(e.at)), e.acct ? h("b", null, label(e.acct) + ": ") : null, e.text)));
}

// ── Update check ─────────────────────────────────────────────────
function drawUpdate() {
  const G = S.game, R = S.compat;
  const out = [h("h1", null, "Update check"),
    h("p", { class: "lead" }, "When the game puts out a new version, the client reads every function in the old and the new one, sees which changed, and checks that against what each of your add-ons hooks and patches. Add-ons that are likely to have trouble come first."),
    h("div", { class: "card" }, h("div", { class: "row" },
      h("div", { class: "grow" }, h("b", null, G.newest ? "The site's newest: " + G.newest : "Not checked yet"), h("div", { class: "small muted" }, (G.checkedAt ? "Checked " + ago(G.checkedAt) : "") + (G.lastSeen ? " · last version seen: " + G.lastSeen : "")),
        G.checking ? h("div", { class: "small", style: "color:var(--info)" }, G.progress || "Checking…") : null,
        G.error ? h("div", { class: "small", style: "color:var(--warn)" }, "Couldn't finish: " + G.error) : null),
      h("button", { class: "btn", disabled: G.checking, onclick: () => act(bcc.ask("game-check"), (v) => v ? "The site's newest is " + v + "." : "Couldn't reach the site.") }, "Check the site now"),
      h("button", { class: "btn main", disabled: G.checking, onclick: () => act(bcc.ask("compat-run", {}), (r) => r ? "Done." : "") }, "Check my add-ons")))];
  if (!R) { out.push(h("p", { class: "muted" }, "No check yet. It runs by itself on update day; you can run one now.")); return out; }
  out.push(h("h2", null, `${R.from} → ${R.to}`),
    h("p", null, `The game changed ${R.counts.changed} functions, added ${R.counts.added} and took out ${R.counts.removed}. Checked ${ago(R.at)}.`),
    !R.hooksFrom ? h("p", { class: "small", style: "color:var(--warn)" }, "None of your add-ons have said what they hook yet: open a game window with your add-ons, give it a minute after you sign in, and the check runs again by itself.") : null);
  for (const m of R.mods) {
    const items = [
      ...m.notApplied.map((x) => `Its patch on ${x.name} no longer fits the game (the mod SDK said so).`),
      ...m.gone.map((x) => `It hooks ${x}, which the game took out.`),
      ...m.patchChanged.map((x) => `It patches the text of ${x.name}, which changed${note(x)}.`),
      ...m.hookChanged.map((x) => `It hooks ${x.name}, which changed${note(x)}.`),
      ...m.replaced.map((x) => `${x} was swapped out behind the mod SDK's back, so hooks on it can be skipped.`),
    ];
    out.push(h("div", { class: "card" }, h("div", { class: "row" }, h("b", { class: "grow" }, m.fullName + (m.version ? " " + m.version : "")),
      h("span", { class: "verdict " + m.verdict.replace(/ /g, "-") }, m.verdict)),
      items.length ? h("ul", { class: "tight small" }, items.slice(0, 40).map((t) => h("li", null, t)), items.length > 40 ? h("li", { class: "muted" }, `and ${items.length - 40} more`) : null) : null));
  }
  for (const c of R.codeHits) out.push(h("div", { class: "card" }, h("b", null, c.name), h("p", { class: "small" }, "Its code still mentions " + c.mentions.join(", ") + ", taken out of the game.")));
  if (R.orphanPatches.length) out.push(h("div", { class: "card" }, h("b", null, "Patches that no longer fit"), h("p", { class: "small" }, R.orphanPatches.join(", ") + " (the SDK didn't say whose).")));
  if (R.removed.length) out.push(h("h2", null, "Taken out of the game"), h("p", { class: "small" }, R.removed.join(", ")));
  if (R.emptied && R.emptied.length) out.push(h("h2", null, "Emptied (the name's still there, but nothing happens when it's called)"), h("p", { class: "small" }, R.emptied.join(", ")));
  if (R.argsChanged.length) out.push(h("h2", null, `Functions whose parameters changed (${R.argsChanged.length})`), h("ul", { class: "tight small" }, R.argsChanged.slice(0, 80).map((x) => h("li", null, `${x.name} (${x.was}) → (${x.now})`, x.breaking ? h("span", { style: "color:var(--warn)" }, "  old calls break") : h("span", { class: "muted" }, "  a new optional one")))));
  out.push(h("div", { class: "row", style: "margin-top:12px" }, h("button", { class: "btn", onclick: () => act(bcc.ask("copy", R.text), "Copied.") }, "Copy as text")));
  return out;
}

function note(x) {
  if (x.emptied) return " (the game emptied it: nothing happens when it's called now, so a hook on it never runs)";
  if (x.argsBreaking) return ` (parameters too: (${x.argsWas}) → (${x.argsNow}))`;
  if (x.argsChanged) return ` (it gained an optional parameter: (${x.argsWas}) → (${x.argsNow}))`;
  return "";
}

// ── Bug report ───────────────────────────────────────────────────
function drawReport() {
  const accts = S.accounts.slice().sort((a, b) => (b.live.open ? 1 : 0) - (a.live.open ? 1 : 0));
  if (!reportFor && accts[0]) reportFor = accts[0].id;
  const pick = h("select", { onchange: (e) => { reportFor = e.target.value; } }, accts.map((a) => h("option", { value: a.id, selected: a.id === reportFor }, a.label + (a.live.open ? " (open)" : ""))));
  const about = h("textarea", { style: "min-height:90px", placeholder: "What were you doing, what did you expect, and what happened instead?" });
  const hide = h("input", { type: "checkbox", checked: true });
  const text = h("textarea", { value: reportText, placeholder: "The report shows up here. Read it and change anything you like before you share it." });
  text.addEventListener("input", () => { reportText = text.value; });
  return [h("h1", null, "Bug report"),
    h("p", { class: "lead" }, "The client puts together what the people fixing it need: versions, your add-ons, recent errors (with which add-on threw them), crashes, and the update check. Nothing is sent anywhere. You read it, change it, then copy it or save it and post it where that add-on's makers take reports."),
    !accts.length ? h("p", { class: "muted" }, "Add an account first.") : null,
    h("label", { class: "field" }, h("span", null, "From which window"), pick),
    h("label", { class: "field" }, h("span", null, "What happened"), about),
    h("label", { class: "check" }, hide, h("span", null, "Hide member numbers and names", h("small", null, "They become #1, Player and so on."))),
    h("div", { class: "row" }, h("button", { class: "btn main", disabled: !accts.length, onclick: async () => {
      const r = await act(bcc.ask("report", reportFor, { about: about.value.trim(), hide: hide.checked }));
      if (r != null) { reportText = r; text.value = r; }
    } }, "Put it together")),
    h("label", { class: "field" }, h("span", null, "The report"), text),
    h("div", { class: "row" },
      h("button", { class: "btn", onclick: () => act(bcc.ask("copy", text.value), "Copied.") }, "Copy"),
      h("button", { class: "btn", onclick: () => act(bcc.ask("save-text", text.value, "bc-bug-report.md"), (p) => p ? "Saved: " + p : "") }, "Save as a file…"))];
}

// ── Settings ─────────────────────────────────────────────────────
function drawSettings() {
  const s = S.settings;
  const num = (k, min, max) => h("input", { type: "number", min, max, value: s[k], onchange: (e) => save({ [k]: Math.max(min, Math.min(max, Number(e.target.value) || 0)) }) });
  const box = (k, title, sub) => h("label", { class: "check" }, h("input", { type: "checkbox", checked: s[k], onchange: (e) => save({ [k]: e.target.checked }) }), h("span", null, title, sub ? h("small", null, sub) : null));
  const save = (f) => act(bcc.ask("settings", f), "Saved.");
  return [h("h1", null, "Settings"),
    h("label", { class: "field" }, h("span", null, "Game site for new accounts and the update check"),
      h("select", { onchange: (e) => save({ site: e.target.value }) }, h("option", { value: "elementfx", selected: s.site === "elementfx" }, "bondageprojects.elementfx.com"), h("option", { value: "europe", selected: s.site === "europe" }, "bondage-europe.com"))),
    h("label", { class: "field" }, h("span", null, "Look for a new game version every (minutes)"), num("gameCheckMin", 5, 1440)),
    box("autoUpdateAddons", "Update userscript add-ons by themselves", "Checked every few hours; a new version is used the next time a window opens or reloads. (Add-ons that load from their own site are always their newest anyway.)"),
    h("label", { class: "field" }, h("span", null, "Check add-ons for updates every (hours)"), num("addonCheckHours", 1, 168)),
    h("h2", null, "Crashes"),
    box("crashReload", "Reload a crashed window by itself", "After three crashes in 10 minutes it stops and asks, and offers safe mode."),
    h("label", { class: "field" }, h("span", null, "Restart a window that's been stuck this many seconds (0: never)"), num("hangReloadSec", 0, 3600)),
    h("label", { class: "field" }, h("span", null, "Warn when a window passes (MB)"), num("memWarnMB", 500, 32000)),
    h("h2", null, "Windows"),
    box("menuBar", "Show the menu bar in game windows", "Off: press Alt to see it."),
    h("h2", null, "About"),
    h("p", { class: "small muted" }, `BC Client ${S.client.version} · Electron ${S.client.electron} · Chromium ${S.client.chrome}`),
    h("p", { class: "small muted" }, "The client loads the game from its own site and never changes it. Your data stays on this computer, in the client's data folder."),
    h("button", { class: "btn", onclick: () => bcc.ask("open-data") }, "Open the data folder")];
}

bcc.ask("state").then((s) => { S = s; render(true); });
