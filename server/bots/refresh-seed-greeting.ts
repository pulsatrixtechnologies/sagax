import type { Store } from "../store.ts";
import type { Welcome } from "./welcome.ts";
import { seedGreetingPatches } from "./new-bot-greeting.ts";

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
