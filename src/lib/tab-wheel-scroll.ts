import { useLayoutEffect, type FocusEvent, type RefObject, type WheelEvent } from "react";

/** A plain mouse wheel only scrolls vertically. Over a horizontal tab row
 * that is too narrow for its tabs, this turns that vertical wheel into a
 * sideways scroll of the row, so every tab is reachable without a trackpad
 * or the Shift key. It acts only when the row overflows and the gesture is
 * mostly vertical; a sideways gesture the browser already handles, and a row
 * that fits, are left alone. No preventDefault: React's wheel listeners are
 * passive, and nothing behind the row scrolls. */
export function scrollTabsWithWheel(event: WheelEvent<HTMLElement>): void {
  const row = event.currentTarget;
  if (Math.abs(event.deltaY) <= Math.abs(event.deltaX) || row.scrollWidth <= row.clientWidth) return;
  row.scrollLeft += event.deltaY;
}

/** A row of tabs on one line that scrolls sideways when it runs out of room,
 * fading at the edge that hides some (styles.css). A row that fits looks as
 * it did. */
export const TAB_ROW = "tab-row max-w-full overflow-x-auto";

/** Bring a tab of a row that scrolls into view, the row alone: the page
 * around it never moves. */
function bringTabInView(box: HTMLElement, tab: Element) {
  if (box.scrollWidth <= box.clientWidth) return;
  const at = tab.getBoundingClientRect(), frame = box.getBoundingClientRect();
  if (at.left < frame.left + TAB_FADE) box.scrollLeft = Math.max(0, box.scrollLeft - (frame.left + TAB_FADE - at.left));
  else if (at.right > frame.right - TAB_FADE) box.scrollLeft += at.right - frame.right + TAB_FADE;
}

export function useChosenTabInView(row: RefObject<HTMLElement | null>, chosen: string | number) {
  useLayoutEffect(() => {
    const box = row.current;
    const tab = box?.querySelector('[aria-selected="true"], [aria-pressed="true"]');
    if (box && tab) bringTabInView(box, tab);
  }, [row, chosen]);
}

/** The tab the keyboard reaches is shown whole: a browser leaves one it
 * already shows in part where it is. A pointer's focus moves nothing, so a
 * click lands where it was aimed. */
export function showFocusedTab(event: FocusEvent<HTMLElement>): void {
  if (event.target.matches(":focus-visible")) bringTabInView(event.currentTarget, event.target);
}

/** The width of the fade, so a chosen tab never rests under it. */
const TAB_FADE = 24;
