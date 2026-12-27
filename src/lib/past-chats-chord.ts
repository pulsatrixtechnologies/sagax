// Searching past chats has no default chord in the list the Dots layout wears
// (#8717): the person assigns one from the keyboard shortcuts sheet. It is kept
// on this computer, as a string such as "meta+shift+f": the modifiers in the
// order ctrl, meta, alt, shift, then the key.
import { useSyncExternalStore } from "react";
import { shortcutKeysForPlatform, type ShortcutGroup, type ShortcutItem } from "./keyboard-shortcuts";

export const PAST_CHATS_CHORD_KEY = "sagax.pastChatsChord.v1";

// Cmd or Ctrl is required, so a chord never fires while the person types
const CHORD = /^(?=ctrl\+|meta\+)(ctrl\+)?(meta\+)?(alt\+)?(shift\+)?([a-z0-9]+|[[\],./\\;'`=-])$/;

const CODE_KEYS: Record<string, string> = {
  BracketLeft: "[", BracketRight: "]", Comma: ",", Period: ".", Slash: "/", Backslash: "\\",
  Semicolon: ";", Quote: "'", Backquote: "`", Equal: "=", Minus: "-",
};
const MODIFIER_KEYS = new Set(["Control", "Shift", "Meta", "Alt", "AltGraph", "CapsLock"]);

type ChordEvent = Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey"> & { code?: string };

// copy, paste, cut, select all, undo, redo, reload, close, new tab, quit,
// print, save, open, history, downloads, view source, the developer tools,
// zoom, the function keys and the editing keys: never taken from the person
const RESERVED = /^(?![a-z+]*alt\+)(?:ctrl\+)?(?:meta\+)?(?:shift\+)?(?:[0achijopqrstuvwxyz=-]|arrow[a-z]+|page[a-z]+|backspace|delete|insert|home|end|tab|enter|f\d+)$/;

/** Whether a chord belongs to text editing or the browser. */
export const isReservedChord = (chord: string): boolean => RESERVED.test(chord);

const canonical = (mods: ReadonlySet<string>, key: string) =>
  [...["ctrl", "meta", "alt", "shift"].filter((mod) => mods.has(mod)), key].join("+");

/** The chord a key press is, or null when it has no Cmd (macOS) or Ctrl, or is
 * a modifier alone. Punctuation and digits are read from the physical key, so
 * Shift does not change them; a letter is the typed one when it is Latin. */
export function chordOfEvent(event: ChordEvent, isMac: boolean): string | null {
  if (!(event.ctrlKey || (isMac && event.metaKey)) || (!isMac && event.metaKey)) return null;
  if (MODIFIER_KEYS.has(event.key)) return null;
  const code = event.code ?? "";
  const letter = /^Key([A-Z])$/.exec(code)?.[1];
  const key = /^[a-z]$/i.test(event.key) ? event.key.toLowerCase()
    : letter ? letter.toLowerCase()
      : /^(?:Digit|Numpad)(\d)$/.exec(code)?.[1] ?? CODE_KEYS[code] ?? event.key.toLowerCase();
  const mods = new Set<string>();
  if (event.ctrlKey) mods.add("ctrl");
  if (event.metaKey) mods.add("meta");
  if (event.altKey) mods.add("alt");
  if (event.shiftKey) mods.add("shift");
  const chord = canonical(mods, key);
  return CHORD.test(chord) ? chord : null;
}

const CAP_OF_MOD: Record<string, [mac: string, other: string]> = {
  ctrl: ["⌃", "Ctrl"], meta: ["⌘", "Meta"], alt: ["⌥", "Alt"], shift: ["⇧", "Shift"],
};
const CAP_OF_KEY: Record<string, string> = { arrowup: "↑", arrowdown: "↓", arrowleft: "←", arrowright: "→", enter: "Enter" };

/** The key caps of a chord on this platform. */
export function chordCaps(chord: string, isMac: boolean): string[] {
  const parts = chord.split("+");
  const key = parts.pop()!;
  return [...parts.map((mod) => CAP_OF_MOD[mod]![isMac ? 0 : 1]), CAP_OF_KEY[key] ?? (key.length === 1 ? key.toUpperCase() : key[0]!.toUpperCase() + key.slice(1))];
}

const MOD_OF_CAP: Record<string, string> = { "⌘": "meta", "⌃": "ctrl", "⌥": "alt", "⇧": "shift", Ctrl: "ctrl", Alt: "alt", Shift: "shift" };
const KEYS_OF_CAP: Record<string, string[]> = {
  "↑": ["arrowup"], "↓": ["arrowdown"], Return: ["enter"], Enter: ["enter"], Esc: ["escape"], "+": ["="], "−": ["-"],
  "1\u20139": ["1", "2", "3", "4", "5", "6", "7", "8", "9"],
};

/** Every chord a row's caps stand for: "K / ⌘ ⇧ P" is two, "[ / ]" too. */
function chordsOfCaps(caps: readonly string[]): string[] {
  const chords: string[] = [];
  let mods = new Set<string>();
  for (const cap of caps) {
    cap.split(" / ").forEach((part, at) => {
      const mod = MOD_OF_CAP[part];
      if (mod) {
        if (at > 0) mods = new Set();
        mods.add(mod);
        return;
      }
      for (const key of KEYS_OF_CAP[part] ?? [part.toLowerCase()]) chords.push(canonical(mods, key));
    });
  }
  return chords;
}

/** The row of the sheet that already uses this chord, or null. */
export function chordUsedBy(chord: string, groups: readonly ShortcutGroup[], isMac: boolean): ShortcutItem | null {
  // Find, the palette, shortcut sheet and shell navigation accept either modifier
  // on macOS even though the sheet shows only Command for these keys.
  const displayed = isMac && /^ctrl\+(?:meta\+)?(?:[fkn/1-9]|shift\+[[\]])$/.test(chord)
    ? chord.replace(/^ctrl\+(?:meta\+)?/, "meta+") : chord;
  return groups.flatMap((group) => group.items).find((item) =>
    [item, item.alt].some((keys) => keys && chordsOfCaps(shortcutKeysForPlatform(keys, isMac)).includes(displayed))) ?? null;
}

function chordPreference(key: string, fallback: string | null) {
  let session: string | null | undefined;
  const listeners = new Set<() => void>();

  function get(): string | null {
    if (session !== undefined) return session;
    try {
      const raw = globalThis.localStorage?.getItem(key);
      if (raw === null) return fallback;
      return raw && CHORD.test(raw) && !isReservedChord(raw) ? raw : null;
    } catch {
      return null;
    }
  }

  function onStorage(event: StorageEvent): void {
    if (event.key !== key && event.key !== null) return;
    session = undefined;
    for (const listener of listeners) listener();
  }

  function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    if (listeners.size === 1) window.addEventListener("storage", onStorage);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) window.removeEventListener("storage", onStorage);
    };
  }

  /** The assigned chord, followed live; null while none is assigned. */
  return {
    get,
    set(next: string | null): void {
      session = undefined;
      try {
        if (next) localStorage.setItem(key, next);
        else if (fallback) localStorage.setItem(key, "");
        else localStorage.removeItem(key);
      } catch {
        // the chord still holds for this session when storage is blocked or full
        session = next;
      }
      for (const listener of listeners) listener();
    },
    use: (): string | null => useSyncExternalStore(subscribe, get, () => null),
  };
}

export const pastChatsChord = chordPreference(PAST_CHATS_CHORD_KEY, null);
export const dotPanelChord = chordPreference("sagax.dotPanelChord.v1", "meta+.");
