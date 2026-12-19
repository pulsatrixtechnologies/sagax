/**
 * Keyboard shortcuts catalog and platform-specific key resolution.
 * Provides structured shortcut groups for navigation, chat, and workspace management.
 */
import type { SendKey } from "./send-key";
import type { LocaleKey } from "@/locales";
import { t } from "./i18n";
import { isMacPlatform } from "./is-mac-platform";
import { searchRow } from "./search-shortcut-rows";

export { isMacPlatform };

/** Single keyboard shortcut entry with descriptions and platform-specific keys. */
export interface ShortcutItem {
  /** Stable identifier for the shortcut. */
  id: string;
  /** What it does, in a few words (#4097: the reference's short labels). */
  description: string;
  /** The grey words beside the label, when a few words need a precision. */
  hint?: string;
  /** Keys displayed on macOS (e.g. ["⌘", "K"]). */
  macKeys: string[];
  /** Keys displayed on Windows and Linux (e.g. ["Ctrl", "K"]); empty when
   * the shortcut exists on macOS only (the row is then not shown there). */
  winKeys: string[];
  /** A second chord that does the same, shown after a grey slash; an empty
   * list on a platform that has the first one only (src/lib/layout-chords.ts). */
  alt?: Pick<ShortcutItem, "macKeys" | "winKeys">;
}

/** Group of related shortcuts displayed under a section heading. */
export interface ShortcutGroup {
  /** Stable identifier of the group. */
  id?: ShortcutGroupId;
  /** Category display name (e.g. "Navigation"). */
  category: string;
  /** List of shortcuts belonging to this group. */
  items: ShortcutItem[];
}

/** The groups in the reference's order (#4097): Essentials and Chat first,
 * then Navigation, Panels and Window, then this app's own Calls and Groups. */
export type ShortcutGroupId = "essentials" | "chat" | "navigation" | "panels" | "window" | "calls" | "management";

const camel = (id: string) => (id === "shortcuts-cheat-sheet" ? "cheatSheet" : id.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase()));

/** A row whose description follows the interface language: read through a
 * getter, so the catalog is one constant and every read is in the language
 * chosen now (src/locales, `shortcuts.item.<camelCase id>`, the keys the
 * shortcuts window uses too). `hint`: the row has `shortcuts.hint.<id>`. */
function row(id: string, macKeys: string[], winKeys: string[], hint = false): ShortcutItem {
  const key = `shortcuts.item.${camel(id)}` as LocaleKey;
  const hintKey = `shortcuts.hint.${camel(id)}` as LocaleKey;
  const item: ShortcutItem = {
    id,
    get description() {
      return t(key);
    },
    macKeys,
    winKeys,
  };
  // a getter too (a spread would read it once, before the language loads)
  if (hint) Object.defineProperty(item, "hint", { get: () => t(hintKey), enumerable: true });
  return item;
}

function group(id: ShortcutGroupId, items: ShortcutItem[]): ShortcutGroup {
  return {
    id,
    get category() {
      return t(`shortcuts.group.${id}` as LocaleKey);
    },
    items,
  };
}

/**
 * Complete catalog of keyboard shortcuts available in Sagax, in the
 * reference's groups (#4097). The new-line row is shown as the Send row's
 * grey hint by the shortcuts window; it stays here so its keys follow the
 * send key setting like Send's.
 *
 * The reference's other chords (#8717, not in this catalog) split in two.
 * No feature to bind: find next/previous (⌘G, ⌘⇧G), voice start (⌃⇧V),
 * layout cycling (⌘⇧B over the composer's voice chord), ⌘L to a chat line,
 * the work review toggle (⌘⌥U, no screen yet). The features exist, but in
 * the thread's menu or the sidebar and not as an app-wide chord, so a chord
 * needs a thread context first: pin (⌘⌥P, ThreadMenu onPin), rename
 * (⌘⌥R, ThreadMenu onRename), archive (⌘⇧A, ThreadMenu onArchive), mark
 * unread (⌘⇧U, the sidebar's markUnread dispatch).
 */
