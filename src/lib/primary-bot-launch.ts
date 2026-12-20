// Interface layouts, lot D4a (M-20261217-036, #8348): the `rounds` top is Claude
// Duet's one thread, so the window that wears it opens the person's own
// Primary Bot once, at launch (or when the person puts the layout on); after
// that the person goes where they like and nothing pulls them back. The other
// layouts keep the conversation open last (src/lib/last-conversation.ts).
// The choice waits for the snapshot and for the person's identity, and only
// lands on a bot the sidebar lists (src/lib/selection-fallback.ts).
import { useEffect } from "react";
import { openBotConversationActions } from "@/components/thread-home";
import { isViewersPrimaryBot } from "./primary-bot";
import { botListedInSidebar } from "./selection-fallback";
import { useShowThreads } from "./thread-preferences";
import { viewerActorId } from "./viewer";
import type { AppState, Bot } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";

let launched = false;

/** Tests only: a fresh window. */
export function resetPrimaryBotLaunchForTests(): void {
  launched = false;
}

/** The bot to open, once the window knows enough to choose: undefined while
 * it does not, null when there is nothing to open. */
export function primaryBotAtLaunch(state: Pick<AppState, "hydrated" | "config" | "bots" | "sidebarHiddenKeys">): Bot | null | undefined {
  if (!state.hydrated || !state.config) return undefined;
  const viewer = viewerActorId(state.config);
  return state.bots.find((bot) => isViewersPrimaryBot(bot, viewer) && botListedInSidebar(bot, state.sidebarHiddenKeys)) ?? null;
}

export function useOpenPrimaryBotAtLaunch(active: boolean): void {
  const dispatch = useStoreDispatch();
  const showThreads = useShowThreads();
  const target = useStoreSelector((state) => (active && !launched ? primaryBotAtLaunch(state) : undefined));
  const selectedId = useStoreSelector((state) => state.selectedId);
  useEffect(() => {
    if (!active || launched || target === undefined) return;
    launched = true;
    if (target && target.id !== selectedId) for (const action of openBotConversationActions(target, showThreads)) dispatch(action);
  }, [active, target, selectedId, showThreads, dispatch]);
}
