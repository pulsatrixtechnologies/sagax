// #8605: the person's one-time answer to a returned offline proposal
// (#6581 lot 4): accept adds the marked segment and writes the notes,
// decline drops it; the bot's settings are never written here.
// The wiring lives here so server/index.ts stays at its size pin.

import { join } from "node:path";
import type { RouteHandler } from "../routes/table.ts";
import { createOfflineProposalRoutes } from "../routes/bot-offline-proposals.ts";
import { OfflineReturnStore, OFFLINE_RETURNS_FILE } from "../offline-return-store.ts";
import { acceptOfflineReturn, declineOfflineReturn, type OfflineReturnHost } from "./answerOfflineReturn.ts";

export function wireOfflineReturnRoutes(
  routes: { push(route: RouteHandler): number },
  dataDir: string,
  store: OfflineReturnHost["store"],
  canAnswerInConversation: (botId: string, threadId: string) => boolean,
): void {
  const offlineReturns = new OfflineReturnStore(join(dataDir, OFFLINE_RETURNS_FILE));
  const offlineReturnHost: OfflineReturnHost = { store, offlineReturns, canAnswerInConversation };
  routes.push(createOfflineProposalRoutes({
    accept: (botId, proposalId) => acceptOfflineReturn(offlineReturnHost, botId, proposalId),
    decline: (botId, proposalId) => declineOfflineReturn(offlineReturnHost, botId, proposalId),
  }));
}