// What a layout changes in the message box (interface presets, lot D3b of
// M-20261217-036): Claude's one-line box and its model under the box
// (D-20261217-024). The layout table says it (src/lib/interface-layout.ts);
// the composer's own pieces read it here, so the default layout's classes
// and bar stay as they were.
import type { ComposerBarItem } from "@/lib/composer-bar-layout";

/** The box on one line: +, the field, the mic and send. Under 420px of box it
 * is two rows again, the field first (plan section 3, narrow windows). */
export const INLINE_ROW = "flex-nowrap items-center @max-[26.25rem]/composer:flex-wrap @max-[26.25rem]/composer:items-end";
/** The field in the one-line row: in its place between + and the controls. */
export const INLINE_FIELD = "order-none @max-[26.25rem]/composer:order-first @max-[26.25rem]/composer:basis-full";

/** The bar's two sides, without the model when the layout draws it under the box. */
export function barSlotsFor<T extends { left: readonly ComposerBarItem[]; right: readonly ComposerBarItem[] }>(slots: T, modelUnder: boolean): T {
  if (!modelUnder) return slots;
  return { ...slots, left: slots.left.filter((id) => id !== "model"), right: slots.right.filter((id) => id !== "model") };
}
