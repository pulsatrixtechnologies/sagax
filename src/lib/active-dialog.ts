// A native modal dialog sits in the browser's top layer and makes the rest of
// the page inert, whatever its z-index. A layer drawn over the whole app (the
// Customize bar, a confirmation) must live inside that dialog to be seen and
// used; this says which one it is, or null when no dialog is open.
import { useSyncExternalStore } from "react";

function activeDialog(): HTMLDialogElement | null {
  return document.activeElement?.closest<HTMLDialogElement>("dialog[open]")
    ?? Array.from(document.querySelectorAll<HTMLDialogElement>("dialog[open]")).at(-1)
    ?? null;
}

function subscribe(update: () => void): () => void {
  const observer = new MutationObserver(update);
  observer.observe(document.body, { subtree: true, childList: true, attributeFilter: ["open"] });
  document.addEventListener("focusin", update);
  return () => {
    observer.disconnect();
    document.removeEventListener("focusin", update);
  };
}

const idle = () => () => undefined;
const none = () => null;

/** Follows the dialogs opened and removed while `active`; idle otherwise. */
export function useActiveDialog(active: boolean): HTMLDialogElement | null {
  return useSyncExternalStore(active ? subscribe : idle, active ? activeDialog : none, none);
}