export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  group("essentials", [
    // the reference publishes two chords for the command menu and for a new
    // chat: ⌘K and ⌘⇧P, ⌘N and ⌘⇧O (#8717)
    searchRow(row("command-palette", ["⌘", "K / ⌘", "⇧", "P"], ["Ctrl", "K / Ctrl", "Shift", "P"], true), { hint: "shortcuts.hint.searchPalette" }),
    searchRow(row("search-everything", ["⌘", "⇧", "F"], ["Ctrl", "Shift", "F"]), { description: "shortcuts.item.searchBots" }),
    row("new-bot", ["⌘", "N / ⌘", "⇧", "O"], ["Ctrl", "N / Ctrl", "Shift", "O"], true),
    row("send-message", ["Return"], ["Enter"]),
    row("jump-bot", ["⌘", "1–9"], ["Ctrl", "1–9"]),
    row("toggle-sidebar", ["⌘", "B"], ["Ctrl", "B"], true),
    // the macOS app menu's Settings item (electron/menu.mjs); no chord elsewhere
    row("settings", ["⌘", ","], []),
    row("shortcuts-cheat-sheet", ["⌘", "/"], ["Ctrl", "/"], true),
  ]),
  group("chat", [
    row("focus-composer", ["⌘", "I"], ["Ctrl", "I"]),
    row("find-conversation", ["⌘", "F"], ["Ctrl", "F"]),
    row("dictate", ["⌘", "D"], ["Ctrl", "D"], true),
    row("quote-selection", ["⌘", "L"], ["Ctrl", "L"]),
    row("new-line", ["⇧", "Return"], ["Shift", "Enter"]),
    row("edit-last-message", ["↑"], ["↑"], true),
    // the first follow-up choice under the latest reply, from an empty
    // message box (D-20261214-002); the desktop's own, the iPad has no such key
    row("send-suggestion", ["Tab"], ["Tab"]),
  ]),
  group("navigation", [
    row("switch-bot", ["⌘", "⇧", "[ / ]"], ["Ctrl", "Shift", "[ / ]"]),
    row("new-group", ["⌘", "⇧", "N"], ["Ctrl", "Shift", "N"]),
  ]),
  group("panels", [
    row("toggle-screen-panel", ["⌘", "⇧", "B"], ["Ctrl", "Shift", "B"], true),
    row("open-inbox", ["⌘", "⇧", "E"], ["Ctrl", "Shift", "E"]),
    row("open-notices", ["⌘", "⇧", "Y"], ["Ctrl", "Shift", "Y"]),
    row("close-panel", ["Esc"], ["Esc"], true),
  ]),
  // the View menu's roles (electron/menu.mjs `viewMenu`)
  group("window", [
    row("zoom", ["⌘", "+ / −"], ["Ctrl", "+ / −"], true),
    row("full-screen", ["⌃", "⌘", "F"], ["F11"]),
  ]),
  group("calls", [
    row("live-call-mute", ["⌘", "⇧", "M"], ["Ctrl", "Shift", "M"]),
    row("live-call-hang-up", ["⌘", "⇧", "H"], ["Ctrl", "Shift", "H"]),
  ]),
  group("management", [
    row("save-bulletin", ["⌘", "Return"], ["Ctrl", "Enter"], true),
    row("reorder-section", ["⌥", "↑ / ↓"], ["Alt", "↑ / ↓"], true),
  ]),
];

/** The app-wide chords added for parity with the reference design (2026-10-16). None was
 * bound before: ⌘B, ⌘I and ⌘L had no handler and no menu accelerator, ⌘⇧F
 * and ⌘⇧N were free (⌘F and ⌘N take only the unshifted chord). */
export type AppShortcut = "toggle-sidebar" | "focus-composer" | "search-everything" | "quote-selection" | "new-group" | "toggle-screen-panel" | "open-inbox" | "open-notices" | "command-palette" | "new-bot";

type ChordEvent = Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "isComposing" | "defaultPrevented"> & {
  code?: string;
  repeat?: boolean;
};

/** The typed letter, or the physical E / Y key when the layout is not Latin. */
function chordLetter(event: ChordEvent): string {
  const key = event.key.length === 1 ? event.key.toLowerCase() : "";
  if (/^[a-z]$/.test(key)) return key;
  if (event.code === "KeyE") return "e";
  if (event.code === "KeyY") return "y";
  return key;
}

