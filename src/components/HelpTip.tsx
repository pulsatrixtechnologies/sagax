import { useId, useRef, useState, type ReactNode } from "react";
import { CircleHelp } from "lucide-react";
import { popoverClosesOnKey, usePopoverDismiss } from "@/hooks/use-popover-dismiss";
import { AnchoredPopover, enclosingWindowBounds, useAnchoredDismissRoot } from "./AnchoredPopover";

/** The longer explanation behind a short setting line, on demand: a
 * keyboard-reachable disclosure rather than a hover-only title. */
export function HelpTip({ label, children }: { label: string; children: ReactNode }) {
  const anchor = useRef<HTMLElement>(null);
  const disclosure = useRef<HTMLDetailsElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  const [open, setOpen] = useState(false);
  const root = useAnchoredDismissRoot(disclosure, panel);
  usePopoverDismiss(open, root, () => {
    if (disclosure.current) disclosure.current.open = false;
  });
  return (
    <details ref={disclosure} data-keeps-escape={open ? "" : undefined} className="inline-block align-middle" onToggle={(event) => setOpen(event.currentTarget.open)}
      onKeyDown={(event) => {
        // Open, it takes Escape for itself: the page of Settings, then Settings, would close first.
        if (!open || !popoverClosesOnKey(event.nativeEvent)) return;
        event.preventDefault();
        anchor.current?.focus({ preventScroll: true });
        if (disclosure.current) disclosure.current.open = false;
      }}>
      <summary
        ref={anchor}
        aria-describedby={open ? id : undefined}
        aria-label={label}
        title={label}
        className="flex size-5 cursor-pointer list-none items-center justify-center rounded-md text-ink-secondary hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 [&::-webkit-details-marker]:hidden"
      >
        <CircleHelp size={13} aria-hidden="true" />
      </summary>
      {open ? (
        <AnchoredPopover
          id={id}
          tabIndex={-1}
          data-keeps-escape=""
          popoverRef={panel}
          anchorRef={anchor}
          bounds={(trigger) => trigger.closest("[data-settings-pane]")?.getBoundingClientRect() ?? enclosingWindowBounds(trigger)}
          className="w-60 overflow-y-auto rounded-xl border border-hairline popover-surface bg-panel p-3 text-[12px] leading-[17px] text-ink-secondary shadow-xl"
        >
          {children}
        </AnchoredPopover>
      ) : <div hidden>{children}</div>}
    </details>
  );
}
