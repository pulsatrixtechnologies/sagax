// Below the desktop breakpoint the bot panel covers the chat, so going from
// the panel to a place in the chat closes it. Wider, both stay side by side.
export function closeCoveringPanel(dispatch: (action: { type: "toggleSettings"; open: false }) => void) {
  if (typeof window !== "undefined" && window.matchMedia?.("(max-width: 1023px)").matches) {
    dispatch({ type: "toggleSettings", open: false });
  }
}
