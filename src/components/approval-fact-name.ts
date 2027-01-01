import { t } from "@/lib/i18n";
import { en, type LocaleKey } from "@/locales";

/** An argument's name as the card reads it: the catalog's words for the
 * common ones, else the tool's own name with its separators opened. */
export function factName(key: string): { text: string; known: boolean } {
  const id = `approval.fact.${key.replace(/[_-]+(\w)/g, (_match, next: string) => next.toUpperCase())}`;
  return Object.hasOwn(en, id)
    ? { text: t(id as LocaleKey), known: true }
    : { text: key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]/g, " "), known: false };
}

/** The row that names the sender of an email: its menu, when there is one,
 * stands in place of the address. */
export const isSenderFact = (name: { text: string }) => name.text === factName("from").text;
