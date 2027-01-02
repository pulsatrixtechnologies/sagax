// The desktop keyboard chords a layout wears (the `chords` slot of
// src/lib/interface-layout.ts, #8697). "sagax" is the catalog of
// src/lib/keyboard-shortcuts.ts, unchanged. "grok" is the list Grok Bot
// publishes for its desktop app: the rows below replace, add to or leave out
// of that catalog, and `grokChordFor` reads the keys the same list gives.
// "dots" is the list published for the app that hosts the Dots conversation
// (#8717): `dotsRows` and `dotsChordFor`, the same way.
import type { LocaleKey } from "@/locales";
import { t } from "./i18n";
import { INTERFACE_LAYOUTS, interfaceLayoutChoice, type InterfaceLayout } from "./interface-layout";
import { isMacPlatform } from "./is-mac-platform";
import { ariaKeys, shortcutForAriaKeys, shortcutGroupsFor, shortcutKeysForPlatform, type ShortcutGroup, type ShortcutItem } from "./keyboard-shortcuts";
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

const chord = (mac: string[], win: string[]): Keys => ({ macKeys: mac, winKeys: win });

/** What one row of Sagax's catalog becomes in the list published for the
 * app that hosts the Dots conversation (#8717). */
function dotsRows(item: ShortcutItem): ShortcutItem[] {
  switch (item.id) {
    case "command-palette":
      return [added(item.id, "palette.aria", chord(item.macKeys, item.winKeys))];
    case "new-bot":
      return [added(item.id, "sidebar.newChat.title", chord(item.macKeys, item.winKeys))];
    // searching past chats has no default chord there: the person assigns it in the sheet
    case "search-everything":
      return [{ ...added("search-past-chats", "shortcuts.item.searchPastChats", chord([], [])), assignable: true }];
    // Cmd/Ctrl+Comma on every platform
    case "settings":
      return [{ ...item, winKeys: ["Ctrl", ","] }];
    // the find bar's next and previous match
    case "find-conversation":
      return [item, added("find-next", "shortcuts.item.findNext", chord(["⌘", "G"], ["Ctrl", "G"]), { alt: chord(["⌘", "⇧", "G"], ["Ctrl", "Shift", "G"]) })];
    // Cmd/Ctrl+L goes to a line in the conversation (#8717); quoting keeps its button
    case "quote-selection":
      return [added("go-to-line", "shortcuts.item.goToLine", chord(["⌘", "L"], ["Ctrl", "L"]))];
    // Up in an empty message box brings the previous prompt back
    case "edit-last-message":
      return [added("restore-prompt", "shortcuts.item.restorePrompt", chord(["↑"], ["↑"]), { hint: "shortcuts.hint.editLastMessage" })];
    // Cmd/Ctrl+Shift+N is a chat that is not remembered; then the open chat's own chords
    case "new-group":
      return [
        added("private-chat", "confidential.new", chord(["⌘", "⇧", "N"], ["Ctrl", "Shift", "N"])),
        added("pin-chat", "shortcuts.item.pinChat", chord(["⌘", "⌥", "P"], ["Ctrl", "Alt", "P"])),
        added("rename-chat", "task.renameAria", chord(["⌘", "⌥", "R"], ["Ctrl", "Alt", "R"])),
        // the work review opens and closes on this chord while it is on offer (#8717)
        added("work-review", "shortcuts.item.workReview", chord(["⌘", "⌥", "U"], ["Ctrl", "Alt", "U"])),
        added("archive-chat", "shortcuts.item.archiveChat", chord(["⌘", "⇧", "A"], ["Ctrl", "Shift", "A"])),
        added("mark-unread", "sidebar.bot.markUnread", chord(["⌘", "⇧", "U"], ["Ctrl", "Shift", "U"])),
      ];
    // Cmd/Ctrl+Shift+B cycles the layouts (D-20261226-016); the bot's screen keeps its button
    case "toggle-screen-panel":
      return [added("next-layout", "shortcuts.item.nextLayout", chord(["⌘", "⇧", "B"], ["Ctrl", "Shift", "B"]))];
    // Control+Shift+V starts the voice conversation, on macOS only
    case "live-call-mute":
      return [added("start-voice", "shortcuts.item.startVoice", chord(["⌃", "⇧", "V"], [])), item];
    default:
      return [item];
  }
}

