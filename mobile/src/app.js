// The phone app's home screen: your accounts (each opens its game in its own window), the add-ons, the settings.
// core.js keeps everything; this only draws it and carries taps to it and to the phone (the BCGame plugin,
// android/.../GamePlugin.java). Opened in a plain browser it runs as a preview (nothing opens, nothing's kept for real).
"use strict";
(function () {
  const W = window, D = document;
  const cap = W.Capacitor;
  const onPhone = !!(cap && typeof cap.isNativePlatform === "function" && cap.isNativePlatform());
  const G = onPhone ? (typeof cap.registerPlugin === "function" ? cap.registerPlugin("BCGame") : cap.Plugins.BCGame) : previewPlugin();

  // ── small helpers ───────────────────────────────────────────────
  function h(tag, attrs, ...kids) {
    const e = D.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === "class") e.className = v;
      else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
      else if (k === "checked" || k === "value" || k === "disabled" || k === "hidden") e[k] = v;
      else e.setAttribute(k, v === true ? "" : v);
    }
    for (const k of kids.flat(9)) if (k != null && k !== false) e.append(k.nodeType ? k : String(k));
    return e;
  }
  const $ = (s) => D.querySelector(s);
  let toastTimer = 0;
  function toast(text, bad) {
    if (bad) console.warn("[BC Client] " + text);
    const t = $("#toast");
    t.textContent = String(text);
    t.className = "show" + (bad ? " bad" : "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.className = ""; }, bad ? 6000 : 3200);
  }
  const why = (e) => String(e && (e.message || e.errorMessage) || e || T("something went wrong"));
  const ago = (t) => { const m = Math.round((Date.now() - t) / 60000); return !t ? T("never") : m < 1 ? T("just now") : m < 60 ? T("{0} min ago", m) : T("{0} h ago", Math.round(m / 60)); };
  function randomHex(n) { const b = new Uint8Array(n); crypto.getRandomValues(b); return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(""); }
  async function fetchText(u) {
    const r = await fetch(u, { cache: "no-store" });
    if (!r.ok) throw new Error(T("{0} from {1}", r.status, new URL(u).host));
    return r.text();
  }
  // (a button that's busy while its job runs)
  async function busy(btn, label, job) {
    const was = btn.textContent; btn.disabled = true; btn.textContent = label;
    try { return await job(); } finally { btn.disabled = false; btn.textContent = was; }
  }

  // ── the core ────────────────────────────────────────────────────
  const core = BCCCore({
    files: {
      read: (p) => G.fileRead({ path: p }).then((r) => (r && !r.missing ? r.text : null)),
      write: (p, t) => G.fileWrite({ path: p, text: t }),
      del: (p) => G.fileDelete({ path: p }),
    },
    US: BCC.mods.userscript, SRC: BCC.mods.addsource, hosts: BCC.mods.hosts, catalog: BCC.catalog,
    clientVersion: BCC.version, randomHex, fetchText, T,
  });
  // (for the phone checks in CI, tools/android-smoke.js: a setting changed without tapping through the Settings tab)
  window.__bccSettings = (f) => core.settings.set(f);

  // (v0.18) the app's own words: in the language picked in Settings, else the phone's own (i18n.js, its lists in
  // i18n-words.js)
  function useLang() {
    BccI18n.setLang(core.settings.get().uiLang || BccI18n.pick(navigator.language) || "en");
    T.dom();
  }

  let phone = {};
  const isIos = () => phone.platform === "ios";   // (the iPhone app: no battery page, no wake lock, background as iOS allows)
  const games = new Map();   // account id -> { label, keepAlive, status }
  let tab = "games";

  // ── Games ───────────────────────────────────────────────────────
  function statusLine(a) {
    const g = games.get(a.id);
    if (!g) return h("div", { class: "status" }, T("Not open"));
    const s = g.status || {};
    if (s.room) return h("div", { class: "status live" }, h("span", { class: "dot" }), T("{0} in {1}", s.name || T("Signed in"), s.room));
    if (s.member) return h("div", { class: "status live" }, h("span", { class: "dot" }), T("Signed in as {0}", s.name || s.member));
    if (s.screen === "Relog") return h("div", { class: "status warn" }, T("Dropped: signing back in…"));
    if (s.queue >= 0) return h("div", { class: "status warn" }, T("In the sign-in queue ({0})", s.queue));
    return h("div", { class: "status live" }, h("span", { class: "dot" }), (s.screen ? T("Open: {0}", s.screen) : T("Open")));
  }

  function renderGames() {
    const list = core.accounts.list();
    const v = $("#view"); v.replaceChildren();
    if (!list.length) {
      v.append(h("div", { class: "card empty" },
        h("div", { class: "title" }, T("Welcome")),
        h("p", null, T("Add the accounts you play. Each one opens the game in its own window, with its own sign-in and its own add-ons, so you can have several open at once and switch between them like apps.")),
        h("button", { class: "main", onclick: () => openAccount(null) }, T("Add an account"))));
      return;
    }
    v.append(h("h2", null, T("Your accounts")));
    for (const a of list) {
      const open = games.has(a.id);
      const site = a.site ? BCC.mods.hosts.SITES[a.site].replace(/^https:\/\/(www\.)?|\/$/g, "") : "";
      v.append(h("div", { class: "card" + (open ? " open" : "") },
        h("div", { class: "row" },
          h("div", { class: "grow" },
            h("div", { class: "title" }, a.label),
            h("div", { class: "sub" }, [a.loginName ? T("Signs in as {0}", a.loginName) : T("No sign-in name"), site ? " · " + site : "", a.keepAlive ? " · " + T("kept connected") : ""].join("")),
            statusLine(a)),
          h("button", { class: "main", onclick: (e) => play(a.id, {}, e.currentTarget) }, open ? T("Switch to") : T("Play"))),
        h("div", { class: "buttons" },
          h("button", { class: "small", onclick: () => openAccount(a.id) }, T("Settings")),
          open ? h("button", { class: "small", onclick: (e) => play(a.id, { reload: true }, e.currentTarget) }, T("Reload")) : null,
          open ? h("button", { class: "small bad", onclick: () => G.close({ acct: a.id }).catch((e) => toast(why(e), true)) }, T("Close")) : null)));
    }
    v.append(h("button", { class: "wide", onclick: () => openAccount(null) }, T("+ Add another account")));
    if (!phone.multiProfile && onPhone) v.append(h("div", { class: "note warn" }, isIos() ? T("iOS 16 can't keep accounts apart, so they share one sign-in. iOS 17 or later can.") : T("This phone's WebView is too old to keep accounts apart, so they share one sign-in. Update \"Android System WebView\" (or Chrome) from the Play Store.")));
  }

  async function play(id, opts, btn) {
    const job = async () => {
      const r = await core.boot(id, opts);
      await G.open({ acct: id, boot: r.boot, reload: !!opts.reload || !!opts.safe });
      if (r.skipped.length) toast(T("Not loaded: {0}", r.skipped.map((s) => s.name + " (" + s.why + ")").join("; ")), true);
      else if (opts.safe) toast(T("Opened in safe mode: no add-ons this time."));
    };
    try { if (btn) await busy(btn, T("Opening…"), job); else await job(); }
    catch (e) { toast(why(e), true); }
  }

  // ── one account's settings ──────────────────────────────────────
  function sheet(title, build) {
    const s = $("#sheet");
    const close = () => { if (!s.hidden) { s.hidden = true; s.replaceChildren(); render(); } };
    s.replaceChildren(h("div", { class: "inner" },
      h("div", { class: "top" }, h("button", { class: "small", onclick: () => history.back() }, T("‹ Back")), h("h3", null, title)),
      build(close)));
    s.hidden = false; s.scrollTop = 0;
    history.pushState({ sheet: 1 }, "");
    W.onpopstate = () => { W.onpopstate = null; close(); };
  }
  const sw = (key, value, title, about) => h("label", { class: "switch" },
    h("div", { class: "grow" }, h("b", null, title), about ? h("small", null, about) : null),
    h("input", { type: "checkbox", "data-k": key, checked: !!value }));

  async function openAccount(id) {
    const a = id ? core.accounts.get(id) : { label: "", loginName: "", site: "", autoLogin: false, autoRelog: true, rejoin: true, keepAlive: false, fullSpeed: false, addons: [] };
    if (!a) return;
    const has = id ? await G.vaultHas({ acct: id }).then((r) => !!r.has, () => false) : false;
    const all = core.addons.all();
    sheet(id ? a.label : T("New account"), (close) => {
      const f = h("div");
      const label = h("input", { type: "text", value: a.label, placeholder: T("e.g. Main, Bot, Alt"), maxlength: 40, autocomplete: "off" });
      const login = h("input", { type: "text", value: a.loginName, placeholder: T("the name you sign in with"), maxlength: 40, autocomplete: "off", autocapitalize: "off", spellcheck: false });
      const site = h("select", null,
        h("option", { value: "" }, T("The app's choice (Settings)")),
        Object.keys(BCC.mods.hosts.SITES).map((k) => h("option", { value: k, selected: a.site === k }, k === "elementfx" ? T("Main site (bondageprojects)") : k === "europe" ? T("Europe site (bondage-europe)") : k)));
      const pw = h("input", { type: "password", placeholder: has ? T("saved: type a new one to change it") : T("only if you want it kept"), autocomplete: "new-password", maxlength: 200 });
      const pwState = h("small", null, has ? T("A password is saved for this account (encrypted, on this phone only).") : T("No password saved: you'll type it in the game."));
      const switches = h("div", null,
        sw("autoLogin", a.autoLogin, T("Sign in when the game opens"), T("Uses the saved password.")),
        sw("autoRelog", a.autoRelog, T("Sign back in after a drop"), T("When the game says you were disconnected, at most 3 tries, 20 seconds apart. Stops at once if the password's wrong.")),
        sw("rejoin", a.rejoin, T("Back to your room after a crash"), T("If the game's page crashes (phones do run out of memory), the app opens it again, signs you in and walks you back into the room you were in.")),
        sw("keepAlive", a.keepAlive, T("Keep connected in the background"), T("While you use other apps or the screen's off. Shows a notification while it does.")),
        sw("fullSpeed", a.fullSpeed, T("Keep the game running in the background"), T("For a bot, or add-ons that work on their own. Uses more battery.")));
      const picks = h("div", null, all.length ? all.map((x) => h("label", { class: "check" },
        h("input", { type: "checkbox", "data-addon": x.id, checked: a.addons.includes(x.id) }),
        h("div", { class: "grow" }, h("b", null, x.name), x.botOnly ? h("span", { class: "tag pink" }, T("bot")) : null, x.version ? h("span", { class: "tag" }, "v" + x.version) : null,
          x.fusamId ? h("small", { style: "display:block" }, T("Also on FUSAM's list: if FUSAM is on and you pick it there, FUSAM's copy loads instead.")) : null)))
        : h("small", null, T("No add-ons yet: put some in from the Add-ons tab.")));

      // (v0.8) add-ons that don't get on, said while you tick them (nothing's switched off)
      const clashBox = h("div", null);
      const recheck = () => {
        const ids = [...picks.querySelectorAll("input[data-addon]")].filter((c) => c.checked).map((c) => c.dataset.addon);
        const list = BCC.mods.clashes ? BCC.mods.clashes.check(core.addons.all().filter((x) => ids.includes(x.id)), [], BCC.catalog) : [];
        clashBox.replaceChildren(...list.map((c) => h("div", { class: "note clash " + (c.level === "clash" || c.level === "twice" ? "bad" : "warn") }, (c.level === "clash" || c.level === "twice" ? "⚠ " : c.level === "needs" ? "＋ " : "◐ ") + c.text)));
      };
      picks.addEventListener("change", recheck); recheck();

      async function save() {
        const fields = { label: label.value, loginName: login.value, site: site.value, addons: [...picks.querySelectorAll("input[data-addon]")].filter((c) => c.checked).map((c) => c.dataset.addon) };
        for (const c of switches.querySelectorAll("input[data-k]")) fields[c.dataset.k] = c.checked;
        const saved = id ? await core.accounts.update(id, fields) : await core.accounts.add(fields);
        if (fields.addons.length && !id) await core.accounts.update(saved.id, { addons: fields.addons });
        if (pw.value) { await G.vaultSet({ acct: saved.id, password: pw.value }); pw.value = ""; }
        return saved;
      }

      f.append(
        h("div", { class: "card" },
          h("label", { class: "field" }, T("Name on this phone")), label,
          h("label", { class: "field" }, T("Sign-in name")), login,
          h("label", { class: "field" }, T("Site")), site),
        h("h2", null, T("Password")),
        h("div", { class: "card" }, pw, pwState,
          h("div", { class: "note" }, T("Only for signing you back in. It's kept encrypted by the phone's own key store, never shown again, and never leaves this phone.")),
          has ? h("div", { class: "buttons" }, h("button", { class: "small bad", onclick: async (e) => { await G.vaultClear({ acct: id }); e.currentTarget.remove(); pwState.textContent = T("Password forgotten."); toast(T("Password forgotten.")); } }, T("Forget the saved password"))) : null),
        h("h2", null, T("When you play")),
        h("div", { class: "card" }, switches),
        h("h2", null, T("Add-ons for this account")),
        h("div", { class: "card" }, picks, clashBox),
        h("div", { class: "buttons" },
          h("button", { class: "main", onclick: async (e) => { try { await busy(e.currentTarget, T("Saving…"), save); toast(T("Saved.")); history.back(); } catch (x) { toast(why(x), true); } } }, id ? T("Save") : T("Add this account"))),
        id ? h("h2", null, T("More")) : null,
        id ? h("div", { class: "card" },
          h("div", { class: "buttons" },
            h("button", { onclick: async (e) => { try { await save(); } catch (x) { toast(why(x), true); return; } play(id, { safe: true }, e.currentTarget); } }, T("Open in safe mode (no add-ons)")),
            h("button", { onclick: async () => { await core.accounts.move(id, -1); toast(T("Moved up.")); } }, T("Move up"))),
          h("div", { class: "buttons" },
            h("button", { class: "bad", onclick: async () => {
              if (!confirm(T("Remove {0} from this phone? Its saved password, its add-on settings and the game's own storage for it (its sign-in, FUSAM's picks) all go. Your account on the game itself isn't touched.", a.label))) return;
              try { await G.deleteAccount({ acct: id }); await core.accounts.remove(id); toast(T("{0} removed.", a.label)); history.back(); } catch (x) { toast(why(x), true); }
            } }, T("Remove this account")))) : null);
      return f;
    });
  }

  // ── Add-ons ─────────────────────────────────────────────────────
  let looked = null;
  function renderAddons() {
    const v = $("#view"); v.replaceChildren();
    const mine = core.addons.all();
    const accts = core.accounts.list();
    v.append(h("h2", null, T("Your add-ons")));
    if (!mine.length) v.append(h("div", { class: "card dim" }, T("None yet. Pick some from the list below, or put in your own.")));
    for (const x of mine) {
      const users = accts.filter((a) => a.addons.includes(x.id)).map((a) => a.label);
      v.append(h("div", { class: "card" },
        h("div", { class: "row" },
          h("div", { class: "grow" },
            h("div", { class: "title" }, x.name, x.version ? h("span", { class: "tag" }, "v" + x.version) : null),
            h("div", { class: "sub" }, (x.source === "catalog" ? T("From the list") : x.source === "paste" ? T("Pasted") : T("From a link")) + (x.kind === "script" ? " · " + T("loads fresh from its own site") : "") + " · " + (users.length ? T("on {0}", users.join(", ")) : T("on no account yet"))),
            x.gone ? h("div", { class: "note bad" }, x.gone) : null),
          h("button", { class: "small bad", onclick: async () => { if (!confirm(T("Remove {0}? It comes off every account.", x.name))) return; await core.addons.remove(x.id); toast(T("{0} removed.", x.name)); render(); } }, T("Remove")))));
    }
    if (mine.some((x) => x.kind === "userscript")) v.append(h("button", { class: "wide", onclick: (e) => busy(e.currentTarget, T("Checking…"), async () => {
      const r = await core.addons.checkUpdates();
      const got = r.filter((u) => u.installed), bad = r.filter((u) => u.error);
      toast(got.length ? T("Updated: {0}", got.map((u) => u.name + " " + u.to).join(", ")) : bad.length ? T("Couldn't check: {0}", bad.map((u) => u.name + " (" + u.error + ")").join("; ")) : T("All up to date."), !got.length && bad.length);
      render();
    }) }, T("Check for updates")));

    v.append(h("h2", null, T("Your own")));
    const box = h("textarea", { placeholder: T("Paste a link to a .js file, a bookmarklet (javascript:…), or the script's code itself"), autocapitalize: "off", spellcheck: false });
    const file = h("input", { type: "file", accept: ".js,text/javascript,application/javascript", hidden: true, onchange: async () => {
      const fl = file.files && file.files[0]; if (!fl) return;
      if (fl.size > 5 * 1048576) { toast(T("That file is over 5 MB."), true); return; }
      try { looked = await core.addons.inspect({ code: await fl.text(), fileName: fl.name }); render(); } catch (e) { toast(why(e), true); }
      file.value = "";
    } });
    v.append(h("div", { class: "card" }, box,
      h("div", { class: "buttons" },
        h("button", { onclick: (e) => busy(e.currentTarget, T("Looking…"), async () => {
          const t = box.value.trim(); if (!t) { toast(T("Paste something first."), true); return; }
          try { looked = await core.addons.inspect(/^(https?:|javascript:)/i.test(t) && !/\n/.test(t) ? { text: t } : { code: t }); box.value = ""; render(); } catch (x) { toast(why(x), true); }
        }) }, T("Look at it")),
        h("button", { onclick: () => file.click() }, T("Choose a .js file"))), file,
      h("small", null, T("Nothing goes in or runs until you've seen what it is and said yes."))));
    if (looked) v.append(lookCard(looked));

    v.append(h("h2", null, T("From the list")));
    let group = "";
    for (const c of core.addons.catalog()) {
      if (c.gone && !c.installed) continue;
      if (c.group && c.group !== group) { group = c.group; v.append(h("h2", { style: "margin-top:12px;text-transform:none;letter-spacing:0" }, T(group))); }
      v.append(h("div", { class: "card" },
        h("div", { class: "row" },
          h("div", { class: "grow" },
            h("div", { class: "title" }, c.name, c.botOnly ? h("span", { class: "tag pink" }, T("bot")) : null),
            c.about ? h("details", null, h("summary", null, T("What it is")), h("small", null, T(c.about))) : null),
          c.installed ? h("span", { class: "tag" }, T("added")) : h("button", { class: "small", onclick: (e) => busy(e.currentTarget, T("Adding…"), async () => {
            try { await core.addons.installKnown(c.id); toast(T("{0} added. Switch it on for an account in its Settings.", c.name)); render(); } catch (x) { toast(why(x), true); }
          }) }, T("Add")))));
    }
  }

  function lookCard(r) {
    const name = h("input", { type: "text", value: r.name, maxlength: 80 });
    return h("div", { class: "card", style: "border-color:var(--pink)" },
      h("div", { class: "title" }, T("Before it goes in")),
      h("label", { class: "field" }, T("Name")), name,
      h("div", { class: "sub", style: "margin-top:8px" },
        [r.version ? T("Version {0}", r.version) : "", r.author ? T("by {0}", r.author) : "", T("{0} KB", r.sizeKB), r.kind === "script" ? (r.module ? T("a module, loaded fresh from its address each time") : T("a plain script, loaded fresh from its address each time")) : r.updates ? T("updates from its own address") : T("kept as it is (no update address)")].filter(Boolean).join(" · ")),
      r.description ? h("p", { class: "dim" }, r.description) : null,
      r.url ? h("div", null, h("code", null, r.url)) : null,
      r.note ? h("div", { class: "note" }, r.note) : null,
      r.known ? h("div", { class: "note" }, (r.known.locked ? T("That's {0} from the app's own list, so it goes in the list's way (only its exact known file loads).", r.known.name) : T("That's {0} from the app's own list, so it goes in the list's way.", r.known.name))) : null,
      r.dup ? h("div", { class: "note warn" }, T("Already in as {0}.", r.dup.name)) : null,
      !r.forGame ? h("div", { class: "note warn" }, T("Its header says it isn't meant for the game's page, so it won't load there.")) : null,
      (r.flags || []).map((x) => h("div", { class: "note warn" }, x.text)),
      r.hosts && r.hosts.length ? h("details", null, h("summary", null, T("Addresses its code names ({0})", r.hosts.length + r.moreHosts)), h("ul", { class: "plain" }, r.hosts.map((x) => h("li", null, x)), r.moreHosts ? h("li", null, T("and {0} more", r.moreHosts)) : null)) : null,
      h("div", { class: "buttons" },
        h("button", { class: "main", onclick: (e) => busy(e.currentTarget, T("Putting it in…"), async () => {
          try { const a = await core.addons.confirm(r.token, { name: name.value }); looked = null; toast(T("{0} is in. Switch it on for an account in its Settings.", a.name)); render(); } catch (x) { toast(why(x), true); }
        }) }, T("Put it in")),
        h("button", { onclick: () => { looked = null; render(); } }, T("Cancel"))));
  }

  // ── Settings ────────────────────────────────────────────────────
  function renderSettings() {
    const s = core.settings.get();
    const v = $("#view"); v.replaceChildren();
    const set = (f) => core.settings.set(f).then(() => toast(T("Saved.")), (e) => toast(why(e), true));
    const tog = (key, title, about) => { const e = sw(key, s[key], title, about); e.querySelector("input").onchange = (ev) => set({ [key]: ev.target.checked }); return e; };
    // (v0.18) the app's own words: picked here, or the phone's language (the game has its own, in its settings)
    const pickLang = (e) => { const c = e.target.value; core.settings.set({ uiLang: c }).then(() => { useLang(); render(); toast(T("Saved.")); }, (x) => toast(why(x), true)); };
    v.append(
      h("h2", null, T("Language")),
      h("div", { class: "card" },
        h("select", { "aria-label": T("Language"), onchange: pickLang },
          h("option", { value: "", selected: !s.uiLang }, T("Automatic (the phone's language)")),
          BccI18n.LANGS.map((c) => h("option", { value: c, selected: s.uiLang === c }, BccI18n.NAMES[c])))),
      h("h2", null, T("The game")),
      h("div", { class: "card" },
        h("label", { class: "field", style: "margin-top:0" }, T("Site (for accounts that don't pick one)")),
        h("select", { onchange: (e) => set({ site: e.target.value }) },
          Object.keys(BCC.mods.hosts.SITES).map((k) => h("option", { value: k, selected: s.site === k }, k === "elementfx" ? T("Main site (bondageprojects)") : k === "europe" ? T("Europe site (bondage-europe)") : k))),
        h("div", { class: "row", style: "margin-top:12px" },
          h("div", { class: "grow" }, h("b", null, T("Game version: {0}", s.ver || T("not checked yet"))), h("div", { class: "sub" }, T("Checked {0}. The app always opens the newest one the site has.", ago(s.verAt)))),
          h("button", { class: "small", onclick: (e) => busy(e.currentTarget, T("Checking…"), async () => { try { toast(T("The site has {0}.", await core.gameVersion(core.settings.get().site, true))); render(); } catch (x) { toast(why(x), true); } }) }, T("Check now")))),
      h("h2", null, T("The game's screen")),
      h("div", { class: "card" },
        tog("full", T("Full screen"), T("Hides the phone's bars while you play (swipe from the edge to see them).")),
        tog("keepOn", T("Keep the screen on"), T("While a game's in front.")),
        // (v0.22) which way the game turns: upright it's a handheld, the room on top and the chat under it
        h("label", { class: "field" }, T("Which way up")),
        h("select", { onchange: (e) => set({ orient: e.target.value }) },
          [["turn", T("Turns with the phone (upright: like a handheld)")], ["sideways", T("Always sideways")], ["upright", T("Always upright (like a handheld)")]]
            .map(([k, t]) => h("option", { value: k, selected: (s.orient || "turn") === k }, t))),
        h("small", null, T("Upright, the room sits on top, the chat under it, and a row of big buttons at the bottom: kneel, emote, wardrobe, map and friends. Sideways, the whole game fills the screen.")),
        phone.pip === false ? null : tog("pipAuto", T("Small window when you leave the game"), T("Like a video: the game keeps playing in a little window over your other apps. In a room it shows just the room, no chat; with the farm's visor on, the visor. Back opens the game's menu, which has this too.")),
        phone.pip === false ? null : tog("pipChat", T("Chat lines in the small window"), T("The last three lines said in the room, along the bottom of the small window."))),
      // (v0.22, Laynie's phone list, Jan 1) keeping up with the room while you're working or out
      h("h2", null, T("When you're away from the game")),
      h("div", { class: "card" },
        h("label", { class: "field", style: "margin-top:0" }, T("What the phone tells you about")),
        h("select", { onchange: (e) => set({ alerts: e.target.value }) },
          [["me", T("Whispers, beeps, private messages and my name")], ["name", T("Only my name (busy)")], ["room", T("Everything said in the room")], ["off", T("Nothing")]]
            .map(([k, t]) => h("option", { value: k, selected: (s.alerts || "me") === k }, t))),
        h("small", null, isIos() ? T("While the app's open. Each alert has a Reply.") : T("Each alert has a Reply: answer from the notification without opening the game.")),
        h("label", { class: "field" }, T("Quick replies (one a line, up to 8)")),
        (() => { const e = h("textarea", { rows: 4, spellcheck: true, style: "font-family:inherit;font-size:15px" }); e.value = (s.quick || []).join("\n"); e.onchange = () => set({ quick: e.value.split("\n") }); return e; })(),
        h("small", null, T("One tap on the chat, or on an alert's Reply.")),
        tog("awayBubble", T("Show as away while you're in another app"), T("The game's own away bubble over your character, in a room, till you're back.")),
        h("label", { class: "field" }, T("Away note")),
        (() => { const e = h("input", { type: "text", maxlength: 200, placeholder: T("e.g. At work, back tonight") }); e.value = s.awayNote || ""; e.onchange = () => set({ awayNote: e.value }); return e; })(),
        tog("awayReply", T("Answer whispers and beeps with the note"), T("While you're in another app, once a person every 20 minutes: \"(away) your note\"."))),
      h("h2", null, T("In the background")),
      h("div", { class: "card" },
        isIos() ? null : (() => { const e = sw("wakeLock", phone.wakeLock, T("Keep the phone awake for kept-connected games"), T("Stops the phone's deep sleep from dropping them. Uses more battery.")); e.querySelector("input").onchange = (ev) => G.setPrefs({ wakeLock: ev.target.checked }).then(() => { phone.wakeLock = ev.target.checked; toast(T("Saved. It takes effect the next time a kept game opens.")); }); return e; })(),
        h("label", { class: "field" }, T("Speed of games kept running in the background")),
        h("select", { onchange: (e) => set({ bgFps: Number(e.target.value) }) }, [2, 5, 10, 20, 30].map((n) => h("option", { value: n, selected: s.bgFps === n }, T.n(n, "{0} frame a second", "{0} frames a second") + (n === 10 ? " " + T("(usual)") : "")))),
        h("div", { class: "buttons" },
          phone.notifications ? null : h("button", { onclick: async () => { const r = await G.askNotifications().catch(() => ({})); phone.notifications = !!r.granted; toast(r.granted ? T("Notifications on.") : T("Notifications are off: you can allow them in the phone's settings for this app."), !r.granted); render(); } }, T("Allow notifications")),
          h("button", { onclick: () => G.batterySettings().catch((e) => toast(why(e), true)) }, isIos() ? T("The app's settings") : T("Battery settings"))),
        h("small", null, isIos() ? T("An iPhone pauses apps a while after you leave them. Kept games stay connected for as long as iOS allows, and sign back in when you come back.") : T("If the phone still closes kept games, set this app's battery use to \"Unrestricted\" there."))),
      h("h2", null, T("Privacy")),
      h("div", { class: "card" },
        h("small", null, T("Everything stays on this phone: accounts, add-ons and their settings in the app's own folder, saved passwords encrypted by the phone's key store. Nothing is backed up to the cloud. The app only talks to the game's own site and to the addresses your add-ons load from; it never rehosts the game."))),
      h("h2", null, T("About")),
      h("div", { class: "card" },
        h("div", null, h("b", null, "BC Client " + (phone.version || BCC.version)), onPhone ? null : h("span", { class: "tag pink" }, T("preview in a browser"))),
        h("ul", { class: "plain" },
          h("li", null, isIos() ? "iOS " + (phone.ios || "?") + ", " + (phone.device || "iPhone") : "Android " + (phone.android || "?") + ", " + (phone.webView || "WebView ?")),
          h("li", null, phone.multiProfile ? T("Accounts kept apart: yes") : T("Accounts kept apart: no ({0})", isIos() ? T("needs iOS 17") : T("update Android System WebView"))),
          h("li", null, phone.docStart ? T("Add-ons load before the game: yes") : T("Add-ons load before the game: no, a moment after (update Android System WebView)")),
          h("li", null, phone.pip ? T("Small window (picture in picture): yes") : T("Small window (picture in picture): not on this phone"))),
        h("div", { class: "buttons" }, h("button", { class: "small", onclick: () => G.openUrl({ url: "https://github.com/Laynie667/bc-client" }).catch(() => {}) }, T("The app's page")))));
  }

  // ── tabs ────────────────────────────────────────────────────────
  function render() {
    if (!$("#sheet").hidden) return;
    for (const b of D.querySelectorAll("#tabs button")) b.classList.toggle("on", b.dataset.tab === tab);
    (tab === "addons" ? renderAddons : tab === "settings" ? renderSettings : renderGames)();
  }
  for (const b of D.querySelectorAll("#tabs button")) b.onclick = () => { tab = b.dataset.tab; looked = tab === "addons" ? looked : null; render(); W.scrollTo(0, 0); };

  let soon = 0;
  function gamesChanged() { if (tab !== "games" || soon) return; soon = setTimeout(() => { soon = 0; render(); }, 600); }

  async function start() {
    try { phone = await G.info(); } catch (e) { phone = {}; }
    await core.load();
    useLang();
    try { const r = await G.list(); for (const g of r.games || []) games.set(g.acct, g); } catch (e) { /* none open */ }
    G.addListener("game", (d) => { if (d.open) games.set(d.acct, d.info || {}); else games.delete(d.acct); gamesChanged(); });
    render();
  }
  start().catch((e) => { useLang(); $("#view").replaceChildren(h("div", { class: "card note bad" }, T("The app couldn't start: {0}", why(e)))); });

  // ── in a plain browser: a pretend phone, to look at the screens ──────────────
  function previewPlugin() {
    const LS = W.localStorage, P = "bcc-preview:";
    const vault = new Set();
    const ok = (v) => Promise.resolve(v || {});
    return {
      info: () => ok({ preview: true, multiProfile: true, docStart: true, webMessage: true, pip: true, android: "-", webView: "a browser", version: "", notifications: false, wakeLock: false }),
      open: () => { toast(T("On a phone, this opens the game in its own window.")); return ok({}); },
      close: () => ok(), list: () => ok({ games: [] }),
      vaultSet: (o) => { vault.add(o.acct); return ok(); },
      vaultHas: (o) => ok({ has: vault.has(o.acct) }),
      vaultClear: (o) => { vault.delete(o.acct); return ok(); },
      fileRead: (o) => ok(LS.getItem(P + o.path) == null ? { missing: true } : { text: LS.getItem(P + o.path) }),
      fileWrite: (o) => { LS.setItem(P + o.path, o.text); return ok(); },
      fileDelete: (o) => { LS.removeItem(P + o.path); return ok(); },
      fileList: () => ok({ names: [] }),
      deleteAccount: (o) => { vault.delete(o.acct); return ok({}); },
      setPrefs: () => ok(), askNotifications: () => ok({ granted: false }), batterySettings: () => ok(),
      openUrl: (o) => { W.open(o.url, "_blank", "noopener"); return ok(); },
      addListener: () => ({ remove() {} }),
    };
  }
})();
