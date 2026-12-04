/** #5025: a word of these, whole (accents included), never inside another. */
const wholeWords = (body: string, flags = "iu") => new RegExp(`(?<![\\p{L}\\p{N}])(?:${body})(?![\\p{L}\\p{N}])`, flags);
const CARD_WORD = "cartes?|cards?";
/** Up to `n` words in a row, never across a mark (",", ":", "."). */
const wordsUpTo = (n: number) => `(?:\\s+[\\p{L}\\p{N}'\u2019-]+){0,${n}}?\\s+`;
/** #5025: the card was there before this turn ("A card is
 * already waiting", "déjà une carte", "la carte attend toujours", "the
 * card from the previous run", "la carte précédente"). */
const CARD_ALREADY_THERE = wholeWords([
  `(?:${CARD_WORD})${wordsUpTo(4)}(?:already\\s+(?:waiting|waits|open|pending|there|up|shown|posted|sent|displayed|raised|drawn|out)|déjà\\s+(?:en attente|affichée?s?|envoyée?s?|ouverte?s?|là|présentée?s?|montrée?s?)|attend(?:ent)?\\s+(?:déjà|encore|toujours)|still\\s+(?:waiting|waits|open|pending|there|up)|(?:encore|toujours)\\s+(?:en attente|affichée?s?|ouverte?s?|là)|exists|existe(?:nt)?)`,
  `(?:cartes?)\\s+(?:précédente?s?|existante?s?|d'avant|de plus tôt|du (?:tour|run|message) précédent)`,
  `(?:cards?)\\s+(?:from|of)\\s+(?:the\\s+)?(?:earlier|previous|last)\\s+(?:run|turn|message)`,
  `(?:already|déjà|earlier|previous|existing|précédente?|existante?)(?:\\s+[\\p{L}'\u2019-]+){0,2}?\\s+(?:${CARD_WORD})`,
].join("|"));
/** #5025: the card told as a past event ("a card was posted", "la
 * carte a été affichée"): a report, never one shown now. */
const CARD_TOLD_PAST = wholeWords(`(?:${CARD_WORD})${wordsUpTo(3)}(?:was|were|has been|have been|had been|a été|ont été|avait été|avaient été|était|étaient)\\s+(?:[\\p{L}'\u2019-]+\\s+)?(?:posted|shown|displayed|sent|raised|drawn|created|affichée?s?|envoyée?s?|présentée?s?|montrée?s?|publiée?s?|créée?s?)`);
/** #5025: the card waits on someone else, named ("waiting for
 * Ada", "attend le GO de Nimbus"): the bot reports it, it shows nothing to
 * the person it speaks to. Case matters (the name's capital). */
const CARD_FOR_SOMEONE_ELSE = new RegExp(`(?<![\\p{L}\\p{N}])(?:[Cc]artes?|[Cc]ards?)${wordsUpTo(4)}(?:[Ww]ait(?:ing|s)?\\s+(?:for|on)|attend(?:ent)?(?:\\s+(?:le|la|les)\\s+(?:GO|OK|accord|feu vert|réponse)\\s+(?:de|d'))?|en attente (?:de|d'|du GO de))\\s*(?!(?:[Yy]ou|[Yy]our|toi|vous|ton|ta|tes|votre|vos|te)(?![\\p{L}\\p{N}]))(?:\\p{Lu}[\\p{L}\\p{N}]*|him|her|them|lui|elle|eux)(?![\\p{L}\\p{N}])`, "u");
/** #5025: the bot says why it draws no card ("A second card would
 * duplicate it", "pas besoin d'une autre carte"): nothing is claimed. */
const CARD_NOT_AGAIN = wholeWords([
  `(?:${CARD_WORD})${wordsUpTo(4)}(?:duplicat\\w*|doublon\\w*|en double|doubler\\w*|ferai\\w* double emploi)`,
  `(?:duplicat\\w*|doublon\\w*|en double)${wordsUpTo(4)}(?:${CARD_WORD})`,
  `(?:no|not|never|won't|wouldn't|don't|didn't|without|pas|aucune|jamais|sans)${wordsUpTo(4)}(?:second|another|new|other|extra|deuxième|seconde|autre|nouvelle)\\s+(?:${CARD_WORD})`,
].join("|"));