/** The model menu of the message box (#11827): the reference's own chord on
 * macOS. Ctrl+Shift+I opens the developer tools on Windows and Linux. */
const MODEL_MENU = chord(["⌘", "⇧", "I"], ["Ctrl", "Alt", "I"]);

function claudeRows(item: ShortcutItem): ShortcutItem[] {
  const keys = chord(item.macKeys, item.winKeys);
  switch (item.id) {
    case "focus-composer": return [item, added("model-menu", "shortcuts.item.modelMenu", MODEL_MENU)];
    case "new-bot": return [added(item.id, "projects.conversation.untitled", keys)];
    case "jump-bot": return [added(item.id, "shortcuts.item.jumpConversation", keys)];
    case "switch-bot": return [
      added(item.id, "shortcuts.item.switchConversation", keys),
      added("cycle-conversations", "sidebar.places.latest", chord(["⌃", "Tab"], ["Ctrl", "Tab"]),
        { alt: chord(["⌃", "⇧", "Tab"], ["Ctrl", "Shift", "Tab"]) }),
    ];
    default: return [item];
  }
}

/** The controls of the Claude layout whose tooltip shows a chord (#11827). */
export type ClaudeControl = "history-back" | "history-forward" | "open-inbox" | "model-menu";

/** A control's keys, read from that layout's own list; back and forward share a row. */
function claudeControlKeys(control: ClaudeControl, isMac: boolean): string[] {
  const id = control.startsWith("history-") ? "visit-history" : control;
  const item = shortcutGroupsForChords("enter", "claude").flatMap((group) => group.items).find((entry) => entry.id === id)!;
  const keys = shortcutKeysForPlatform(item, isMac);
  return id === control ? keys : [...keys.slice(0, -1), keys.at(-1)!.split(" / ")[control === "history-back" ? 0 : 1]!];
}

/** Those keys as `aria-keyshortcuts` writes them, in the Claude layout only. */
export function claudeControlAriaKeys(control: ClaudeControl, chords: ChordSet, isMac: boolean = isMacPlatform()): string | undefined {
  return chords === "claude" ? ariaKeys(claudeControlKeys(control, isMac)) : undefined;
}

const CLAUDE_CONTROLS: readonly ClaudeControl[] = ["history-back", "history-forward", "open-inbox", "model-menu"];

/** The chord a tooltip shows for a control's `aria-keyshortcuts`: the
 * catalog's, and in the Claude layout that of its own controls. */
export function tipChordFor(value: string | null, isMac: boolean = isMacPlatform()): string | null {
  const own = shortcutForAriaKeys(value, isMac);
  if (own || !value || activeChords() !== "claude") return own;
  const control = CLAUDE_CONTROLS.find((entry) => claudeControlAriaKeys(entry, "claude", isMac) === value);
  return control ? claudeControlKeys(control, isMac).join(" ") : null;
}

