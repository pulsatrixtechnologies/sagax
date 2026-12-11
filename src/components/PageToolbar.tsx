// The open page's icon actions, in one round button that grows sideways
// into the same row (D-20261210-029). The motion is the menus' reveal
// (grid track from 0fr to 1fr, the same duration and ease as
// .reveal-shell in styles.css). The buttons are the page's round buttons.
// Share stays outside this cluster. A mode shows its name in the page's
// pill and a Done button.
import { useEffect, useId, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { ChevronsLeftRight } from "lucide-react";

import { cn } from "@/lib/cn";
import { PAGE_ROUND_BUTTON } from "./PageHeader";
import type { PageMode } from "./page-toolbar-mode";

/** The Share button's pill, also Done. Same classes as PageViewer's PILL. */
export const PAGE_WORD_BUTTON = "inline-flex h-9 items-center gap-1.5 rounded-full border border-hairline/50 bg-raised px-3.5 text-[13px] font-medium text-ink shadow-sm hover:bg-raised-hover disabled:opacity-40";

const PAGE_STATUS_PILL = "inline-flex h-9 max-w-[14rem] items-center truncate rounded-full border border-hairline/50 bg-raised px-3.5 text-[13px] font-medium text-ink shadow-sm";

export function PageModeStatus({ mode, label, done, doneLabel, onDone }: {
  mode: PageMode;
  label: string;
  done: string;
  doneLabel: string;
  onDone(): void;
}) {
  return (
    <div data-page-mode={mode} className="flex items-center gap-2">
      <span data-page-mode-name role="status" className={cn(PAGE_STATUS_PILL, "window-no-drag")}>{label}</span>
      <button type="button" data-page-mode-done aria-label={doneLabel} title={doneLabel} onClick={onDone}
        className={cn(PAGE_WORD_BUTTON, "window-no-drag")}>
        {done}
      </button>
    </div>
  );
}

/** One round button. Open, the icon actions grow out beside it, in order.
 * Enter or Space opens it. Arrows move inside. Escape, an action, or a
 * click outside closes it. */
export function PageActionCluster({ label, open, onOpenChange, children }: {
  label: string;
  open: boolean;
  onOpenChange(open: boolean): void;
  children: ReactNode;
}) {
  const trayId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const trayRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node) || !rootRef.current || rootRef.current.contains(target)) return;
      // The « ⋯ » menu is portaled outside the cluster. It closes itself,
      // and the item's action closes the cluster. A press there is not
      // "outside" yet, or the menu's anchor would jump as the row folds.
      if (target instanceof Element && target.closest("[role=menu]")) return;
      onOpenChange(false);
    };
    window.addEventListener("pointerdown", onPointer);
    return () => window.removeEventListener("pointerdown", onPointer);
  }, [open, onOpenChange]);

  // Closed actions stay in the page so a test or a script can still reach
  // them, but they are out of the tab order and the accessibility tree.
  useLayoutEffect(() => {
    const tray = trayRef.current;
    if (!tray) return;
    for (const button of tray.querySelectorAll<HTMLButtonElement>("button")) {
      if (open) button.removeAttribute("tabindex");
      else button.tabIndex = -1;
    }
  }, [open, children]);

  const buttons = (): HTMLButtonElement[] => {
    const tray = trayRef.current?.querySelectorAll<HTMLButtonElement>("button:not([disabled])") ?? [];
    return [toggleRef.current, ...tray].filter((button): button is HTMLButtonElement => button !== null);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      onOpenChange(false);
      toggleRef.current?.focus();
      return;
    }
    if ((event.key === "Enter" || event.key === " ") && event.target === toggleRef.current) {
      event.preventDefault();
      onOpenChange(!open);
      return;
    }
    if (!open || (event.key !== "ArrowRight" && event.key !== "ArrowLeft" && event.key !== "Home" && event.key !== "End")) return;
    if (event.target instanceof Element && event.target.closest("[role=menu]")) return;
    const row = buttons();
    if (row.length === 0) return;
    const at = Math.max(0, row.findIndex((button) => button === document.activeElement || button.contains(document.activeElement)));
    const to = event.key === "Home" ? 0
      : event.key === "End" ? row.length - 1
      : event.key === "ArrowRight" ? (at + 1) % row.length
      : (at - 1 + row.length) % row.length;
    event.preventDefault();
    event.stopPropagation();
    row[to]?.focus();
  };

  return (
    <div ref={rootRef} data-page-action-cluster="" data-open={open ? "true" : "false"} className="flex items-center gap-2" onKeyDown={onKeyDown}>
      <button ref={toggleRef} type="button" data-page-actions="" aria-expanded={open} aria-controls={trayId}
        aria-label={label} title={label} className={cn(PAGE_ROUND_BUTTON, "window-no-drag")}
        onClick={() => onOpenChange(!open)}>
        <ChevronsLeftRight size={17} aria-hidden="true" />
      </button>
      <div
        id={trayId}
        ref={trayRef}
        data-page-actions-tray=""
        data-open={open ? "true" : "false"}
        aria-hidden={open ? undefined : true}
        className={cn(
          "grid transition-[grid-template-columns,opacity] duration-[var(--transition-duration-moderate)] ease-[var(--ease-out-quint)] motion-reduce:transition-none",
          open ? "grid-cols-[1fr] opacity-100" : "grid-cols-[0fr] opacity-0",
        )}
      >
        <div
          className={cn("flex min-w-0 items-center gap-2 overflow-hidden", !open && "pointer-events-none")}
          onClick={(event) => {
            if (!(event.target instanceof Element)) return;
            const button = event.target.closest("button");
            // Opening « ⋯ » is not the action yet. The row folds when an
            // item is chosen, or when any other icon is pressed.
            if (!button || button.getAttribute("aria-haspopup") === "menu") return;
            onOpenChange(false);
          }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
