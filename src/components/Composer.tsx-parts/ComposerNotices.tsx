import { useDuetPhone } from "@/lib/interface-layout";
import { cn } from "@/lib/cn";
import { X } from "lucide-react";
import { t } from "@/lib/i18n";
import { cancelAttachmentUploads } from "@/lib/attachment-uploads";
import { useNetworkOnline, forgetFailedComposerSend, type FailedComposerSend } from "@/lib/drafts";
import { ComposerNoticeBand } from "../WorkplaceNotice";

export function ComposerNotices({
  dictationError,
  voiceNoteError,
  failedSends,
  draftId,
  onRetryFailed,
}: {
  dictationError?: string | null;
  voiceNoteError?: string | null;
  failedSends: FailedComposerSend[];
  draftId: string;
  onRetryFailed: (failed: FailedComposerSend) => void;
}) {
  const duet = useDuetPhone();
  const online = useNetworkOnline();
  const waiting = duet ? failedSends.filter(send => send.offline) : [];
  const failures = duet ? failedSends.filter(send => !send.offline) : failedSends;
  const sendRow = (failed: FailedComposerSend, queued: boolean) => {
    const text = failed.text.trim() || t("composer.failed.attachment");
    const key = !failed.offline ? "composer.failed.notSent"
      : failed.serverDown ? "composer.failed.waitingServer" : "composer.failed.offline";
    return (
      <div
        key={failed.id}
        className={cn("flex items-center gap-2", queued
          ? "text-[13px]"
          : "rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-[12.5px] text-danger")}
      >
        <span className="min-w-0 flex-1 truncate">
          {queued && !online ? text : t(key, { text })}
        </span>
        <button
          type="button"
          onClick={() => onRetryFailed(failed)}
          className={cn("shrink-0 rounded px-2 py-1 font-medium", duet && "min-h-11 min-w-11", queued ? "hover:bg-hover" : "hover:bg-danger/10")}
        >
          {t("chat.retry")}
        </button>
        <button
          type="button"
          onClick={() => {
            cancelAttachmentUploads(failed.attachmentIds ?? []);
            forgetFailedComposerSend(draftId, failed.id);
          }}
          aria-label={t("composer.failed.dismissAria")}
          title={t("composer.failed.dismiss")}
          className={cn("flex shrink-0 items-center justify-center rounded", duet ? "size-11" : "size-5", queued ? "hover:bg-hover" : "hover:bg-danger/10")}
        >
          <X size={13} strokeWidth={2.5} />
        </button>
      </div>
    );
  };

  return (
    <>
      {(dictationError || voiceNoteError) && (
        <ComposerNoticeBand className="pointer-events-auto">
          <div className="w-full rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-[12px] text-warning">
            {dictationError || voiceNoteError}
          </div>
        </ComposerNoticeBand>
      )}
      {duet && (!online || waiting.length > 0) && (
        <ComposerNoticeBand className="pointer-events-auto">
          <div role="status" className="max-h-[30dvh] overflow-y-auto rounded-lg border border-hairline/40 bg-panel px-3 py-2 text-[13px] text-ink">
            {!online && <p data-chat-stale>{t("chat.stale")}</p>}
            {waiting.map(send => sendRow(send, true))}
          </div>
        </ComposerNoticeBand>
      )}
      {failures.map(send => (
        <ComposerNoticeBand key={send.id} className={duet ? "pointer-events-auto" : ""}>{sendRow(send, false)}</ComposerNoticeBand>
      ))}
    </>
  );
}
