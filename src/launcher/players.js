// (v0.12) The players for watching together: a film's own file (a <video>, live streams too), YouTube's and Vimeo's
// players (steered with messages to them, the way their own page scripts do it), and any other tube site's player
// (shown, not steered). Each gives the same handles: el, ready(), time(), playing(), play(), pause(), seek(t),
// onReady(fn), destroy(); and calls onMove("play" | "pause" | "seek") when the person watching moved it themselves,
// never when it was moved from here.
/* global document, window */
(function (root) {
  "use strict";
  const make = (tag, attrs) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs || {})) if (v != null) e.setAttribute(k, v); return e; };
  const FRAME = { allow: "autoplay; fullscreen; encrypted-media; picture-in-picture", allowfullscreen: "", referrerpolicy: "strict-origin-when-cross-origin" };
  // (a player on a site anyone can run, PeerTube's, gets no way to open windows or move the client's page)
  const SANDBOX = "allow-scripts allow-same-origin allow-presentation";

  function video(url, onMove, onErr) {
    const v = make("video", { class: "srv-watch-film", src: url, controls: "", playsinline: "", preload: "auto" });
    // (0.12.1) what we asked the film to do ourselves, for a short while: an event that matches it is ours, anything else
    // is the person watching. Not a count: the browser folds quick seeks into one "seeked", and a count left over then
    // swallowed the person's next real move (and the next redraw put the film back where it was).
    const mine = { play: 0, pause: 0, seek: 0, seekTo: -1 }, readyFns = [];
    const ours = (k) => Date.now() < mine[k];
    v.addEventListener("play", () => { if (ours("play")) { mine.play = 0; return; } onMove("play"); });
    v.addEventListener("pause", () => { if (ours("pause")) { mine.pause = 0; return; } onMove("pause"); });
    v.addEventListener("seeked", () => { if (ours("seek") && Math.abs((v.currentTime || 0) - mine.seekTo) < 0.75) return; onMove("seek"); });
    v.addEventListener("loadedmetadata", () => { for (const fn of readyFns) fn(); });
    v.addEventListener("error", () => { if (onErr) onErr(); });
    return {
      el: v, video: v, steer: true,
      ready: () => v.readyState >= 1,
      time: () => v.currentTime || 0,
      playing: () => !v.paused,
      play: () => { if (!v.paused) return Promise.resolve(); mine.play = Date.now() + 1500; return v.play().catch((e) => { mine.play = 0; throw e; }); },
      pause: () => { if (v.paused) return; mine.pause = Date.now() + 1500; v.pause(); },
      seek: (t) => {
        const to = isFinite(v.duration) && v.duration > 0 ? Math.min(t, Math.max(0, v.duration - 0.25)) : t;
        mine.seek = Date.now() + 4000; mine.seekTo = to; v.currentTime = to;
      },
      onReady: (fn) => readyFns.push(fn),
      destroy: () => { try { v.pause(); v.removeAttribute("src"); v.load(); } catch (e) { /* fine */ } },
    };
  }

  // a player that talks by messages: what it last said, and a short quiet time after each thing we told it, so what we
  // did isn't taken for the person watching
  function talker(frame, origin) {
    const s = { t: 0, at: 0, dur: 0, state: "", ready: false, readyFns: [], quiet: { play: 0, pause: 0, seek: 0 } };
    s.now = () => s.t + (s.state === "playing" ? (Date.now() - s.at) / 1000 : 0);
    s.hush = (k, ms) => { s.quiet[k] = Date.now() + ms; };
    s.isQuiet = (k) => Date.now() < s.quiet[k];
    // (a player that answers each thing we told it once, however long it takes to load: that one answer is ours)
    s.owed = { play: 0, pause: 0, seek: 0 };
    s.owe = (k, ms) => { s.owed[k] = Date.now() + ms; };
    s.take = (k) => { if (Date.now() < s.owed[k]) { s.owed[k] = 0; return true; } return false; };
    s.becameReady = () => { if (s.ready) return; s.ready = true; for (const fn of s.readyFns) try { fn(); } catch (e) { /* fine */ } };
    s.post = (o) => { try { frame.contentWindow.postMessage(JSON.stringify(o), origin); } catch (e) { /* not there yet */ } };
    return s;
  }

  function youtube(url, start, onMove) {
    const ORIGIN = "https://www.youtube-nocookie.com";
    const f = make("iframe", Object.assign({ class: "srv-watch-frame", src: url + "?enablejsapi=1&playsinline=1&rel=0" + (start > 0 ? "&start=" + Math.floor(start) : "") }, FRAME));
    const s = talker(f, ORIGIN);
    const cmd = (func, args) => s.post({ event: "command", func, args: args || [], id: 1, channel: "widget" });
    const knock = setInterval(() => { if (s.ready) clearInterval(knock); else s.post({ event: "listening", id: 1, channel: "widget" }); }, 400);
    const STATES = { "-1": "", 0: "ended", 1: "playing", 2: "paused", 3: "buffering", 5: "" };
    function onMsg(e) {
      if (e.source !== f.contentWindow || e.origin !== ORIGIN) return;
      let d; try { d = typeof e.data === "string" ? JSON.parse(e.data) : e.data; } catch (x) { return; }
      if (!d || !d.info || (d.event !== "infoDelivery" && d.event !== "initialDelivery")) return;
      const nowMs = Date.now(), i = d.info;
      if (typeof i.currentTime === "number") {
        const guess = s.now(), jumped = s.at && Math.abs(i.currentTime - guess) > 2.5;
        s.t = i.currentTime; s.at = nowMs;
        if (jumped && s.ready && !s.isQuiet("seek")) { s.hush("seek", 1500); onMove("seek"); }
      }
      if (typeof i.duration === "number") s.dur = i.duration;
      if (typeof i.playerState === "number") {
        const was = s.state, st = STATES[i.playerState] != null ? STATES[i.playerState] : "";
        if (st !== "buffering") s.state = st;
        if (s.ready && st !== was && st !== "buffering") {
          if (st === "playing" && !s.isQuiet("play") && !s.isQuiet("seek")) onMove("play");
          else if (st === "paused" && !s.isQuiet("pause") && !s.isQuiet("seek")) onMove("pause");
        }
      }
      s.becameReady();
    }
    window.addEventListener("message", onMsg);
    return {
      el: f, steer: true,
      ready: () => s.ready,
      time: () => s.now(),
      playing: () => s.state === "playing",
      play: () => { s.hush("play", 2500); cmd("playVideo"); return Promise.resolve(); },
      pause: () => { s.hush("pause", 2500); cmd("pauseVideo"); },
      seek: (t) => { s.hush("seek", 3500); s.t = t; s.at = Date.now(); cmd("seekTo", [t, true]); },
      onReady: (fn) => s.readyFns.push(fn),
      destroy: () => { clearInterval(knock); window.removeEventListener("message", onMsg); },
    };
  }

  function vimeo(url, onMove) {
    const ORIGIN = "https://player.vimeo.com";
    const f = make("iframe", Object.assign({ class: "srv-watch-frame", src: url + (url.includes("?") ? "&" : "?") + "api=1&playsinline=1&dnt=1" }, FRAME));
    const s = talker(f, ORIGIN);
    function onMsg(e) {
      if (e.source !== f.contentWindow || e.origin !== ORIGIN) return;
      let d; try { d = typeof e.data === "string" ? JSON.parse(e.data) : e.data; } catch (x) { return; }
      if (!d || typeof d.event !== "string") return;
      const data = d.data || {};
      if (typeof data.seconds === "number") { s.t = data.seconds; s.at = Date.now(); }
      if (typeof data.duration === "number") s.dur = data.duration;
      if (d.event === "ready") {
        // (Vimeo calls a jump "seek"; it answers once it has loaded, which can take seconds)
        for (const ev of ["play", "pause", "seek", "seeked", "playProgress"]) s.post({ method: "addEventListener", value: ev });
        s.becameReady();
      } else if (d.event === "play") { s.state = "playing"; if (!s.take("play")) onMove("play"); }
      else if (d.event === "pause") { s.state = "paused"; if (!s.take("pause")) onMove("pause"); }
      else if (d.event === "seek" || d.event === "seeked") { if (!s.take("seek")) onMove("seek"); }
      else if (d.event === "playProgress" || d.event === "timeupdate") { if (s.state !== "playing" && s.state !== "paused") s.state = "playing"; }
    }
    window.addEventListener("message", onMsg);
    return {
      el: f, steer: true,
      ready: () => s.ready,
      time: () => s.now(),
      playing: () => s.state === "playing",
      play: () => { if (s.state !== "playing") { s.owe("play", 10000); s.post({ method: "play" }); } return Promise.resolve(); },
      pause: () => { if (s.state === "playing") { s.owe("pause", 6000); s.post({ method: "pause" }); } },
      seek: (t) => { s.owe("seek", 12000); s.t = t; s.at = Date.now(); s.post({ method: "setCurrentTime", value: t }); },
      onReady: (fn) => s.readyFns.push(fn),
      destroy: () => window.removeEventListener("message", onMsg),
    };
  }

  // any other tube site's player: shown, not steered (everyone presses play themselves)
  function frameOnly(url, sandboxed) {
    const f = make("iframe", Object.assign({ class: "srv-watch-frame", src: url, sandbox: sandboxed ? SANDBOX : null }, FRAME));
    const no = () => {};
    return { el: f, steer: false, ready: () => false, time: () => 0, playing: () => false, play: () => Promise.resolve(), pause: no, seek: no, onReady: no, destroy: no };
  }

  // the player for a film watched together, by how it's kept in step (BccMedia.syncKind)
  function player(kind, url, opt) {
    opt = opt || {};
    const onMove = opt.onMove || (() => {});
    if (kind === "video") return video(url, onMove, opt.onError);
    if (kind === "yt") return youtube(url, opt.start || 0, onMove);
    if (kind === "vimeo") return vimeo(url, onMove);
    return frameOnly(url, /\/videos\/embed\//.test(url));
  }
  // a tube site's player for a line in the chat (just to watch, no steering)
  const linePlayer = (url) => make("iframe", Object.assign({ class: "srv-frame", src: url, sandbox: /\/videos\/embed\//.test(url) ? SANDBOX : null }, FRAME));

  root.BccPlayers = { player, linePlayer };
})(window);
