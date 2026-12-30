// (v0.9) The chat panel's rules, with no page in them (so the tests can run them too): the channels and which lines
// go in each, a name colour made readable on the dark panel, who a line mentions, and the little badges.
/* global module */
(function (root) {
  "use strict";
  // (v0.18) words put in the client's language where they're shown (T.k only marks them; the tests run this without i18n.js)
  const T = { k: (s) => s };
  const CHANNELS = [
    { id: "all", name: T.k("All"), icon: "💬", about: T.k("Everything") },
    { id: "room", name: T.k("Room"), icon: "🗨️", about: T.k("What people say out loud") },
    { id: "emote", name: T.k("Emotes"), icon: "✨", about: T.k("Emotes, actions and activities") },
    { id: "whisper", name: T.k("Whispers"), icon: "🤫", about: T.k("Whispers, to you and from you") },
    { id: "beep", name: T.k("Beeps"), icon: "🔔", about: T.k("Beeps, sent and got") },
    { id: "ooc", name: T.k("OOC"), icon: "💭", about: T.k("Out of character: said in (brackets)") },
    { id: "farm", name: T.k("Farm"), icon: "🌾", about: T.k("The farm girl, and the farm add-ons' notes") },
    { id: "system", name: T.k("System"), icon: "⚙️", about: T.k("Comings and goings, the room's own notes, add-on notes") },
  ];
  const BADGES = { owner: ["👑", T.k("Your owner")], lover: ["💞", T.k("Your lover")], key: ["🔑", T.k("Holds a key to you (the Deed)")], yours: ["⛓️", T.k("Yours: you own them")], friend: ["⭐", T.k("On your friend list")], farm: ["🌾", T.k("The farm girl")] };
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
      // (v0.9.1) a private group: only the whispers and beeps between you and them
      if (ch.priv) return (m.k === "whisper" || m.k === "beep") && people.includes(partner(m));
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
  // (on a light background, a colour too pale is darkened instead)
  function readable(c, bg = "#211b25", fallback) {
    const back = parseHex(bg) || [33, 27, 37], light = lum(back) > 0.4;
    const rgb = parseHex(c);
    if (!rgb) return fallback || (light ? "#2a2230" : "#ece6ef");
    let out = rgb;
    for (let i = 0; i < 20 && contrast(out, back) < 4.5; i++) out = out.map((v) => (light ? v * 0.85 : v + (255 - v) * 0.15));
    return hex(out);
  }
  const isLight = (bg) => { const b = parseHex(bg); return !!b && lum(b) > 0.4; };

  // (v0.9.1) the colours a chat can be set to, and some ready-made looks (Laynie, Dec 27: "choosing colors, some
  // customization options"). Each kind of line has one colour: its words, its edge, and a faint wash behind it.
  const COLOR_KEYS = [
    ["bg", T.k("Background")], ["text", T.k("What's said")], ["emote", T.k("Emotes")], ["action", T.k("Actions")], ["whisper", T.k("Whispers")],
    ["beep", T.k("Beeps")], ["ooc", T.k("OOC")], ["farm", T.k("Farm notes")], ["system", T.k("System and comings and goings")], ["mention", T.k("Your name lit up")],
  ];
  const THEMES = {
    [T.k("Farmhouse (the usual)")]: {},
    [T.k("Midnight")]: { bg: "#0f0c14", text: "#e6e0f0", action: "#a49bc4", whisper: "#c08cff", beep: "#ffcf6e", ooc: "#8f86a6", farm: "#9fd49a", system: "#6f6782", mention: "#8f6bff" },
    [T.k("Rose")]: { bg: "#2a1620", text: "#ffe6f0", emote: "#ffb3d1", action: "#e0a9c2", whisper: "#ff8fd0", beep: "#ffd49a", ooc: "#c99aae", farm: "#c6e3a7", system: "#a77d90", mention: "#ff5fa2" },
    [T.k("Barn red")]: { bg: "#24120f", text: "#f6e4d8", action: "#d1a891", whisper: "#f29ac0", beep: "#f5c96b", ooc: "#b8968a", farm: "#b9d98f", system: "#8f7166", mention: "#e2553f" },
    [T.k("Meadow")]: { bg: "#132018", text: "#e4f2e6", action: "#a9c4ad", whisper: "#e7a3d8", beep: "#f1d48a", ooc: "#93ad98", farm: "#a8e08f", system: "#6f8a74", mention: "#5fd18a" },
    [T.k("Paper (light)")]: { bg: "#f6f1ea", text: "#2a2230", action: "#6c5a78", whisper: "#9c2f86", beep: "#8a5a00", ooc: "#6d6573", farm: "#3f6b2a", system: "#8a8190", mention: "#d0347c" },
  };

  // a name's badges: what the game said about them, and the farm girl
  function badges(m, farm) {
    const out = (m.b || []).filter((b) => BADGES[b]);
    if (Array.isArray(farm) && farm.includes(m.mine ? partner(m) || 0 : m.from) && !out.includes("farm")) out.push("farm");
    return out.map((b) => ({ id: b, icon: BADGES[b][0], about: BADGES[b][1] }));
  }

  const hhmm = (t, twelve) => {
    const d = new Date(t), mm = String(d.getMinutes()).padStart(2, "0"), hr = d.getHours();
    return twelve ? ((hr % 12) || 12) + ":" + mm + (hr < 12 ? "am" : "pm") : String(hr).padStart(2, "0") + ":" + mm;
  };

  const api = { CHANNELS, BADGES, COLOR_KEYS, THEMES, inChannel, mentions, readable, isLight, contrast: (a, b) => contrast(parseHex(a), parseHex(b)), badges, partner, partnerName, isOoc, isFarm, wordsRx, hhmm };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ChatCore = api;
})(typeof window !== "undefined" ? window : this);
