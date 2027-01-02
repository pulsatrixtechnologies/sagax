/**
 * Keyboard shortcuts catalog and platform-specific key resolution.
 * Provides structured shortcut groups for navigation, chat, and workspace management.
 */
import type { SendKey } from "./send-key";
import type { LocaleKey } from "@/locales";
import { t } from "./i18n";
import { isMacPlatform } from "./is-mac-platform";
import { searchRow } from "./search-shortcut-rows";
import type { ShortcutItem } from "./shortcut-item";

export { isMacPlatform };
export type { ShortcutItem };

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
 * shortcuts window uses too). `hint`: the row has `shortcuts.hint.<id>`, or
 * the key named. */
function row(id: string, macKeys: string[], winKeys: string[], hint: boolean | LocaleKey = false): ShortcutItem {
  const key = `shortcuts.item.${camel(id)}` as LocaleKey;
  const hintKey = typeof hint === "string" ? hint : `shortcuts.hint.${camel(id)}` as LocaleKey;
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
 * The reference's other chords (#8717) are not in this catalog: the layout
 * inspired by Dots wears them through its `chords` slot
 * (src/lib/layout-chords.ts `dotsRows`), and every other layout keeps the
 * rows below. Its second chords for the command menu (⌘⇧P) and a new chat
 * (⌘⇧O) belong to that layout alone as well
 * (src/lib/layout-chords.ts `dotsSecondChordFor`, #8800).
 */
export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  group("essentials", [
    searchRow(row("command-palette", ["⌘", "K"], ["Ctrl", "K"], true), { hint: "shortcuts.hint.searchPalette" }),
    searchRow(row("search-everything", ["⌘", "⇧", "F"], ["Ctrl", "Shift", "F"]), { description: "shortcuts.item.searchBots" }),
    row("new-bot", ["⌘", "N"], ["Ctrl", "N"], true),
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
    // "Conversations et pages" does not fit beside its label at every width (#9858)
    Object.assign(row("visit-history", ["⌘", "[ / ]"], ["Ctrl", "[ / ]"], "shortcuts.hint.visitPlaces"), { wrapHint: true }),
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
export type AppShortcut = "toggle-sidebar" | "focus-composer" | "search-everything" | "quote-selection" | "new-group" | "toggle-screen-panel" | "open-inbox" | "open-notices";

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

/** #8718: the Dots theme's text size has a reset chord beside the zoom row
 * (src/lib/dots-appearance.ts answers it); the row shows while that theme is worn. */
const RESET_TEXT_SIZE = row("reset-text-size", ["⌘", "0"], ["Ctrl", "0"]);
const withDotsRows = (groups: readonly ShortcutGroup[]): readonly ShortcutGroup[] =>
  groups.map((group) => (group.id === "window" ? { ...group, items: [...group.items, RESET_TEXT_SIZE] } : group));

/** The catalog with its send and new-line rows following Settings →
 * Appearance → Send messages with, and the Dots theme's own rows while it is worn. */
export function shortcutGroupsFor(sendKey: SendKey, dots = false): readonly ShortcutGroup[] {
  const groups = dots ? withDotsRows(SHORTCUT_GROUPS) : SHORTCUT_GROUPS;
  if (sendKey === "enter") return groups;
  const [send, newLine] = SEND_ROWS[sendKey];
  return groups.map((group) => ({
    ...group,
    items: group.items.map((item) =>
      item.id === "send-message" ? { ...item, ...send }
        : item.id === "new-line" ? { ...item, ...newLine }
          : item),
  }));
}

/** "?" must not interrupt editing; neither key interrupts composition or another dialog. */
export function shouldOpenKeyboardShortcuts(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.isComposing || event.altKey) return false;
  const helpKey = event.key === "?" && !event.metaKey && !event.ctrlKey;
  const helpChord = event.key === "/" && (event.metaKey || event.ctrlKey) && !event.shiftKey;
  if (!helpKey && !helpChord) return false;
  const target = event.target;
  if (!(target instanceof HTMLElement)) return true;
  // "?" is a character to write; the chord writes nothing, so it also answers from a field
  return !target.closest("dialog, [role=dialog]") && (helpChord || !(target.isContentEditable || target.closest("input, textarea, select")));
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

const ARIA_KEYS: Record<string, string> = { "⌘": "Meta", "⇧": "Shift", "⌥": "Alt", "⌃": "Control", Ctrl: "Control", Esc: "Escape", Return: "Enter" };
/** Keys as `aria-keyshortcuts` writes them. */
export const ariaKeys = (keys: readonly string[]) => keys.map((key) => ARIA_KEYS[key] ?? key).join("+");

/** A catalog row's keys as `aria-keyshortcuts` writes them ("Meta+B"). */
export function ariaKeyShortcuts(id: string, isMac: boolean = isMacPlatform()): string | undefined {
  const item = SHORTCUT_GROUPS.flatMap((group) => group.items).find((entry) => entry.id === id);
  return item ? ariaKeys(shortcutKeysForPlatform(item, isMac)) || undefined : undefined;
}

/** The way back, for a tooltip (tip-layer.ts): the keys the catalog shows for
 * a control's `aria-keyshortcuts`, null for a chord it does not hold. */
export function shortcutForAriaKeys(value: string | null, isMac: boolean = isMacPlatform()): string | null {
  if (!value) return null;
  const item = SHORTCUT_GROUPS.flatMap((group) => group.items).find((entry) => ariaKeys(shortcutKeysForPlatform(entry, isMac)) === value);
  return item ? shortcutKeysForPlatform(item, isMac).join(" ") : null;
}

const KEY = /⌘|⇧|⌥|⌃|Ctrl|Shift|Alt|Meta|Esc|Enter|Return|Tab|Space|F\d{1,2}|[↑↓←→]|[A-Z0-9/,.;'[\]\\=-]/y;
const MODIFIER = /^(⌘|⇧|⌥|⌃|Ctrl|Shift|Alt|Meta)$/;

/** A title that ends with its chord in parentheses, "Search (⌘K)", as its
 * words and its keys; null when the parentheses hold anything else. */
export function titleWithKeys(title: string): { words: string; keys: string[] } | null {
  const [, words, chord] = /^(.*\S)\s*\(([^()]+)\)$/s.exec(title.trim()) ?? [];
  if (!words || !chord) return null;
  const keys: string[] = [];
  const rest = chord.replace(/\s+/g, "").replace(/(?<=.)\+(?=.)/g, "");
  for (KEY.lastIndex = 0; KEY.lastIndex < rest.length;) {
    const key = KEY.exec(rest)?.[0];
    if (!key) return null;
    keys.push(key);
  }
  return keys.length === 1 ? (keys[0] === "Esc" ? { words, keys } : null) : keys.slice(0, -1).every((key) => MODIFIER.test(key)) ? { words, keys } : null;
}
