import { useEffect, useRef } from "react";

import type { LibraryPage } from "@/lib/library-page";
import { EmbeddedLibraryPage } from "./EmbeddedLibraryPage";
import { pageOpenWindowAction } from "./PageOpenWindowItem";
import { PageSurface } from "./PageViewer";
import { shellFocusCover } from "@/lib/shell-facts";

export function LibraryPageStage({ page, onClose }: { page: LibraryPage; onClose(): void }) {
  return (
    <main ref={shellFocusCover} data-library-stage="" className="absolute inset-0 z-[41] flex min-h-0 min-w-0 flex-col bg-app">
      {page.kind !== "reader" ? (
        // every page, one that refreshes itself included, in the one reader (D-20261211-001)
        <LibraryPageSurface page={page} onClose={onClose} />
      ) : (
        <LibraryReader key={page.path} {...page} onClose={onClose} />
      )}
    </main>
  );
}

function LibraryPageSurface({ page, onClose }: { page: Exclude<LibraryPage, { kind: "reader" }>; onClose(): void }) {
  const opened = page.kind === "page" ? page : { pageId: page.artifactId, botId: page.botId, threadId: page.threadId ?? "", title: page.title };
  return (
    <PageSurface key={opened.pageId} pageId={opened.pageId} initialTitle={opened.title} follow="quiet" onClose={onClose} focusClose
      extraAction={pageOpenWindowAction(opened)} />
  );
}

function LibraryReader({ title, path, onClose }: { title: string; path: string; onClose(): void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const relayEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !(event.target as Element | null)?.closest?.("input,textarea,select,dialog")) {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      }
    };
    let reader: Document | null = null;
    const attach = () => {
      reader?.removeEventListener("keydown", relayEscape);
      reader = element.contentDocument;
      reader?.addEventListener("keydown", relayEscape);
    };
    attach();
    element.addEventListener("load", attach);
    return () => {
      element.removeEventListener("load", attach);
      reader?.removeEventListener("keydown", relayEscape);
    };
  }, []);
  return (
    <EmbeddedLibraryPage title={title} onClose={onClose}>
      <iframe ref={frame} className="min-h-0 flex-1" src={path} title={title} allow="" referrerPolicy="no-referrer" />
    </EmbeddedLibraryPage>
  );
}
