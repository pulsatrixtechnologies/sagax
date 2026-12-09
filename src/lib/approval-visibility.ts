import { use, useLayoutEffect, useSyncExternalStore, type RefObject } from "react";
import { PinnedHoldContext, type PinnedHold } from "./pinned-waiting";

interface ApprovalLocation {
  view: PinnedHold | null;
  messageId: string;
  element: HTMLElement;
  visible: boolean;
  fallback: boolean;
}

const listeners = new Set<() => void>();
let locations: readonly ApprovalLocation[] = [];

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function publish(next: readonly ApprovalLocation[]) {
  locations = next;
  for (const listener of listeners) listener();
}

export function useTranscriptApprovals() {
  const view = use(PinnedHoldContext);
  return useSyncExternalStore(subscribe, () => locations, () => locations).filter((location) => location.view === view && !location.fallback);
}

export function useApprovalCardsNearby() {
  const view = use(PinnedHoldContext);
  return useSyncExternalStore(subscribe, () => locations, () => locations)
    .filter((location) => !view || location.view === view);
}

export function usePublishApprovalCard(messageId: string, ref: RefObject<HTMLElement | null>, fallback: boolean, visible: boolean) {
  const view = use(PinnedHoldContext);
  useLayoutEffect(() => {
    if (!ref.current) return;
    // A message ID stays the same when a task row is drawn in the main chat.
    const location = { view, messageId, element: ref.current, visible, fallback };
    publish([...locations, location]);
    return () => publish(locations.filter((entry) => entry !== location));
  }, [view, messageId, ref, fallback, visible]);
}
