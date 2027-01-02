import { useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronRight, ShieldCheck, X } from "lucide-react";
import { useModalDialog } from "@/hooks/use-modal-dialog";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { OptionCardData } from "@/state/store";
import { approvalProposalTitle, localizedMasked, toolApprovalView } from "./approval-card-display";

function ApprovalSheet({ id, title, close, children }: { id: string; title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useModalDialog(ref, close, { popoversOwnEscape: true });
  return createPortal(
    <div data-approval-sheet="" className="fixed inset-0 z-[100] flex items-end justify-center bg-black/40 sm:items-center sm:p-4"
      onClick={(event) => { event.stopPropagation(); if (event.target === event.currentTarget) close(); }}>
      <div ref={ref} id={id}
        onClickCapture={(event) => {
          if (event.detail !== 0 || !(event.target instanceof Element)) return;
          const toggle = event.target.closest<HTMLElement>("[data-expandable-toggle]");
          if (!toggle) return;
          requestAnimationFrame(() => {
            if (document.activeElement === toggle) toggle.scrollIntoView({ block: "nearest" });
          });
        }}
        role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}
        className="max-h-[90dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-3xl bg-composer p-4 text-start text-ink shadow-xl outline-none sm:rounded-3xl">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-medium">{title}</span>
          <button type="button" aria-label={t("common.close")} onClick={close}
            className="flex size-11 shrink-0 items-center justify-center rounded-full hover:bg-raised-hover focus-visible:ring-2 focus-visible:ring-focus">
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        {children}
      </div>
    </div>, document.body,
  );
}

export type ApprovalLineProps = { card: OptionCardData; name?: string; end: boolean; status: string };

/** Keep the same trigger and the same request while its answers move into the sheet. */
export function ConversationApproval({ card, name, end, status, actions, sender, children }: ApprovalLineProps & {
  /** the sender menu of an email: the row then wraps what it asks, with the menu and the answers under it */
  sender?: ReactNode;
  actions?: (needsDetail: () => boolean) => ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const proposal = card.routineRequest || card.skillRequest || card.profileRequest || card.ruleRequest || card.rulesChangeRequest || card.teamSetupRequest;
  const view = proposal ? undefined : toolApprovalView(card, name);
  const title = view?.title ?? approvalProposalTitle(card, name);
  const subject = localizedMasked(view?.plain || view?.summary || title);
  const text = useRef<HTMLSpanElement>(null);
  const needsDetail = () => {
    // A short subtitle may describe a different, longer command. Only the
    // complete one-line action can be accepted without opening its facts.
    const complete = subject === card.subtitle && !/[\r\n]|\s{2}/.test(subject)
      && (!card.commandAllowlist || subject === card.commandAllowlist.command)
      && (!card.toolInput || card.toolInput === subject || card.toolInput === JSON.stringify({ command: subject }));
    if (complete && text.current && text.current.scrollWidth <= text.current.clientWidth) return false;
    setOpen(true);
    return true;
  };
  const show = () => setOpen(true);
  return (
    <div className={cn("flex w-fit max-w-full items-center gap-1 rounded-2xl bg-composer px-2 text-[13px] text-ink", sender && "flex-col items-stretch pb-2", actions && "max-sm:flex-col max-sm:items-stretch max-sm:pb-2", end && "ms-auto")}>
      <button type="button" data-approval-detail="" aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined}
        onClick={show} title={title} aria-label={[title, subject !== title && subject, status].filter(Boolean).join(" · ")} className="flex min-h-11 min-w-0 items-center gap-1.5 rounded-xl px-1 hover:bg-raised-hover focus-visible:ring-2 focus-visible:ring-focus">
        <ShieldCheck size={15} aria-hidden="true" className="shrink-0" />
        <span ref={text} className={sender ? "min-w-0 break-words text-start" : "truncate text-start"}>{subject}</span>
        <span role="status" className="shrink-0 whitespace-nowrap text-xs text-ink-secondary">{status}</span>
        <ChevronRight size={14} aria-hidden="true" className="shrink-0" />
      </button>
      {sender ? (
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-2 px-1">
          <div className="me-auto flex min-w-0 max-w-full items-center gap-2 text-ink-secondary"><span>{t("rich.email.from")}</span>{sender}</div>
          {actions?.(needsDetail)}
        </div>
      ) : actions?.(needsDetail)}
      {open && <ApprovalSheet id={id} title={status} close={() => setOpen(false)}>{children}</ApprovalSheet>}
    </div>
  );
}
