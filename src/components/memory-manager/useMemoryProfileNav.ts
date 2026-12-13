// Memory inside My profile (#6183): the tab and the note open are the profile's own views (src/lib/profile-views.ts:
// `memory`, `memory-map`, `memory-tags`, `memory-quality`, and `memory-note` with the note's key), so the frame's
// back, the pill, an address and a link from the profile page all land on the same page. The create and move forms
// stay screens of the Notes view, as today. Every change of tab or of note goes through `showProfile`.
import { useCallback, useRef, useState, type SetStateAction } from "react";

import type { ProfileViewName } from "@/lib/profile-views";
import { currentProfileView } from "@/state/store/reduce-profile";
import { useStoreFields, useStoreDispatch } from "@/state/store-selector";
import type { MemoryView } from "./memory-manager-scope";
import type { MemoryNav, MemoryScreen } from "./useMemoryManagerState";

const TAB_OF: Partial<Record<ProfileViewName, MemoryView>> = { memory: "notes", "memory-note": "notes", "memory-map": "map", "memory-tags": "tags", "memory-quality": "quality" };
const VIEW_OF: Record<MemoryView, ProfileViewName> = { notes: "memory", map: "memory-map", tags: "memory-tags", quality: "memory-quality" };

export function useMemoryProfileNav(): MemoryNav & {
  /** The profile shows one note's page (`memory-note`). */
  onNote: boolean;
  /** That note's key (a row's key); none when the address named no note. */
  noteKey: string | undefined;
} {
  const state = useStoreFields("profileView", "activeView", "routinesFocus", "achievementsFocus");
  const dispatch = useStoreDispatch();
  const profileView = currentProfileView(state) ?? "memory";
  const onNote = profileView === "memory-note";
  const noteKey = onNote ? state.profileView.noteId : undefined;
  const view: MemoryView = TAB_OF[profileView] ?? "notes";
  const [edit, setEdit] = useState(false);
  const [form, setForm] = useState<MemoryScreen>({ kind: "list" });
  const screen: MemoryScreen = onNote ? { kind: "note", key: noteKey ?? "", ...(edit ? { edit } : {}) } : form;
  const latest = useRef({ view, screen, onNote, noteKey });
  latest.current = { view, screen, onNote, noteKey };

  const setView = useCallback((action: SetStateAction<MemoryView>) => {
    const now = latest.current;
    const next = typeof action === "function" ? action(now.view) : action;
    // the note's page is a screen of Notes: asking for Notes there changes nothing
    if (next !== now.view) dispatch({ type: "showProfile", view: VIEW_OF[next] });
  }, [dispatch]);

  const setScreen = useCallback((action: SetStateAction<MemoryScreen>) => {
    const now = latest.current;
    const next = typeof action === "function" ? action(now.screen) : action;
    if (next.kind === "note") {
      setEdit(Boolean(next.edit));
      if (!now.onNote || now.noteKey !== next.key) dispatch({ type: "showProfile", view: "memory-note", noteId: next.key });
      return;
    }
    setForm(next);
    if (now.onNote) dispatch({ type: "showProfile", view: "memory" });
  }, [dispatch]);

  return { view, setView, screen, setScreen, onNote, noteKey };
}
