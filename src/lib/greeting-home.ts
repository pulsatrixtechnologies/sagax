// When a conversation shows its layout's home (interface presets, lot D3d of
// M-20261217-036; Claude's greeting, src/components/ChatView.tsx-parts/
// GreetingHome.tsx): the one rule, read by the conversation's shell (the
// greeting, and its column's class that moves the box under it) and, through
// the context the shell provides, by the greeting and the box (its two rows
// and the home's words). Nothing else decides it.
import { createContext, useContext } from "react";

/** Whether the conversation shows the layout's home: the one rule (#8372
 * review). ChatViewShell reads it here and passes it down; the greeting
 * (EmptyChat) and the box (its rows and words, useComposerBox) read what it
 * passed, so the box is never moved under a greeting it does not wear, nor a
 * greeting drawn where the box is not moved. The empty view shows (an empty
 * conversation, or New over a topic of the one conversation), in the main
 * column only (no side chat, no page over it), the bot idle. */
export function showsGreetingHome(empty: string, view: { side: boolean; pageCover: boolean; emptyShown: boolean; busy: boolean }): boolean {
  return empty === "greeting" && !view.side && !view.pageCover && view.emptyShown && !view.busy;
}

/** The shell's answer, for the greeting and the box under it. */
export const GreetingHomeProvider = createContext(false);
/** What the conversation's rule said (showsGreetingHome); false outside it. */
export function useGreetingHome(): boolean {
  return useContext(GreetingHomeProvider);
}
