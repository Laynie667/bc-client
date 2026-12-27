// A bug report, as plain text you read (and change) before it goes anywhere. The client never sends it: you copy it
// or save it, and post it where you choose (the add-on's GitHub, its Discord, the game's bug channel).
"use strict";

const fmtTime = (t) => new Date(t).toISOString().replace("T", " ").slice(0, 19);

// hide: member numbers become #1, #2...; the names we know become Player, Player 2...
function scrubber(names) {
  const nums = new Map(), nm = new Map();
  const known = [...new Set(names.filter((n) => n && n.length > 1))].sort((a, b) => b.length - a.length);
  return (s) => {
    let t = String(s);
    for (const n of known) {
      const esc = n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      t = t.replace(new RegExp("\\b" + esc + "\\b", "g"), () => { if (!nm.has(n)) nm.set(n, nm.size ? "Player " + (nm.size + 1) : "Player"); return nm.get(n); });
    }
    // (not dates, times, line numbers, versions or sizes: only numbers standing on their own)
    return t.replace(/(^|[^\w.#/:\-])(\d{4,7})(?![\w.:\-]|\s*(?:MB|KB|GB|ms)\b)/g, (m, pre, d) => { if (!nums.has(d)) nums.set(d, "#" + (nums.size + 1)); return pre + nums.get(d); });
  };
}

// what: { client, system, account, status, safe, injected, skipped, mods, clashes, errors, crashes, events, cost, compat, about, hide }
function build(what) {
  const L = [];
  const add = (...x) => L.push(...x);
  add("## What happened", what.about ? what.about : "(Say what you were doing, what you expected, and what happened instead.)", "");
  add("## Setup",
    `- Game: ${what.status.ver || "?"} (${what.status.screen || "?"} screen${what.status.room ? ", in a room" : ""})`,
    `- Client: BC Client ${what.client.version} (Electron ${what.system.electron}, Chromium ${what.system.chrome}), ${what.system.os}`,
    `- Add-ons: ${what.safe ? "none (safe mode)" : (what.injected || []).map((a) => a.name + (a.version ? " " + a.version : "")).join(", ") || "none"}`);
  if (what.fusam && Object.keys(what.fusam.loaded || {}).length) add(`- Through FUSAM: ${Object.entries(what.fusam.loaded).map(([id, st]) => id + (st === "loaded" ? "" : " (" + st + ")")).join(", ")}`);
  if (what.mods && what.mods.length) add(`- Registered with the mod SDK: ${what.mods.map((m) => (m.fullName || m.name) + (m.version ? " " + m.version : "")).join(", ")}`);
  if (what.skipped && what.skipped.length) add(`- Not loaded: ${what.skipped.map((s) => s.name + " (" + s.why + ")").join("; ")}`);
  if (what.memMB) add(`- Memory: ${what.memMB} MB for this window${what.status.heap ? ", " + what.status.heap + " MB of it the page's own" : ""}`);
  add("");
  // (v0.8) add-ons that don't get on, by the client's list
  if (what.clashes && what.clashes.length) {
    add("## Add-ons that may not get on");
    for (const c of what.clashes) add(`- ${c.level === "needs" ? "Needs" : c.level === "watch" ? "Worth a look" : "Clash"}: ${c.text}`);
    add("");
  }
  if (what.crashes && what.crashes.length) {
    add("## Crashes and hangs");
    for (const c of what.crashes) add(`- ${fmtTime(c.at)}: ${c.reason}${c.mem ? ", " + c.mem + " MB" : ""}${c.heavy && c.heavy.length ? "; busiest add-ons just before: " + c.heavy.map((h) => h.mod + " " + h.perMin + " ms/min").join(", ") : ""}`);
    add("");
  }
  if (what.errors && what.errors.length) {
    add("## Errors and warnings (newest last)", "```");
    for (const e of what.errors) {
      add(`[${fmtTime(e.at)}] ${e.level}${e.who ? " (" + e.who + ")" : ""}${e.n > 1 ? " x" + e.n : ""}: ${e.msg.split("\n")[0].slice(0, 500)}`);
      if (e.stack) add(...e.stack.split("\n").slice(0, 6).map((s) => "    " + s.trim()));
      else if (e.src) add(`    at ${e.src}${e.line ? ":" + e.line : ""}`);
    }
    add("```", "");
  }
  if (what.cost && what.cost.length) {
    add("## What each add-on costs (the last minute or so)");
    for (const c of what.cost.slice(0, 8)) add(`- ${c.mod}: ${c.perMin} ms a minute${c.top && c.top.length ? " (mostly " + c.top.slice(0, 3).map((t) => t.fn).join(", ") + ")" : ""}`);
    add("");
  }
  if (what.compat) add("## The latest update check", what.compat, "");
  if (what.events && what.events.length) {
    add("## Recent events");
    for (const e of what.events.slice(-12)) add(`- ${fmtTime(e.at)}: ${e.text}`);
    add("");
  }
  const text = L.join("\n");
  return what.hide ? scrubber(what.names || [])(text) : text;
}

module.exports = { build, scrubber };
