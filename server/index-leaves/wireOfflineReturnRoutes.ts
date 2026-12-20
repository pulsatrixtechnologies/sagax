// #8605: the person's one-time answer to a returned offline proposal
// (#6581 lot 4): accept adds the marked segment and writes the notes,
// decline drops it; the bot's settings are never written here.
// The wiring lives here so server/index.ts stays at its size pin.

import { createReconnectRoute } from "../routes/offline-reconnect.ts";
import { listenForOfflineReturn, type OfflineDesktop } from "../offline-reconnect.ts";
import type { BotOfflineBriefRouteDeps } from "../routes/bot-offline-brief.ts";
import type { Store } from "../store.ts";
import type { RouteHandler } from "../routes/table.ts";
import { createOfflineProposalRoutes } from "../routes/bot-offline-proposals.ts";
import { offlineReturnStore } from "../offline-return-store.ts";
import { acceptOfflineReturn, declineOfflineReturn, type OfflineReturnHost } from "./answerOfflineReturn.ts";

export function wireOfflineReturnRoutes(
  routes: { push(route: RouteHandler): number },
  dataDir: string,
  store: Store,
  canAnswerInConversation: (botId: string, threadId: string) => boolean,
  owns: BotOfflineBriefRouteDeps["owns"],
  desktop?: OfflineDesktop,
): void {
  const offlineReturns = offlineReturnStore(dataDir);
  if (desktop) listenForOfflineReturn(desktop, store);
  routes.push(createReconnectRoute(owns, offlineReturns));
  const offlineReturnHost: OfflineReturnHost = { store, offlineReturns, canAnswerInConversation };
  routes.push(createOfflineProposalRoutes({
    accept: (botId, proposalId) => acceptOfflineReturn(offlineReturnHost, botId, proposalId),
    decline: (botId, proposalId) => declineOfflineReturn(offlineReturnHost, botId, proposalId),
  }));
}