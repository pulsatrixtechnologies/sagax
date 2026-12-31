// @ts-nocheck
/** cardRequesterKey (#1388). Pure move from server/index.ts. */
import { roomCardAsker } from "../turns/room-work-asker.ts";
export type Host = Record<string, any>;

export function createCardRequesterKey(getHost: () => Host): any {
function cardRequesterKey(threadId: string, requestId: string) {
  const host = getHost();

  const thread = host.store.messagesFor(threadId);
  const index = thread.findIndex((message) => message.card?.requestId === requestId);
  if (index < 0) return undefined;
  const card = thread[index]!;
  // the card's own work, else (it names nobody) the last person who wrote before it
  const asker = roomCardAsker(host, threadId, card);
  if (asker) return asker;
  return host.linePersonKey(card.requestMessageId
    ? thread.find((message) => message.id === card.requestMessageId)
    : thread.slice(0, index).findLast((message) => message.role === "user"));

}
  return cardRequesterKey;
}
