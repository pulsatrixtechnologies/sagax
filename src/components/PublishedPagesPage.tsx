// Published pages, a full page of the content frame (activeView "pages";
// store action showPublishedPages, from the account menu and from Connect
// apps > Pages). A back arrow and the title, then two sections of large cards
// (a live drawing of the page, its name, one line, a "⋯"):
//   Not published yet: the person's drafts and the samples, each sample
//     marked "Sample" (Open, Use as a start);
//   Published: what is online, or an empty state.
// A card of the person's own page opens it; its "⋯" holds Open, Share,
// Manage and Delete, which show the page's row (PageRow, PublishedPages.tsx)
// under the grid: every control a page had in Connect apps > Pages, once.
// The samples and their copy are src/components/PageSamplesGallery.tsx.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppWindow, CopyPlus, Loader2, Maximize2, Settings2, Share, Trash2, X } from "lucide-react";

import { isBackShortcut } from "@/lib/back-shortcut";
import { activeLocale, t } from "@/lib/i18n";
import { openPage } from "@/lib/open-page";
import { encodeSkinTokens } from "@/lib/page-theme";
import { api, useStore } from "@/state/store";
import type { PublishedPageSummary } from "../../shared/published-pages";
import { PageBody, PageEmpty, PageHeader, PageMenuItem, PageSection, PageTopStrip, ROW_MENU_BUTTON, RowMenu } from "./content-page";
import { useCaptionChrome } from "./DesktopCapabilities";
import { pageErrorText, previewSrc, usePagesPolicy } from "./page-controls";
import { SampleWindow, sampleWords, useSamples } from "./PageSamplesGallery";
import { PageFrame } from "./PageViewer";
import { PageRow } from "./PublishedPages";
import { useWidgetTheme } from "./WidgetFrame";

type Look = { theme: "light" | "dark"; skin: string };

/** What a card's "⋯" asked of the page's row under the grid. */
type Managed = { id: string; intent: "manage" | "share" | "delete" };

const GRID = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,260px),1fr))] gap-4";

/** A card's day, without the hour. Pure. */
export function pageDay(at: number): string {
  return new Date(at).toLocaleDateString(activeLocale(), { dateStyle: "medium" });
}

/** The one line under a page's name: who made it (the person who shared it,
 * else its bot), what its link became when that is not plain, and its day.
 * Pure. */
export function pageTileLine(page: Pick<PublishedPageSummary, "sharedBy" | "status" | "expired" | "updatedAt">, bot: string | null): string {
  const state = page.status === "published" && page.expired ? t("pages.status.expired") : page.status === "revoked" ? t("pages.status.revoked") : null;
  return [page.sharedBy ?? bot, state, pageDay(page.updatedAt)].filter(Boolean).join(" · ");
}

/** One large card: the drawing, the name, one line, the "⋯". The drawing is
 * the page's own sandboxed preview, inert; a press on it opens the page. */
function PageTile({ id, sample, title, hint, line, src, look, openLabel, onOpen, menu }: {
  id: string;
  sample: boolean;
  title: string;
  hint?: string;
  line: ReactNode;
  /** undefined while the preview address loads, null when there is none */
  src: string | null | undefined;
  look: Look;
  openLabel: string;
  onOpen(): void;
  menu(close: () => void): ReactNode;
}) {
  return (
    <li {...{ [sample ? "data-page-sample" : "data-page-app"]: id }} className="relative flex min-w-0 flex-col rounded-2xl border border-hairline/50 bg-card shadow-sm transition-shadow hover:shadow-md">
      <div data-page-thumb className="relative aspect-[16/10] overflow-hidden rounded-t-2xl bg-app">
        {src ? (
          <PageFrame src={src} theme={look.theme} thumbnail className="pointer-events-none absolute left-0 top-0 h-[400%] w-[400%] origin-top-left scale-[0.25]" />
        ) : src === null ? (
          <div data-page-thumb-unavailable className="flex h-full items-center justify-center text-[12px] text-ink-tertiary">{t("pages.previewUnavailableShort")}</div>
        ) : (
          <div className="flex h-full items-center justify-center"><Loader2 size={14} className="animate-spin text-ink-secondary" /></div>
        )}
        <button type="button" data-page-tile-open aria-label={openLabel} title={hint} disabled={sample && !src} onClick={onOpen}
          className="absolute inset-0 rounded-t-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent" />
      </div>
      <div className="flex items-start gap-2 border-t border-hairline/40 px-3 pb-2.5 pt-2.5">
        <div className="min-w-0 flex-1">
          <span data-page-tile-title className="block truncate text-[13.5px] font-medium leading-5 text-ink">{title}</span>
          <span data-page-tile-line className="block truncate text-[12px] leading-[18px] text-ink-secondary">{line}</span>
        </div>
        <RowMenu kind="page-tile" menu={{ name: title, items: menu }} />
      </div>
    </li>
  );
}

