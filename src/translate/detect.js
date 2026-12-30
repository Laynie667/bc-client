// (v0.15) Which language a chat line is in. It only says a language when it's fairly sure, since a wrong guess would
// "translate" a line that didn't need it; short English chat ("ok", "lol", "hi!") is left alone. Used by the chat
// panel (window.BccDetect), the client and the tests (require).
//
// (v0.17) Laynie, Dec 30: "it definitely needs to work across the board". With 58 languages, little word lists can't
// tell them apart, so the panel starts Firefox's own language spotter (fastText's lid.176, which knows 176 languages
// from a few words; src/translate/fasttext/, MIT, its model CC BY-SA 3.0; see NOTICE.md) with start(): it runs right
// here, nothing goes anywhere. Until it's started (and where it isn't: phones, the tests' plain runs) the word lists
// and letters below still tell the first eleven apart, and the scripts that belong to one language (Japanese kana,
// Korean, Chinese, Thai, Greek, Hebrew) say theirs.
(function (root, make) {
  const api = make(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.BccDetect = api;
})(typeof self !== "undefined" ? self : this, function (root) {
  "use strict";
  const LG = typeof module === "object" && module.exports ? require("./langs.js") : root.BccLangs;
  const NAMES = {}; for (const c of LG.CODES) NAMES[c] = LG.full(c);
  const words = (s) => new Set(s.split(" "));
  const W = {
    en: words("the and is are you i to of in it that this my me your what with for on be have do not no yes so but can will just like im i'm it's don't was we they she he her his at as if or all how there here get go oh ok okay hi hey thanks please would could should been were am an its about from out up when who why too very much really know think want need"),
    de: words("der die das und ist nicht ich du ein eine zu mit sie es auf für sich dem den auch wie was wir ja nein aber noch mir mich dich bin bist hast habe gut danke bitte schon nur kann sehr hier jetzt oder wenn weil doch mal ihr euch uns sind war wird werden kein keine meine deine hallo ganz immer gerne heute gleich kurz muss mein dein sein ihm ihn zum zur vom beim über nach bei von aus haben kann soll gehe geht komm komme kommt etwas nichts alles mehr viel wieder schön"),
    fr: words("le la les et est je tu il elle un une des du que qui pas ne ce c'est pour avec dans sur mais oui non mon ma mes ton ta tes vous nous moi toi très bien merci au aux ça suis sont j'ai il y a été être avoir fait comme tout bonjour salut"),
    es: words("el la los las y es que en un una no sí yo tú por para con pero muy mi me te lo le se del al como qué está estoy eres soy gracias hola bien más ya también porque esta este eso esto sé todo nada aquí ahora tengo tienes"),
    it: words("il lo la gli le e è che di un una non io tu per con ma sono sei mi ti ci del della come cosa grazie ciao bene molto anche questo questa quello perché ho hai sì qui ora tutto niente siamo"),
    pt: words("o a os as e é que de do da em um uma não eu você tu por para com mas muito meu minha se no na como obrigado obrigada olá bem mais também porque está estou sou isso aqui agora tudo nada tenho"),
    cs: words("a je to se na že v ne jsem jsi já ty on ona my ale jak co tak už mi mě tě pro s z do ano není děkuji dobře prosím taky jo ahoj tady teď proč moc jsme"),
    et: words("ja on ei et ma mina sa sina see mis kui aga ka oma siin nüüd ole olen oled jah tere aitäh palun väga hea mul sul meil teil kas miks kus"),
    ru: words("и не что это я ты он она мы вы как но да нет все так его только мне меня тебя тебе в на с по у за же уже было есть очень привет спасибо хорошо почему здесь сейчас"),
    uk: words("і що це не як та але так ти він вона ми ви мене тебе тобі дуже є в на з по у за же вже було привіт дякую добре чому тут зараз також"),
    bg: words("и не че това аз ти той тя ние вие как но да на се е съм си много с по у за вече беше има здравей благодаря добре защо тук сега също"),
  };
  // letters that point to a language (a hit counts half a word)
  const L = {
    de: /[äöüß]/g, fr: /[éèêëàâçœîïûù]/g, es: /[ñ¿¡áéíóú]/g, it: /[àèìòùé]/g, pt: /[ãõçáâêô]/g, cs: /[řěůčšžýďťň]/g, et: /[õäöüšž]/g,
    ru: /[ыэё]/g, uk: /[іїєґ]/g, bg: /[ъщ]/g,
  };
  const CYR = /[\u0400-\u04ff]/g, LAT = /[a-zà-ÿœřěůčšžýďťňõ]/gi, LETTER = /\p{L}/gu;
  // scripts that are one language here
  const SCRIPT = [["ja", /[\p{Script=Hiragana}\p{Script=Katakana}]/gu], ["ko", /\p{Script=Hangul}/gu], ["th", /\p{Script=Thai}/gu], ["el", /\p{Script=Greek}/gu], ["he", /\p{Script=Hebrew}/gu]];
  const HAN = /\p{Script=Han}/gu;
  // Chinese: the same words written the traditional way or the simplified way
  const TRAD = new Set("們這個說時會對為來過還後點學國體開關問題話見門長車東電愛麼與廣產書買賣讓認識氣歡謝聽讀寫邊網頁華語實現發應經總從無種業樣義際區號嗎給幫項裡覺頭變邊雙歲當並親");
  const SIMP = new Set("们这个说时会对为来过还后点学国体开关问题话见门长车东电爱么与广产书买卖让认识气欢谢听读写边网页华语实现发应经总从无种业样义际区号吗给帮项里觉头变边双岁当并亲");
  const zh = (s) => { let t = 0, z = 0; for (const ch of s) { if (TRAD.has(ch)) t++; else if (SIMP.has(ch)) z++; } return t > z ? "zh-Hant" : "zh-Hans"; };
  const count = (s, re) => (s.match(re) || []).length;
  const clean = (text) => String(text || "").replace(/https?:\/\/\S+/g, " ").replace(/[@#]\S+/g, " ").replace(/[0-9_]+/g, " ")
    .replace(/[*()[\]{}<>"“”«»„:;,.!?…~/\\|+=。，、！？：；「」『』（）-]+/g, " ").replace(/[’`]/g, "'").replace(/\s+/g, " ").trim();

  // ── Firefox's spotter, when it's started ──
  let ft = null, starting = null;
  // fastText's labels that aren't the translator's own names for the language
  const SAME = { no: "nb", nn: "nb", sh: "hr", iw: "he", in: "id", fil: "tl" };
  // files: { wasm, model } (the bytes); load: the fastText script's loadFastTextModule
  function start(files, load) {
    if (ft) return Promise.resolve(true);
    if (starting) return starting;
    starting = (async () => {
      const mod = await load({ wasmBinary: files.wasm, print: () => {}, printErr: () => {} });
      mod.FS.writeFile("lid.ftz", new Uint8Array(files.model));
      const f = new mod.FastText();
      f.loadModel("lid.ftz");
      ft = f;
      return true;
    })().catch((e) => { starting = null; throw e; });
    return starting;
  }
  function spot(s, letters) {
    const v = ft.predict(s, 2, 0.0);
    let a = [0, ""], b = [0, ""];
    try { if (v.size() > 0) a = v.get(0); if (v.size() > 1) b = v.get(1); } finally { if (v.delete) v.delete(); }
    let lang = String(a[1] || "").replace("__label__", "");
    lang = SAME[lang] || lang;
    if (lang === "zh") lang = zh(s);
    const p = a[0], q = b[0];
    // (a language outside the list: the online translator can still do it, when the spotter is very sure)
    if (!LG.ok(lang)) return /^[a-z]{2,3}$/.test(lang) && p >= 0.9 && letters >= 8 ? { lang, sure: true, p, other: true } : { lang: /^[a-z]{2,3}$/.test(lang) ? lang : "", sure: false, p, other: true };
    // sure: a strong pick, or a clear one in a longer line; a line in Chinese, Japanese, Korean or Thai says a lot in
    // a few letters
    const dense = count(s, HAN) + count(s, SCRIPT[0][1]) + count(s, SCRIPT[1][1]) + count(s, SCRIPT[2][1]) >= letters / 2;
    const sure = (p >= 0.8 && letters >= 4) || (p >= 0.5 && p >= 4 * q && letters >= 12) || (dense && p >= 0.9 && letters >= 2);
    return { lang, sure, p };
  }

  function detect(text) {
    const s0 = clean(text);
    if (!s0) return { lang: "", sure: false };
    const letters = count(s0, LETTER);
    if (!letters) return { lang: "", sure: false };
    if (ft) { try { return spot(s0, letters); } catch (e) { /* the word lists, then */ } }
    for (const [lang, re] of SCRIPT) { const n = count(s0, re); if (n >= 2 && n >= letters / 2) return { lang, sure: true }; }
    const han = count(s0, HAN);
    if (han >= 2 && han >= letters / 2) return { lang: zh(s0), sure: true };
    const s = s0.toLowerCase();
    const cyr = count(s, CYR), lat = count(s, LAT);
    const toks = s.split(" ").filter(Boolean);
    const pool = cyr > lat ? ["ru", "uk", "bg"] : ["en", "de", "fr", "es", "it", "pt", "cs", "et"];
    const score = {};
    for (const k of pool) {
      let n = 0;
      for (const t of toks) if (W[k].has(t)) n++;
      if (L[k]) n += 0.5 * count(s, L[k]);
      score[k] = n;
    }
    const ranked = pool.slice().sort((a, b) => score[b] - score[a]);
    const best = ranked[0], second = ranked[1], b = score[best], c = score[second];
    // Cyrillic is never English, so one strong sign is enough; Latin needs more, and English stays English
    if (cyr > lat) return { lang: b > 0 ? best : "ru", sure: b >= 1 && b > c };
    if (toks.length < 3 || b < 2 || b < c * 1.5 + 0.5) return { lang: b > 0 ? best : "", sure: false };
    return { lang: best, sure: true };
  }
  return { detect, start, ready: () => !!ft, NAMES, LANGS: LG.CODES, zh };
});