/** The bot's final words say a card or a choice is on the person's screen
 * (French or English): "La carte est affichée", "I've shown you a card",
 * "the approval card is waiting for you". #5025: only a card it
 * announces for the person now. Words that speak of a card already there,
 * from earlier, told as a past event, waiting on someone else, or that say
 * why no second card is drawn ("A card is already waiting for Ada. A
 * second card would duplicate it.") claim nothing: the server drew the
 * very duplicate the bot meant to avoid. */
export function routineClaimsCard(output: string | undefined): boolean {
  if (!output) return false;
  const text = output.normalize("NFC");
  const sentences = text.split(/(?<=[.!?])\s+|\n+/);
  if (sentences.some((sentence) => CARD_NOT_AGAIN.test(sentence))) return false;
  return sentences.some((sentence) => routineSentenceClaimsCard(sentence)
    && !CARD_ALREADY_THERE.test(sentence) && !CARD_TOLD_PAST.test(sentence) && !CARD_FOR_SOMEONE_ELSE.test(sentence));
}

/** #5025: the card handed over in words ("Voici la carte :",
 * "Here is your approval card:"), an announcement made now. */
const CARD_HANDED_OVER = wholeWords(`(?:voici|voilà|here's|here is|here are)\\s+(?:(?:la|ta|une|votre|vos|les|tes|ma|the|your|a|an|my)\\s+)?(?:[\\p{L}'\u2019-]+\\s+)?(?:${CARD_WORD})`);

