// The quick bar over a game: who and where, a button for each of its add-ons' own pages (the ones the game lists in
// Preferences → Extensions), FUSAM's Addon Manager, your own buttons, then Close (back out of all that to where you
// were), pop out or back, and the tab's menu.
/* global h, chip, where, S, bcc, document, T */
"use strict";

const NEEDS_SIGN_IN = new Set(["ext", "screen", "room", "say", "fill", "command"]);
let quickSig = "";

function quickMsg(acct, text, kind) {
  const el = document.getElementById("qb-msg"); if (!el || el.dataset.acct !== acct) return;
  el.textContent = text; el.className = "qb-msg " + (kind || "");
  clearTimeout(quickMsg.t); quickMsg.t = setTimeout(() => { el.textContent = ""; }, 5000);
}

async function quickPress(acct, b) {
  try {
    const r = await bcc.ask("quick", acct, b.id);
    if (r && !r.ok) quickMsg(acct, b.label + ": " + (r.why || T("didn't work")), "warn");
  } catch (e) { quickMsg(acct, b.label + ": " + String(e && e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""), "bad"); }
}

function drawQuick(el, acct, { popped = false, force = false } = {}) {
  const a = S && S.accounts.find((x) => x.id === acct);
  if (!a || !a.live.open) { if (el.childElementCount) el.replaceChildren(); quickSig = ""; return; }
  const L = a.live, btns = (S.quickButtons || {})[acct] || [];
  const signed = !!L.member && !/^(Login|Relog)$/.test(L.screen || "");
  const sig = JSON.stringify([acct, popped, btns, signed, L.screen, L.room, L.safe, L.hung, a.label, L.commands && L.commands.length]);
  if (!force && sig === quickSig && el.childElementCount) return;
  quickSig = sig;
  const tip = (b) => (b.kind === "ext" ? T("Open {0}'s own page", b.label) : b.kind === "fusam" ? T("Open FUSAM's Addon Manager") : b.label) + (b.keys ? `  (${/Mac/.test(navigator.platform) ? String(b.keys).replace(/^Ctrl\+/, "⌘").replace(/Alt\+/, "⌥").replace(/Shift\+/, "⇧") : b.keys})` : "") +
    (NEEDS_SIGN_IN.has(b.kind) && !signed ? "\n" + T("Once you're signed in.") : "");
  put(el,
    h("span", { class: "qb-who" }, a.label), where(L), L.safe ? chip(T("safe mode"), "warn") : null,
    h("span", { class: "qb-sep" }),
    h("div", { class: "qb-btns" }, btns.length ? btns.map((b) => h("button", { class: "qb" + (b.auto ? "" : " mine"), title: tip(b), disabled: NEEDS_SIGN_IN.has(b.kind) && !signed, onclick: () => quickPress(acct, b) },
      b.image ? h("img", { src: b.image, alt: "" }) : b.icon ? h("span", { class: "qb-icon" }, b.icon) : null, b.label))
      : h("span", { class: "muted small" }, L.safe ? T("Safe mode: no add-ons.") : signed ? T("No add-on pages yet.") : T("Add-on buttons come up once you're signed in."))),
    h("span", { class: "qb-msg", id: "qb-msg", "data-acct": acct }),
    h("button", { class: "qb", title: T("Back out of add-on pages, Preferences and FUSAM, to where you were"), onclick: () => quickPress(acct, { id: "close", label: T("Close") }) }, "✕ " + T("Close")),
    popped ? h("button", { class: "qb", title: T("Put this game back in the client's tabs"), onclick: () => bcc.ask("pop-in", acct) }, "⇲ " + T("Back to tabs"))
      : h("button", { class: "qb", title: T("Pop this game out into a window of its own (it keeps running)"), onclick: () => bcc.ask("pop-out", acct) }, "⇱ " + T("Pop out")),
    h("button", { class: "qb", title: T("Reload, safe mode, add-ons in this tab, add-on commands, zoom, health, developer tools…"), onclick: () => bcc.ask("tab-menu", acct) }, "⋯"));
}

// a studio page popped out: its name, and the way back
function drawToolBar(el, id) {
  const t = S && (S.toolTabs || []).find((x) => x.id === id);
  if (!t) { if (el.childElementCount) el.replaceChildren(); return; }
  const sig = JSON.stringify(["tool", id, t.label, t.title]);
  if (sig === quickSig && el.childElementCount) return;
  quickSig = sig;
  put(el, h("span", { class: "qb-who" }, t.label), t.title && t.title !== t.label ? h("span", { class: "muted small" }, t.title) : null,
    h("span", { class: "grow" }),
    h("button", { class: "qb", title: T("Put it back in the client's tabs"), onclick: () => bcc.ask("pop-in", id) }, "⇲ " + T("Back to tabs")),
    h("button", { class: "qb", title: T("Reload, open in your browser, zoom, developer tools…"), onclick: () => bcc.ask("tab-menu", id) }, "⋯"));
}
