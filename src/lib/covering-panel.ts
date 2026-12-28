import { useSyncExternalStore } from "react";

function coveringPanelMedia() {
  return typeof window === "undefined" ? undefined : window.matchMedia?.("(max-width: 1023px)");
}

function subscribe(listener: () => void) {
  const media = coveringPanelMedia();
  media?.addEventListener?.("change", listener);
  return () => media?.removeEventListener?.("change", listener);
}

export function useCoveringPanel() {
  return useSyncExternalStore(subscribe, () => coveringPanelMedia()?.matches ?? false, () => false);
}

// Below the desktop breakpoint the bot panel covers the chat, so going from
// the panel to a place in the chat closes it. Wider, both stay side by side.
export function closeCoveringPanel(dispatch: (action: { type: "toggleSettings"; open: false }) => void) {
  if (coveringPanelMedia()?.matches) {
    dispatch({ type: "toggleSettings", open: false });
  }
}