function routineSentenceClaimsCard(sentence: string): boolean {
  return /\b(?:carte|card)s?\b[^.\n]{0,60}\b(?:affich|montr|présent|envoy|shown|displayed|posted|waiting|on your screen|en attente|t'attend|vous attend)/i.test(sentence)
    || /\b(?:affich|montr|présent|show|display|post)\w*\b[^.\n]{0,30}\b(?:une|la|ta|a|the|an|your)\s+(?:\w+\s+)?(?:carte|card)\b/i.test(sentence)
    || CARD_HANDED_OVER.test(sentence);
}

/** #5025: the words ask the person something: a question, or a
 * request made to them ("Confirme l'envoi.", "J'ai besoin de ton GO", "I
 * need your approval"). A claimed card whose words ask nothing and list no
 * choice carries no decision, so it draws no card. */
const ROUTINE_REQUEST_LEAD = wholeWords("(?:please\\s+|svp\\s+|s'il te plaît,?\\s+|merci de\\s+)?(?:confirm|choose|pick|approve|reply|answer|decide|tell me|let me know|confirme|confirmez|choisis|choisissez|réponds|répondez|décide|décidez|approuve|approuvez|valide|validez|dis-moi|dites-moi|indique-moi|indiquez-moi)");
const ROUTINE_REQUEST_ANYWHERE = wholeWords("merci de (?:confirmer|choisir|répondre|décider|approuver|valider|me dire)|(?:I|we) need your|need your (?:go|ok|approval|answer|decision|choice|reply)|(?:waiting|wait) for your (?:go|ok|approval|answer|decision|choice|reply)|j'ai besoin de (?:ton|votre|ta)|il me faut (?:ton|votre|ta)|(?:j'attends|en attente de) (?:ton|votre|ta) (?:GO|OK|accord|feu vert|approbation|choix|réponse|décision)");
function routineWordsAsk(text: string): boolean {
  const plain = text.normalize("NFC").replace(/\*\*|__|`/g, "");
  if (/\?(?=[\s»")\]*_]|$)/.test(plain)) return true;
  if (ROUTINE_REQUEST_ANYWHERE.test(plain)) return true;
  // a request opens its sentence (after a list mark): "Confirme l'envoi."
  return plain.split(/(?<=[.!?:;])\s+|\n+/)
    .some((sentence) => ROUTINE_REQUEST_LEAD.exec(sentence.replace(/^\s*(?:(?:[-*\u2022]|\d{1,2}[.)])\s+)?/, ""))?.index === 0);
}

/** #2939: the line just before a list offers its items as choices ("choisis :",
 * "Which one?", "La carte est affichée :"), unlike a summary heading ("Résumé:"). */
const CLAIMED_CARD_CHOICE_LEAD = /\b(?:choisi\w*|choix|options?|veux-tu|voulez-vous|préfères|préférez|souhaites|souhaitez|lequel|laquelle|lesquels|choose|pick|select|which|would you|do you want)\b|\?\s*:?\s*$/i;

/** #2939: a line that introduces the card and opens a list ("Voici la carte
 * de confirmation :", "Here is the card:") offers that list as its options. */
const CLAIMED_CARD_LEAD_INTRO = /\b(?:carte|card)s?\b[^\n]*:\s*$/i;

/** 2026-11-08 (QA 0.8.66 F4): the question card drawn for a card the bot
 * announced without drawing it. It carries the bot's own words; the choices
 * are the ones the bot listed (bullets or numbers), else go on or stop, in
 * the bot's language. #2939: only a list the bot offers as choices (the line
 * before it asks to choose, or announces the card); a summary list of what
 * it did stays in the question, never a choice. #5025: null when
 * the words list no choice and ask nothing (routineWordsAsk): a card must
 * carry a real decision. */
export function routineClaimedCardChoice(claim: string): { title: string; question: string; options: string[] } | null {
  const text = claim.normalize("NFC").replace(/\r\n?/g, "\n").trim();
  const lines = text.split("\n");
  const itemOf = (line: string) => /^\s*(?:[-*\u2022]|\d{1,2}[.)])\s+(.+?)\s*$/.exec(line)?.[1]?.replace(/\*\*/g, "").trim();
  let listed: string[] = [];
  let taken = new Set<number>();
  for (let i = 0; i < lines.length;) {
    if (!itemOf(lines[i]!)) { i++; continue; }
    const block: number[] = [];
    let j = i;
    for (; j < lines.length && itemOf(lines[j]!); j++) block.push(j);
    let lead = i - 1;
    while (lead >= 0 && !lines[lead]!.trim()) lead--;
    const leadLine = lead >= 0 ? lines[lead]! : "";
    const offered = CLAIMED_CARD_CHOICE_LEAD.test(leadLine) || routineClaimsCard(leadLine) || CLAIMED_CARD_LEAD_INTRO.test(leadLine);
    const items = block.map((index) => itemOf(lines[index]!)!);
    // The last offered list wins: the choices sit after the bot's account.
    if (offered && items.length >= 2 && items.every((item) => item.length <= 120)) {
      listed = items.slice(0, 6);
      taken = new Set(block.slice(0, 6));
    }
    i = j;
  }
  const rest = lines.filter((_, index) => !taken.has(index));
  const french = routineWordsAreFrench(text);
  const asks = listed.length >= 2 ? [] : routineAsksInText(text);
  // #5025: no choice listed, none in words, nothing asked: no
  // decision to carry, so no card (never a bare go on or stop); the words
  // stay the run's report.
  if (listed.length < 2 && asks.length !== 1 && !routineWordsAsk(text)) return null;
  // #4205: one ask with its choices in words ("Approuver ou refuser ?")
  // offers those choices, never a generic go on or stop.
  const options = listed.length >= 2 ? listed : asks.length === 1 ? asks[0]!.options : french ? ["Continuer", "Arrêter ici"] : ["Continue", "Stop here"];
  // #4205: the whole question, its lines kept; the card folds a long one
  // behind its own "show full question", nothing is cut here.
  const question = routineQuestionText(listed.length >= 2 ? rest.join("\n") : text) || (french ? "Comment veux-tu continuer?" : "How should I go on?");
  return { title: "Your bot has a question", question, options };
}

/** #4205: the cards drawn for a run's final words: one per separate ask
 * the words hold (each item ending on its choices in words), else the one
 * card of routineClaimedCardChoice, or none when the words ask nothing
 * (#5025). */
export function routineClaimedCardChoices(claim: string): Array<{ title: string; question: string; options: string[] }> {
  const asks = routineAsksInText(claim);
  if (asks.length >= 2) return asks.map((ask) => ({ title: "Your bot has a question", ...ask }));
  const one = routineClaimedCardChoice(claim);
  return one ? [one] : [];
}

/** The run's waiting line for those cards (as awaitsPerson words it). */
export const routineClaimedCardWaiting = (choice: { question: string } | ReadonlyArray<{ question: string }>) => {
  const choices: ReadonlyArray<{ question: string }> = Array.isArray(choice) ? choice : [choice as { question: string }];
  const first = (choices[0]?.question ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
  return choices.length > 1 ? `Waiting for your answers to ${choices.length} questions: ${first}` : `Waiting for your answer: ${first}`;
};

const routineWordsAreFrench = (text: string) => /\b(?:carte|je|tu|vous|veux|choix|affich\w*|voici)\b/i.test(text);

/** A question's text for its card: whole, spaces tidied, its lines and
 * paragraphs kept (the card draws them), bold markers dropped. */
function routineQuestionText(text: string): string {
  return text.normalize("NFC").replace(/\r\n?/g, "\n").replace(/\*\*/g, "")
    .split("\n").map((line) => line.replace(/(\S)[ \t\u00a0]+/g, "$1 ").trimEnd()).join("\n")
    .replace(/\n{3,}/g, "\n\n").trim();
}

/** A list item or a heading opens an item of the bot's words. */
const ASK_ITEM_START = /^\s*(?:[-*\u2022]|\d{1,3}[.)]|#{1,6})\s+/;
/** The first words of a question that is not a list of choices ("Do I
 * approve or refuse?", "Veux-tu A ou B ?"): that ask keeps no choices. */
const ASK_NOT_CHOICES = /^(?:should|shall|do|does|did|can|could|would|will|is|are|may|which|what|how|dois|doit|veux|voulez|peux|pouvez|est-ce|faut|quel\w*|comment)\b/i;
/** Where the words before a line's choices end. */
const ASK_CHOICES_LEAD = [". ", "! ", "? ", ": ", "; ", "(", "[", " \u2014 ", " \u2013 ", " - ", "\u00a0: "];

/** The choices a line ends on, in words: "Approuver, Refuser, Corriger ou
 * Toujours permettre ?", "(Approve, Refuse or Correct?)". Two to six short
 * answers joined by commas and a last "or" / "ou"; else null. */
function routineChoicesOfLine(line: string): string[] | null {
  const plain = line.replace(/\*\*|__|`/g, "").replace(/[\s)\]*_]+$/, "").trimEnd();
  if (!plain.endsWith("?")) return null;
  const body = plain.replace(/[\s\u00a0]*\?$/, "");
  const cut = Math.max(0, ...ASK_CHOICES_LEAD.map((mark) => {
    const at = body.lastIndexOf(mark);
    return at < 0 ? -1 : at + mark.length;
  }));
  const tail = body.slice(cut).replace(ASK_ITEM_START, "").trim();
  if (!/\s(?:or|ou)\s/i.test(tail)) return null;
  const options = tail.split(/\s*,\s*|\s+(?:or|ou)\s+/i).map((option) => option.trim().replace(/[.\s]+$/, "")).filter(Boolean);
  if (options.length < 2 || options.length > 6 || new Set(options.map((option) => option.toLowerCase())).size !== options.length) return null;
  if (ASK_NOT_CHOICES.test(options[0]!)) return null;
  if (options.some((option) => option.length > 40 || option.split(/\s+/).length > 4)) return null;
  return options.map((option) => option.charAt(0).toUpperCase() + option.slice(1));
}

