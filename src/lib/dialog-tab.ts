import type { KeyboardEvent } from "react";

/** Wrap at both ends, including when the dialog itself holds focus.
 * A nested portal can bubble through the parent dialog in React. */
export function keepTabInDialog(event: KeyboardEvent<HTMLElement>): void {
  const root = event.currentTarget;
  if (event.key !== "Tab" || event.defaultPrevented || !root.contains(event.target as Node)) return;
  const controls = [...root.querySelectorAll<HTMLElement>(
    'a[href], button, input, textarea, select, summary, [tabindex], [contenteditable=true]',
  )].filter(el => el.tabIndex >= 0 && !el.matches(":disabled") && !el.closest("[inert]") && el.getClientRects().length);
  const active = root.ownerDocument.activeElement;
  const edge = event.shiftKey ? controls[0] : controls.at(-1);
  if (!edge || active === root || active === edge) {
    event.preventDefault();
    (event.shiftKey ? controls.at(-1) : controls[0])?.focus();
  }
}
