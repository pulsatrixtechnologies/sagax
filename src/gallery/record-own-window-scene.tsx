/** The record window's gallery, its own-window scenes (M-20261210-006), over
 * the same stand-in console as record-window.tsx. Invented records only.
 *   &desktop=1        the desktop app's bridge stubbed: the record window's head
 *                     offers « Open in a window », and the page's own « ⋯ » entry
 *                     of the same words and glyph sits beside it to compare
 *   scene=own-window  the record's own desktop window: the same record window
 *                     filling it, with « Put back in the app » */
import { AppWindow } from "lucide-react";

import { MenuItem } from "../components/bot-settings/FilesSection";
import { RecordOwnWindowView } from "../components/record-window/RecordOwnWindow";
import { t } from "../lib/i18n";
import { recordOwnWindowsKey, recordWindowId } from "../lib/record-own-windows";

import type { RecordRef } from "../../shared/record-cards";

/** The invented person the gallery is signed in as. */
export const GALLERY_RECORD_PERSON = "pr_gallery";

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

/** A record's own desktop window, as its page draws it. */
export function RecordOwnWindowScene({ record, label, title }: { record: RecordRef; label: string; title: string }) {
  const windowId = recordWindowId(record, GALLERY_RECORD_PERSON);
  const key = recordOwnWindowsKey(GALLERY_RECORD_PERSON);
  try {
    if (key) localStorage.setItem(key, JSON.stringify([{ windowId, owner: GALLERY_RECORD_PERSON, botId: "bot-gallery", record, label, draftId: "bot:bot-gallery:thread-gallery", title }]));
  } catch { /* the view says it has nothing to show */ }
  window.artifactWindowSelf = { ...window.artifactWindowSelf, showMain: async () => true } as typeof window.artifactWindowSelf;
  return <RecordOwnWindowView windowId={windowId} />;
}
