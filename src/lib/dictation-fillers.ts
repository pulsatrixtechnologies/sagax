import { heardLanguage, stripUploadFillers } from "../../shared/voice-mode";

// Require two different grammatical cues. Neither the hesitation itself
// nor the interface language is evidence of what the person is saying.
// "was" and "will" also occur together in German. A pair of weak
// cues alone must never erase real words ("Was will er um acht Uhr?").
const ENGLISH = new Set("the this that these those is are were i'm we you they he she my your our please can could would should have has don't let's it's and with for from".split(" "));
const WEAK_ENGLISH = new Set(["was", "will", "it", "i", "to"]);
const FRENCH = new Set("je tu il elle on nous vous ils elles les des une du au aux est suis sont avec dans pour que qui pas veux peux viens faut va c'est ça".split(" "));

function sentenceLanguage(sentence: string): string | undefined {
  const words = new Set(sentence.toLowerCase().replaceAll("’", "'").match(/\p{L}+(?:'\p{L}+)*/gu));
  let en = 0;
  let weak = 0;
  let fr = 0;
  for (const word of words) {
    if (ENGLISH.has(word)) en++;
    if (WEAK_ENGLISH.has(word)) weak++;
    if (FRENCH.has(word)) fr++;
  }
  if (en > 0 && en + weak >= 2 && !fr) return "en";
  if (fr >= 2 && !en) return "fr";
  return undefined;
}

export function cleanDictation(text: string, picked: string, announced?: string): string {
  const language = heardLanguage({ picked, announced });
  if (picked !== "auto" || language) return stripUploadFillers(text, language);
  // A cumulative partial replaces the last hypothesis. Recompute from its
  // words alone, never vote on repeated partials or rewrite prior sentences.
  return text.split(/(?<=[.!?…])(?=\s)|(?=\n)/u).map((sentence) => {
    const gap = sentence.match(/^\s*/u)?.[0] ?? "";
    return gap + stripUploadFillers(sentence, sentenceLanguage(sentence));
  }).join("").trim();
}
