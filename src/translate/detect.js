// (v0.15) Which language a chat line is in, for the eleven the translator knows (English, and the ten it turns into
// and out of English). Small on purpose: common little words, and the letters only some languages use. It only says a
// language when it's fairly sure, since a wrong guess would "translate" a line that didn't need it; short English
// chat ("ok", "lol", "hi!") is left alone. Used by the chat panel (window.BccDetect) and the tests (require).
(function (root, make) {
  const api = make();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.BccDetect = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const NAMES = {
    en: "English", de: "German (Deutsch)", fr: "French (Français)", es: "Spanish (Español)", it: "Italian (Italiano)", pt: "Portuguese (Português)",
    cs: "Czech (Čeština)", et: "Estonian (Eesti)", ru: "Russian (Русский)", uk: "Ukrainian (Українська)", bg: "Bulgarian (Български)",
  };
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
  const CYR = /[\u0400-\u04ff]/g, LAT = /[a-zà-ÿœřěůčšžýďťňõ]/gi;

  function detect(text) {
    let s = String(text || "").toLowerCase()
      .replace(/https?:\/\/\S+/g, " ").replace(/[@#]\S+/g, " ").replace(/[0-9_]+/g, " ").replace(/[*()[\]{}<>"“”«»„:;,.!?…~/\\|+=-]+/g, " ")
      .replace(/[’`]/g, "'").replace(/\s+/g, " ").trim();
    if (!s) return { lang: "", sure: false };
    const cyr = (s.match(CYR) || []).length, lat = (s.match(LAT) || []).length;
    const toks = s.split(" ").filter(Boolean);
    const pool = cyr > lat ? ["ru", "uk", "bg"] : ["en", "de", "fr", "es", "it", "pt", "cs", "et"];
    const score = {};
    for (const k of pool) {
      let n = 0;
      for (const t of toks) if (W[k].has(t)) n++;
      if (L[k]) n += 0.5 * (s.match(L[k]) || []).length;
      score[k] = n;
    }
    const ranked = pool.slice().sort((a, b) => score[b] - score[a]);
    const best = ranked[0], second = ranked[1], b = score[best], c = score[second];
    // Cyrillic is never English, so one strong sign is enough; Latin needs more, and English stays English
    if (cyr > lat) return { lang: b > 0 ? best : "ru", sure: b >= 1 && b > c };
    if (toks.length < 3 || b < 2 || b < c * 1.5 + 0.5) return { lang: b > 0 ? best : "", sure: false };
    return { lang: best, sure: true };
  }
  return { detect, NAMES, LANGS: Object.keys(NAMES) };
});
