import { useInterfaceLayout } from "@/lib/interface-layout";
import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useActiveDialog } from "@/lib/active-dialog";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { DANGER_PILL, DIALOG, PILL, PRIMARY_PILL } from "./SettingsPrimitives";

export type ConfirmTone = "danger" | "neutral";

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  /** Consequence in plain words. Omit when the title alone is enough. */
  body?: string;
  confirmLabel: string;
  /** "danger" for irreversible actions (filled red button, red frame);
   * "neutral" for reversible ones like archiving. */
  tone?: ConfirmTone;
  icon?: ReactNode;
  /** Optional controls between the body and the buttons (checkbox, list,
   * reason field). Keep them short: this stays a confirmation, not a form. */
  extra?: ReactNode;
  onCancel: () => void;
  onConfirm: () => void;
  pending?: boolean;
  /** Disable only the confirm action (Cancel stays available). */
  confirmDisabled?: boolean;
  /** Stable fallback when a context-menu trigger disappears before opening. */
  returnFocusRef?: RefObject<HTMLElement | null>;
  /** Opened from the header's thread picker: marks the dialog as one of its
   * overlays (data-thread-overlay) so working in it keeps the picker open. */
  threadOverlay?: boolean;
}

/** In-app replacement for window.confirm: backdrop, focus trap, Escape
 * cancels, Cancel focused by default so a stray Enter never confirms.
 * Portalled to <body> because the sidebar translates below md and would
 * otherwise become the containing block, or into the open native modal dialog,
 * which would leave a confirmation on <body> behind it and inert (#11227). */
export function ConfirmDialog(props: ConfirmDialogProps) {
  const { open, onCancel, returnFocusRef } = props;
  const modal = useActiveDialog(open);
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const cancelAction = useRef(onCancel);
  cancelAction.current = onCancel;
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cancelRef.current?.focus();
    return () => {
      const target = opener?.isConnected && opener !== document.body ? opener : returnFocusRef?.current;
      target?.focus();
    };
  }, [open, returnFocusRef]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        cancelAction.current();
        return;
      }
      if (event.key === "Tab") {
        const controls = dialogRef.current?.querySelectorAll<HTMLElement>("button:not([disabled])");
        if (!controls?.length) { event.preventDefault(); dialogRef.current?.focus(); return; }
        const first = controls[0]!;
        const last = controls[controls.length - 1]!;
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    // The modal dialogs keep Escape to themselves: inside one, answer first, so
    // it cancels this question and never closes the dialog under it.
    const capture = modal !== null;
    window.addEventListener("keydown", onKey, capture);
    return () => window.removeEventListener("keydown", onKey, capture);
  }, [open, modal]);

  // Capture the opener above before moving focus on open, on pending changes,
  // or when a modal dialog opening or closing redraws the layer elsewhere.
  useEffect(() => {
    if (!open) return;
    if (props.pending) dialogRef.current?.focus();
    else cancelRef.current?.focus();
  }, [open, props.pending, modal]);

  if (!open) return null;

  const layer = (
    <div
      className={DIALOG.backdrop}
      // The confirm asks and blocks until answered or cancelled: what sits
      // behind it keeps its shape (the approval card's buttons included),
      // instead of withdrawing as if covered by a panel (#8497).
      data-modal-overlay=""
      data-thread-overlay={props.threadOverlay ? "" : undefined}
      onMouseDown={(event) => event.target === event.currentTarget && onCancel()}
    >
      <ConfirmDialogCard ref={dialogRef} cancelRef={cancelRef} {...props} />
    </div>
  );
  // Portal when a real document body exists (sidebar translate). Static
  // markup tests and early SSR keep the layer inline.
  if (typeof document === "undefined" || !document.body) return layer;
  return createPortal(layer, modal ?? document.body);
}

/** The card alone, without the portal or key handling — exported so it can be
 * rendered to static markup in tests. Drawn like Settings (2026-10-16): the
 * title and one grey line, then the pills at the right, the action red when
 * it erases. */
export function ConfirmDialogCard({
  ref,
  cancelRef,
  title,
  body = "",
  confirmLabel,
  tone = "danger",
  icon,
  extra,
  onCancel,
  onConfirm,
  pending = false,
  confirmDisabled = false,
}: ConfirmDialogProps & {
  ref?: React.Ref<HTMLDivElement>;
  cancelRef?: React.Ref<HTMLButtonElement>;
}) {
  const equal = useInterfaceLayout().confirmActions === "equal";
  const capsule = equal && "h-auto! min-h-11! rounded-full! py-2! whitespace-normal! wrap-anywhere";
  const danger = tone === "danger";
  const describedBy = body ? "confirm-dialog-body" : undefined;
  return (
    <div
      ref={ref}
      role="alertdialog"
      tabIndex={-1}
      aria-modal="true"
      aria-busy={pending}
      aria-labelledby="confirm-dialog-title"
      aria-describedby={describedBy}
      data-confirm-tone={tone}
      className={cn(DIALOG.frame, DIALOG.width.md, equal && "rounded-3xl text-left motion-reduce:transition-none")}
    >
      <div className="flex items-start gap-2.5 px-5 pb-4 pt-5">
        {!equal && icon && <span aria-hidden="true" className={cn("mt-[3px] shrink-0", danger ? "text-danger" : "text-ink-secondary")}>{icon}</span>}
        <div className="min-w-0 flex-1">
          <h2 id="confirm-dialog-title" className={cn(DIALOG.title, "wrap-anywhere")}>
            {title}
          </h2>
          {body ? (
            <p id="confirm-dialog-body" className="mt-1 text-[13px] leading-[19px] text-ink-secondary">
              {body}
            </p>
          ) : null}
          {extra ? <div className="mt-3">{extra}</div> : null}
        </div>
      </div>
      <div className={cn(DIALOG.footer, equal && "grid grid-cols-2")}>
        <button
          ref={cancelRef}
          type="button"
          onClick={onCancel}
          disabled={pending}
          className={cn(PILL, capsule)}
        >
          {t("common.cancel")}
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={pending || confirmDisabled}
          data-confirm-action=""
          className={cn(danger ? DANGER_PILL : equal ? PILL : PRIMARY_PILL, "min-h-[44px] md:min-h-0",
            capsule, equal && !danger && "bg-accent-text! text-accent-ink!")}
        >
          {confirmLabel}
        </button>
      </div>
    </div>
  );
}