/** Cmd+Shift+I on macOS, Ctrl+Alt+I elsewhere; never the letter AltGr types. */
export function isClaudeModelChord(event: ChordEvent & Partial<Pick<KeyboardEvent, "getModifierState">>, isMac: boolean = isMacPlatform()): boolean {
  if (event.defaultPrevented || event.isComposing || !modOf(event, isMac) || letterOf(event) !== "i") return false;
  return isMac ? event.shiftKey && !event.altKey : event.altKey && !event.shiftKey && !event.getModifierState?.("AltGraph");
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
    // the history holds chats alone here, and says so
    case "visit-history":
      return [added(item.id, "shortcuts.item.visitHistory", { macKeys: item.macKeys, winKeys: item.winKeys }, { hint: "shortcuts.hint.visitHistory" })];
    // Alt+Up and Alt+Down, or Alt+Left and Alt+Right; then cycling with Control on every platform
    case "switch-bot":
      return [
        { ...item, macKeys: ["⌥", "↑ / ↓"], winKeys: ["Alt", "↑ / ↓"], alt: { macKeys: ["⌥", "← / →"], winKeys: ["Alt", "← / →"] } },
        added("cycle-bots", "shortcuts.item.cycleBots", { macKeys: ["⌃", "Tab"], winKeys: ["Ctrl", "Tab"] }, { alt: { macKeys: ["⌃", "⇧", "Tab"], winKeys: ["Ctrl", "Shift", "Tab"] } }),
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

/** The reference's second chords for the command menu (⌘⇧P) and a new chat
 * (⌘⇧O), published by the layout inspired by Dots alone (#8717, #8800):
 * `dotsSecondChordFor` answers them and `withDotsSecondChordKeys` lists
 * them, only while that layout is worn; every other layout keeps the
 * catalog's own keys, as before #8733. */
export type DotsSecondChord = "command-palette" | "new-bot";

const DOTS_SECOND_CHORD_KEYS: Record<DotsSecondChord, Keys> = {
  "command-palette": { macKeys: ["⌘", "K / ⌘", "⇧", "P"], winKeys: ["Ctrl", "K / Ctrl", "Shift", "P"] },
  "new-bot": { macKeys: ["⌘", "N / ⌘", "⇧", "O"], winKeys: ["Ctrl", "N / Ctrl", "Shift", "O"] },
};

function wearsDots(): boolean {
  return interfaceLayoutChoice.get() === "dots";
}

/** Which of the two the key press is, in the Dots layout only; ⌘ on macOS
 * and Ctrl elsewhere, never with ⌥, as the catalog's own chords are read. */
export function dotsSecondChordFor(event: ChordEvent, isMac: boolean = isMacPlatform()): DotsSecondChord | null {
  if (!wearsDots() || event.defaultPrevented || event.isComposing || event.altKey) return null;
  if (!(isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) || !event.shiftKey) return null;
  const key = event.key.length === 1 ? event.key.toLowerCase() : "";
  if (key === "p") return "command-palette";
  if (key === "o") return "new-bot";
  return null;
}

/** The two rows above with the Dots layout's second chord in their keys,
 * in that layout only; the rows of every other layout stay the catalog's. */
function withDotsSecondChordKeys(groups: readonly ShortcutGroup[]): readonly ShortcutGroup[] {
  if (!wearsDots()) return groups;
  return groups.map((group) => ({
    ...group,
    items: group.items.map((item) => (item.id in DOTS_SECOND_CHORD_KEYS ? { ...item, ...DOTS_SECOND_CHORD_KEYS[item.id as DotsSecondChord] } : item)),
  }));
}

/** The shortcuts sheet's catalog for a layout's chords, its send and
 * new-line rows following the send key setting, with the Dots theme's own
 * rows while it is worn (#8718), and the Dots layout's two second chords
 * on the command menu and new chat rows (#8800). */
export function shortcutGroupsForChords(sendKey: SendKey, chords: ChordSet = activeChords(), dots = false): readonly ShortcutGroup[] {
  const groups = withDotsSecondChordKeys(shortcutGroupsFor(sendKey, dots));
  if (chords === "sagax") return groups;
  return groups.map((group) => ({
    ...group,
    items: group.items.flatMap((item) => (chords === "claude" ? claudeRows(item) : chords === "dots" ? dotsRows(item) : grokRows(item, sendKey))),
  }));
}

export type LayoutChord =
  | "previous-bot" | "next-bot" | "history-back" | "history-forward"
  | "conversation-details" | "connect-apps" | "settings" | "send" | "search-bots";

type ChordEvent = Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "isComposing" | "defaultPrevented"> & { code?: string };

/** The typed letter, or the physical key when a modifier or the layout
 * changed what it types (⌥B types another character on macOS). */
function letterOf(event: ChordEvent): string {
  const key = event.key.length === 1 ? event.key.toLowerCase() : "";
  if (/^[a-z]$/.test(key)) return key;
  return /^Key[A-Z]$/.test(event.code ?? "") ? event.code!.slice(3).toLowerCase() : key;
}

/** The palette owns the K toggle, including the switch back from bot search. */
export function isPaletteToggle(event: ChordEvent): boolean {
  if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return false;
  return (activeChords() === "grok" ? letterOf(event) : event.key.toLowerCase()) === "k";
}

/** Back (-1) or forward (1) through the places visited, in the layouts other
 * than grok (#9858): ⌘ on macOS and Ctrl elsewhere with a bracket, or the
 * physical bracket key when the keyboard types another character there. With
 * Shift it stays the previous or next bot. */
export function historyStepFor(event: Pick<ChordEvent, "key" | "code" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">, isMac: boolean = isMacPlatform()): -1 | 1 | null {
  if (!(isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) || event.shiftKey || event.altKey) return null;
  if (event.key === "[" || event.code === "BracketLeft") return -1;
  if (event.key === "]" || event.code === "BracketRight") return 1;
  return null;
}

/** Which chord of the published list a key press is. ⌘ on macOS and Ctrl
 * elsewhere, except cycling, which is Control on every platform. */
export function grokChordFor(event: ChordEvent, isMac: boolean = isMacPlatform()): LayoutChord | null {
  if (event.defaultPrevented || event.isComposing) return null;
  const { key, code } = event;
  if (event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
    if (key === "ArrowUp" || key === "ArrowLeft") return "previous-bot";
    return key === "ArrowDown" || key === "ArrowRight" ? "next-bot" : null;
  }
  if (key === "Tab" && event.ctrlKey && !event.metaKey && !event.altKey) return event.shiftKey ? "previous-bot" : "next-bot";
  if (!(isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)) return null;
  const letter = letterOf(event);
  if (event.altKey) return !event.shiftKey && letter === "b" ? "conversation-details" : null;
  if (event.shiftKey) {
    if (letter === "f") return "search-bots";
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

export const DOTS_RENAME_CHAT = "dots-rename-chat";

export type DotsChord =
  | "none" | "settings" | "go-to-line" | "next-layout" | "private-chat"
  | "pin-chat" | "rename-chat" | "work-review" | "archive-chat" | "mark-unread" | "start-voice";

const modOf = (event: ChordEvent, isMac: boolean) => (isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey);

/** Which chord of the list published for the Dots conversation's app a key
 * press is (#8717). "none": a chord of Sagax's own that this list does not
 * have (Cmd/Ctrl+Shift+F), so nothing answers it. */
export function dotsChordFor(event: ChordEvent, isMac: boolean = isMacPlatform()): DotsChord | null {
  if (event.defaultPrevented || event.isComposing) return null;
  const letter = letterOf(event);
  // Control on macOS, where the list gives this chord and no other platform
  if (isMac && event.ctrlKey && event.shiftKey && !event.metaKey && !event.altKey) return letter === "v" ? "start-voice" : null;
  if (!modOf(event, isMac)) return null;
  if (event.altKey) {
    if (event.shiftKey) return null;
    return letter === "p" ? "pin-chat" : letter === "r" ? "rename-chat" : letter === "u" ? "work-review" : null;
  }
  if (event.shiftKey) {
    if (letter === "b") return "next-layout";
    return letter === "f" ? "none" : letter === "n" ? "private-chat" : letter === "a" ? "archive-chat" : letter === "u" ? "mark-unread" : null;
  }
  return letter === "l" ? "go-to-line" : event.key === "," ? "settings" : null;
}

/** The find bar's next (1) or previous (-1) match: Cmd/Ctrl+G, with Shift to go back. */
export function dotsFindStep(event: ChordEvent, isMac: boolean = isMacPlatform()): 1 | -1 | null {
  if (event.defaultPrevented || event.isComposing || event.altKey || !modOf(event, isMac) || letterOf(event) !== "g") return null;
  return event.shiftKey ? -1 : 1;
}
