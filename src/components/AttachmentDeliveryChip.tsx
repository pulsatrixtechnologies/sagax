import { AlertCircle, LoaderCircle } from "lucide-react";
import { useRef, useState } from "react";
import type { AttachmentDelivery } from "../../shared/attachment-delivery";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { api } from "@/state/store";
import type { MessageAttachmentContext } from "./AttachmentPreview";

export function AttachmentDeliveryChip({ delivery, message }: {
  delivery: Exclude<AttachmentDelivery, { status: "ready" }>;
  message?: MessageAttachmentContext;
}) {
  const [busy, setBusy] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const inFlight = useRef(false);
  const failed = delivery.status === "failed";
  const percent = delivery.status === "copying" ? delivery.percent : undefined;
  const label = failed ? t("attach.delivery.failed", { name: delivery.name })
    : percent === undefined ? t("attach.delivery.copying", { name: delivery.name })
      : t("attach.delivery.percent", { name: delivery.name, percent });
  const retry = async () => {
    if (!message || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      await api(`/api/threads/${encodeURIComponent(message.threadId)}/messages/${encodeURIComponent(message.messageId)}/attachment-retry`, { method: "POST" });
    } catch (error) {
      if ((error as { status?: unknown })?.status === 409) setUnavailable(true);
    } finally {
      setBusy(false);
      inFlight.current = false;
    }
  };
  return (
    <div className={cn("inline-flex min-h-7 max-w-full items-center gap-2 rounded-full border bg-ink/[0.06] px-2.5 text-[13px] text-ink", failed ? "border-danger/50" : "border-hairline/40")} title={label}>
      <span className="inline-flex min-w-0 items-center gap-2" role={failed ? "alert" : "status"} aria-label={label}>
        {failed
          ? <AlertCircle size={14} aria-hidden="true" className="shrink-0 text-danger" />
          : <LoaderCircle size={14} aria-hidden="true" className="shrink-0 animate-spin motion-reduce:animate-none" />}
        <span dir="auto" className="truncate" aria-hidden="true">{delivery.name}</span>
        {percent !== undefined && <span className="shrink-0 tabular-nums text-ink-secondary" aria-hidden="true">{percent}%</span>}
      </span>
      {failed && delivery.canRetry && message && !unavailable && (
        <button type="button" disabled={busy} onClick={() => void retry()} aria-label={t("attach.retryAria", { name: delivery.name })}
          className="shrink-0 rounded-full bg-control px-2 py-0.5 text-[12px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-60">
          {t("chat.retry")}
        </button>
      )}
      {failed && (!delivery.canRetry || unavailable) && (
        <span className="shrink-0 text-[12px] text-ink-secondary">{t("attach.unavailable")}</span>
      )}
    </div>
  );
}
