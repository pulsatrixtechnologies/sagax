import { useLayoutEffect, useRef } from "react";
import { X } from "lucide-react";
import { CIRCLE_BUTTON, CIRCLE_ICON } from "@/lib/circle-button";
import { t } from "@/lib/i18n";
import type { useLibraryPage } from "@/lib/library-page";
import { PageOpenWindowItem } from "./PageOpenWindowItem";
import { PageStage } from "./PageStage";
import { PageSurface } from "./PageViewer";
import { ArtifactSidePanel } from "./artifacts/ArtifactSidePanel";

export function LibraryPageStage({ page, onClose }: {
  page: NonNullable<ReturnType<typeof useLibraryPage>>;
  onClose(): void;
}) {
  const focusRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    focusRef.current?.querySelector<HTMLElement>("[data-page-close]")?.focus({ preventScroll: true });
  }, [page]);

  return (
    <PageStage role="main" data-library-stage="" className="z-[41]">
      <div ref={focusRef} className="flex min-h-0 flex-1 flex-col">
        {page.kind === "page" ? (
          <PageSurface key={page.pageId} pageId={page.pageId} initialTitle={page.title} follow="quiet" onClose={onClose}
            moreItems={(close) => <PageOpenWindowItem page={page} close={close} />} />
        ) : page.kind === "artifact" ? (
          <ArtifactSidePanel key={page.artifactId} {...page} onBack={onClose} />
        ) : (
          <section className="flex min-h-0 flex-1 flex-col" aria-label={page.title} onKeyDown={(event) => {
            if (event.key !== "Escape" || event.defaultPrevented) return;
            event.preventDefault();
            onClose();
          }}>
            <header className="content-topbar flex shrink-0 items-center gap-2 px-3">
              <button type="button" data-page-close="" className={CIRCLE_BUTTON} aria-label={t("pages.backToChat")} title={t("pages.backToChat")} onClick={onClose}>
                <X {...CIRCLE_ICON} aria-hidden="true" />
              </button>
              <h2 dir="auto" className="min-w-0 truncate text-ink">{page.title}</h2>
            </header>
            <iframe className="min-h-0 flex-1" src={page.path} title={page.title} allow="" referrerPolicy="no-referrer" />
          </section>
        )}
      </div>
    </PageStage>
  );
}
