// Small helpers shared by the client's own pages (the home window and a popped-out game's bar). Everything shown that
// came from outside (names, rooms, add-on text, errors) goes in as plain text, never as markup.
/* global document, T */
"use strict";

let S = null;   // the latest state from the client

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
// put children in an element the way h() does: lists flattened, empty slots (null, false) left out
function put(el, ...kids) { el.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false).map((k) => k instanceof Node ? k : document.createTextNode(String(k)))); return el; }
const $ = (s) => document.querySelector(s);
const ago = (t) => { if (!t) return T("never"); const s = Math.round((Date.now() - t) / 1000); return s < 60 ? T("just now") : s < 3600 ? T("{0} min ago", Math.round(s / 60)) : s < 86400 ? T("{0} h ago", Math.round(s / 3600)) : T("{0} d ago", Math.round(s / 86400)); };
const when = (t) => new Date(t).toLocaleString();
const mb = (n) => n >= 1024 ? T("{0} GB", (n / 1024).toFixed(1)) : T("{0} MB", n);
const chip = (text, kind) => h("span", { class: "chip" + (kind ? " " + kind : "") }, text);
function toast(text, ms = 3500) { const t = $("#toast"); if (!t) return; t.textContent = text; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, ms); }
async function act(p, ok) { try { const r = await p; if (ok) toast(typeof ok === "function" ? ok(r) : ok); return r; } catch (e) { toast(T("That didn't work: {0}", String(e && e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "")), 6000); return null; } }

// where a game is, as a chip
function where(live) {
  if (!live || !live.open) return chip(T("closed"));
  if (live.hung) return chip(T("not answering"), "bad");
  if (!live.screen) return chip(T("loading…"), "info");
  if (live.screen === "Login") return chip(live.loginPaused ? T("sign-in screen (auto sign-in stopped)") : T("on the sign-in screen"), live.loginPaused ? "warn" : "info");
  if (live.screen === "Relog") return chip(T("dropped: waiting to sign back in"), "warn");
  if (live.room) return chip(T("in {0}", live.room), "good");
  return chip(live.screen, "good");
}
// the same, as a coloured dot for a tab
function dotKind(live) {
  if (!live || !live.open) return "";
  if (live.hung || live.crashes) return "bad";
  if (live.screen === "Relog") return "warn";
  if (!live.screen || live.screen === "Login") return "info";
  return "good";
}

// the stage: where the client puts the game, under this page's own bars
function watchStage() {
  const st = $("#stage"); if (!st) return;
  let lastKey = "";
  const say = () => {
    const r = st.getBoundingClientRect();
    if (r.width < 10 || r.height < 10) return;
    const key = [r.x, r.y, r.width, r.height].map(Math.round).join(",");
    if (key === lastKey) return;
    lastKey = key;
    bcc.ask("stage", { x: r.x, y: r.y, width: r.width, height: r.height }).catch(() => {});
  };
  new ResizeObserver(say).observe(st);
  window.addEventListener("resize", say);
  return () => { lastKey = ""; say(); };
}
