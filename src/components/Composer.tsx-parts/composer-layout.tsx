// What a layout changes in the message box (interface presets, lot D3b of
// M-20261217-036): Claude's one-line box and its model under the box
// (D-20261217-024). The layout table says it (src/lib/interface-layout.ts);
// the composer's own pieces read it here, so the default layout's classes
// and bar stay as they were.
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { composerBarSlots, type ComposerBarItem, type ComposerBarLayout } from "@/lib/composer-bar-layout";
import { meterSeats } from "@/lib/composer-meter-seats";
import type { UsagePillPlacement } from "@/lib/usage-pill-preferences";
import { useInterfaceLayout } from "@/lib/interface-layout";
import type { LocaleKey } from "@/locales";
import type { Bot } from "@/state/store";
import { ComposerUnderRow } from "./ComposerUnderRow";
import { useGreetingHome } from "@/lib/greeting-home";
import { ComposerMovable, type ComposerCustomizeApi } from "./ComposerCustomize";

/** The box on one line: +, the field, the mic and send. Set on the box, so
 * the row and the field keep their own classes (#8107): the field leaves its
 * full-width first line for its place between + and the controls, at least
 * 12rem wide, and a box too narrow for that wraps again into two rows (plan
 * section 3, narrow windows). */
export const INLINE_BOX = "[&_[data-composer-row]>.order-first]:order-none [&_[data-composer-row]>.order-first]:basis-auto [&_[data-composer-row]>.order-first]:min-w-[12rem]";

/** The compact bar's box (#10143): from 35rem, one row, never a wrap
 * (M-20261220-048). The field keeps INLINE_BOX's 12rem while the model chip
 * gives way (composer-one-row.ts), and narrows only in a box too small for
 * that. Under 35rem the chip is in + and the box is INLINE_BOX, so it wraps
 * and a draft keeps the width. The Customize mode keeps wrapping too: its
 * handles need the room. */
export const ONE_ROW_BOX = cn(
  INLINE_BOX,
  // Read on the frame the box crosses 35rem: reduced motion gives every
  // property a short transition, which would measure the row's old layout.
  "[&_[data-composer-row]]:transition-none",
  "[&_[data-composer-row]>*]:transition-none",
  "@min-[35rem]/composer:[&_[data-composer-row]:not(:has([data-composer-movable]))]:flex-nowrap",
  // the controls never give way to the field's 12rem: the field narrows instead
  "@min-[35rem]/composer:[&_[data-composer-row]:not(:has([data-composer-movable]))>.composer-band]:flex-nowrap",
  "@min-[35rem]/composer:[&_[data-composer-row]:not(:has([data-composer-movable]))>.composer-band]:shrink-0",
  "@min-[35rem]/composer:[&_[data-composer-row]:not(:has([data-composer-movable]))>.order-first]:basis-[12rem]",
  "@min-[35rem]/composer:[&_[data-composer-row]:not(:has([data-composer-movable]))>.order-first]:min-w-[3rem]",
);

/** The one-line box of a layout whose long draft takes the full width, its
 * controls below (`wrapDraft`, Grok Bot): the same rules, only while the row
 * is not wrapped. The other one-line layouts wear INLINE_BOX (#9969). */
export const WRAP_DRAFT_BOX = "[&_[data-composer-row]:not([data-wrapped])>.order-first]:order-none [&_[data-composer-row]:not([data-wrapped])>.order-first]:basis-auto [&_[data-composer-row]:not([data-wrapped])>.order-first]:min-w-[12rem]";

/** The layout's box, and whether it draws the model under the box (Claude's,
 * D-20261217-024): then never in the bar nor the + menu. `modelHere`: a bot's
 * own 1:1 box, where the model chip is offered at all. `modelOffBar`: the
 * model is neither in the bar nor in the + menu, because it is under the box
 * or because the layout keeps the model out of the box (`none`, #8693, #8710). */
