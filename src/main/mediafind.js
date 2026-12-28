// (v0.11) A film's own file, found from a page link: a RedGIFs clip, a Pixeldrain file, an archive.org item. Each site's
// own open lookup is asked (the same way the Farmhand visor does), with no cookies and nothing said about who's asking.
// The chat panel can't ask other sites itself, so it asks here. getJson(url) → the answer's JSON, or throws { status }.
"use strict";

const Media = require("../launcher/media.js");

const encPart = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
const archRank = (f) => (/\.webm$/i.test(f.name) ? 3 : f.source === "original" ? 2 : /^h\.264/i.test(String(f.format || "")) ? 3 : 1);
function bestArchiveFilm(files) {
  const score = (f) => archRank(f) * 100000 + Math.min(1080, Number(f.height) || 0) * 10;
  return files.filter((f) => f && typeof f.name === "string" && /\.(mp4|webm)$/i.test(f.name)).sort((a, b) => score(b) - score(a))[0] || null;
}

function createFinder(getJson) {
  const cache = new Map();   // link -> { url, note } (an hour)
  async function find(raw) {
    const lk = Media.lookupOf(raw);
    if (!lk) return { url: "", note: "not a link that needs looking up" };
    const was = cache.get(lk.site + "|" + lk.id);
    if (was && Date.now() - was.at < 3600000) return was.r;
    const r = await look(lk);
    cache.set(lk.site + "|" + lk.id, { at: Date.now(), r });
    if (cache.size > 200) cache.delete(cache.keys().next().value);
    return r;
  }
  async function look({ site, id }) {
    try {
      if (site === "RedGIFs") {
        // (its own lookup wants a pass only its own site may send; the oEmbed answer is open, and the poster picture carries
        // the clip's own name: Name-poster.jpg is Name.mp4)
        const j = await getJson("https://api.redgifs.com/v1/oembed?url=" + encodeURIComponent("https://www.redgifs.com/watch/" + id));
        const m = /^https:\/\/media\.redgifs\.com\/([A-Za-z0-9]{3,60})-(?:poster|mobile|large|small)\.jpg$/.exec(String((j && j.thumbnail_url) || ""));
        return m ? { url: "https://media.redgifs.com/" + m[1] + ".mp4", note: "a RedGIFs clip" } : { url: "", note: "a RedGIFs page with no film in it" };
      }
      if (site === "Pixeldrain") {
        const j = await getJson("https://pixeldrain.com/api/file/" + id + "/info"), mt = String((j && j.mime_type) || "");
        if (/^video\/(mp4|webm|x-m4v)\b/i.test(mt)) return { url: "https://pixeldrain.com/api/file/" + id, note: "a Pixeldrain film" };
        if (/^image\//i.test(mt)) return { url: "https://pixeldrain.com/api/file/" + id, note: "a Pixeldrain picture", pic: true };
        return { url: "", note: "a Pixeldrain file that isn't a film or picture a browser shows" };
      }
      if (site === "archive.org") {
        const j = await getJson("https://archive.org/metadata/" + encodeURIComponent(id));
        if (!j || j.is_dark || !Array.isArray(j.files)) return { url: "", note: "an archive.org item that's hidden or gone" };
        const best = bestArchiveFilm(j.files);
        if (!best) return { url: "", note: "an archive.org item with no .mp4 or .webm film in it" };
        const url = "https://archive.org/download/" + encPart(id) + "/" + best.name.split("/").map(encPart).join("/");
        return url.length <= 600 ? { url, note: "an archive.org film" } : { url: "", note: "an archive.org film whose address is too long" };
      }
    } catch (e) {
      return { url: "", note: e && (e.status === 404 || e.status === 410) ? "a " + site + " link that's gone" : "a " + site + " page that wouldn't answer" };
    }
    return { url: "", note: "" };
  }
  return { find };
}

module.exports = { createFinder, bestArchiveFilm };
