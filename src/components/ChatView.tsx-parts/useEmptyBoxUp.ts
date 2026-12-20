import { replaceComposerDraft } from "@/lib/drafts";
import { useInterfaceLayout } from "@/lib/interface-layout";
import type { Bot, Message } from "@/state/store";

/** What Up does in an empty message box (the composer's `onEditLast`):
 * Sagax's own opens the person's last message for editing, when it can be
 * edited. The list the Dots layout wears brings the previous prompt back
 * into the box instead, and edits nothing (#8717). */
export function useEmptyBoxUp(bot: Pick<Bot, "id" | "threadId" | "busy">, last: Message | undefined, lastHasAttachments: boolean, edit: (messageId: string) => void): (() => void) | undefined {
  const restores = useInterfaceLayout().chords === "dots";
  if (!last) return undefined;
  if (restores) {
    const text = last.text;
    return text ? () => replaceComposerDraft(`bot:${bot.id}:${bot.threadId}`, text) : undefined;
  }
  return !lastHasAttachments && !bot.busy && !last.id.startsWith("optimistic-") ? () => edit(last.id) : undefined;
}