export function useComposerLook(modelHere: boolean) {
  const { composer: under, id } = useInterfaceLayout();
  const modelUnder = under.model === "under" && modelHere;
  return { under, grok: id === "grok", modelUnder, modelOffBar: modelUnder || under.model === "none" };
}

/** The layout's box in this conversation: one line (Claude's), except on a
 * new conversation's home, where the box sits under the greeting on two rows
 * with the home's words (lot D3d); else the layout's words for a 1:1 box.
 * The home is the conversation's one rule (showsGreetingHome), never a
 * second reading of the bot's messages. */
export function useComposerBox(bot: Bot | undefined): { inline: boolean; wrapDraft?: boolean; oneRow?: boolean; centered: boolean; words: LocaleKey | null } {
  const layout = useInterfaceLayout();
  const home = useGreetingHome() && bot !== undefined;
  return home
    ? { inline: false, centered: false, words: "composer.placeholder.home" }
    : { inline: layout.composer.row === "inline", wrapDraft: layout.id === "grok", oneRow: layout.composer.keepOneRow, centered: layout.composer.model === "under", words: layout.composer.placeholder };
}

/** The bar's two sides, without the model when the layout draws it under the box or keeps it out of the box. */
export function barSlotsFor<T extends { left: readonly ComposerBarItem[]; right: readonly ComposerBarItem[] }>(slots: T, modelOffBar: boolean): T {
  if (!modelOffBar) return slots;
  return { ...slots, left: slots.left.filter((id) => id !== "model"), right: slots.right.filter((id) => id !== "model") };
}

/** The model under the box, as the message box's zone shows it, saved or
 * still a draft of the Customize mode (D-20261127-004): hidden there, it is
 * drawn under the box no more than in the bar; shown, it wears the zone's
 * ids, so the mode moves and hides it there as it does in the bar. */
export function underModel(layout: ComposerBarLayout, customize: ComposerCustomizeApi, picker: ReactNode): ReactNode {
  if (!layout.order.includes("model")) return null;
  return <ComposerMovable id="model" customizing={customize.customizing} api={customize}>{picker}</ComposerMovable>;
}

/** Where the context's ring and the plan's are drawn (#10385): in the bar,
 * or out of it. The plan's saved place above or under the box takes the
 * context along where one ring stands for both; a layout with the model under
 * the box draws the context there too while it stands beside the model.
 * `planOn`: the plan's limits are shown (Settings > Appearance, #10518 A) —
 * switched off, they stand for nothing, and the context stays in the bar. */
export function meterRows(layout: ComposerBarLayout, placement: UsagePillPlacement, one: boolean, modelUnder: boolean, planOn = true) {
  const { left, right } = composerBarSlots(layout, "inBar");
  const seats = meterSeats([left, right], layout.ringPins);
  const paired = one && seats.paired && planOn;
  const apart = placement !== "inBar";
  const byModel = modelUnder && !(apart && paired) ? seats.byModel : null;
  const drawn = (id: ComposerBarItem): boolean => !(id === "usage" && apart) && !(id === "context" && ((apart && paired) || byModel));
  const slots = { left: left.filter(drawn), right: right.filter(drawn) };
  // a panel hangs from the side its ring stands at
  const align = (id: ComposerBarItem) => (slots.left.includes(id) ? "start" as const : "end" as const);
  return { slots, paired, byModel, contextAlign: align("context"), planAlign: align("usage") };
}

/** The row under the box, when it holds something: the plan (its placement
 * below), and in a layout that says so, the one-line note at the start and
 * the model at the end, with the context beside it. */
export function underRow(meter: ReactNode, extra: { note: ReactNode; model: ReactNode }): ReactNode {
  if (!meter && !extra.note && !extra.model) return null;
  return <ComposerUnderRow meter={meter ?? undefined} note={extra.note ?? undefined} model={extra.model ?? undefined} />;
}
