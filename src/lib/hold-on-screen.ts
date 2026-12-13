import { scrollParent } from "./scroll-parent";

const release = new WeakMap<HTMLElement, () => void>();

/** Keep just enough bottom padding to prevent the browser clamping scrollTop.
 * Measure with room to spare since scrollHeight never reports less than the viewport. */
function reserveSpace(list: HTMLElement, target: number) {
  release.get(list)?.();
  if (target <= list.scrollHeight - list.clientHeight) return;
  const original = list.style.paddingBottom;
  const base = parseFloat(getComputedStyle(list).paddingBottom) || 0;
  const height = list.clientHeight;
  const probe = Math.ceil(target + height);
  list.style.paddingBottom = `${base + probe}px`;
  const content = list.scrollHeight - probe;
  let extra = Math.ceil(target + height - content);
  list.style.paddingBottom = `${base + extra}px`;

  const stop = () => {
    observer?.disconnect();
    list.removeEventListener("scroll", shrink);
    list.style.paddingBottom = original;
    release.delete(list);
  };
  const shrink = () => {
    const needed = Math.ceil(list.scrollTop + height - content);
    if (list.scrollTop <= 0 || needed <= 0) stop();
    else if (needed < extra) {
      extra = needed;
      list.style.paddingBottom = `${base + extra}px`;
    }
  };
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
    if (list.clientHeight !== height || Math.abs(list.scrollHeight - extra - content) > 1) stop();
  });
  release.set(list, stop);
  list.addEventListener("scroll", shrink, { passive: true });
  observer?.observe(list);
  for (const child of list.children) observer?.observe(child);
}

/** Capture before the toggle and restore after React has laid out the new rows. */
export function holdOnScreen(button: HTMLElement) {
  const list = scrollParent(button);
  if (!list) return null;
  const top = button.getBoundingClientRect().top;
  return () => {
    if (!button.isConnected) return;
    const delta = button.getBoundingClientRect().top - top;
    const target = list.scrollTop + delta;
    reserveSpace(list, target);
    list.scrollTop = target;
  };
}
