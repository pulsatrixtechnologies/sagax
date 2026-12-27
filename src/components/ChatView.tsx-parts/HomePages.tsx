// The latest pages, as three cards under the box of a new conversation
// (Claude's layout, #10941): each opens where the library opens it. Nothing
// is drawn while there is none. View all opens every page.
import { useEffect, useRef, useState } from "react";
import { activeLocale, t } from "@/lib/i18n";
import { fetchPageCatalog, formerArtifactThumbnail } from "@/lib/page-catalog";
import { encodeSkinTokens } from "@/lib/page-theme";
import { setLibraryPage } from "@/lib/library-page";
import { useStoreDispatch } from "@/state/store-selector";
import { PAGE_PREVIEW_PREFIX, type PublishedPageSummary } from "../../../shared/published-pages";
import { libraryTab, useLibraryTabs } from "../library-tabs";
import { PageFrame } from "../PageFrame";
import { shownVersion } from "../PageManageDialog";
import { pageFrameAppearance, previewSrc } from "../page-controls";
import { useWidgetTheme } from "../WidgetFrame";

const CARDS = 3;
const day = (at: number) => new Date(at).toLocaleDateString(activeLocale(), { month: "short", day: "numeric" });

function HomePage({ page, look }: { page: PublishedPageSummary; look: { theme: "light" | "dark"; skin: string } }) {
  // no still yet (a server without its browser): the page's own sandboxed drawing, inert
  const [failed, setFailed] = useState(false);
  const version = shownVersion(page);
  const preview = (thumbnail: boolean) => version === null ? null
    : previewSrc(`${PAGE_PREVIEW_PREFIX}${page.id}/${version}`, { ...look, appearance: pageFrameAppearance(page), ...(thumbnail ? { thumbnail } : { bare: true }) });
  const src = page.artifact ? formerArtifactThumbnail(page.artifact, look) : preview(true);
  const drawing = failed && !page.artifact ? preview(false) : null;
  const title = page.title || t("pages.untitled");
  const open = () => setLibraryPage(page.artifact
    ? { kind: "artifact", artifactId: page.artifact.id, botId: page.botId, threadId: page.threadId, title }
    : { kind: "page", pageId: page.id, botId: page.botId, threadId: page.threadId, title });
  return (
    <button type="button" data-home-page={page.id} aria-label={t("pages.cardOpen", { title })} onClick={open}
      className="group/card flex h-[142px] min-w-0 flex-col overflow-hidden rounded-xl border border-[var(--home-card-edge)] bg-[var(--home-card-foot)] text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-focus">
      <span aria-hidden="true" data-home-page-drawing="" className="relative block min-h-0 flex-1 overflow-hidden border-b border-[var(--home-card-edge)] bg-[var(--home-card)]">
        {src && !failed && <img src={src} alt="" loading="lazy" decoding="async" referrerPolicy="same-origin" onError={() => setFailed(true)}
          className="absolute left-1/2 top-[22px] w-[76%] -translate-x-1/2 rounded-t-lg object-cover object-top transition-transform duration-moderate ease-out-quint group-hover/card:-translate-y-1 motion-reduce:transition-none" />}
        {drawing && <span className="absolute inset-x-[12%] bottom-0 top-[22px] overflow-hidden rounded-t-lg">
          <PageFrame src={drawing} theme={look.theme} thumbnail className="pointer-events-none absolute left-0 top-0 h-[320px] w-[286%] origin-top-left scale-[0.35]" />
        </span>}
      </span>
      <span data-home-page-words="" className="flex h-10 shrink-0 items-center gap-3 px-3 text-[14px]">
        <span className="min-w-0 flex-1 truncate text-ink">{title}</span>
        <time dateTime={new Date(page.updatedAt).toISOString()} className="shrink-0 text-ink-secondary">{day(page.updatedAt)}</time>
      </span>
    </button>
  );
}

export function HomePages() {
  const dispatch = useStoreDispatch();
  const { tabs } = useLibraryTabs();
  const viewAll = () => {
    libraryTab.set("pages");
    dispatch({ type: "showPublishedPages" });
  };
  const [pages, setPages] = useState<PublishedPageSummary[]>([]);
  const box = useRef<HTMLElement>(null);
  const look = useWidgetTheme(box);
  useEffect(() => {
    let live = true;
    void fetchPageCatalog().then((all) => {
      if (live) setPages([...all].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, CARDS));
    }).catch(() => { /* the home stands without them */ });
    return () => { live = false; };
  }, []);
  return (
    <section ref={box} data-home-pages="" aria-label={t("chat.home.pages")} hidden={pages.length === 0} className="pointer-events-auto w-full max-w-[656px] animate-msg-in px-2 text-left">
      <div className="flex h-7 items-center justify-between px-2 text-[14px] text-ink-secondary">
        <h2 className="font-normal">{t("chat.home.pages")}</h2>
        {tabs.includes("pages") && <button type="button" data-home-pages-all="" className="rounded-md outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-focus" onClick={viewAll}>{t("sidebar.recents.viewAll")}</button>}
      </div>
      <div data-home-page-cards="" className="mt-2 grid grid-cols-3 gap-3">
        {pages.map((page) => <HomePage key={page.id} page={page} look={{ theme: look.scheme, skin: encodeSkinTokens(look.tokens) }} />)}
      </div>
    </section>
  );
}
