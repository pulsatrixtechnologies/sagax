// The two search rows of the shortcuts catalog (src/lib/keyboard-shortcuts.ts)
// in a layout whose search chords are split (interface-layout.ts `search`,
// #8696): ⌘K keeps its label and says what it finds, ⌘⇧F is the bots search.
// Read through getters, like the catalog's own rows, so one constant follows
// the layout and the language chosen now. Every other layout reads the row
// it was given, unchanged.
import type { LocaleKey } from "@/locales";
import { t } from "./i18n";
import { INTERFACE_LAYOUTS, interfaceLayoutChoice } from "./interface-layout";
import type { ShortcutItem } from "./keyboard-shortcuts";

export function searchRow(item: ShortcutItem, split: { description?: LocaleKey; hint?: LocaleKey }): ShortcutItem {
  const on = () => INTERFACE_LAYOUTS[interfaceLayoutChoice.get()].search === "split";
  const row: ShortcutItem = {
    id: item.id,
    get description() {
      return on() && split.description ? t(split.description) : item.description;
    },
    macKeys: item.macKeys,
    winKeys: item.winKeys,
  };
  if (split.hint || "hint" in item) {
    Object.defineProperty(row, "hint", { get: () => (on() && split.hint ? t(split.hint) : item.hint), enumerable: true });
  }
  return row;
}
