// The compact message bar stays on one row from 35rem of box (M-20261220-048)
// with the model chip in it (#10143). When the
// field would fall under its comfortable width, in this order: the chip's
// model name is cut with an ellipsis, down to a legible width; then the chip
// is its icon alone (the name stays its accessible name and in its tooltip);
// After the chip, the field narrows; only then the usage pill's words are
// clipped. Under 35rem the chip folds into + (COMPOSER_FOLDED_SLOT) and the
// bar wraps (ONE_ROW_BOX), so nothing is fitted there.
//
// The widths are measured, and each choice reads only what the choice does
// not change (the row's width and the other controls), so a width always
// gives the same answer: nothing flips back and forth while resizing.
import { useLayoutEffect, type RefObject } from "react";

/** In rem: the box from which the bar holds one row (ONE_ROW_BOX), the field's comfortable width (INLINE_BOX's), its floor, the
 * least a cut model name still says, and the least of a clipped usage pill. */
const ONE_ROW_REM = 35;
const FIELD_REM = 12;
const FIELD_FLOOR_REM = 3;
const NAME_REM = 4.5;
const METER_REM = 4;
/** The chip as its icon alone: its padding and its 15 px glyph. */
const ICON_PX = 28;

export interface OneRowFit {
  /** `full`: as it is. A number: the chip's widest, its name cut. */
  chip: "full" | "icon" | number;
  /** The usage pill's widest, or null: as it is. */
  meter: number | null;
}

export function fitOneRow({ row, others, chip, meter, rem = 16 }: {
  /** The row's width. */
  row: number;
  /** Every control but the field and the chip, with all the row's gaps. */
  others: number;
  /** The chip drawn whole, and its name's share of it; null when the bar has none. */
  chip: { full: number; name: number } | null;
  /** The usage pill drawn whole (already counted in `others`), or 0. */
  meter: number;
  rem?: number;
}): OneRowFit {
  let fit: OneRowFit["chip"] = "full";
  let shown = 0;
  if (chip) {
    const room = row - others - FIELD_REM * rem;
    const legible = chip.full - Math.max(0, chip.name - NAME_REM * rem);
    if (room >= chip.full || chip.full <= ICON_PX) shown = chip.full;
    else if (room >= legible) shown = fit = Math.floor(room);
    else {
      fit = "icon";
      shown = ICON_PX;
    }
  }
  const over = others + shown + FIELD_FLOOR_REM * rem - row;
  return { chip: fit, meter: meter > 0 && over > 0 ? Math.max(METER_REM * rem, Math.floor(meter - over)) : null };
}

/** The flex items a box lays out: `display: contents` wrappers are read through. */
function boxes(parent: Element): HTMLElement[] {
  return [...parent.children].flatMap((child) => {
    const style = getComputedStyle(child);
    if (style.display === "none" || style.position === "absolute" || style.position === "fixed") return [];
    return style.display === "contents" ? boxes(child) : [child as HTMLElement];
  });
}

const width = (element: Element | null | undefined) => element?.getBoundingClientRect().width ?? 0;
const gap = (element: Element) => parseFloat(getComputedStyle(element).columnGap) || 0;

function reset(row: HTMLElement): void {
  for (const element of row.querySelectorAll<HTMLElement>("[data-one-row-capped]")) {
    element.style.maxWidth = "";
    element.removeAttribute("data-one-row-capped");
    element.removeAttribute("data-chip-fit");
  }
}

function cap(element: HTMLElement, value: number | "icon"): void {
  element.setAttribute("data-one-row-capped", "");
  if (value === "icon") element.setAttribute("data-chip-fit", "icon");
  else element.style.maxWidth = `${value}px`;
}

/** Reads the drawn row and applies the fit, before the frame is painted. */
export function applyOneRow(row: HTMLElement): void {
  reset(row);
  // The Customize mode lays its handles out on as many rows as they need.
  if (row.querySelector("[data-composer-movable]")) return;
  const available = width(row);
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  // the row is as wide as the box's content, which the container query reads
  if (!available || available < ONE_ROW_REM * rem) return;
  const outer = boxes(row);
  let others = gap(row) * Math.max(0, outer.length - 1);
  const controls: HTMLElement[] = [];
  for (const box of outer) {
    // the field's wrapper (ComposerEditor)
    if (box.classList.contains("order-first")) continue;
    if (!box.classList.contains("composer-band")) {
      controls.push(box);
      continue;
    }
    const inner = boxes(box);
    controls.push(...inner);
    others += gap(box) * Math.max(0, inner.length - 1);
  }
  const holding = (selector: string) => controls.find((control) => control.matches(selector) || control.querySelector(selector));
  const chip = holding("[data-composer-model-chip]");
  const meter = holding("[data-composer-meter]");
  for (const control of controls) if (control !== chip) others += width(control);
  const fit = fitOneRow({
    row: available,
    others,
    chip: chip ? { full: width(chip), name: width(chip.querySelector("button > .truncate")) } : null,
    meter: width(meter),
    rem,
  });
  if (chip && fit.chip !== "full") cap(chip, fit.chip);
  if (meter && fit.meter !== null) cap(meter, fit.meter);
}

/** Keeps the compact bar on one row while `enabled`. `probe` is an empty
 * element as wide as the row: the row's own height changes with what is fitted
 * here, and observing it would report a resize loop. */
export function useComposerOneRow(rowRef: RefObject<HTMLElement | null>, probeRef: RefObject<HTMLElement | null>, enabled: boolean): void {
  useLayoutEffect(() => {
    const row = rowRef.current;
    const probe = probeRef.current;
    if (!enabled || !row || !probe) return;
    const fit = () => applyOneRow(row);
    fit();
    const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    resized?.observe(probe);
    // Controls come and go (Send, the dictation pill) and their words change.
    // `style` is left out: the fit writes it, and the level meter animates it.
    const changed = new MutationObserver(fit);
    const watch: MutationObserverInit = { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["class", "hidden"] };
    const bands = () => {
      for (const band of row.querySelectorAll(":scope > .composer-band")) changed.observe(band, watch);
    };
    const added = new MutationObserver(() => {
      bands();
      fit();
    });
    added.observe(row, { childList: true });
    bands();
    const fonts = typeof document === "undefined" ? undefined : document.fonts;
    fonts?.addEventListener?.("loadingdone", fit);
    return () => {
      resized?.disconnect();
      changed.disconnect();
      added.disconnect();
      fonts?.removeEventListener?.("loadingdone", fit);
      reset(row);
    };
  }, [rowRef, probeRef, enabled]);
}
