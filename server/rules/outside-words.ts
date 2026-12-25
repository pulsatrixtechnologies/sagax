// Whether the person's own words ask that a rule of theirs also answer what comes by email or by text, or no longer does
// (M-20261224-016): a bot then changes it at once, else it waits on a card. Only a request counts: a question about the
// setting asks for nothing, and an email or a text named for something else ("allow it and text me when done") says
// nothing of the rule. Doubt is a card.
import { normalizeWords } from "../../shared/primary-request.ts";

const CHANNEL = "(?:courriels?|e ?mails?|mails?|textos?|sms|text messages?|messages? textes?|texts?)";
const LINK = "(?:(?:par|via|by|from|over|through|for|to|pour|aux|au|a|des|de|les|the) |d')+";
const ALSO = "(?:aussi|egalement|meme|also|too|even|as well)";
/** What comes: "requests by email", "ce qui arrive par texto". */
const ASKED = "(?:(?:demandes?|requests?|messages?)(?: (?:qui|that|which))?(?: (?:arrivent|viennent|entrent|come|arrive|coming|arriving|received|sent|made|recues?|venues?|faites?|envoyees?))?|ce qui (?:arrive|vient|entre)|what (?:comes|arrives))(?: in)?";
const ANSWERS = "(?:vaut|vaille|valoir|valable|valid|repond(?:e|re)?|s'appliqu(?:e|er)|appl(?:y|ies)|answers?|works?|marche|fonctionne|counts?)";
/** The channel, as what the rule is to answer. */
const CONCERNS = new RegExp(` (?:(?:${ASKED}|${ANSWERS})(?: ${ALSO})? (?:${LINK})?${CHANNEL}|${ALSO} ${LINK}${CHANNEL}|${LINK}${CHANNEL} ${ALSO}|${LINK}${CHANNEL} (?:(?:et|ou|and|or) (?:${LINK})?${CHANNEL} )?(?:${ALSO}|requests?)|${CHANNEL} requests?)(?= )`);
const FROM_OUTSIDE = new RegExp(` ${CHANNEL} `);
const ON = / (?:activ(?:e|er|ez)|allume[rz]?|permet(?:s|tre|tez)?|autorise[rz]?|mets|mettre|mettez|fais|rends|veux|voudrais|souhaite|doit|devrait|appliquer?|etends|elargis|allow|enable|turn on|switch on|make|let|set|have|want|should|must|extend|apply) /;
const OFF = /(?: |')(?:n'|ne |pas |plus |jamais |sans |sauf |seulement |don't |dont |do not |not |never |no longer |except |only |off |desactiv|enlev|retir|remov|ferme|eteins|disable|stop|turn off)/;
/** Something else is to be sent, said or read by that channel, or it is only told of. */
const DELIVERS = / (?:because|before|after|while|when |until|unless|since|parce|avant|apres|pendant|quand|lorsque|jusqu|puisque|car |envo[iy]|ecri[st]|expedi|transmet|achemin|reponds|reply|previen|avise|notif|informe|dis |resum|summar|send|write|forward|let me know|tell|report|remind|rappel|lis |lire |read |(?:e ?mail|mail|text|sms|texte)(?:s|z)? (?:me|us|her|him|them|it|the|moi|nous|lui) )/;
const ASKS = /^ (?:(?:alors|et|mais|ok|dis|so|and|but|hey) )*(?:est ce|qu'|qu[aeio]|comment|combien|pourquoi|peut |peux|pourrais|does|do |did|is |are |can |could|would|will|should|has |why|how|what|when|where|which|who)|(?: t)? (?:repond|vaut|applique|marche|fonctionne)(?: t)? elle | (?:si|whether|if|verifie|check|regarde|explique|explain|savoir|know|wonder) /;
/** The rule of the words before: "la règle", "it". */
const THE_RULE = new RegExp(` (?:(?:la|cette|the|this|that) (?:regle|rule)(?= (?:pour |aux? |par |via |by |for |from |to |over |${ALSO} |${ANSWERS} |qu'))|qu'elle|elle|it|(?:la|le) ${ALSO}|(?:la|le) (?:pour|aux) ) ?`);
const CLAUSES = /[,;:()]|\s(?:et|puis|mais|and|then|but)\s(?!(?:(?:par|by|via|pour|for|aux?|les|the|from)\s+)*(?:courriels?|e-?mails?|textos?|sms|texts?)\b)/i;

/** `named`: whether some words name the rule. */
export function saysOutside(quote: string, message: string, ruleText: string, on: boolean, named: (words: string) => boolean): boolean {
  const rule = normalizeWords(ruleText);
  const whole = normalizeWords(message).includes(rule);
  /** Without the words of the rule itself, which say nothing of the setting: a rule about sending emails names "email" too. */
  const without = (text: string): string => {
    const words = normalizeWords(text);
    if (whole) return words.replace(rule, " ");
    const left = words.trim().split(" ");
    for (const word of rule.trim().split(" ")) { const at = left.indexOf(word); if (at >= 0) left.splice(at, 1); }
    return ` ${left.join(" ")} `;
  };
  if (!FROM_OUTSIDE.test(without(quote))) return false;
  // a refusal beside the quote counts too: nothing is turned on by words cut out of it
  if (on && OFF.test(without(message))) return false;
  const sentences = message.split(/(?<=[.!?])\s+|\n+/).filter((one) => normalizeWords(one).trim());
  return sentences.some((sentence, index) => {
    const next = sentences[index + 1] ?? "";
    if (/\?\s*$/.test(sentence) || ASKS.test(normalizeWords(sentence)) || (/\?\s*$/.test(next) && normalizeWords(next).trim().split(" ").length <= 3)) return false;
    let before = sentences[index - 1] ?? "";
    // "..., also by email" goes on with what is before it
    const clauses = sentence.split(CLAUSES).reduce<string[]>((all, one) => (all.length && new RegExp(`^ ${ALSO} `).test(normalizeWords(one)) ? [...all.slice(0, -1), `${all.at(-1)} ${one}`] : [...all, one]), []);
    return clauses.some((clause) => {
      const said = without(clause);
      const about = named(clause) || (THE_RULE.test(normalizeWords(clause)) && named(before));
      before += ` ${clause}`;
      const rest = said.replace(CONCERNS, " ");
      return about && !DELIVERS.test(rest) && (on ? rest !== said && ON.test(said) : FROM_OUTSIDE.test(said) && OFF.test(without(sentence)));
    });
  });
}
