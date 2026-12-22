// The words /feedback shows the person (#3299), from the app's own catalog:
// French (with « tu ») for a French reader, English otherwise.
import en from "../../src/locales/en.json" with { type: "json" };
import fr from "../../src/locales/fr.json" with { type: "json" };
import type { FeedbackLanguage } from "./flow.ts";

export type FeedbackTextKey =
  | "feedback.server.detailQuestion"
  | "feedback.server.previewIntro"
  | "feedback.server.similarIntro"
  | "feedback.server.previewTitle"
  | "feedback.server.destination.public"
  | "feedback.server.destination.private"
  | "feedback.server.destination.unknown"
  | "feedback.server.privateInstead"
  | "feedback.server.previewSubtitle.public"
  | "feedback.server.previewSubtitle.private"
  | "feedback.server.previewSubtitle.unknown"
  | "feedback.server.checkAgain";

const CATALOGS: Readonly<Record<FeedbackLanguage, Readonly<Record<string, string>>>> = { en, fr };

export function feedbackText(lang: FeedbackLanguage, key: FeedbackTextKey, vars: Readonly<Record<string, string>> = {}): string {
  const text = CATALOGS[lang][key] ?? CATALOGS.en[key] ?? key;
  return text.replace(/\{(\w+)\}/g, (all, name: string) => vars[name] ?? all);
}
