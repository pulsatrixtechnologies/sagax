// The keys of a shortcuts sheet row the person assigns (#8717): searching past
// chats. "Assign" reads the next chord with Cmd or Ctrl, Escape cancels, and a
// chord another row already uses is refused with that row's name.
import { useEffect, useState } from "react";

import { t } from "@/lib/i18n";
import type { ShortcutGroup } from "@/lib/keyboard-shortcuts";
import { chordCaps, chordOfEvent, chordUsedBy, pastChatsChord } from "@/lib/past-chats-chord";
import { KeyCap } from "./KeyCap";

const BUTTON = "h-6 shrink-0 rounded-md border-[0.5px] border-ink/[0.12] bg-ink/[0.04] px-2 text-[12px] leading-4 text-ink hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70";

export function ShortcutAssign({ groups, isMac }: { groups: readonly ShortcutGroup[]; isMac: boolean }) {
  const chord = pastChatsChord.use();
  const [recording, setRecording] = useState(false);
  const [usedBy, setUsedBy] = useState<string | null>(null);

  // ahead of the app's own window listeners: the keys pressed here are read, never answered
  useEffect(() => {
    if (!recording) return;
    const onKey = (event: KeyboardEvent) => {
      // Tab leaves the row's button as usual
      if (event.key === "Tab" && !event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key === "Escape") {
        setRecording(false);
        setUsedBy(null);
        return;
      }
      const next = chordOfEvent(event, isMac);
      if (!next || event.repeat) return;
      const row = chordUsedBy(next, groups, isMac);
      setUsedBy(row?.description ?? null);
      if (row) return;
      pastChatsChord.set(next);
      setRecording(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [recording, groups, isMac]);

  return (
    <span className="flex min-w-0 flex-wrap items-center justify-end gap-1.5 py-1">
      <span className="text-[13px] leading-[18px] text-ink-tertiary" role="status" data-shortcut-assign-status="">
        {recording
          ? usedBy ? t("shortcuts.assign.used", { name: usedBy }) : t("shortcuts.assign.recording")
          : chord ? null : t("shortcuts.assign.none")}
      </span>
      {!recording && chord && (
        <span dir="ltr" className="inline-flex shrink-0 items-center gap-1" data-shortcut-keys="">
          {chordCaps(chord, isMac).map((cap) => <KeyCap key={cap}>{cap}</KeyCap>)}
        </span>
      )}
      <button
        type="button"
        className={BUTTON}
        onClick={() => {
          setUsedBy(null);
          if (recording) setRecording(false);
          else if (chord) pastChatsChord.set(null);
          else setRecording(true);
        }}
      >
        {recording ? t("common.cancel") : chord ? t("shortcuts.assign.remove") : t("shortcuts.assign.button")}
      </button>
    </span>
  );
}