/** A page of the person as a card: its latest version drawn live. */
function OwnTile({ page, bot, look, onManage }: { page: PublishedPageSummary; bot: string | null; look: Look; onManage(intent: Managed["intent"]): void }) {
  const version = page.currentVersion ?? page.versions.at(-1)?.n ?? null;
  const [path, setPath] = useState<string | null | undefined>(version === null ? null : undefined);
  useEffect(() => {
    if (version === null) { setPath(null); return; }
    let live = true;
    api<{ version: { previewPath: string } }>(`/api/pages/${encodeURIComponent(page.id)}/versions/${version}`)
      .then((answer) => { if (live) setPath(answer.version.previewPath); })
      .catch(() => { if (live) setPath(null); });
    return () => { live = false; };
  }, [page.id, version]);
  const open = () => void openPage({ pageId: page.id, botId: page.botId, threadId: page.threadId, title: page.title }, "window");
  return (
    <PageTile
      id={page.id}
      sample={false}
      title={page.title}
      line={pageTileLine(page, bot)}
      src={path ? previewSrc(path, { bare: true, ...look }) : path}
      look={look}
      openLabel={t("pages.cardOpen", { title: page.title })}
      onOpen={open}
      menu={(close) => {
        const pick = (run: () => void) => () => { close(); run(); };
        return <>
          <PageMenuItem icon={Maximize2} data-page-tile-action="open" onClick={pick(open)}>{t("pages.apps.open")}</PageMenuItem>
          <PageMenuItem icon={Share} data-page-tile-action="share" onClick={pick(() => onManage("share"))}>{t("pages.shareMenu")}</PageMenuItem>
          <PageMenuItem icon={Settings2} data-page-tile-action="manage" onClick={pick(() => onManage("manage"))}>{t("pages.apps.manage")}</PageMenuItem>
          <PageMenuItem icon={Trash2} danger data-page-tile-action="delete" onClick={pick(() => onManage("delete"))}>{t("pages.delete")}</PageMenuItem>
        </>;
      }}
    />
  );
}

