import { INTERFACE_LAYOUTS, interfaceLayoutChoice } from "./interface-layout";

/** Dispatched on window to open the palette from a control (the sidebar's
 * search field) rather than the ⌘K chord. Kept in its own module so the
 * launch path can call it without fetching CommandPalette.tsx. */
export const OPEN_PALETTE_EVENT = "omb:open-palette";

/** What the palette lists: everything, or the bots alone (⌘⇧F in a layout
 * whose two search chords are split, #8696). */
export type PaletteScope = "all" | "bots";

export function openCommandPalette(): void {
  window.dispatchEvent(new Event(OPEN_PALETTE_EVENT));
}

/** The palette on the bots alone. */
export function openBotSearch(): void {
  window.dispatchEvent(new CustomEvent<PaletteScope>(OPEN_PALETTE_EVENT, { detail: "bots" }));
}

/** ⌘⇧F: the bots alone where the layout splits the two search chords, the
 * one palette everywhere else. Read at the key press, from the layout's slot. */
export function openSearchChord(): void {
  if (INTERFACE_LAYOUTS[interfaceLayoutChoice.get()].search === "split") openBotSearch();
  else openCommandPalette();
}
