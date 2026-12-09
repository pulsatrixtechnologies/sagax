// Small, offline language cues for call transcripts. Ambiguous or short
// input leaves the call free for the next sentence to choose.
import { VOICE_MODE_LANGUAGES } from "../../shared/voice-mode.ts";

export function foldCallText(text: string): string {
  return text.toLowerCase().normalize("NFD").replace(/\p{Mark}/gu, "").replace(/[‘’]/gu, "'").replace(/\s+/gu, " ").trim();
}

export function voiceLanguageCode(base: string, hint?: string): string | undefined {
  return VOICE_MODE_LANGUAGES.find(({ code }) => code === hint && code.split("-")[0] === base)?.code
    ?? VOICE_MODE_LANGUAGES.find(({ code }) => code.split("-")[0] === base)?.code;
}

// Function words and common question words keep a noun or a name from
// deciding on its own. Entries cover the voice catalog's Latin scripts.
// The words are listed as one text split into a Set below (the -ez test
// only reads the text of such a split), and carry no accent marks: the
// Set compares accented words after foldCallText.
const LATIN_CUES = Object.entries({
  ca: "amb com dels dones aquesta aquest podem pots pero perque setmana tenir avui que",
  cs: "muzes muzete jsem jsme ktere ktery zitra dnes moje prosim neco kdy kde podle",
  da: "hvad hvordan hvorfor med ikke hvor kan skal vil det mine meget morgen i dag",
  de: "was wie wird wann wer heute morgen das die der und ich kann kannst bitte nicht den dem mit fur mein",
  en: "what how why when where would could should can you your yours this these those the and with from have please open ticket titled about is are was were me my it tell say good morning something",
  es: "puedes podria podrias quiero tenemos por favor para las los del una unos hoy manana tarde agenda revisar como cuando donde que esta",
  fi: "mita miten miksi milloin tanaan huomenna voitko haluan minulla sinulla kylla olen ovat",
  fil: "ang mga iyong aking kayo kung para paano maaari pwede hindi bukas ngayon natin gusto",
  fr: "quel quelle quels quelles quoi pourquoi quand comment est sont je tu nous avec dans des les une cette peux peut pourrais pour sur chez pas mon mes ton tout monde bonjour merci",
  id: "apakah bisa saya kami kamu tolong tidak besok hari jadwal karena sedang ada yang dengan",
  it: "cosa dove quando come posso puoi vorrei domani oggi degli della delle nello nella grazie perche",
  ms: "adakah boleh saya awak tolong tidak esok hari jadual kerana sedang ada yang dengan",
  nl: "wat hoe waarom wanneer waar vandaag morgen kunnen kunt niet graag voor mijn jouw het een zijn met",
  pl: "czy jak kiedy gdzie dzisiaj jutro mozesz prosze chcialbym mam moje twoje jest oraz nie",
  pt: "qual quais quando onde voce voces posso pode podemos gostaria tenho hoje amanha agora uma nao meu minha",
  ro: "unde cand maine astazi poti putem vreau trebuie sunt meu mea multumesc este care pentru",
  sv: "vad hur varfor nar eftersom idag imorgon inte ocksa jag ar snalla mycket det mina och ska med",
  tr: "nasil neden ne zaman nerede bugun yarin lutfen acaba benim senin icin misin degil istiyorum",
  vi: "ban toi hom nay ngay mai chung minh khong nhung the nao xin vui long muon biet giup",
}).map(([code, words]) => ({ code, words: new Set(words.split(" ")) }));

function scriptLanguage(text: string, hint?: string): string | undefined {
  if (/(?:\p{Script=Hiragana}|\p{Script=Katakana})/u.test(text)) return "ja";
  if (/\p{Script=Han}/u.test(text)) return hint === "ja" ? "ja" : "zh";
  if (/\p{Script=Arabic}/u.test(text)) {
    if (/[پچژگ]|(?:^|\s)(?:است|هست|آیا|برای|شما|امروز|فردا)(?:\s|$)/u.test(text)) return "fa";
    if (/(?:^|\s)(?:هل|كيف|ماذا|اليوم|غدا|أنت|هذا|هذه)(?:\s|$)/u.test(text)) return "ar";
    return hint === "fa" ? "fa" : "ar";
  }
  const scripts = [
    ["bn", /\p{Script=Bengali}/u],
    ["hi", /\p{Script=Devanagari}/u],
    ["ko", /\p{Script=Hangul}/u],
    ["ru", /\p{Script=Cyrillic}/u],
    ["th", /\p{Script=Thai}/u],
  ] as const;
  return scripts.find(([, script]) => script.test(text))?.[0];
}

export function detectCallLanguage(text: string, hint?: string): string | undefined {
  const spoken = text.replace(/https?:\/\/\S+|`[^`]*`|"[^"]*"|“[^”]*”|«[^»]*»/gu, " ")
    .replace(/\b(?:titled|intitul[ée]e?|titulado|betitelt)\b.*$/iu, " ");
  const tokens = foldCallText(spoken).match(/\p{Letter}+/gu) ?? [];
  const script = scriptLanguage(spoken, hint);
  const scriptLetters = spoken.match(/[^\P{Letter}\p{Script=Latin}]/gu)?.length ?? 0;
  const latinLetters = spoken.match(/\p{Script=Latin}/gu)?.length ?? 0;
  if (script && scriptLetters >= latinLetters) {
    const longEnough = tokens.length >= 4 || (["ja", "zh", "th"].includes(script) && scriptLetters >= 6);
    return longEnough ? voiceLanguageCode(script, hint) : undefined;
  }
  if (tokens.length < 4) return undefined;
  const words = [...new Set(tokens)];
  const scores = LATIN_CUES.map(({ code, words: cues }) => ({
    code,
    score: words.filter((word) => cues.has(word)).length,
  })).sort((first, second) => second.score - first.score);
  const best = scores[0]!;
  if (best.score < 2) return undefined;
  const tied = scores.filter(({ score }) => score === best.score);
  const chosen = tied.length === 1 ? best.code : tied.find(({ code }) => code === hint?.split("-")[0])?.code;
  return chosen && voiceLanguageCode(chosen, hint);
}
