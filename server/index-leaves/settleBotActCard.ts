// @ts-nocheck
/** settleBotActCard (#1388). Pure move from server/index.ts. */
import { cardNotRead, shownOfCard } from "../approvals/aimed-answer.ts";
export type Host = Record<string, any>;

export function createSettleBotActCard(getHost: () => Host): any {
async function settleBotActCard(
  auth: RequestAuth,
  threadId: string,
  requestId: string,
  behavior: string,
  via?: "call",
  rule?: "allow",
  /** What the answer says was shown of the card's text, in characters. */
  shown?: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const host = getHost();

  // a yes that does not say it showed the whole card is taken once, as it ever was: it makes nothing the person's word
  // and keeps no "always"
  const unread = via !== "call" && cardNotRead(host, threadId, requestId, { behavior, shown });
  let settled: { status: number; body: Record<string, unknown> } | null = null;
  await host.answeringCardAs(auth, threadId, requestId, async () => {
    settled = await host.finishBotAct(threadId, requestId, behavior, auth, unread ? undefined : rule, shownOfCard(host, threadId, via === "call", unread));
  }, via);
  // "Always allow" that kept nothing: the receipt says so (D-20261226-002)
  if (unread && rule && settled && settled.status < 400) {
    const row = host.store.messagesFor(threadId).find((message: any) => message.card?.requestId === requestId);
    if (row?.card?.answered === "allow") host.store.patchMessage(threadId, row.id, { card: { ...row.card, ruleKept: false } });
  }
  return settled ?? { status: 409, body: { error: "The request is no longer open." } };

}
  return settleBotActCard;
}
