// M-20261216-012, lots L1b and L1d (D-20261216-033 choice A, D-20261216-034
// choice A): what the bot panel reads with the side-panel switch on. A page
// (place "side", src/lib/open-page.ts) is the same PageSurface as everywhere,
// its one bar starting with Back; a claude.ai artifact is its live page
// (ClaudeArtifactPanelView). Either covers the whole panel as a pushed page:
// Back goes to the list the reading came from (the Library) or to the
// panel's tab, X closes the panel, Escape goes back one level. The panel
// widens while it reads; the person's own width comes back with Back. The
// conversation stays to the left, mounted and usable.
import { useEffect, useRef, type ReactNode } from "react";

import { t } from "@/lib/i18n";
import { closePagePanel, closeSideArtifact, latestPageVersionIn, renameOpenPage, useOpenPage, useSideArtifact } from "@/lib/open-page";
import { sideReading } from "@/lib/side-reading";
import { useShellFocusCover } from "@/lib/shell-facts";
import type { Bot } from "@/state/store";
import { ClaudeArtifactPanelView, SideBackButton } from "../ClaudeArtifactPanelView";
import { PageSurface } from "../PageViewer";
import { PanelPageLayer } from "./PanelPage";

/** The pushed layer itself: the whole panel, Escape goes back. */
function SideReaderLayer({ opening, label, pageId, onBack, children }: { opening: string; label: string; pageId?: string; onBack(): void; children: ReactNode }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  // an artifact reads no page panel, so the row only hears of a cover while one is up
  useShellFocusCover(rootRef, pageId !== undefined);
  // each new reading takes the focus once, like a pushed page
  useEffect(() => {
    const root = rootRef.current;
    if (root && !root.contains(document.activeElement)) root.focus({ preventScroll: true });
  }, [opening]);
  return (
    <PanelPageLayer>
      <div ref={rootRef} data-panel-page="" data-side-reader="" {...(pageId ? { "data-page-panel": pageId } : {})}
        role="dialog" aria-modal="false" aria-label={label} tabIndex={-1}
        onKeyDown={(event) => {
          // the page reader handles its own Escape (its modes first)
          if (pageId || event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing) return;
          event.preventDefault();
          event.stopPropagation();
          onBackRef.current();
        }}
        className="absolute inset-0 z-20 flex flex-col bg-panel outline-none">
        {children}
      </div>
    </PanelPageLayer>
  );
}

export function PanelPageReader({ bot, onClosePanel }: { bot: Bot; onClosePanel: () => void }) {
  const reading = sideReading(useOpenPage(), useSideArtifact(), bot.id);
  if (!reading) return null;
  if ("artifact" in reading) {
    const { artifact } = reading;
    const back = () => {
      closeSideArtifact(artifact.url);
      if (artifact.opener?.isConnected) artifact.opener.focus({ preventScroll: true });
    };
    return (
      <SideReaderLayer opening={artifact.url} label={artifact.title || t("rich.claudeArtifact.title")} onBack={back}>
        <ClaudeArtifactPanelView key={artifact.url} artifact={artifact}
          onBack={back} onClose={() => { closeSideArtifact(artifact.url); onClosePanel(); }} />
      </SideReaderLayer>
    );
  }
  const { page } = reading;
  // a Library visit returns to its list; any other reading closes
  const back = () => { if (page.onReturn) page.onReturn(); else closePagePanel(page.pageId); };
  const latest = latestPageVersionIn(bot.messages, page.pageId);
  return (
    <SideReaderLayer opening={page.pageId} label={page.title} pageId={page.pageId} onBack={back}>
      <PageSurface
        key={page.pageId} pageId={page.pageId}
        {...(page.version !== undefined ? { version: page.version } : {})}
        {...(latest !== undefined ? { latestVersion: latest } : {})}
        initialTitle={page.title}
        lead={<SideBackButton onBack={back} />}
        onEscape={back}
        onClose={() => { closePagePanel(page.pageId); onClosePanel(); }}
        closeLabel={t("botPanel.routines.close")}
        onChange={(next) => renameOpenPage(next.id, next.title)}
      />
    </SideReaderLayer>
  );
}
