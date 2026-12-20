// A model chosen in the message box of a layout whose reference keeps one
// model per conversation (src/lib/interface-layout.ts, `composer.modelChange`,
// #8701): once the conversation holds a message, the change opens a new
// conversation, the same one New chat (/clear) opens, and the words in the
// box follow it there. Before the first message the model changes in place.
// The model itself is written as everywhere else (the bot's, #2106).
import type { Bot } from "@/state/store";
import { useStoreDispatch } from "@/state/store-selector";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { useShowThreads } from "@/lib/thread-preferences";
import { startNewChatFrom } from "../Composer.tsx-parts/useComposerDraft";

/** What follows a model change made in the box (`inBox`): nothing, or the new conversation. */
export function useModelChangeChat(bot: Bot, inBox: boolean): (() => void) | undefined {
  const dispatch = useStoreDispatch();
  const opensChat = useInterfaceLayout().composer.modelChange === "newChat";
  const showThreads = useShowThreads();
  if (!inBox || !opensChat || !bot.id) return undefined;
  return () => {
    // With threads, the current thread's own messages say it; in the one
    // conversation, New chat itself reuses a topic nothing was sent in.
    if (showThreads && bot.messages.length === 0) return;
    startNewChatFrom(dispatch, bot, `bot:${bot.id}:${bot.threadId}`, showThreads);
  };
}
