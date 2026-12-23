// The game's own sites, and which version of the game they're serving.
"use strict";

// Every address the game itself lives at (the same list the game's add-ons match). The client only ever loads the
// official game from these; anything else opens in your normal browser.
const GAME_DOMAINS = ["bondageprojects.elementfx.com", "bondage-europe.com", "bondageeurope.com", "bondage-asia.com", "bondageprojects.com"];

const SITES = {
  elementfx: "https://www.bondageprojects.elementfx.com/",
  europe: "https://www.bondage-europe.com/",
};

function isGameHost(url) {
  let h;
  try { h = new URL(url).hostname.toLowerCase(); } catch (e) { return false; }
  return GAME_DOMAINS.some((d) => h === d || h.endsWith("." + d));
}

function gameUrl(site, ver) { return (SITES[site] || SITES.elementfx) + ver + "/BondageClub/"; }

function versionNumber(ver) { const m = /^R(\d+)/i.exec(String(ver || "")); return m ? Number(m[1]) : 0; }

// Whether a page the site sent back is really the game's own front page: titled Bondage Club and loading its scripts.
// A host's "are you a robot?" page, a parking page or a friendly "not found" can answer 200 too, and must not count
// as a version (a phone on GitHub's test machines saw R141 that way, when the site had R135).
function looksLikeGame(text) {
  const t = String(text || "");
  return /<title>[^<]*Bondage Club[^<]*<\/title>/i.test(t) && /<script\b[^>]*\bsrc=["']?Scripts\//i.test(t) && !/Outdated Version/i.test(t);
}

// The newest version the site has. The site keeps a couple of versions up and sometimes drops an older one, so
// counting up till one is missing can stop at a gap: ask after a whole range around what we last saw, take the newest.
// fetchFn(url) -> Promise<{ ok: boolean }>
async function findNewestVersion(fetchFn, site, around) {
  const mid = versionNumber(around) || 135;
  const range = [];
  for (let n = mid - 3; n <= mid + 6; n++) if (n > 0) range.push(n);
  const up = await Promise.all(range.map(async (n) => {
    try { const r = await fetchFn(gameUrl(site, "R" + n) + "index.html"); return r && r.ok ? n : 0; } catch (e) { return 0; }
  }));
  const best = Math.max(0, ...up);
  return best ? "R" + best : null;
}

module.exports = { GAME_DOMAINS, SITES, isGameHost, gameUrl, versionNumber, looksLikeGame, findNewestVersion };