export function PublishedPagesPage() {
  const { state, dispatch } = useStore();
  const { dragProps, noDragStyle, controlsShiftStyle } = useCaptionChrome();
  const policy = usePagesPolicy();
  const [pages, setPages] = useState<PublishedPageSummary[] | null>(null);
  const [error, setError] = useState("");
  const [managed, setManaged] = useState<Managed | null>(null);
  const gallery = useSamples((page) => setPages((current) => [...(current ?? []), page]));
  const mainRef = useRef<HTMLElement>(null);
  const manageRef = useRef<HTMLDivElement>(null);
  const widget = useWidgetTheme(mainRef);
  const look = useMemo<Look>(() => ({ theme: widget.scheme, skin: encodeSkinTokens(widget.tokens) }), [widget]);

  useEffect(() => {
    let live = true;
    api<{ pages: PublishedPageSummary[] }>("/api/pages")
      .then((answer) => { if (live) setPages(answer.pages); })
      .catch((cause) => { if (live) { setPages([]); setError(pageErrorText(cause)); } });
    return () => { live = false; };
  }, []);
  // The page takes focus so Escape and Cmd/Ctrl+[ work at once.
  useEffect(() => { mainRef.current?.focus({ preventScroll: true }); }, []);
  // the row a "⋯" asked for comes into view under its grid
  useEffect(() => { if (managed) manageRef.current?.scrollIntoView?.({ block: "nearest" }); }, [managed]);

  const back = () => dispatch({ type: "showChat" });
  const botName = (id: string) => state.bots?.find((bot) => bot.id === id)?.name ?? null;
  const online = (page: PublishedPageSummary) => page.status === "published" && !page.expired;
  const published = (pages ?? []).filter(online);
  const unpublished = (pages ?? []).filter((page) => !online(page));
  const samples = gallery.samples ?? [];
  const sampleSrc = (path: string) => previewSrc(path, { bare: true, ...look });
  const openedSrc = gallery.opened ? sampleSrc(gallery.opened.previewPath ?? "") : null;

  const tile = (page: PublishedPageSummary) => (
    <OwnTile key={page.id} page={page} bot={botName(page.botId)} look={look}
      onManage={(intent) => setManaged({ id: page.id, intent })} />
  );
  const row = (items: PublishedPageSummary[]) => {
    const page = managed ? items.find((entry) => entry.id === managed.id) : undefined;
    if (!page || !managed) return null;
    return (
      <div ref={manageRef} data-page-manage={page.id} className="relative rounded-2xl border border-hairline/50 bg-card">
        <button type="button" data-page-manage-close aria-label={t("common.close")} title={t("common.close")} onClick={() => setManaged(null)} className={`${ROW_MENU_BUTTON} absolute -top-3 right-2 border border-hairline/50 bg-card`}>
          <X size={14} aria-hidden="true" />
        </button>
        <ul className="flex flex-col">
          <PageRow key={`${page.id}:${managed.intent}`} page={page} linkOff={!policy.linkSharing} initial={managed.intent === "manage" ? undefined : managed.intent}
            onChange={(next) => setPages((current) => (current ?? []).map((entry) => (entry.id === next.id ? next : entry)))}
            onRemoved={(id) => { setManaged(null); setPages((current) => (current ?? []).filter((entry) => entry.id !== id)); }} />
        </ul>
      </div>
    );
  };
  const loading = <div className="py-2"><Loader2 size={14} className="animate-spin text-ink-secondary" /></div>;

  return (
    <main
      ref={mainRef}
      tabIndex={-1}
      data-published-pages-page=""
      className="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden bg-app text-ink outline-none"
      onKeyDown={(event) => {
        // Escape closes what is open on the page first (a sample, a menu and
        // a popover take their own), then the row under a grid, then goes back
        if (event.defaultPrevented || gallery.opened) return;
        if (event.key === "Escape" && document.querySelector("[data-published-pages-page] [role=menu], [data-published-pages-page] [role=dialog]")) return;
        if (event.key === "Escape" && managed) { event.preventDefault(); setManaged(null); return; }
        if (event.key === "Escape" || isBackShortcut(event)) { event.preventDefault(); back(); }
      }}
    >
      <PageTopStrip />
      <PageHeader
        name="published-pages"
        icon={AppWindow}
        title={t("settings.section.pages")}
        subtitle={t("pages.apps.intro")}
        onBack={back}
        backLabel={t("breadcrumb.back")}
        {...dragProps}
        topbar
        primaryStyle={noDragStyle}
        actionsStyle={{ ...noDragStyle, ...controlsShiftStyle }}
      />
      <PageBody data-published-pages-body="">
        {error && <p role="alert" className="text-[13px] text-danger">{error}</p>}
        <PageSection title={t("pages.apps.unpublished")} data-pages-section="unpublished">
          <p className="text-[12px] text-ink-secondary">{t("pages.apps.unpublishedHint")}</p>
          {(pages === null || gallery.samples === null) && loading}
          {pages !== null && gallery.samples !== null && unpublished.length + samples.length === 0 && !error && !gallery.error && (
            <PageEmpty icon={AppWindow}>{t("pages.apps.emptyUnpublished")}</PageEmpty>
          )}
          {unpublished.length + samples.length > 0 && (
            <ul data-page-tiles className={GRID}>
              {unpublished.map(tile)}
              {samples.map((sample) => {
                const words = sampleWords(sample);
                return (
                  <PageTile
                    key={sample.id}
                    id={sample.id}
                    sample
                    title={words.title}
                    hint={words.summary}
                    line={<span data-page-sample-mark>{t("pages.apps.sample")}</span>}
                    src={sampleSrc(sample.previewPath ?? "")}
                    look={look}
                    openLabel={t("pages.apps.openSample", { title: words.title })}
                    onOpen={() => gallery.open(sample.id)}
                    menu={(close) => <>
                      <PageMenuItem icon={Maximize2} data-page-sample-open="" disabled={!sampleSrc(sample.previewPath ?? "")} onClick={() => { close(); gallery.open(sample.id); }}>{t("pages.apps.open")}</PageMenuItem>
                      <PageMenuItem icon={CopyPlus} data-page-sample-copy="" disabled={gallery.busy !== null} onClick={() => { close(); void gallery.start(sample); }}>{t("pages.apps.useAsStart")}</PageMenuItem>
                    </>}
                  />
                );
              })}
            </ul>
          )}
          {gallery.done && <p role="status" data-page-sample-done className="text-[12px] text-success">{gallery.done}</p>}
          {gallery.error && <p role="alert" className="text-[12px] text-danger">{gallery.error}</p>}
          {row(unpublished)}
        </PageSection>
        <PageSection title={t("pages.apps.published")} data-pages-section="published">
          <p className="text-[12px] text-ink-secondary">{t("pages.apps.publishedHint")}</p>
          {pages === null && loading}
          {pages !== null && published.length === 0 && !error && (
            <PageEmpty icon={AppWindow}>{t("pages.apps.none")}</PageEmpty>
          )}
          {published.length > 0 && <ul data-page-tiles className={GRID}>{published.map(tile)}</ul>}
          {row(published)}
        </PageSection>
      </PageBody>
      {gallery.opened && openedSrc && (
        <SampleWindow sample={gallery.opened} src={openedSrc} theme={look.theme} busy={gallery.busy === gallery.opened.id} onStart={() => void gallery.start(gallery.opened!)} onClose={gallery.close} />
      )}
    </main>
  );
}
