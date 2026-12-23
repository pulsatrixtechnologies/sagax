// The work review of the layout inspired by Dots (#8717): the finished
// work's list (FinishedWork) over the conversation as a sheet. The chord
// that opens it (Cmd/Ctrl+Option+U) closes it again, as do Escape and its
// close button. It takes focus while open, so Escape answers there.
import { useEffect, useRef, type KeyboardEvent } from "react";
import { t } from "@/lib/i18n";
import type { Bot } from "@/state/store";
import { FinishedWork } from "./FinishedWork";

export function WorkReview({ bot, drafts, onClose }: { bot?: Bot; drafts: Map<string, string>; onClose: () => void }) {
  const sheet = useRef<HTMLDivElement>(null);
  useEffect(() => { sheet.current?.focus(); }, []);
  const key = (event: KeyboardEvent) => {
    if (event.key === "Escape" && !event.defaultPrevented) onClose();
  };
  return (
    <div ref={sheet} data-work-review="" role="dialog" aria-label={t("finishedWork.title")} tabIndex={-1} onKeyDown={key}
      className="absolute inset-0 z-30 flex flex-col overflow-hidden bg-raised">
      <FinishedWork bot={bot} drafts={drafts} onClose={onClose} />
    </div>
  );
}
