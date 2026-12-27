import { useEffect, useRef, type ReactNode } from "react";

import { useOsFullscreen } from "@/hooks/use-os-fullscreen";
import { cn } from "@/lib/cn";
import { shellCover, useMarkedRef } from "@/lib/shell-facts";
import { ChatBottomEdge } from "./ChatHeaderBar";
import { PageFullscreenButton, PageHeader, pageHandlesEscape } from "./PageHeader";
import { PageGlyph } from "./PageUnavailable";
import { usePageBar } from "./artifacts/PageWindowChrome";

export function EmbeddedLibraryPage({ title, onClose, children, footer, actions, onEnlarge, loading, className, endInset }: {
  title: string;
  onClose(): void;
  children: ReactNode;
  footer?: ReactNode;
  actions?: ReactNode;
  onEnlarge?: () => void;
  loading?: boolean;
  className?: string;
  /** Room kept at the end of the scrolling body, for a card floating over it. */
  endInset?: number;
}) {
  const root = useRef<HTMLDivElement>(null);
  const coverRef = useMarkedRef(root, shellCover);
  const { fullscreen, toggle } = useOsFullscreen();
  const bar = usePageBar(false);
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (!fullscreen && !root.current?.closest("[inert]") && pageHandlesEscape(event)) onClose();
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [fullscreen, onClose]);

  return (
    <div ref={coverRef} data-page-surface="" className={cn("window-no-drag relative flex h-full min-h-0 w-full min-w-0 flex-col bg-app text-ink", className)}>
      <PageHeader className={bar.header} fade={bar.fade} onClose={onClose} focusClose
        title={<h2 dir="auto" title={title} className="flex h-9 min-w-0 items-center gap-2 rounded-full border border-hairline/50 bg-raised px-3 text-[13px] font-medium text-ink shadow-sm">
          <PageGlyph size={18} /><span className="truncate">{title}</span>
        </h2>}
        actions={<>{actions}<PageFullscreenButton fullscreen={fullscreen} toggle={onEnlarge ?? toggle} disabled={loading} /></>} />
      <div data-page-body className="flex min-h-0 flex-1 [-webkit-app-region:initial]" style={bar.bodyStyle}>
        <div className={cn("relative flex min-h-0 min-w-0 flex-1 flex-col", bar.column)}>
          <div className="mb-[var(--page-bottom-fade)] flex min-h-0 flex-1 flex-col">{children}{endInset ? <div data-page-end-spacer="" aria-hidden="true" className="shrink-0" style={{ height: endInset }} /> : null}</div>
          <ChatBottomEdge className="z-[3]">{footer}</ChatBottomEdge>
        </div>
      </div>
    </div>
  );
}
