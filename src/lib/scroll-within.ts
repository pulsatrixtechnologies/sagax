import { scrollParent } from "./scroll-parent";

/** Keep page and outer frames still when jumping to a search hit or citation. */
export function centerWithin(target: HTMLElement, behavior: ScrollBehavior, range?: Range) {
  const scroller = scrollParent(target);
  if (!scroller || scroller === document.scrollingElement || scroller === document.body) return;
  const style = getComputedStyle(scroller);
  const start = parseFloat(style.scrollPaddingTop) || 0;
  const end = parseFloat(style.scrollPaddingBottom) || 0;
  const box = (range ?? target).getBoundingClientRect();
  const center = scroller.getBoundingClientRect().top + (scroller.clientHeight + start - end) / 2;
  const top = scroller.scrollTop + box.top + box.height / 2 - center;
  scroller.scrollTo({ top: Math.max(0, top), behavior });
}
