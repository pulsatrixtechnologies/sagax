// The Inbox tray's keys: Y yes, N no, S skip, J / K (or the arrows) to move,
// Escape to step back, X to tick a request for a bulk answer, A, B, C for an
// open question's choices. Plain keys only, and never while typing or
// choosing inside a question card (its letters pick its own options there).
// A key that answers (INBOX_ANSWER_KEYS) counts once per press and only with
// the keyboard inside the tray (InboxTray.tsx): a held key never answers the
// request that moved up, and a key typed elsewhere never answers one.

export type InboxKeyAction = "next" | "previous" | "open" | "close" | "allow" | "deny" | "toggle" | "skip";

/** The keys that answer or tick a request: once per press, the keyboard in the tray. */
export const INBOX_ANSWER_KEYS: ReadonlySet<InboxKeyAction> = new Set(["allow", "deny", "skip", "toggle"]);

interface KeyLike {
  key: string;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  /** the key is held down: the browser repeats it */
  repeat?: boolean;
  isComposing?: boolean;
  target?: EventTarget | null;
  defaultPrevented?: boolean;
}

/** Where Enter belongs to the focused control (it presses it), not the screen. */
const OWN_ENTER = "button, a, [role='button'], [role='tab']";

/** Where a key belongs to the control, not the screen. */
const OWN_KEYS = "input, textarea, select, [contenteditable=''], [contenteditable='true'], [data-ask-choice], [data-question-sheet], [role='dialog'], [role='menu']";

export function inboxKeyAction(event: KeyLike): InboxKeyAction | null {
  if (event.defaultPrevented || event.isComposing) return null;
  if (event.altKey || event.ctrlKey || event.metaKey) return null;
  const target = event.target as { closest?: (selector: string) => unknown } | null | undefined;
  if (target && typeof target.closest === "function" && target.closest(OWN_KEYS)) return null;
  switch (event.key) {
    case "j": case "J": case "ArrowDown": return "next";
    case "k": case "K": case "ArrowUp": return "previous";
    case "Enter":
      if (target && typeof target.closest === "function" && target.closest(OWN_ENTER)) return null;
      return event.shiftKey ? null : "open";
    case "Escape": return "close";
    case "y": case "Y": return "allow";
    case "n": case "N": return "deny";
    case "x": case "X": return "toggle";
    case "s": case "S": return "skip";
    default: return null;
  }
}

/** The letters the tray keeps for itself: a question's choice never takes them. */
const RESERVED = new Set(["j", "k", "n", "s", "x", "y"]);

/** The open question's choice a plain letter picks (A the first), or -1:
 * the same letters as on the card itself (QuestionSheet's sheetKey). */
export function inboxChoiceIndex(event: KeyLike, count: number): number {
  if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return -1;
  const target = event.target as { closest?: (selector: string) => unknown } | null | undefined;
  if (target && typeof target.closest === "function" && target.closest(OWN_KEYS)) return -1;
  if (event.key.length !== 1 || RESERVED.has(event.key.toLowerCase())) return -1;
  const index = event.key.toUpperCase().charCodeAt(0) - 65;
  return index >= 0 && index < count ? index : -1;
}

/** The next selection after a move, clamped to the list. */
export function moveSelection(keys: readonly string[], current: string | null, step: 1 | -1): string | null {
  if (!keys.length) return null;
  const at = current ? keys.indexOf(current) : -1;
  if (at < 0) return step === 1 ? keys[0]! : keys[keys.length - 1]!;
  return keys[Math.max(0, Math.min(keys.length - 1, at + step))]!;
}

/** What to show once the selected card leaves the list: the one that took
 * its place, else the one above it, else nothing. */
export function selectionAfterRemoval(keys: readonly string[], removed: string): string | null {
  const at = keys.indexOf(removed);
  const rest = keys.filter((key) => key !== removed);
  if (!rest.length) return null;
  if (at < 0) return rest[0]!;
  return rest[Math.min(at, rest.length - 1)]!;
}
