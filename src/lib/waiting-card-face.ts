// Faces for the client lists that are not the wire item: the pinned row
// (its live message can be newer than the served copy) and a task sheet
// (a sub-agent's question never folds under the parent's). Both hand the
// card's message to the one shared reader: the rule itself is
// shared/waiting-card-groups.ts and has no second copy here.
import type { PinnedItem } from "@/lib/pending-question";
import type { WaitingItem } from "@/lib/use-waiting-cards";
import { waitingCardFace, type WaitingCardFace } from "../../shared/waiting-card-groups";

export function pinnedWaitingFace(item: PinnedItem): WaitingCardFace {
  const message = item.kind === "other" ? item.item.message : item.kind === "approval" ? item.pending.message : item.message;
  const served = item.item;
  return waitingCardFace({ key: item.key, at: served.at, botId: served.botId, threadId: served.threadId, kind: served.kind, message });
}

export function taskWaitingFace(item: Extract<WaitingItem, { kind: "approval" | "question" }>): WaitingCardFace {
  const message = item.kind === "approval" ? item.pending.message : item.message;
  return waitingCardFace({ key: message.id, at: message.at, botId: item.botId, threadId: item.threadId, kind: item.kind, scope: item.from ?? "", message });
}
