import { waitingCardFace, waitingCardKey } from "../../shared/waiting-card-groups.ts";
import type { Message } from "../store.ts";
import { waitingCardOpen } from "./waiting-card-skip.ts";

interface Host {
  openRequestCardRows?(): { threadId: string; message: Message }[];
  cardAnswererId?(bot: unknown, threadId: string, card: Message["card"]): string | undefined;
  botForApproval?(threadId: string, message: Message): { id?: string } | undefined;
}

/** D-20261212-104, D-20261213-013. An exact repeat for this recipient
 * may be quiet. Raising a request never settles another one. */
export function repeatsWaitingCard(host: Host, bot: { id: string }, threadId: string, raised: Message): boolean {
  if (!waitingCardOpen(raised.card)) return false;
  const key = (message: Message) => waitingCardKey(waitingCardFace({
    botId: bot.id, threadId, key: message.id, at: message.at, kind: message.card?.requestType ?? "options", message,
  }));
  try {
    const person = host.cardAnswererId?.(bot, threadId, raised.card);
    const wanted = key(raised);
    if (!person || !wanted) return false;
    return host.openRequestCardRows?.().some((row) => {
      const other = row.message;
      if (row.threadId !== threadId || other.id === raised.id || !waitingCardOpen(other.card)) return false;
      const owner = other.from?.botId ?? host.botForApproval?.(threadId, other)?.id;
      return owner === bot.id && host.cardAnswererId?.(bot, threadId, other.card) === person && key(other) === wanted;
    }) ?? false;
  } catch {
    return false; // Failure to read other cards must not suppress a notification.
  }
}
