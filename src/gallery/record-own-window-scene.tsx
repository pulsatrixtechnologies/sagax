/** The record window's gallery, its own-window scenes (M-20261210-006,
 * D-20261210-023), over the same stand-in console as record-window.tsx.
 * Invented records only.
 *   &desktop=1        the desktop app's bridge stubbed: a chip opens the record
 *                     outside the app (nothing opens here), and the page's own
 *                     « ⋯ » entry « Open in a window » sits beside the chat to compare
 *   &desktop=1&returned=1   a record put back in the app from its window: the
 *                     record window inside, whose head offers « Open in a window »
 *   scene=own-window  the record's own desktop window: the same record window
 *                     filling it, with « Put back in the app »
 *   &history=2        that window reused: the app's next record shown in it, the
 *                     one before under the back arrow */
import { useEffect, useState } from "react";
import { AppWindow } from "lucide-react";

import { MenuItem } from "../components/bot-settings/FilesSection";
import { RecordOwnWindowsHost, RecordOwnWindowView } from "../components/record-window/RecordOwnWindow";
import { t } from "../lib/i18n";
import { postRecordWindowMessage, recordOwnWindowsKey, recordWindowId, recordWindowRequestKey } from "../lib/record-own-windows";
import type { RecordRef } from "../../shared/record-cards";
import { useStoreOptional } from "../state/store";

export const GALLERY_RECORD_PERSON = "pr_gallery";
const WINDOW_ID = recordWindowId(GALLERY_RECORD_PERSON);

/** The desktop app's window bridge, stubbed: nothing opens. */
export function installRecordDesktopStub(): void {
  const stub = { open: async () => "created" as const, close: async () => true, onClosed: () => () => {} };
  window.ogb = { ...window.ogb, artifactWindow: stub } as typeof window.ogb;
}

/** The page's own « Open in a window » (its « ⋯ » menu, PageOpenWindowItem.tsx), drawn open beside the record window. */
export function PageWindowControlSample() {
  return (
    <div className="fixed left-4 top-28 z-[60] w-64" data-gallery-page-window-control="">
      <p className="mb-1 px-1 text-[12px] text-ink-tertiary">{t("pages.more")}</p>
      <div role="menu" className="menu-surface popover-surface flex flex-col gap-0.5 rounded-xl p-1 [box-shadow:var(--float-shadow)]">
        <MenuItem icon={<AppWindow size={14} />} label={t("pages.openWindow")} onClick={() => {}} />
      </div>
    </div>
  );
}

interface Shown { record: RecordRef; label: string; title: string }

const DRAFT = "bot:bot-gallery:thread-gallery";
function seedRecord(shown: Shown, at: number, pending = false): void {
  const entry = { windowId: WINDOW_ID, owner: GALLERY_RECORD_PERSON, botId: "bot-gallery", record: shown.record, label: shown.label, draftId: DRAFT, title: shown.title, at };
  try {
    if (pending) localStorage.setItem(recordWindowRequestKey(GALLERY_RECORD_PERSON), JSON.stringify(entry));
    else localStorage.setItem(recordOwnWindowsKey(GALLERY_RECORD_PERSON)!, JSON.stringify([entry]));
  } catch { /* the view says it has nothing to show */ }
}

/** A record's own desktop window, as its page draws it; with `next`, the app
 * asks for that record once the first one is drawn (the storage event another
 * window of this server would get). */
export function RecordOwnWindowScene({ first, next }: { first: Shown; next?: Shown }) {
  useState(() => seedRecord(first, 1));
  window.artifactWindowSelf = { ...window.artifactWindowSelf, showMain: async () => true, ready: async () => true } as typeof window.artifactWindowSelf;
  useEffect(() => {
    if (!next) return;
    const timer = setInterval(() => {
      if (!document.querySelector("[data-record-window-own][data-record-state=card]")) return;
      clearInterval(timer);
      seedRecord(next, 2, true);
      window.dispatchEvent(new StorageEvent("storage", { key: recordWindowRequestKey(GALLERY_RECORD_PERSON) }));
    }, 100);
    return () => clearInterval(timer);
  }, [next]);
  return <RecordOwnWindowView windowId={WINDOW_ID} />;
}

/** The app's window as a record comes back from its window (« Put back in the app »). */
export function ReturnedRecordSample({ record, label }: { record: RecordRef; label: string }) {
  const person = useStoreOptional()?.state.config?.viewer?.principalId;
  useEffect(() => {
    if (person !== GALLERY_RECORD_PERSON) return;
    seedRecord({ record, label, title: label }, 1);
    const timer = setTimeout(() => postRecordWindowMessage({ type: "return", windowId: WINDOW_ID, stamp: 1, record, label }), 50);
    return () => clearTimeout(timer);
  }, [record, label, person]);
  return <RecordOwnWindowsHost />;
}
