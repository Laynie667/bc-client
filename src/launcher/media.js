// (v0.11) Pictures and films by link, for player-hosted chat servers: what a link is (a picture, a film, a tube site's
// player), the link made into the file's own address where that can be worked out (the same rules as the Farmhand
// visor's), and which sites show at once. Anything else waits for a click: opening a picture tells its site who's
// looking, so only sites people use to share pictures load by themselves. No page in here, so the tests and the
// server's own checks run it too.
// (v0.12, Laynie: "could we add greater video support for direct links, tube links, archive.org, and etc?") More file
// kinds (.mkv, .mov, live streams .m3u8, which the client plays as it is), share pages made into their film (Dropbox,
// Google Drive, Streamable, Bunny, Pixeldrain lists, Reddit's videos), more tube sites, YouTube's start time, and
// YouTube and Vimeo kept in step when watched together (their players take play, pause and skip from the page).
/* global module */
(function (root) {
  "use strict";

  // a picture's or film's own address: https, no spaces or quotes, not a web page or some other kind of file
  const okLink = (u) => typeof u === "string" && u.length <= 600 && /^https:\/\/[a-z0-9.-]+(:[0-9]+)?\/[^\s"'<>()]*$/i.test(u) &&
    !/\.(html?|php|aspx?|jsp|js|mjs|css|json|txt|xml|pdf|zip|rar|7z|exe|msi|apk|mp3|wav|ogg|svg|torrent)([?#]|$)/i.test(u);
  const isVideo = (u) => /\.(mp4|webm|m4v|mkv|mov|m3u8)([?#]|$)/i.test(String(u || ""));
  const isStream = (u) => /\.m3u8([?#]|$)/i.test(String(u || ""));
  const isPicture = (u) => /\.(png|jpe?g|gif|webp|avif|bmp)([?#]|$)/i.test(String(u || ""));
  const PIXEL_RE = /^https:\/\/pixeldrain\.com\/api\/file\/[A-Za-z0-9]{4,16}$/;

  // sites people share pictures and films on, shown at once (the rest wait for a click)
  const TRUSTED = [/^i\.imgur\.com$/, /^(media\d*|i)\.giphy\.com$/, /^(media|c)\.tenor\.com$/, /^(media|thumbs\d*)\.redgifs\.com$/, /^pixeldrain\.com$/,
    /^(ia\d+\.us\.)?archive\.org$/, /^(i|preview|v)\.redd\.it$/, /^(cdn\.discordapp\.com|media\.discordapp\.net)$/, /^files\.catbox\.moe$/, /^i\.ibb\.co$/,
    /^pbs\.twimg\.com$/, /^video\.twimg\.com$/, /^[a-z0-9-]+\.b-cdn\.net$/, /^i\.postimg\.cc$/, /^[a-z0-9-]+\.e621\.net$/, /^static\d*\.e621\.net$/, /^img\d*\.gelbooru\.com$/,
    /^[a-z0-9-]+\.githubusercontent\.com$/, /^i\.gyazo\.com$/, /^dl\.dropboxusercontent\.com$/, /^(www\.)?dropbox\.com$/, /^[a-z0-9-]+\.streamable\.com$/, /^cdn-cf-east\.streamable\.com$/];
  const hostOf = (u) => { const m = /^https:\/\/([^/:?#]+)/i.exec(String(u || "")); return m ? m[1].toLowerCase() : ""; };
  const trusted = (u) => { const h = hostOf(u); return !!h && TRUSTED.some((re) => re.test(h)); };

  // a tube site's own player (their films are locked to their own pages: only which film can be shared; YouTube's and
  // Vimeo's players can be steered from the page, so those are kept in step too)
  const PT_ID = "(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[1-9A-HJ-NP-Za-km-z]{22})";
  const EMBEDS = [
    ["YouTube", /^https:\/\/www\.youtube-nocookie\.com\/embed\/[A-Za-z0-9_-]{11}$/],
    ["Vimeo", /^https:\/\/player\.vimeo\.com\/video\/\d{3,12}(?:\?h=[0-9a-f]{6,20})?$/],
    ["Dailymotion", /^https:\/\/www\.dailymotion\.com\/embed\/video\/[a-z0-9]{5,12}$/],
    ["Streamable", /^https:\/\/streamable\.com\/e\/[a-z0-9]{4,12}$/],
    ["Rumble", /^https:\/\/rumble\.com\/embed\/[a-z0-9]{4,14}\/$/],
    ["Bilibili", /^https:\/\/player\.bilibili\.com\/player\.html\?bvid=BV[A-Za-z0-9]{10}&autoplay=0$/],
    ["PeerTube", new RegExp("^https:\\/\\/[a-z0-9.-]+\\.[a-z]{2,}\\/videos\\/embed\\/" + PT_ID + "$")],
    ["Pornhub", /^https:\/\/www\.pornhub\.com\/embed\/[a-z0-9]{6,24}$/],
    ["xHamster", /^https:\/\/xhamster\.com\/embed\/[A-Za-z0-9]{3,24}$/],
    ["XVideos", /^https:\/\/www\.xvideos\.com\/embedframe\/[a-z0-9]{3,24}$/],
    ["XNXX", /^https:\/\/www\.xnxx\.com\/embedframe\/[a-z0-9]{3,24}$/],
    ["SpankBang", /^https:\/\/spankbang\.com\/[a-z0-9]{3,12}\/embed\/$/],
    ["RedTube", /^https:\/\/embed\.redtube\.com\/\?id=\d{3,12}$/],
    ["YouPorn", /^https:\/\/www\.youporn\.com\/embed\/\d{3,12}$/],
    ["Eporner", /^https:\/\/www\.eporner\.com\/embed\/[A-Za-z0-9]{5,16}\/$/],
  ];
  const embedSite = (u) => { const s = String(u || ""); for (const [n, re] of EMBEDS) if (re.test(s)) return n; return ""; };
  // YouTube's start time: t=90, t=1m30s, start=90
  function startOf(u) {
    const m = /[?&#](?:t|start)=(\d+h)?(\d+m)?(\d+)?s?(?:[&#]|$)/i.exec(u); if (!m) return 0;
    return (parseInt(m[1], 10) || 0) * 3600 + (parseInt(m[2], 10) || 0) * 60 + (parseInt(m[3], 10) || 0);
  }
  function embedOf(raw) {
    const u = String(raw || "").trim().replace(/^http:\/\//i, "https://"); let m;
    if ((m = /^https:\/\/(?:(?:www\.|m\.|music\.)?youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?:[&#/?].*)?$/i.exec(u))) return { site: "YouTube", url: "https://www.youtube-nocookie.com/embed/" + m[1], start: startOf(u) };
    if ((m = /^https:\/\/(?:www\.)?vimeo\.com\/(\d{3,12})(?:\/([0-9a-f]{6,20}))?(?:[/?#].*)?$/i.exec(u)) || (m = /^https:\/\/player\.vimeo\.com\/video\/(\d{3,12})(?:\?(?:[^#]*&)?h=([0-9a-f]{6,20}))?(?:[&#].*)?$/i.exec(u))) return { site: "Vimeo", url: "https://player.vimeo.com/video/" + m[1] + (m[2] ? "?h=" + m[2] : "") };
    if ((m = /^https:\/\/(?:www\.)?dailymotion\.com\/(?:video|embed\/video)\/([a-z0-9]{5,12})(?:[_/?#].*)?$/i.exec(u)) || (m = /^https:\/\/dai\.ly\/([a-z0-9]{5,12})(?:[/?#].*)?$/i.exec(u))) return { site: "Dailymotion", url: "https://www.dailymotion.com/embed/video/" + m[1].toLowerCase() };
    if ((m = /^https:\/\/streamable\.com\/e\/([a-z0-9]{4,12})(?:[/?#].*)?$/i.exec(u))) return { site: "Streamable", url: "https://streamable.com/e/" + m[1].toLowerCase() };
    if ((m = /^https:\/\/rumble\.com\/embed\/([a-z0-9]{4,14})\/?(?:[?#].*)?$/i.exec(u))) return { site: "Rumble", url: "https://rumble.com/embed/" + m[1].toLowerCase() + "/" };
    if ((m = /^https:\/\/(?:www\.|m\.)?bilibili\.com\/video\/(BV[A-Za-z0-9]{10})(?:[/?#].*)?$/.exec(u)) || (m = /^https:\/\/player\.bilibili\.com\/player\.html\?(?:[^#]*&)?bvid=(BV[A-Za-z0-9]{10})/.exec(u))) return { site: "Bilibili", url: "https://player.bilibili.com/player.html?bvid=" + m[1] + "&autoplay=0" };
    if ((m = new RegExp("^https:\\/\\/([a-z0-9.-]+\\.[a-z]{2,})\\/(?:w|videos\\/watch|videos\\/embed)\\/(" + PT_ID + ")(?:[/?#].*)?$", "i").exec(u)) && !/(^|\.)(youtube|vimeo|dailymotion|wikipedia)\./i.test(m[1])) return { site: "PeerTube", url: "https://" + m[1].toLowerCase() + "/videos/embed/" + m[2] };
    if ((m = /^https:\/\/(?:[a-z]{2,3}\.)?pornhub\.(?:com|org)\/(?:view_video\.php\?(?:[^#]*&)?viewkey=|embed\/)([a-z0-9]{6,24})(?:[&#/?].*)?$/i.exec(u))) return { site: "Pornhub", url: "https://www.pornhub.com/embed/" + m[1].toLowerCase() };
    if ((m = /^https:\/\/(?:[a-z]{2,3}\.)?xhamster\d*\.(?:com|desi|one)\/(?:videos\/(?:[^/?#]*-)?|embed\/|xembed\.php\?video=)([A-Za-z0-9]{3,24})(?:[/?#&].*)?$/i.exec(u))) return { site: "xHamster", url: "https://xhamster.com/embed/" + m[1] };
    if ((m = /^https:\/\/(?:www\.)?xvideos\d*\.(?:com|es|red)\/(?:video\.?|embedframe\/)([a-z0-9]{3,24})(?:[/?#].*)?$/i.exec(u))) return { site: "XVideos", url: "https://www.xvideos.com/embedframe/" + m[1].toLowerCase() };
    if ((m = /^https:\/\/(?:www\.)?xnxx\.(?:com|tv|es)\/(?:video-|embedframe\/)([a-z0-9]{3,24})(?:[/?#].*)?$/i.exec(u))) return { site: "XNXX", url: "https://www.xnxx.com/embedframe/" + m[1].toLowerCase() };
    if ((m = /^https:\/\/(?:[a-z]{2}\.)?spankbang\.com\/([a-z0-9]{3,12})\/(?:video|embed|play)(?:[/?#].*)?$/i.exec(u))) return { site: "SpankBang", url: "https://spankbang.com/" + m[1].toLowerCase() + "/embed/" };
    if ((m = /^https:\/\/(?:www\.)?redtube\.com\/(\d{3,12})(?:[/?#].*)?$/i.exec(u)) || (m = /^https:\/\/embed\.redtube\.com\/\?(?:[^#]*&)?id=(\d{3,12})/i.exec(u))) return { site: "RedTube", url: "https://embed.redtube.com/?id=" + m[1] };
    if ((m = /^https:\/\/(?:www\.)?youporn\.com\/(?:watch|embed)\/(\d{3,12})(?:[/?#].*)?$/i.exec(u))) return { site: "YouPorn", url: "https://www.youporn.com/embed/" + m[1] };
    if ((m = /^https:\/\/(?:www\.)?eporner\.com\/(?:video-|hd-porn\/|embed\/)([A-Za-z0-9]{5,16})(?:[/?#].*)?$/i.exec(u))) return { site: "Eporner", url: "https://www.eporner.com/embed/" + m[1] + "/" };
    return null;
  }
  // a page link that has to be looked up on its own site to find the film inside (the client's main side does that)
  function lookupOf(raw) {
    const u = String(raw || "").trim().replace(/^http:\/\//i, "https://"); let m;
    if ((m = /^https:\/\/(?:www\.|v3\.)?redgifs\.com\/(?:watch|ifr)\/([A-Za-z0-9]{3,60})/i.exec(u))) return { site: "RedGIFs", id: m[1].toLowerCase() };
    if ((m = /^https:\/\/(?:www\.)?pixeldrain\.com\/u\/([A-Za-z0-9]{4,16})(?:[/?#].*)?$/i.exec(u))) return { site: "Pixeldrain", id: m[1] };
    if ((m = /^https:\/\/(?:www\.)?pixeldrain\.com\/l\/([A-Za-z0-9]{4,16})(?:[/?#].*)?$/i.exec(u))) return { site: "Pixeldrain list", id: m[1] };
    if ((m = /^https:\/\/(?:www\.)?archive\.org\/(?:details|embed|download)\/([A-Za-z0-9._-]{1,100})(?:\/([^?#]+))?\/?(?:[?#].*)?$/i.exec(u)) && !(m[2] && isVideo(m[2]) && /\/download\//.test(u))) {
      let file = ""; try { file = m[2] ? decodeURIComponent(m[2]) : ""; } catch (e) { file = ""; }
      return { site: "archive.org", id: m[1], file };
    }
    if ((m = /^https:\/\/(?:www\.)?streamable\.com\/([a-z0-9]{4,12})(?:[/?#].*)?$/i.exec(u)) && m[1] !== "e") return { site: "Streamable", id: m[1].toLowerCase() };
    if ((m = /^https:\/\/iframe\.mediadelivery\.net\/(?:play|embed)\/(\d+)\/([0-9a-f-]{36})/i.exec(u))) return { site: "Bunny", id: m[1] + "/" + m[2].toLowerCase() };
    if ((m = /^https:\/\/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:[^#]*&)?id=)([A-Za-z0-9_-]{20,80})/i.exec(u))) return { site: "Google Drive", id: m[1] };
    if ((m = /^https:\/\/rumble\.com\/(v[a-z0-9]{4,14})-[^/?#]*\.html(?:[?#].*)?$/i.exec(u))) return { site: "Rumble", id: m[1].toLowerCase(), page: u.replace(/[?#].*$/, "") };
    return null;
  }

  // what a link is: { kind: "pic" | "film" | "embed" | "lookup" | "", url (the file's own address), site, auto (shows at once) }
  function mediaOf(raw) {
    let u = String(raw || "").trim(), m;
    if (/^http:\/\//i.test(u)) u = "https://" + u.slice(7);
    const em = embedOf(u);
    if (em) return { kind: "embed", url: em.url, site: em.site, auto: false, start: em.start || 0 };
    const lk = lookupOf(u);
    if (lk) return { kind: "lookup", url: u, site: lk.site, id: lk.id, auto: false };
    if ((m = /^https:\/\/(?:www\.)?giphy\.com\/(?:gifs|stickers|embed)\/(?:[^/?#]*-)?([A-Za-z0-9]+)(?:[/?#].*)?$/i.exec(u))) u = "https://media.giphy.com/media/" + m[1] + "/giphy.gif";
    else if ((m = /^(https:\/\/i\.imgur\.com\/[A-Za-z0-9]+)\.gifv(?:[?#].*)?$/i.exec(u))) u = m[1] + ".mp4";
    else if ((m = /^https:\/\/v\.redd\.it\/([a-z0-9]{6,20})\/?(?:[?#].*)?$/i.exec(u))) u = "https://v.redd.it/" + m[1].toLowerCase() + "/HLSPlaylist.m3u8";
    else if ((m = /^(https:\/\/(?:www\.)?dropbox\.com\/(?:s|scl\/fi)\/[^?#]+)(?:\?([^#]*))?$/i.exec(u))) {
      const q = (m[2] || "").split("&").filter((p) => p && !/^(dl|raw)=/i.test(p)); q.push("raw=1"); u = m[1] + "?" + q.join("&");
    }
    if (PIXEL_RE.test(u)) return { kind: "film", url: u, site: "Pixeldrain", auto: true };
    if (!okLink(u)) return { kind: "", url: "" };
    const pathOnly = u.replace(/[?#].*$/, "");
    if (isVideo(pathOnly)) return { kind: "film", url: u, site: hostOf(u), auto: trusted(u), stream: isStream(pathOnly) };
    if (isPicture(pathOnly) || /^(i\.imgur\.com|media\.tenor\.com|i\.redd\.it|pbs\.twimg\.com)$/.test(hostOf(u))) return { kind: "pic", url: u, site: hostOf(u), auto: trusted(u) };
    return { kind: "", url: "" };
  }
  // how a film's kept in step when watched together: "video" (its own file), "yt", "vimeo", "embed" (only which film), or ""
  function syncKind(u) {
    const s = String(u || "");
    if ((okLink(s) && isVideo(s.replace(/[?#].*$/, ""))) || PIXEL_RE.test(s)) return "video";
    const site = embedSite(s);
    return site === "YouTube" ? "yt" : site === "Vimeo" ? "vimeo" : site ? "embed" : "";
  }
  const syncable = (u) => { const k = syncKind(u); return k === "video" || k === "yt" || k === "vimeo"; };
  const watchable = (u) => !!syncKind(u);
  const LINK_RX = /\bhttps?:\/\/[^\s<>"']+/g;
  const linksIn = (t) => (String(t || "").match(LINK_RX) || []).map((s) => s.replace(/[.,!?;:)\]]+$/, "")).slice(0, 4);

  const api = { okLink, isVideo, isStream, isPicture, trusted, hostOf, embedOf, embedSite, lookupOf, mediaOf, syncKind, syncable, watchable, linksIn, startOf, PIXEL_RE };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.BccMedia = api;
})(typeof window !== "undefined" ? window : this);
