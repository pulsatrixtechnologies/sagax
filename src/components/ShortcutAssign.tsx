// The shortcuts sheet row whose keys the person assigns (#8717): searching past
// chats. "Assign" reads the next chord with Cmd or Ctrl, Escape cancels, and a
// chord another row, text editing or the browser already uses is refused. The
// row keeps two lines in every state: the label with its button, then the
// status or the keys, so nothing under it moves.
import { useEffect, useState } from "react";

import { t } from "@/lib/i18n";
import type { ShortcutGroup } from "@/lib/keyboard-shortcuts";
import { chordCaps, chordOfEvent, chordUsedBy, isReservedChord, dotPanelChord, pastChatsChord } from "@/lib/past-chats-chord";
import { KeyCap } from "./KeyCap";

// one width for Assign, Cancel and Remove, so the label beside it never rewraps
const BUTTON = "h-6 min-w-[5.5rem] shrink-0 rounded-md border-[0.5px] border-ink/[0.12] bg-ink/[0.04] px-2 text-[12px] leading-4 text-ink hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70";

export function ShortcutAssign({ label, groups, isMac, panel = false }: { panel?: boolean; label: string; groups: readonly ShortcutGroup[]; isMac: boolean }) {
  const preference = panel ? dotPanelChord : pastChatsChord;
  const chord = preference.use();
  const [recording, setRecording] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);

  // ahead of the app's own window listeners: the keys pressed here are read, never answered
  useEffect(() => {
    if (!recording) return;
    const onKey = (event: KeyboardEvent) => {
      const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
      // Tab moves as usual, and Enter or Space presses the focused button
      if (event.key === "Tab" && !event.ctrlKey && !event.metaKey) return;
      if (plain && !event.repeat && (event.key === "Enter" || event.key === " ")
        && event.target instanceof Element && event.target.closest("button")) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key === "Escape") {
        setRecording(false);
        setRefused(null);
        return;
      }
      const next = chordOfEvent(event, isMac);
      if (!next || event.repeat) return;
      const row = chordUsedBy(next, groups, isMac);
      const other = panel ? pastChatsChord : dotPanelChord;
      const why = isMac && next === other.get() ? t("shortcuts.assign.reserved") : row ? t("shortcuts.assign.used", { name: row.description })
        : isReservedChord(next) ? t("shortcuts.assign.reserved") : null;
      setRefused(why);
      if (why) return;
      preference.set(next);
      setRecording(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [recording, groups, isMac, panel, preference]);

  const status = recording ? refused ?? t("shortcuts.assign.recording") : chord ? null : t("shortcuts.assign.none");

  return (
    <span className="flex min-w-0 flex-1 flex-col py-1">
      <span className="flex min-h-6 items-center justify-between gap-3" data-shortcut-assign-line="label">
        <span className="min-w-0">{label}</span>
        <button
          type="button"
          className={BUTTON}
          onClick={() => {
            setRefused(null);
            if (recording) setRecording(false);
            else if (chord) preference.set(null);
            else setRecording(true);
          }}
        >
          {recording ? t("common.cancel") : chord ? t("shortcuts.assign.remove") : t("shortcuts.assign.button")}
        </button>
      </span>
      <span className="flex h-5 min-w-0 items-center" data-shortcut-assign-line="status">
        <span className="truncate text-[13px] leading-[18px] text-ink-tertiary" role="status" title={status ?? undefined} data-shortcut-assign-status="">{status}</span>
        {!recording && chord && (
          <span dir="ltr" className="inline-flex shrink-0 items-center gap-1" data-shortcut-keys="">
            {chordCaps(chord, isMac).map((cap) => <KeyCap key={cap}>{cap}</KeyCap>)}
          </span>
        )}
      </span>
    </span>
  );
}
