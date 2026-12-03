// The sentences an image generation gives a person when it cannot happen,
// in the person's language (#5223, expected 5). The reason is computed
// server-side (`code`: credits, a refused credential, the network); the
// words come from the app's locale catalogs through the server's one way of
// saying a line (server/people/person-words.ts), so the chat's image and
// the avatar say the same thing and neither keeps English of its own.
import { COMPUTER_REFUSED_KEY } from "../../shared/desktop-local-models.ts";
import { personWord, type PersonLanguage } from "../people/person-words.ts";

export type ImageLanguage = PersonLanguage;

/** The same source names as Settings, in the language of the person. */
export function imageProviderLabel(source: { provider: string; label?: string }, language: ImageLanguage = "en"): string {
  if (source.provider === "computer") return personWord(language, "providers.payer.computer");
  if (source.provider === "custom") return personWord(language, "imageGen.provider.custom");
  return source.label || (source.provider === "xai" ? "xAI" : "OpenAI");
}

export type ImageWord =
  | "genTimeout" | "editTimeout" | "genUnreachable" | "editUnreachable"
  | "credits" | "accountRefused" | "keyRefused" | "genFailed" | "editFailed"
  | "noImage" | "needsBase64" | "invalidData" | "tooLarge" | "unreadable"
  | "noProvider" | "computerFallback" | "notSaved" | "noOwner" | "payerDisabled" | "orgXaiNotGiven"
  | "avatarRealPerson" | "avatarNeedsOpenai" | "avatarNeedsXai" | "avatarNeedsCustom"
  | "avatarTimeout" | "avatarTooLarge" | "avatarUnreadable" | "avatarInvalidResponse"
  | "avatarNeedsBase64" | "avatarInvalidData" | "avatarOversized";

/** One image sentence in this language. A caller that knows no person (a
 * test, a direct call) reads English, the catalog's source. */
export function imageWord(language: ImageLanguage | undefined, word: ImageWord, vars?: Readonly<Record<string, string | number>>): string {
  return personWord(language ?? "en", `image.error.${word}`, vars);
}

/** The use of the computer was refused (a declined card, or Never allow): the
 * one sentence the voice and the model proxy say too. */
export function computerRefusedWord(language: ImageLanguage | undefined): string {
  return personWord(language ?? "en", COMPUTER_REFUSED_KEY);
}
