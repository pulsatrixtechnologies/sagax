// The work review of the layout inspired by Dots (#8717): the finished
// work's list (FinishedWork) over the conversation as a sheet. The chord
// that opens it (Cmd/Ctrl+Option+U) closes it again, as do Escape and its
// close button.
import type { KeyboardEvent } from "react";
import { t } from "@/lib/i18n";
import { FinishedWork } from "./FinishedWork";

export function WorkReview({ drafts, onClose }: { drafts: Map<string, string>; onClose: () => void }) {
  const key = (event: KeyboardEvent) => {
    if (event.key === "Escape" && !event.defaultPrevented) onClose();
  };
  return (
    <div data-work-review="" role="dialog" aria-label={t("finishedWork.title")} onKeyDown={key}
      className="absolute inset-0 z-30 flex flex-col overflow-hidden bg-raised">
      <FinishedWork drafts={drafts} onClose={onClose} />
    </div>
  );
}
