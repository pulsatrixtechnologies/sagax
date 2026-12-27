/** The keyboard shortcut row shape, kept in its own module so the catalog
 * (src/lib/keyboard-shortcuts.ts) and the helpers that reshape rows
 * (src/lib/search-shortcut-rows.ts) can both import it without importing
 * each other (#8766). */

/** Single keyboard shortcut entry with descriptions and platform-specific keys. */
export interface ShortcutItem {
  /** Stable identifier for the shortcut. */
  id: string;
  /** What it does, in a few words (#4097: the reference's short labels). */
  description: string;
  /** The grey words beside the label, when a few words need a precision. */
  hint?: string;
  /** The hint goes under the label when both do not fit on the line, at any
   * width, instead of being cut. */
  wrapHint?: boolean;
  /** The person gives the row its chord in the sheet; it has none of its own. */
  assignable?: boolean;
  /** Keys displayed on macOS (e.g. ["⌘", "K"]). */
  macKeys: string[];
  /** Keys displayed on Windows and Linux (e.g. ["Ctrl", "K"]); empty when
   * the shortcut exists on macOS only (the row is then not shown there). */
  winKeys: string[];
  /** A second chord that does the same, shown after a grey slash; an empty
   * list on a platform that has the first one only (src/lib/layout-chords.ts). */
  alt?: Pick<ShortcutItem, "macKeys" | "winKeys">;
}