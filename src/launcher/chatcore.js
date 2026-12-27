// (v0.9) The chat panel's rules, with no page in them (so the tests can run them too): the channels and which lines
// go in each, a name colour made readable on the dark panel, who a line mentions, and the little badges.
/* global module */
(function (root) {
  "use strict";
  const CHANNELS = [
    { id: "all", name: "All", icon: "💬", about: "Everything" },
    { id: "room", name: "Room", icon: "🗨️", about: "What people say out loud" },
    { id: "emote", name: "Emotes", icon: "✨", about: "Emotes, actions and activities" },
    { id: "whisper", name: "Whispers", icon: "🤫", about: "Whispers, to you and from you" },
    { id: "beep", name: "Beeps", icon: "🔔", about: "Beeps, sent and got" },
    { id: "ooc", name: "OOC", icon: "💭", about: "Out of character: said in (brackets)" },
    { id: "farm", name: "Farm", icon: "🌾", about: "The farm girl, and the farm add-ons' notes" },
    { id: "system", name: "System", icon: "⚙️", about: "Comings and goings, the room's own notes, add-on notes" },
  ];
  const BADGES = { owner: ["👑", "Your owner"], lover: ["💞", "Your lover"], key: ["🔑", "Holds a key to you (the Deed)"], yours: ["⛓️", "Yours: you own them"], friend: ["⭐", "On your friend list"], farm: ["🌾", "The farm girl"] };
  const FARM_NOTE = /🌾|📜|🎲|💉|🐄|🥛|\bfarm(hand)?\b|\bthe deed\b|\bdispensary\b/i;

  const isOoc = (m) => (m.k === "chat" || m.k === "whisper") && /^\s*\(/.test(m.text || "");
  const isFarm = (m, farm) => (Array.isArray(farm) && m.k !== "beep" && farm.includes(m.from) && !m.mine) || (m.k === "local" && FARM_NOTE.test(m.text || ""));
  // the person on the other end of a whisper or beep
  const partner = (m) => (m.k === "whisper" || m.k === "beep" ? (m.mine ? m.to : m.from) : 0);
  const partnerName = (m) => (m.k === "whisper" || m.k === "beep" ? (m.mine ? m.toName : m.name) : "");
  const escapeRx = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  function wordsRx(words) {
    const list = (words || []).map((w) => String(w || "").trim()).filter((w) => w.length >= 2);
    return list.length ? new RegExp("(^|[^\\p{L}\\p{N}])(" + list.map(escapeRx).join("|") + ")(?=$|[^\\p{L}\\p{N}])", "iu") : null;
  }

  // does a line belong in a channel? ch: a built-in channel, a person's ("p:<member>"), or one of your own ({people, words})
  function inChannel(m, ch, prefs) {
    const farm = (prefs && prefs.farm) || [];
    const id = typeof ch === "string" ? ch : ch.id;
    switch (id) {
      case "all": return true;
      case "room": return m.k === "chat" && !isOoc(m);
      case "emote": return m.k === "emote" || m.k === "action" || m.k === "activity";
      case "whisper": return m.k === "whisper";
      case "beep": return m.k === "beep";
      case "ooc": return isOoc(m);
      case "farm": return isFarm(m, farm);
      case "system": return (m.k === "server" || m.k === "enter" || m.k === "room" || m.k === "local") && !isFarm(m, farm);
    }
    if (/^p:\d+$/.test(id)) return partner(m) === Number(id.slice(2));
    if (ch && typeof ch === "object") {
      const people = ch.people || [];
      if (people.length && (people.includes(m.from) || (partner(m) && people.includes(partner(m))))) return true;
      const rx = ch.rx || (ch.rx = wordsRx(ch.words));
      return !!(rx && rx.test(m.text || ""));
    }
    return false;
  }

  // a line that mentions you (your name, or one of your words), not one you sent
  function mentions(m, me, words) {
    if (m.mine || !m.text || !(m.k === "chat" || m.k === "emote" || m.k === "whisper" || m.k === "beep" || m.k === "action" || m.k === "activity")) return false;
    const rx = wordsRx([me && me.name, ...(words || [])].filter(Boolean));
    return !!(rx && rx.test(m.text));
  }

  // ── colour: a game name colour, made readable on the panel's dark background (contrast 4.5 or better) ──
  function parseHex(c) {
    const s = String(c || "").trim().replace(/^#/, "");
    if (/^[0-9a-f]{3}$/i.test(s)) return [0, 1, 2].map((i) => parseInt(s[i] + s[i], 16));
    if (/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(s)) return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16));
    return null;
  }
  const lum = (rgb) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]); };
  const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const hex = (rgb) => "#" + rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("");
  function readable(c, bg = "#211b25", fallback = "#ece6ef") {
    const rgb = parseHex(c), back = parseHex(bg) || [33, 27, 37];
    if (!rgb) return fallback;
    let out = rgb;
    for (let i = 0; i < 20 && contrast(out, back) < 4.5; i++) out = out.map((v) => v + (255 - v) * 0.15);
    return hex(out);
  }

  // a name's badges: what the game said about them, and the farm girl
  function badges(m, farm) {
    const out = (m.b || []).filter((b) => BADGES[b]);
    if (Array.isArray(farm) && farm.includes(m.mine ? partner(m) || 0 : m.from) && !out.includes("farm")) out.push("farm");
    return out.map((b) => ({ id: b, icon: BADGES[b][0], about: BADGES[b][1] }));
  }

  const hhmm = (t) => { const d = new Date(t); return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0"); };

  const api = { CHANNELS, BADGES, inChannel, mentions, readable, contrast: (a, b) => contrast(parseHex(a), parseHex(b)), badges, partner, partnerName, isOoc, isFarm, wordsRx, hhmm };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ChatCore = api;
})(typeof window !== "undefined" ? window : this);
