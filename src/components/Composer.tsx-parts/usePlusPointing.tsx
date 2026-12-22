// #9689 (UPS-1-6): the pointing tool's row in the composer's + menu. The
// tool itself is the desktop shell's Quick bar (electron/quick-bar.mjs), which
// starts picking as soon as it opens (M-20261216-001); the row opens that bar
// and shows the shortcut beside the label. On a Mac the bar's key is the bots'
// chord with 0, so the shown keys follow botHotkeyModifierChoice, the same
// kept setting Settings > General > Shortcuts writes and the shell reads
// (Settings' chord list and electron/bot-roster.mjs HOTKEY_MODIFIERS agree).
// On Windows the key is the fixed one of electron/screen-capture-hotkey.mjs.
// Elsewhere (Linux, the web app) the bar has no key and the row is not offered.
import { MousePointer2 } from "lucide-react";
import { t } from "@/lib/i18n";
import { isMacPlatform } from "@/lib/keyboard-shortcuts";
import { botHotkeyModifierChoice } from "@/lib/desktop-shell-preferences";
import type { PlusMenuItem } from "../ComposerControls";

/** The Mac chord's keys as the menu shows them: "CommandOrControl" is one
 * key name, never two; ⌘ ⇧ ⌥ are the menu's own marks. */
const MAC_CHORD: Record<"cmd-shift" | "cmd-alt" | "ctrl-alt", string[]> = {
  "cmd-shift": ["⌘", "⇧"],
  "cmd-alt": ["⌘", "⌥"],
  "ctrl-alt": ["⌃", "⌥"],
};

/** The pointing shortcut as the + menu shows it, for the person's kept chord;
 * null where the Quick bar has no global key (Windows shows its fixed one). */
export function pointingShortcut(modifier = botHotkeyModifierChoice.get()): string | null {
  if (!isMacPlatform()) return null;
  return [...(MAC_CHORD[modifier] ?? MAC_CHORD["cmd-shift"]), "0"].join("");
}

export function usePlusPointing(open: () => void): PlusMenuItem | null {
  const modifier = botHotkeyModifierChoice.use();
  const shown = pointingShortcut(modifier);
  if (!shown) return null;
  return {
    id: "point",
    group: "add",
    label: t("composer.plus.point"),
    icon: <MousePointer2 size={16} aria-hidden="true" />,
    hint: shown,
    onSelect: open,
  };
}