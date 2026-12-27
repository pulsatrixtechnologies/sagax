import { INTERFACE_LAYOUTS, interfaceLayoutChoice } from "./interface-layout";

/** Dispatched on window to open the palette from a control (the sidebar's
 * search field) rather than the ⌘K chord. Kept in its own module so the
 * launch path can call it without fetching CommandPalette.tsx. */
export const OPEN_PALETTE_EVENT = "omb:open-palette";

/** What the palette lists: everything, the bots alone (⌘⇧F in a layout
 * whose two search chords are split, #8696), or past messages alone (the
 * chord the person assigns in the Dots layout, #8717). */
export type PaletteScope = "all" | "bots" | "chats";

export function openCommandPalette(): void {
  window.dispatchEvent(new Event(OPEN_PALETTE_EVENT));
}

/** The palette on the bots alone. */
export function openBotSearch(): void {
  window.dispatchEvent(new CustomEvent<PaletteScope>(OPEN_PALETTE_EVENT, { detail: "bots" }));
}

/** The palette on past messages alone: no command, no bot. */
export function openPastChatSearch(): void {
  window.dispatchEvent(new CustomEvent<PaletteScope>(OPEN_PALETTE_EVENT, { detail: "chats" }));
}

/** ⌘⇧F: the bots alone where the layout splits the two search chords, the
 * one palette everywhere else. Read at the key press, from the layout's slot. */
export function openSearchChord(): void {
  if (INTERFACE_LAYOUTS[interfaceLayoutChoice.get()].search === "split") openBotSearch();
  else openCommandPalette();
}
