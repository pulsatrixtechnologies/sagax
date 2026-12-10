// Where the record window is (M-20261210-006): inside the app's window, where
// its head offers « Open in a window » (the page's own glyph and words,
// src/components/PageOpenWindowItem.tsx), or in a desktop window of its own
// (src/lib/record-own-windows.ts), where the frame fills that window and its
// head offers « Put back in the app » instead. The record view itself does not
// change: RecordWindow.tsx reads this scope for its frame, and draws the one
// control beside its close.
import { createContext, useContext } from "react";
import { AppWindow, PictureInPicture2 } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { DIALOG } from "@/components/SettingsPrimitives";

export interface RecordOwnWindowScope {
  /** the record is in a desktop window of its own: the frame fills it, the OS window moves and sizes it */
  detached?: boolean;
  /** put the record shown in a window of its own, at the frame's size (the desktop app only) */
  open?: (size: { width: number; height: number }) => void;
  /** put it back in the app's window */
  back?: () => void;
}

const NONE: RecordOwnWindowScope = {};
export const RecordOwnWindowContext = createContext<RecordOwnWindowScope>(NONE);

export function useRecordOwnWindow(): RecordOwnWindowScope {
  return useContext(RecordOwnWindowContext);
}

/** Beside the head's close, the round button of the same look: out to a window, or back in. */
const BESIDE_CLOSE = "right-[46px]";
/** The head keeps clear of both round buttons (its own padding keeps clear of the close only). */
export const HEAD_CLEAR_OF_TWO = "[&>[data-record-head]]:pe-[84px]";

export function RecordOwnWindowControl({ scope, size }: { scope: RecordOwnWindowScope; size: { width: number; height: number } }) {
  if (scope.detached) {
    if (!scope.back) return null;
    const label = t("recordCard.ownWindow.back");
    return (
      <button type="button" data-record-own-window-back="" aria-label={label} title={label} className={cn(DIALOG.close, BESIDE_CLOSE)} onClick={scope.back}>
        <PictureInPicture2 size={18} aria-hidden="true" />
      </button>
    );
  }
  if (!scope.open) return null;
  const open = scope.open;
  const label = t("pages.openWindow");
  return (
    <button type="button" data-record-own-window-open="" aria-label={label} title={label} className={cn(DIALOG.close, BESIDE_CLOSE)} onClick={() => open(size)}>
      <AppWindow size={18} aria-hidden="true" />
    </button>
  );
}
