// The desktop keyboard chords a layout wears (the `chords` slot of
// src/lib/interface-layout.ts, #8697). "sagax" is the catalog of
// src/lib/keyboard-shortcuts.ts, unchanged. "grok" is the list Grok Bot
// publishes for its desktop app: the rows below replace, add to or leave out
// of that catalog, and `grokChordFor` reads the keys the same list gives.
import type { LocaleKey } from "@/locales";
import { t } from "./i18n";
import { INTERFACE_LAYOUTS, interfaceLayoutChoice, type InterfaceLayout } from "./interface-layout";
import { isMacPlatform } from "./is-mac-platform";
import { shortcutGroupsFor, type ShortcutGroup, type ShortcutItem } from "./keyboard-shortcuts";
import type { SendKey } from "./send-key";

export type ChordSet = InterfaceLayout["chords"];

/** The chords of the layout the person wears now, for a key handler (a
 * component reads `useInterfaceLayout().chords`). */
export function activeChords(): ChordSet {
  return INTERFACE_LAYOUTS[interfaceLayoutChoice.get()].chords;
}

type Keys = Pick<ShortcutItem, "macKeys" | "winKeys">;
const MOD_ENTER: Keys = { macKeys: ["⌘", "Return"], winKeys: ["Ctrl", "Enter"] };

/** A row of this list only; its words follow the interface language. */
function added(id: string, label: LocaleKey, keys: Keys, more: { hint?: LocaleKey; alt?: Keys } = {}): ShortcutItem {
  return { id, description: t(label), ...(more.hint ? { hint: t(more.hint) } : {}), ...keys, ...(more.alt ? { alt: more.alt } : {}) };
}

/** What one row of Sagax's catalog becomes in the published list. */
function grokRows(item: ShortcutItem, sendKey: SendKey): ShortcutItem[] {
  switch (item.id) {
    // Cmd/Ctrl+Comma on every platform
    case "settings":
      return [{ ...item, winKeys: ["Ctrl", ","] }];
    // the send key in the message box, or Cmd/Ctrl+Enter from anywhere
    case "send-message":
      return [sendKey === "mod-enter" ? item : { ...item, alt: MOD_ENTER }];
    // Alt+Up and Alt+Down; then cycling with Control on every platform, and the visit history
    case "switch-bot":
      return [
        { ...item, macKeys: ["⌥", "↑ / ↓"], winKeys: ["Alt", "↑ / ↓"] },
        added("cycle-bots", "shortcuts.item.cycleBots", { macKeys: ["⌃", "Tab"], winKeys: ["Ctrl", "Tab"] }, { alt: { macKeys: ["⌃", "⇧", "Tab"], winKeys: ["Ctrl", "Shift", "Tab"] } }),
        added("visit-history", "shortcuts.item.visitHistory", { macKeys: ["⌘", "[ / ]"], winKeys: ["Ctrl", "[ / ]"] }, { hint: "shortcuts.hint.visitHistory" }),
      ];
    // the bot panel (a second chord on macOS) and Connections, with the other panels
    case "close-panel":
      return [
        added("conversation-details", "shortcuts.item.botPanel", { macKeys: ["⌘", "⇧", "I"], winKeys: ["Ctrl", "Alt", "B"] }, { alt: { macKeys: ["⌘", "⌥", "B"], winKeys: [] } }),
        added("connect-apps", "connectApps.title", { macKeys: ["⌘", "⇧", "M / W"], winKeys: ["Ctrl", "Shift", "M / W"] }),
        item,
      ];
    // Cmd/Ctrl+Shift+M opens Connections and Alt+Up/Down changes bot there:
    // the call's mute and a section's move keep their button and their menu
    case "live-call-mute":
    case "reorder-section":
      return [];
    default:
      return [item];
  }
}

/** The shortcuts sheet's catalog for a layout's chords, its send and
 * new-line rows following the send key setting, with the Dots theme's own
 * rows while it is worn (#8718). */
export function shortcutGroupsForChords(sendKey: SendKey, chords: ChordSet = activeChords(), dots = false): readonly ShortcutGroup[] {
  const groups = shortcutGroupsFor(sendKey, dots);
  if (chords === "sagax") return groups;
  return groups.map((group) => ({
    ...group,
    items: group.items.flatMap((item) => grokRows(item, sendKey)),
  }));
}

export type LayoutChord =
  | "previous-bot" | "next-bot" | "history-back" | "history-forward"
  | "conversation-details" | "connect-apps" | "settings" | "send";

type ChordEvent = Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "isComposing" | "defaultPrevented"> & { code?: string };

/** The typed letter, or the physical key when a modifier or the layout
 * changed what it types (⌥B types another character on macOS). */
function letterOf(event: ChordEvent): string {
  const key = event.key.length === 1 ? event.key.toLowerCase() : "";
  if (/^[a-z]$/.test(key)) return key;
  return /^Key[A-Z]$/.test(event.code ?? "") ? event.code!.slice(3).toLowerCase() : key;
}

/** Which chord of the published list a key press is. ⌘ on macOS and Ctrl
 * elsewhere, except cycling, which is Control on every platform. */
export function grokChordFor(event: ChordEvent, isMac: boolean = isMacPlatform()): LayoutChord | null {
  if (event.defaultPrevented || event.isComposing) return null;
  const { key, code } = event;
  if (event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
    return key === "ArrowUp" ? "previous-bot" : key === "ArrowDown" ? "next-bot" : null;
  }
  if (key === "Tab" && event.ctrlKey && !event.metaKey && !event.altKey) return event.shiftKey ? "previous-bot" : "next-bot";
  if (!(isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)) return null;
  const letter = letterOf(event);
  if (event.altKey) return !event.shiftKey && letter === "b" ? "conversation-details" : null;
  if (event.shiftKey) {
    if (letter === "m" || letter === "w") return "connect-apps";
    return isMac && letter === "i" ? "conversation-details" : null;
  }
  if (key === "Enter") return "send";
  if (key === ",") return "settings";
  if (key === "[" || code === "BracketLeft") return "history-back";
  if (key === "]" || code === "BracketRight") return "history-forward";
  return null;
}

/** Sagax's own previous or next bot chord (⌘⇧[ and ⌘⇧]), which the
 * published list does not have. */
export function isOwnSwitchBotChord(event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey">): boolean {
  return (event.metaKey || event.ctrlKey) && event.shiftKey && (event.key === "[" || event.key === "]");
}
