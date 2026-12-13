import { Check, Copy, TriangleAlert } from "lucide-react";
import { useCopyFeedback } from "@/lib/copy-text";
import { t } from "@/lib/i18n";

export function CallConversationCopy({ id }: { id: string }) {
  const { state, copy } = useCopyFeedback(id);
  const Icon = state === "copied" ? Check : state === "failed" ? TriangleAlert : Copy;
  return (
    <button type="button" onClick={copy} className="inline-flex items-center gap-1 text-[12px] text-ink-secondary hover:text-ink">
      <Icon size={13} aria-hidden="true" />
      <span aria-live="polite">
        {state === "copied" ? t("step.detail.copied") : state === "failed" ? t("step.detail.copyFailed") : t("sidebar.copyConversationId")}
      </span>
    </button>
  );
}
