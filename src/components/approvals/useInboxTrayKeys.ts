// The Inbox tray's keyboard [D-20261212-052], bound only while the tray is
// open (never while it plays its close). Escape steps back: an open menu, a
// field, the ticks, then the tray. J and K walk the stack from the tray or
// from the bell that opened it. A key that answers (Y, N, S, X, a choice's
// letter) counts once per press and only with the keyboard inside the tray:
// a held key never answers the request that moved up, and a key typed
// elsewhere never answers one.
import { useEffect, useRef, type RefObject } from "react";

import { INBOX_ANSWER_KEYS, inboxChoiceIndex, inboxKeyAction, moveSelection } from "./inbox-keys";
import { bulkable, inboxSkipAction, type InboxTrayList } from "./useInboxTrayList";

/** The bell, wherever the sidebar draws it. */
export const INBOX_BELL = "[data-sidebar-inbox-bell]";

export function useInboxTrayKeys({ active, root, list, menuOpen, overlay, closeMenu, close, page }: {
  active: boolean;
  root: RefObject<HTMLElement | null>;
  list: InboxTrayList;
  /** one of the tray's menus is open: Escape closes it first */
  menuOpen: boolean;
  /** a window drawn over the app (Settings) has the keyboard */
  overlay: boolean;
  closeMenu: () => void;
  close: () => void;
  /** The full page (#11389): it answers keys only while it holds the keyboard,
   * Enter opens the selected request. */
  page?: { open: () => void };
}): void {
  const latest = useRef({ list, menuOpen, overlay, closeMenu, close, page });
  latest.current = { list, menuOpen, overlay, closeMenu, close, page };
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      const now = latest.current;
      const tray = root.current;
      if (!tray || now.overlay || now.list.bulk.confirm) return;
      const focused = document.activeElement as HTMLElement | null;
      const inside = tray.contains(focused);
      if (now.page && !inside && focused !== document.body && !now.menuOpen) return;
      if (event.key === "Escape") {
        if (event.defaultPrevented || event.isComposing) return;
        event.preventDefault();
        if (now.menuOpen) return now.closeMenu();
        if (inside && focused?.matches("input, textarea, select")) return tray.focus({ preventScroll: true });
        if (now.list.bulk.selecting) return now.list.bulk.stop();
        return now.close();
      }
      if (now.menuOpen || now.list.filters.tab !== "pending" || now.list.viewingIgnored) return;
      const action = inboxKeyAction(event);
      if (action === "next" || action === "previous") {
        // from the tray, or from the bell that opened it: the keyboard comes into the tray
        if (!inside && focused !== document.body && !focused?.matches(INBOX_BELL)) return;
        event.preventDefault();
        const next = moveSelection(now.list.keys, now.list.selected, action === "next" ? 1 : -1);
        now.list.setSelected(next);
        tray.focus({ preventScroll: true });
        if (next) requestAnimationFrame(() => tray.querySelector(`[data-key="${CSS.escape(next)}"]`)?.scrollIntoView({ block: "nearest" }));
        return;
      }
      if (!inside || event.repeat) return;
      if (action === "open" && now.page) { event.preventDefault(); now.page.open(); return; }
      const current = now.list.current;
      if (action && INBOX_ANSWER_KEYS.has(action)) {
        if (action === "toggle") {
          if (current && bulkable(current)) { event.preventDefault(); now.list.bulk.toggle(current.key); }
          return;
        }
        // the open email is changing its sender: its answers are locked, for the keys too
        if (!now.list.bulk.checked.size && tray.querySelector("[data-inbox-open] [data-email-answers]")) return;
        if (action === "skip") {
          if (current && inboxSkipAction(current)) { event.preventDefault(); now.list.skip(current); }
          return;
        }
        // Y / N: several ticked, the bulk confirmation; else the open card's own answer
        if (now.list.bulk.checked.size) {
          event.preventDefault();
          now.list.bulk.setConfirm(action === "allow" ? "allow" : "deny");
          return;
        }
        const button = tray.querySelector<HTMLButtonElement>(`[data-inbox-open] [data-decision='${action === "allow" ? "allow" : "deny"}']`);
        if (button && !button.disabled) { event.preventDefault(); button.click(); }
        return;
      }
      if (action) return;
      // A, B, C: the open question's choices, the card's own rows
      const choices = tray.querySelectorAll<HTMLButtonElement>("[data-inbox-open] [data-ask-choice]");
      const choice = choices[inboxChoiceIndex(event, choices.length)];
      if (choice && choice.getAttribute("aria-disabled") !== "true" && !choice.disabled) { event.preventDefault(); choice.click(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, root]);
}
