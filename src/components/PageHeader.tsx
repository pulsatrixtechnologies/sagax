import { useUiLayout } from "@/lib/ui-layout/preference";
import { focusPlacement } from "@/lib/ui-layout/conversation-header-order";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { ArrowLeft, Maximize2, Minimize2, X } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { ChatEdgeFade } from "./ChatEdgeFade";
import { PageTabHeader } from "./PageTabParts";

export const PAGE_ROUND_BUTTON = "flex size-9 shrink-0 items-center justify-center rounded-full border border-hairline/50 bg-raised text-ink shadow-sm hover:bg-raised-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

export function PageHeader({ title, actions, className, fade, onClose, closeLabel, backToThread, focusClose, closeAfterActions, lead, variant = "pill", trailing }: {
  title: ReactNode;
  actions: ReactNode;
  className?: string;
  fade: boolean;
  onClose?: () => void;
  closeLabel?: string;
  backToThread?: boolean;
  focusClose?: boolean;
  closeAfterActions?: boolean;
  /** Drawn first, at the start (the bot panel's Back, M-20261216-012). */
  lead?: ReactNode;
  /** The layout's head (src/lib/interface-layout.ts, `page.header`): the
   * centred pill, or a tab at the start holding the title, the actions and
   * close (Claude's, lot D3c), `trailing` at the end. */
  variant?: "pill" | "tab";
  trailing?: ReactNode;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (focusClose) closeRef.current?.focus({ preventScroll: true });
  }, [focusClose]);

  const placement = focusPlacement(useUiLayout().zones.conversationHeader, "threadReturn");
  const thread = backToThread && placement !== "hidden";
  const closeLast = thread ? placement === "end" : closeAfterActions;
  const back = thread ? t("ui.customize.item.threadReturn") : closeLabel ?? t("pages.backToChat");
  const close = onClose && (
    <button ref={closeRef} type="button" data-page-close aria-label={back} title={back} onClick={onClose} className={cn(PAGE_ROUND_BUTTON, "window-no-drag", thread && "w-auto gap-1 px-3 text-xs font-semibold")}>
      {thread ? <><ArrowLeft size={14} />{back}</> : <X size={17} aria-hidden="true" />}
    </button>
  );
  // The shell's drawer button occupies the same corner on a phone. A tab head
  // starts there whenever the page is in the app (it has a close), focus or not.
  const drawerInset = !thread && (focusClose || (variant === "tab" && onClose)) && "max-drawer:pl-13";
  if (!thread && variant === "tab") return <PageTabHeader title={title} actions={actions} close={close} lead={lead} trailing={trailing} className={cn(drawerInset, className)} />;
  return (
    <header data-page-header className={cn("pointer-events-none z-[2] grid h-14 grid-cols-[minmax(max-content,1fr)_minmax(0,auto)_minmax(max-content,1fr)] items-center gap-2 px-3 [&>:not([data-chat-edge-fade])]:pointer-events-auto", drawerInset, className)}>
      {fade && <ChatEdgeFade edge="top" />}
      <div data-page-drag aria-hidden="true" className="window-drag !pointer-events-none absolute inset-x-0 top-0 -z-10 h-14" />
      <div className="flex min-w-0 items-center gap-2 justify-self-start">
        {lead}
        {!closeLast && close}
      </div>
      <div className={cn("window-no-drag flex min-w-0 max-w-full", thread ? "justify-self-end" : "justify-self-center")}>{title}</div>
      <div className="flex items-center gap-2 justify-self-end">
        {actions}
        {closeLast && close}
      </div>
    </header>
  );
}

export function PageFullscreenButton({ fullscreen, toggle, disabled }: {
  fullscreen: boolean;
  toggle(): void;
  disabled?: boolean;
}) {
  const label = t(fullscreen ? "pages.exitFullscreen" : "pages.fullscreen");
  return (
    <button type="button" data-page-fullscreen aria-pressed={fullscreen} aria-label={label} title={label}
      disabled={disabled} onClick={toggle} className={cn(PAGE_ROUND_BUTTON, "window-no-drag")}>
      {fullscreen ? <Minimize2 size={17} aria-hidden="true" /> : <Maximize2 size={17} aria-hidden="true" />}
    </button>
  );
}

/** Let open menus, text fields and the composer handle Escape first. */
export function pageHandlesEscape(event: KeyboardEvent): boolean {
  if (event.key !== "Escape" || event.defaultPrevented) return false;
  const target = event.target;
  if (target instanceof HTMLTextAreaElement && target.value === "" && target.closest("[data-page-stage-chat]")) return true;
  return !(target instanceof Element && target.closest("input,textarea,select,[role=menu],dialog"));
}
