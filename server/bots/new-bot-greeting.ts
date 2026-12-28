// The first message a new bot says (store.createBot), in its person's
// language (#1075). Server text a person reads, so it follows their language
// preference like the rest of the app: French or English.

import type { Store } from "../store.ts";
import type { Welcome } from "./welcome.ts";
import { introTaskCard } from "../intro-tour.ts";

/** The language a new bot greets in: the first level that names one (on an
 * organization server the person's own `omb-language`, then the server's
 * language setting). Empty everywhere: English, as before. */
export function greetingLanguage(levels: readonly (string | null | undefined)[]): "fr" | "en" {
  for (const level of levels) {
    const tag = level?.trim().toLowerCase();
    if (!tag) continue;
    return tag.startsWith("fr") ? "fr" : "en";
  }
  return "en";
}

export function newBotGreeting(name: string, language: "fr" | "en"): string {
  return language === "fr"
    ? `Bonjour, je suis ${name}. Que puis-je faire pour toi ?`
    : `Hi, I'm ${name}. What would you like me to do?`;
}

export function welcomeMessages(name: string, language: "fr" | "en", welcome: Welcome) {
  const words = welcome[language];
  const task = introTaskCard(language);
  if (words?.followup) task.card = { ...task.card, subtitle: words.followup };
  const text = words?.intro?.join("\n\n") ?? newBotGreeting(name, language);
  return [{ role: "bot", kind: "text", text, ...(words?.intro || words?.followup ? { operatorWelcome: true } : {}) }, task] as const;
}

interface SeedMessage {
  operatorWelcome?: boolean;
  id: string;
  role?: string;
  kind?: string;
  text?: string;
  card?: unknown;
}

/** The first-run bot (store.seedIfEmpty) greets before any request has said
 * which language the person reads: on a web or hosted server with no saved
 * preference it greets in the server default (#2803). When the first request
 * names a language and the conversation is still exactly the untouched
 * greeting and intro card, refresh both from the current welcome file. Anything else
 * (an answered card, a reply, another message) is left as it is. */
export function seedGreetingPatches(
  messages: readonly SeedMessage[],
  name: string,
  language: "fr" | "en",
  welcome: Welcome = {},
) {
  if (messages.length !== 2) return null;
  const [greeting, card] = messages as [SeedMessage, SeedMessage];
  if (greeting.role !== "bot" || greeting.kind !== "text" || card.role !== "bot" || card.kind !== "options") return null;
  const original = (["en", "fr"] as const).find(lang =>
    (greeting.operatorWelcome || greeting.text === newBotGreeting(name, lang)) &&
    untouchedCard(card.card, introTaskCard(lang).card, greeting.operatorWelcome));
  if (!original) return null;
  const [next, task] = welcomeMessages(name, language, welcome);
  if (greeting.text === next.text && greeting.operatorWelcome === next.operatorWelcome &&
      untouchedCard(card.card, task.card)) return null;
  return {
    greeting: { id: greeting.id, text: next.text, ...(next.operatorWelcome ? { operatorWelcome: true } : {}) },
    card: { id: card.id, card: task.card },
  };
}

/** The intro card as created: same words, and no answer, dismissal or other mark. */
function untouchedCard(card: unknown, expected: { title: string; subtitle: string; options: string[] }, custom = false): boolean {
  if (!card || typeof card !== "object") return false;
  const value = card as Record<string, unknown>;
  const marked = Object.keys(value).some((key) => key !== "title" && key !== "subtitle" && key !== "options" && value[key] !== undefined);
  return !marked && value.title === expected.title && (custom || value.subtitle === expected.subtitle) &&
    JSON.stringify(value.options) === JSON.stringify(expected.options);
}

export function refreshSeedGreeting(
  store: Pick<Store, "messagesTail" | "patchMessage">,
  bot: { threadId: string; name: string },
  language: "fr" | "en",
  welcome: Welcome,
): void {
  const tail = store.messagesTail(bot.threadId, 2);
  if (tail.hasMore) return;
  const patches = seedGreetingPatches(tail.messages, bot.name, language, welcome);
  if (patches) {
    store.patchMessage(bot.threadId, patches.greeting.id, { text: patches.greeting.text, operatorWelcome: patches.greeting.operatorWelcome });
    store.patchMessage(bot.threadId, patches.card.id, { card: patches.card.card });
  }
}
