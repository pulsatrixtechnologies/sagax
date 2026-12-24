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

  const unread = via === "call" ? null : cardNotRead(host, threadId, requestId, { behavior, shown });
  if (unread) return unread;
  let settled: { status: number; body: Record<string, unknown> } | null = null;
  await host.answeringCardAs(auth, threadId, requestId, async () => {
    settled = await host.finishBotAct(threadId, requestId, behavior, auth, rule, shownOfCard(host, threadId, via === "call"));
  }, via);
  return settled ?? { status: 409, body: { error: "The request is no longer open." } };

}
  return settleBotActCard;
}
