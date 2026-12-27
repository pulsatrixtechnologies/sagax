// Keyboard handling for a hand-rolled modal dialog: focus moves in when it
// opens (unless a field inside already took it), Tab and Shift-Tab wrap inside
// it, Escape closes it, and focus goes back to whatever opened it.
//
// Escape is heard on the dialog by default. Docked panels can listen after
// descendant React handlers and document-level menus have seen the event.
import { useEffect, useRef, type RefObject } from "react";

// Tab skips a tabindex of -1, whatever wears it (the rows of a list the field drives).
const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]'
  .split(", ").map((control) => `${control}:not([tabindex="-1"])`).join(", ");

/** The dialog element should carry `tabIndex={-1}` so it can take focus when
 * it has no field to start in. Bind it for as long as the dialog is mounted. */
export function useModalDialog(dialogRef: RefObject<HTMLElement | null>, onClose: () => void, options?: {
  /** An open popover inside the dialog (its trigger has aria-haspopup and
   * aria-expanded="true": a pill list, a menu) owns that Escape: it closes
   * itself and the dialog stays (the bot page's modals, #4470). */
  popoversOwnEscape?: boolean;
  /** Handle unclaimed Escape from inside a docked panel at window bubble. */
  escapeOnWindow?: boolean;
}) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const popoversOwnEscape = options?.popoversOwnEscape ?? false;
  const escapeOnWindow = options?.escapeOnWindow ?? false;
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog.contains(document.activeElement)) dialog.focus();
    const focusable = () => Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE))
      .filter((element) => !element.hasAttribute("hidden"));
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (escapeOnWindow) {
        const target = event.target;
        if (event.isComposing || !(target instanceof Node) || !dialog.contains(target)) return;
        const nested = dialog.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]');
        // A non-modal page only owns keys from inside that page.
        if (Array.from(nested).some((element) => element.getClientRects().length > 0 &&
          (element.getAttribute("aria-modal") !== "false" || element.contains(target)))) return;
      }
      if (popoversOwnEscape && dialog.querySelector('[aria-haspopup]:not([aria-haspopup="false"])[aria-expanded="true"]')) return;
      event.preventDefault();
      if (!escapeOnWindow) event.stopPropagation();
      onCloseRef.current();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !escapeOnWindow) onEscape(event);
      if (event.key !== "Tab" || event.defaultPrevented) return;
      const controls = focusable();
      if (!controls.length) return event.preventDefault();
      const first = controls[0]!;
      const last = controls[controls.length - 1]!;
      if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement) || document.activeElement === dialog)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    dialog.addEventListener("keydown", onKey);
    if (escapeOnWindow) window.addEventListener("keydown", onEscape);
    return () => {
      if (escapeOnWindow) window.removeEventListener("keydown", onEscape);
      dialog.removeEventListener("keydown", onKey);
      previousFocus?.focus();
    };
  }, [dialogRef, escapeOnWindow, popoversOwnEscape]);
}