/** Which app-wide chord a key press is: ⌘ on macOS, Ctrl elsewhere (never
 * both, never with ⌥), so an input method's keys and another modifier's own
 * chords pass through. Works from inside the composer like ⌘K and ⌘N do. */
export function appShortcutFor(
  event: ChordEvent,
  isMac: boolean = isMacPlatform(),
): AppShortcut | null {
  if (event.defaultPrevented || event.isComposing || event.altKey) return null;
  const mod = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (!mod) return null;
  const key = chordLetter(event);
  if (event.shiftKey) {
    if (key === "f") return "search-everything";
    if (key === "n") return "new-group";
    if (key === "b") return "toggle-screen-panel";
    if (key === "p") return "command-palette";
    if (key === "o") return "new-bot";
    if (event.repeat) return null;
    if (key === "e") return "open-inbox";
    if (key === "y") return "open-notices";
    return null;
  }
  if (key === "b") return "toggle-sidebar";
  if (key === "i") return "focus-composer";
  if (key === "l") return "quote-selection";
  return null;
}

export interface PanelKeyState {
  settingsOpen: boolean;
  dialogOpen: boolean;
  noticesAvailable: boolean;
  drawerOpen: boolean;
}

export type PanelKey = "close-drawer" | "open-inbox" | "open-notices";

/** Inbox (⌘⇧E) and notices (⌘⇧Y). Nothing while Settings or a dialog is
 * open, while a key is held, or for notices when none are on screen. A
 * narrow window closes the bot list first. The inbox chord never opens notices. */
export function openPanelShortcut(event: ChordEvent, state: PanelKeyState, isMac: boolean = isMacPlatform()): PanelKey | null {
  if (event.repeat || event.defaultPrevented || event.isComposing || event.altKey) return null;
  if (state.settingsOpen || state.dialogOpen) return null;
  const chord = appShortcutFor(event, isMac);
  if (chord !== "open-inbox" && chord !== "open-notices") return null;
  if (chord === "open-notices" && !state.noticesAvailable) return null;
  if (state.drawerOpen) return "close-drawer";
  return chord;
}

type Keys = Pick<ShortcutItem, "macKeys" | "winKeys">;
const ENTER: Keys = { macKeys: ["Return"], winKeys: ["Enter"] };
const SHIFT_ENTER: Keys = { macKeys: ["⇧", "Return"], winKeys: ["Shift", "Enter"] };
/** [send, new line] for each choice but the catalog's own Enter. */
const SEND_ROWS: Record<Exclude<SendKey, "enter">, [Keys, Keys]> = {
  "shift-enter": [SHIFT_ENTER, ENTER],
  "mod-enter": [{ macKeys: ["⌘", "Return"], winKeys: ["Ctrl", "Enter"] }, ENTER],
};

/** The catalog with its send and new-line rows following Settings →
 * Appearance → Send messages with. */
export function shortcutGroupsFor(sendKey: SendKey): readonly ShortcutGroup[] {
  if (sendKey === "enter") return SHORTCUT_GROUPS;
  const [send, newLine] = SEND_ROWS[sendKey];
  return SHORTCUT_GROUPS.map((group) => ({
    ...group,
    items: group.items.map((item) =>
      item.id === "send-message" ? { ...item, ...send }
        : item.id === "new-line" ? { ...item, ...newLine }
          : item),
  }));
}

/** Help chords must not interrupt editing, composition, or another dialog. */
export function shouldOpenKeyboardShortcuts(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.isComposing || event.altKey) return false;
  const helpKey = event.key === "?" && !event.metaKey && !event.ctrlKey;
  const helpChord = event.key === "/" && (event.metaKey || event.ctrlKey) && !event.shiftKey;
  if (!helpKey && !helpChord) return false;
  const target = event.target;
  return !(target instanceof HTMLElement && (
    target.isContentEditable || target.closest("input, textarea, select, dialog, [role=dialog]")
  ));
}

/**
 * Resolve the appropriate key representation for a shortcut item based on the host OS.
 */
export function shortcutKeysForPlatform(
  item: Pick<ShortcutItem, "macKeys" | "winKeys">,
  isMac: boolean = isMacPlatform(),
): string[] {
  return isMac ? item.macKeys : item.winKeys;
}
