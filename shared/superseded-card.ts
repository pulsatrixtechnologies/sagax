// A waiting card closed because a newer one asks the same thing
// (M-20261210-023). The sentence is the card's answerNote. An answer to
// that card is refused with the same sentence, and nothing is written.

export const SUPERSEDED_QUESTION_EN = "Replaced by a newer question";
export const SUPERSEDED_QUESTION_FR = "Remplacée par une question plus récente";

/** The line stored on the closed card, in the person's language. */
export function supersededQuestionNote(language: string | null | undefined): string {
  return typeof language === "string" && language.toLowerCase().startsWith("fr")
    ? SUPERSEDED_QUESTION_FR
    : SUPERSEDED_QUESTION_EN;
}

/** The refusal for a card closed by a newer question, or null when this
 * card was closed some other way (answered, skipped, aged out). */
export function supersededAnswerRefusal(
  card: { expired?: boolean; dismissed?: boolean; answerNote?: unknown } | null | undefined,
): string | null {
  if (!card || (!card.expired && !card.dismissed)) return null;
  const note = typeof card.answerNote === "string" ? card.answerNote.trim() : "";
  if (note === SUPERSEDED_QUESTION_EN || note === SUPERSEDED_QUESTION_FR) return note;
  return null;
}
