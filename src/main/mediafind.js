// (v0.11) A film's own file, found from a page link: a RedGIFs clip, a Pixeldrain file, an archive.org item. Each site's
// own open lookup is asked (the same way the Farmhand visor does), with no cookies and nothing said about who's asking.
// The chat panel can't ask other sites itself, so it asks here.
// (v0.12) Also Streamable, Bunny Stream pages, Pixeldrain lists, Google Drive, Rumble, an archive.org item's own film
// picked from several (or the one named in the link), and a link with no file ending checked for what it really is.
//   getJson(url) → the answer's JSON · getText(url) → its text · sniff(url) → { type, url } (what kind of file, where
//   it ended up); each throws { status } when the site says no.
// The answer: { url, note } and maybe pic (a picture, not a film), stream (a live stream), embed (a player's address,
// when there's no file to be had), choices ([{ name, url }] when the item has several films), title.
"use strict";

const Media = require("../launcher/media.js");

const encPart = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
const archRank = (f) => (/\.webm$/i.test(f.name) ? 3 : f.source === "original" ? 2 : /^h\.264/i.test(String(f.format || "")) ? 3 : 1);
const FILM_FILE = /\.(mp4|webm|m4v)$/i;
function bestArchiveFilm(files) {
  const score = (f) => archRank(f) * 100000 + Math.min(1080, Number(f.height) || 0) * 10;
  return files.filter((f) => f && typeof f.name === "string" && FILM_FILE.test(f.name)).sort((a, b) => score(b) - score(a))[0] || null;
}
// an archive.org item's films: one for each film in it (its best copy a browser plays), named
function archiveFilms(files) {
  const names = new Set(files.map((f) => f && f.name));
  const groups = new Map();
  for (const f of files) {
    if (!f || typeof f.name !== "string" || !FILM_FILE.test(f.name)) continue;
    const key = f.original && names.has(f.original) ? f.original : f.name;
    const g = groups.get(key) || []; g.push(f); groups.set(key, g);
  }
  return [...groups.entries()].map(([key, g]) => ({ key, best: bestArchiveFilm(g), title: String((g.find((x) => x.title) || {}).title || "") }))
    .filter((x) => x.best).sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true }));
}
const archiveUrl = (id, name) => "https://archive.org/download/" + encPart(id) + "/" + name.split("/").map(encPart).join("/");
const nameOf = (s) => String(s || "").split("/").pop().replace(/\.[a-z0-9]{2,4}$/i, "").replace(/[_]+/g, " ").slice(0, 80);
const kindOfType = (t) => { t = String(t || "").toLowerCase(); return /^video\//.test(t) ? "film" : /mpegurl/.test(t) ? "stream" : /^image\//.test(t) ? "pic" : ""; };

function createFinder(tools) {
  const T = typeof tools === "function" ? { getJson: tools } : tools || {};
  const cache = new Map();   // link -> { url, note… } (an hour)
  async function find(raw, opt) {
    opt = opt || {};
    const lk = Media.lookupOf(raw);
    const key = lk ? lk.site + "|" + lk.id + "|" + (lk.file || "") : "sniff|" + raw;
    if (!lk && !(opt.sniff && Media.okLink(raw))) return { url: "", note: "not a link that can be looked up" };
    const was = cache.get(key);
    if (was && Date.now() - was.at < 3600000) return was.r;
    const r = lk ? await look(lk, raw) : await sniffed(raw);
    cache.set(key, { at: Date.now(), r });
    if (cache.size > 300) cache.delete(cache.keys().next().value);
    return r;
  }
  // a link with no file ending: what the site says it is
  async function sniffed(url) {
    if (!T.sniff) return { url: "", note: "can't check that here" };
    try {
      const s = await T.sniff(url), k = kindOfType(s && s.type);
      if (k === "film") return { url, note: "a film" };
      if (k === "stream") return { url, note: "a live stream", stream: true };
      if (k === "pic") return { url, note: "a picture", pic: true };
      return { url: "", note: /html/i.test(String(s && s.type)) ? "that's a web page, not a film's own file (open the film itself and copy its address)" : "not a film or a picture (" + (String(s && s.type || "no kind given").slice(0, 40)) + ")" };
    } catch (e) { return { url: "", note: e && e.status ? "that link answers " + e.status : "that link wouldn't answer" }; }
  }
  async function look(lk, raw) {
    const { site, id } = lk;
    try {
      if (site === "RedGIFs") {
        // (its own lookup wants a pass only its own site may send; the oEmbed answer is open, and the poster picture carries
        // the clip's own name: Name-poster.jpg is Name.mp4)
        const j = await T.getJson("https://api.redgifs.com/v1/oembed?url=" + encodeURIComponent("https://www.redgifs.com/watch/" + id));
        const m = /^https:\/\/media\.redgifs\.com\/([A-Za-z0-9]{3,60})-(?:poster|mobile|large|small)\.jpg$/.exec(String((j && j.thumbnail_url) || ""));
        return m ? { url: "https://media.redgifs.com/" + m[1] + ".mp4", note: "a RedGIFs clip" } : { url: "", note: "a RedGIFs page with no film in it" };
      }
      if (site === "Pixeldrain") {
        const j = await T.getJson("https://pixeldrain.com/api/file/" + id + "/info"), mt = String((j && j.mime_type) || "");
        if (/^video\//i.test(mt)) return { url: "https://pixeldrain.com/api/file/" + id, note: "a Pixeldrain film", title: nameOf(j.name) };
        if (/^image\//i.test(mt)) return { url: "https://pixeldrain.com/api/file/" + id, note: "a Pixeldrain picture", pic: true };
        return { url: "", note: "a Pixeldrain file that isn't a film or picture a browser shows" };
      }
      if (site === "Pixeldrain list") {
        const j = await T.getJson("https://pixeldrain.com/api/list/" + id);
        const films = (j && Array.isArray(j.files) ? j.files : []).filter((f) => f && /^video\//i.test(String(f.mime_type)) && /^[A-Za-z0-9]{4,16}$/.test(String(f.id))).slice(0, 40)
          .map((f) => ({ name: nameOf(f.name) || f.id, url: "https://pixeldrain.com/api/file/" + f.id }));
        if (!films.length) return { url: "", note: "a Pixeldrain list with no films in it" };
        return films.length === 1 ? { url: films[0].url, note: "a Pixeldrain film", title: films[0].name } : { url: "", choices: films, note: films.length + " films in this Pixeldrain list", title: String(j.title || "").slice(0, 80) };
      }
      if (site === "archive.org") {
        const j = await T.getJson("https://archive.org/metadata/" + encodeURIComponent(id));
        if (!j || j.is_dark || !Array.isArray(j.files)) return { url: "", note: "an archive.org item that's hidden or gone" };
        const title = String((j.metadata && j.metadata.title) || "").slice(0, 100);
        const films = archiveFilms(j.files);
        if (lk.file) {   // the one named in the link (or the copy of it a browser plays)
          const f = films.find((x) => x.key === lk.file || x.best.name === lk.file);
          if (f) return { url: archiveUrl(id, f.best.name), note: "an archive.org film", title: f.title || nameOf(f.key) };
        }
        if (!films.length) return { url: "", note: "an archive.org item with no film a browser plays in it" };
        const list = films.slice(0, 60).map((f) => ({ name: f.title || nameOf(f.key), url: archiveUrl(id, f.best.name) })).filter((x) => x.url.length <= 600);
        if (list.length === 1) return { url: list[0].url, note: "an archive.org film", title: title || list[0].name };
        return { url: "", choices: list, note: list.length + " films in this archive.org item", title };
      }
      if (site === "Streamable") {
        const j = await T.getJson("https://api.streamable.com/videos/" + id);
        const f = j && j.files ? j.files.mp4 || j.files["mp4-mobile"] : null;
        let u = f && typeof f.url === "string" ? f.url : "";
        if (u.startsWith("//")) u = "https:" + u;
        if (/^https:\/\/[a-z0-9.-]+\.streamable\.com\//i.test(u)) return { url: u, note: "a Streamable clip", title: String(j.title || "").slice(0, 80) };
        return { url: "", embed: "https://streamable.com/e/" + id, note: "a Streamable clip (in its own player)" };
      }
      if (site === "Bunny") {
        // (the film's own file is inside the player page, the best it has; asked with nothing about where from)
        const html = await T.getText("https://iframe.mediadelivery.net/play/" + id);
        const got = [...String(html).matchAll(/(?:https:)?\/\/([a-z0-9.-]+)\/([0-9a-f-]{36})\/play_(\d+)p\.mp4/gi)].sort((a, b) => Number(b[3]) - Number(a[3]))[0];
        return got ? { url: "https://" + got[1] + "/" + got[2] + "/play_" + got[3] + "p.mp4", note: "a Bunny Stream film (" + got[3] + "p)" } : { url: "", note: "a Bunny Stream page with no film file in it (its owner may have them turned off)" };
      }
      if (site === "Google Drive") {
        const url = "https://drive.usercontent.google.com/download?id=" + id + "&export=download";
        const s = await T.sniff(url), k = kindOfType(s && s.type);
        if (k === "film" || k === "stream") return { url, note: "a Google Drive film" };
        if (k === "pic") return { url, note: "a Google Drive picture", pic: true };
        return { url: "", note: "Google Drive wouldn't hand the file over (it has to be shared with anyone who has the link, and big files get a warning page first)" };
      }
      if (site === "Rumble") {
        const j = await T.getJson("https://rumble.com/api/Media/oembed.json?url=" + encodeURIComponent(lk.page || raw));
        const m = /src="(https:\/\/rumble\.com\/embed\/[a-z0-9]{4,14}\/)/i.exec(String((j && j.html) || ""));
        return m ? { url: "", embed: m[1].toLowerCase(), note: "a Rumble video (in its own player)", title: String(j.title || "").slice(0, 80) } : { url: "", note: "a Rumble page with no video in it" };
      }
    } catch (e) {
      return { url: "", note: e && (e.status === 404 || e.status === 410) ? "a " + site + " link that's gone" : "a " + site + " page that wouldn't answer" };
    }
    return { url: "", note: "" };
  }
  return { find };
}

module.exports = { createFinder, bestArchiveFilm, archiveFilms };
