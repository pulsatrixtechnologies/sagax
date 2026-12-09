import { Check, Copy, X } from "lucide-react";
import { useMemo } from "react";
import { cn } from "@/lib/cn";
import { useCopyFeedback } from "@/lib/copy-text";
import { t } from "@/lib/i18n";
import { parseUnifiedDiff } from "../../../shared/code-runs";
import { type WidgetRoot, type WidgetSettled, widgetString } from "../../../shared/widget";
import { CodingDiffFile } from "../coding/CodingDiff";
import { useWidgetForm, WidgetButton } from "./WidgetControls";

export function WidgetCodeChange({ root, messageId, fallback, settled, pending, problem, surface }: {
  root: WidgetRoot;
  messageId: string;
  fallback?: string;
  settled?: WidgetSettled;
  pending?: string;
  problem?: string;
  surface: string;
}) {
  const { actions } = useWidgetForm();
  const patch = widgetString(root, "patch") ?? "";
  const path = widgetString(root, "path");
  const file = useMemo(() => {
    const [parsed] = parseUnifiedDiff(patch);
    return parsed && path ? { ...parsed, path } : undefined;
  }, [patch, path]);
  const { state, copy } = useCopyFeedback(patch);
  const caption = widgetString(root, "caption");
  const language = widgetString(root, "language");
  const rejected = settled?.tone === "cancel";
  const copyFeedback = state === "copied" ? t("chatMarkdown.copiedClipboard") : state === "failed" ? t("common.copyFailed") : "";
  if (!file) return <p className="whitespace-pre-wrap text-ink">{fallback}</p>;
  return (
    <section data-widget={messageId} data-code-change aria-label={path} aria-busy={pending !== undefined || undefined}
      className={cn(surface, "max-w-[600px] min-w-0 space-y-2.5 p-3.5")}>
      {caption && <p dir="auto" className="break-words text-[14px] leading-5 text-ink">{caption}</p>}
      <CodingDiffFile key={rejected ? "rejected" : "proposal"} file={file} language={language} initiallyOpen={rejected ? false : undefined} />
      {problem && <p role="alert" className="break-words text-[13px] text-danger">{problem}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {settled
          ? <p role="status" className="flex items-center gap-1.5 text-[13px] font-medium text-ink-secondary">
            {rejected ? <X size={14} aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
            {settled.label}
          </p>
          : <WidgetButton actionRef="cancel" label={actions.get("cancel")?.label} look="outline" iconStart="close" />}
        <button type="button" onClick={copy} title={copyFeedback || undefined}
          className="ms-auto inline-flex h-9 items-center gap-1.5 rounded-full bg-ink/[0.07] px-3 text-[14px] text-ink hover:bg-ink/[0.12] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
          {state === "copied" ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          {t("chat.copy")}
        </button>
        <span role="status" className="sr-only">{copyFeedback}</span>
        {!settled && <WidgetButton actionRef="confirm"
          label={(pending === "confirm" ? widgetString(root, "applying") : undefined) ?? actions.get("confirm")?.label}
          look="primary" />}
      </div>
    </section>
  );
}