/** #4205: the separate asks of a bot's words. A routine that leaves several
 * items to decide, each ending on its choices in words, gets one card per
 * item with its own choices, never one long text to answer by typing.
 * Each ask's question is its item whole (from the item's first line to the
 * line with its choices); words before the first item and after the last
 * stay in the run's report. */
export function routineAsksInText(text: string): Array<{ question: string; options: string[] }> {
  const lines = text.normalize("NFC").replace(/\r\n?/g, "\n").split("\n");
  const ends = lines.flatMap((line, index) => {
    const options = routineChoicesOfLine(line);
    return options ? [{ index, options }] : [];
  });
  if (!ends.length) return [];
  const firstNonBlank = (from: number) => {
    let at = from;
    while (at < lines.length && !lines[at]!.trim()) at++;
    return at;
  };
  // The first item starts the way the second does: on its list item or
  // heading when the items are such, else at its own paragraph.
  const first = ends[0]!.index;
  const second = ends.length > 1 ? firstNonBlank(first + 1) : -1;
  let start = first;
  if (second >= 0 && ASK_ITEM_START.test(lines[second]!)) {
    while (start > 0 && !ASK_ITEM_START.test(lines[start]!)) start--;
    if (!ASK_ITEM_START.test(lines[start]!)) start = first;
  }
  if (!ASK_ITEM_START.test(lines[start]!)) {
    while (start > 0 && lines[start - 1]!.trim()) {
      start--;
      if (ASK_ITEM_START.test(lines[start]!)) break;
    }
  }
  const asks: Array<{ question: string; options: string[] }> = [];
  let from = start;
  for (const end of ends) {
    const question = routineQuestionText(lines.slice(from, end.index + 1).join("\n"));
    if (question) asks.push({ question, options: end.options });
    from = firstNonBlank(end.index + 1);
  }
  return asks;
}
