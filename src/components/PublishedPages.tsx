// Published pages (shared/published-pages.ts, server/routes/published-pages.ts).
//
// PagePublishCard is the page's card under a bot's propose_page row: a live
// drawing of the page (a sandboxed frame, opaque origin, no network); a
// click opens the page over the conversation, where only the person's Share
// (who can see it and until when) puts it online. What a person does with
// one of their pages (who can see it, its versions, Delete) is the Manage
// window of the published pages page (src/components/PageManageDialog.tsx).
import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, XCircle } from "lucide-react";

import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { relativeTime } from "@/lib/memory";
import { usePerspicaxOrg } from "@/lib/perspicax-org";
import { PILL, SettingsGroup, SettingsIntro, SettingsTextRow, SwitchRow } from "./SettingsPrimitives";
import { api, type Message } from "@/state/store";
import { useStoreFields, useStoreDispatch } from "@/state/store-selector";
import {
  type PageAccess,
  type PagesPolicy,
  type PublishedPageSummary,
} from "../../shared/published-pages";
import { ACCESS_LABEL, expiryFromHours, pageErrorText, pageGone, previewSrc } from "./page-controls";
import { PageFrame, PageGlyph } from "./PageViewer";
import { intervalLabel } from "./artifacts/ArtifactsSection";
import { useWidgetTheme } from "./WidgetFrame";
import { encodeSkinTokens } from "@/lib/page-theme";
import { armPageMorph } from "@/lib/morph-transition";
import { openPage } from "@/lib/open-page";
import { capabilityLine, versionCapabilities } from "@/lib/page-capabilities-line";
import type { PageCapabilities } from "../../shared/page-capabilities";
import { pageCardOpenVersion, pageCardStatusWithThreadLatest } from "@/lib/page-chat-layout";
import { readableError } from "@/lib/plain-error";

export { expiryFromHours, previewSrc };

/** #6378: intervals a page's declared-data schedule may take, in seconds. */
export const PAGE_REFRESH_CHOICES = [60, 300, 600, 1_800, 3_600, 86_400] as const;

/** When declared data last refreshed, or why the last refresh failed.
 * Null when no schedule is on, or nothing has run and nothing failed. Pure. */
export function pageRefreshStatus(
  refresh: PublishedPageSummary["dataRefresh"] | undefined,
  now = Date.now(),
): { text: string; detail: string; error?: string } | null {
  if (!refresh?.enabled) return null;
  if (refresh.error) return { text: t("pages.refreshFailed"), detail: refresh.error, error: refresh.error };
  if (refresh.waiting) return { text: t("pages.refreshQueued"), detail: "" };
  if (refresh.at === null) return null;
  return { text: t("pages.refreshed", { when: relativeTime(refresh.at, now) }), detail: new Date(refresh.at).toLocaleString() };
}

/** #6378: the person's schedule for the page's declared reads, and its
 * last run or error. In the page's Manage window (PageManageDialog). */
export function PageDataRefreshRow({ page, busy, onRefresh }: { page: PublishedPageSummary; busy: boolean; onRefresh(seconds: number | null): void }) {
  const refresh = page.dataRefresh;
  const status = pageRefreshStatus(refresh);
  return (
    <div data-page-refresh={page.id} className="flex flex-wrap items-center gap-2 text-[12px]">
      <label className="flex items-center gap-1.5 text-ink-secondary">
        <input type="checkbox" aria-label={t("pages.refreshOn")} checked={refresh?.enabled === true} disabled={busy}
          onChange={(event) => onRefresh(event.target.checked ? (refresh?.intervalSeconds ?? 600) : null)} />
        {t("pages.refreshOn")}
      </label>
      {refresh?.enabled === true && (
        <select aria-label={t("pages.refreshEvery")} value={String(refresh.intervalSeconds)} disabled={busy}
          onChange={(event) => onRefresh(Number(event.target.value))}
          className="max-w-32 rounded border border-hairline/60 bg-raised px-1.5 py-0.5 text-[11.5px] text-ink">
          {PAGE_REFRESH_CHOICES.map((seconds) => (
            <option key={seconds} value={String(seconds)}>{intervalLabel(seconds)}</option>
          ))}
          {!PAGE_REFRESH_CHOICES.includes(refresh.intervalSeconds as (typeof PAGE_REFRESH_CHOICES)[number]) && (
            <option value={String(refresh.intervalSeconds)}>{intervalLabel(refresh.intervalSeconds)}</option>
          )}
        </select>
      )}
      {status && (
        <span data-page-refresh-status className={status.error ? "text-danger" : "text-ink-tertiary"} title={status.detail || undefined}>
          {status.text}
        </span>
      )}
    </div>
  );
}

/** The body of POST /api/pages/:id/publish. Pure. */
export function publishBody(version: number, access: PageAccess, hours: number, now = Date.now()) {
  return { version, access, expiresAt: expiryFromHours(hours, now) };
}

/** One version, previewed exactly as readers get it: the server's wrapper
 * (banner "not a Sagax screen", no script) framing the page in a sandbox
 * with scripts only, its frame pinned by CSP to its own path. The app never
 * hands the page a srcdoc; the desktop app also blocks any navigation of
 * that frame other than its own address (electron/page-frame-guard.mjs). */
export function PagePreviewFrame({ pageId, version, title }: { pageId: string; version: number; title: string }) {
  const [path, setPath] = useState<string | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    api<{ version: { previewPath: string } }>(`/api/pages/${encodeURIComponent(pageId)}/versions/${version}`)
      .then((answer) => {
        if (!live) return;
        const src = previewSrc(answer.version.previewPath);
        if (src) setPath(src);
        else setError(t("pages.previewUnavailable"));
      })
      .catch((cause) => { if (live) setError(pageErrorText(cause)); });
    return () => { live = false; };
  }, [pageId, version]);
  if (error) return <p role="alert" className="text-[12px] text-danger">{error}</p>;
  if (path === null) return <Loader2 size={14} className="animate-spin text-ink-secondary" />;
  return (
    <iframe
      data-page-preview
      title={t("pages.previewTitle", { title })}
      src={path}
      referrerPolicy="no-referrer"
      allow=""
      className="h-[400px] w-full rounded-lg border border-hairline/40 bg-white"
    />
  );
}

/** The card's one line under the title: "Page" and where this version
 * stands. Pure. */
export function pageCardState(page: Pick<PublishedPageSummary, "status" | "currentVersion" | "versions"> | null, version: number): "proposed" | "published" | "declined" | "superseded" | "revoked" | "draft" | null {
  const entry = page?.versions.find((item) => item.n === version);
  if (!page || !entry) return null;
  if (page.status === "published" && page.currentVersion === version) return "published";
  if (entry.state === "declined") return "declined";
  if (page.currentVersion && page.currentVersion > version) return "superseded";
  if (page.versions.some((item) => item.n > version)) return "superseded";
  if (page.status === "revoked") return "revoked";
  return page.status === "published" ? "proposed" : "draft";
}

/** A page in the conversation (message field `pagePublish`, 2026-10-28, the
 * reference design's page card): a live, scaled-down drawing of the top of
 * the page fading out at the bottom, then its icon, its title and "Page".
 * A click opens it in the conversation frame (src/lib/open-page.ts): beside
 * the chat on desktop, full screen on a phone. A superseded card says
 * "Updated below" and opens the latest version. Share puts it online. The
 * drawing is the same sandboxed preview as the open page, inert here.
 *
 * `threadLatestVersion`: newest version this conversation names for the same
 * page. When the bot appends v2 while a v1 card stays mounted, the summary
 * reloads and the label / open intention flip to Updated below → latest.
 * Deliberate opens of a non-superseded card version stay on that version. */
/** A layout's file card (Claude's, lot D3b of M-20261217-036): the glyph,
 * the title and the state on the conversation's width, no preview. */
const FILE_CARD = "max-w-full rounded-xl border-transparent shadow-none hover:shadow-none";

export function PagePublishCard({ message, threadLatestVersion }: { message: Message; threadLatestVersion?: number }) {
  const ref = message.pagePublish!;
  const [page, setPage] = useState<PublishedPageSummary | null>(null);
  const [missing, setMissing] = useState(false);
  // deleted (the server's 404): the card stays, said "Page deleted"
  const [deleted, setDeleted] = useState(false);
  const [previewPath, setPreviewPath] = useState<string | null>(null);
  // no preview to draw: a neutral line in its place, never a spinner forever
  const [noPreview, setNoPreview] = useState(false);
  const cardRef = useRef<HTMLElement>(null);
  const file = useInterfaceLayout().pageCard === "file";
  const look = useWidgetTheme(cardRef);
  const theme = look.scheme;
  const skin = useMemo(() => encodeSkinTokens(look.tokens), [look]);

  useEffect(() => {
    let live = true;
    setMissing(false);
    setDeleted(false);
    api<{ page: PublishedPageSummary }>(`/api/pages/${encodeURIComponent(ref.pageId)}`)
      .then((answer) => { if (live) setPage(answer.page); })
      .catch((cause) => { if (!live) return; if (pageGone(cause)) setDeleted(true); else setMissing(true); });
    // Thumbnail stays on this card's version; only the summary reloads on a
    // newer thread version so Updated below / open-latest stay correct.
    api<{ version: { previewPath: string } }>(`/api/pages/${encodeURIComponent(ref.pageId)}/versions/${ref.version}`)
      .then((answer) => { if (live) setPreviewPath(answer.version.previewPath); })
      .catch(() => { if (live) setNoPreview(true); });
    return () => { live = false; };
  }, [ref.pageId, ref.version, threadLatestVersion]);

  // what this version declares the page uses (#3413), and what it adds to the
  // published one: shown before anyone publishes it
  const [declared, setDeclared] = useState<{ next: PageCapabilities | null; published: PageCapabilities | null | undefined }>({ next: null, published: undefined });
  const publishedVersion = page?.currentVersion ?? null;
  const cardKind = (page?.versions.find((entry) => entry.n === ref.version) ?? page?.versions.at(-1))?.kind;
  const cardStatus = deleted ? "deleted" : pageCardStatusWithThreadLatest(pageCardState(page, ref.version), ref.version, threadLatestVersion);
  const showsCaps = cardStatus === "proposed" || cardStatus === "published" || cardStatus === "draft";
  useEffect(() => {
    if (!page || !cardKind || !showsCaps) { setDeclared({ next: null, published: undefined }); return; }
    let current = true;
    const compare = publishedVersion !== null && publishedVersion !== ref.version;
    void Promise.all([
      versionCapabilities(ref.pageId, ref.version, (path) => api(path)),
      compare ? versionCapabilities(ref.pageId, publishedVersion, (path) => api(path)) : Promise.resolve(undefined),
    ]).then(([next, published]) => { if (current) setDeclared({ next, published }); });
    return () => { current = false; };
  }, [page, cardKind, showsCaps, publishedVersion, ref.pageId, ref.version]);
  if (missing) {
    return <div className="chat-text w-fit max-w-[min(80%,560px)] rounded-[18px] bg-card px-3 py-[7px] text-[13px] text-ink">{message.text}</div>;
  }
  const title = page?.title || ref.title;
  // a design reads as one on its card (#2717)
  const loadedStatus = deleted ? "deleted" : pageCardState(page, ref.version);
  const status = pageCardStatusWithThreadLatest(loadedStatus, ref.version, threadLatestVersion);
  // the page's own preview address, and nothing else, is ever framed: any
  // other answer (an older server, a bad path) is "Preview unavailable"
  const src = !deleted && previewPath ? previewSrc(previewPath, { bare: true, theme, skin, appearance: page?.appearance === "own" ? "own" : "application" }) : null;
  const unavailable = deleted || noPreview || (previewPath !== null && src === null);
  const capsLine = showsCaps ? capabilityLine(declared.next, declared.published) : null;
  // the page names its own bot and conversation; Updated below opens latest
  const open = () => {
    if (!page) return;
    const version = pageCardOpenVersion(status, ref.version);
    armPageMorph("page-card", ref.pageId, cardRef.current, cardRef.current?.querySelector<HTMLElement>("[data-page-open]") ?? null, true);
    void openPage({ pageId: ref.pageId, botId: page.botId, threadId: page.threadId, title, ...(version !== undefined ? { version } : {}) });
  };
  const stateLine = status === "deleted"
    ? ` · ${t("pages.card.deleted")}`
    : status === "superseded"
      ? ` · ${t("pages.card.updatedBelow")}`
      : status && status !== "draft"
        ? ` · ${status === "published" && page
          ? t("pages.card.published", { access: page.access === "private" && ((page.invites?.people.length ?? 0) + (page.invites?.teams.length ?? 0)) > 0 ? t("pages.share.invited") : t(ACCESS_LABEL[page.access]) })
          : t(`pages.card.${status}`, { n: String(ref.version) })}`
        : "";
  return (
    <article ref={cardRef} data-page-card={ref.pageId} data-page-card-version={ref.version} data-page-card-look={file ? "file" : undefined} aria-label={t("pages.cardAria", { title })}
      className={cn("group relative my-2 w-full max-w-[420px] overflow-hidden rounded-2xl border border-hairline/50 bg-card shadow-sm transition-shadow hover:shadow-md", file && FILE_CARD)}>
      {file ? null : <div data-page-thumb data-morph-image="" aria-hidden="true" className="relative h-[200px] overflow-hidden bg-app">
        {src ? (
          <PageFrame src={src} theme={theme} thumbnail className="pointer-events-none absolute left-0 top-0 h-[400px] w-[200%] origin-top-left scale-50" />
        ) : unavailable ? (
          <div data-page-thumb-unavailable className="flex h-full items-center justify-center text-[12px] text-ink-tertiary">{deleted ? t("pages.card.deleted") : t("pages.previewUnavailableShort")}</div>
        ) : (
          <div className="flex h-full items-center justify-center"><Loader2 size={14} className="animate-spin text-ink-secondary" /></div>
        )}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-b from-transparent to-card" />
      </div>}
      <footer className={cn("flex items-center gap-2.5 px-3 pb-3 pt-1", file && "py-3")}>
        <PageGlyph size={28} className="rounded-lg" />
        <span className="min-w-0 flex-1">
          <span data-morph-title="" className="block truncate text-[13.5px] font-medium text-ink">{title}</span>
          <span data-page-card-state={status ?? ""} className="block truncate text-[12px] text-ink-secondary">
            {cardKind === "design" ? t("pages.kind.design") : t("pages.label")}{stateLine}
          </span>
          {capsLine && <span data-page-card-caps title={capsLine} className="line-clamp-2 text-[12px] text-ink-secondary">{capsLine}</span>}
        </span>
      </footer>
      <button type="button" data-page-open aria-label={t("pages.cardOpen", { title })} disabled={!page} onClick={open}
        className="absolute inset-0 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" />
    </article>
  );
}

/** Organization admins: every page of the server, and Revoke (audited on
 * the server). No content, no publish, no access change from here. */
/** Every published page of the organization and its sharing rules: an
 * organization admin's, in Settings > Organization (2026-10-26). */
export function OrganizationPages() {
  const [pages, setPages] = useState<Array<PublishedPageSummary & { ownerId: string | null }> | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [policy, setPolicy] = useState<PagesPolicy | null>(null);
  useEffect(() => {
    api<PagesPolicy>("/api/admin/pages/policy").then(setPolicy).catch(() => setPolicy(null));
  }, []);
  const switchPolicy = async (change: Partial<PagesPolicy>) => {
    setBusy("policy");
    setError("");
    try {
      setPolicy(await api<PagesPolicy>("/api/admin/pages/policy", { method: "PUT", body: JSON.stringify(change) }));
    } catch (cause) {
      setError(pageErrorText(cause));
    } finally {
      setBusy(null);
    }
  };
  useEffect(() => {
    api<{ pages: Array<PublishedPageSummary & { ownerId: string | null }> }>("/api/admin/pages")
      .then((answer) => setPages(answer.pages))
      .catch((cause) => setError(readableError(cause)));
  }, []);
  const revoke = async (id: string) => {
    setBusy(id);
    setError("");
    try {
      const answer = await api<{ page: PublishedPageSummary & { ownerId: string | null } }>(`/api/admin/pages/${encodeURIComponent(id)}/revoke`, { method: "POST", body: "{}" });
      setPages((current) => (current ?? []).map((entry) => (entry.id === id ? answer.page : entry)));
    } catch (cause) {
      setError(pageErrorText(cause));
    } finally {
      setBusy(null);
    }
  };
  const live = (pages ?? []).filter((page) => page.status === "published");
  // [D-20261210-031] An organization server shows the current state and does not write it.
  const managed = usePerspicaxOrg() !== null;
  return (
    <div data-settings-card="pages.organization">
      <SettingsGroup title={t("pages.admin.title")} groupId="pages.organization">
        <SettingsTextRow>{t("pages.admin.intro")}</SettingsTextRow>
        {policy && (
          <div className="px-3.5 py-2.5">
            <SwitchRow label={t("pages.admin.linkSharing")} description={t("pages.admin.linkSharingHint")} checked={policy.linkSharing}
              disabled={managed || busy === "policy"} onChange={(next) => { if (!managed) void switchPolicy({ linkSharing: next }); }} />
            {managed && <p data-pages-link-managed className="mt-1 text-[12px] leading-relaxed text-ink-secondary">{t("pages.admin.linkSharingManaged")}</p>}
            <SwitchRow className="mt-3" label={t("pages.admin.readerComments")} description={t("pages.admin.readerCommentsHint")} checked={policy.readerComments}
              disabled={busy === "policy"} onChange={(next) => void switchPolicy({ readerComments: next })} />
          </div>
        )}
        {pages !== null && live.length === 0 && <SettingsTextRow>{t("pages.admin.empty")}</SettingsTextRow>}
        {live.length > 0 && <ul className="flex flex-col">
          {live.map((page) => (
            <li key={page.id} data-admin-page={page.id} className="flex min-h-[44px] items-center gap-2 px-3.5 py-2 text-[13px] leading-[18px]">
              <span className="min-w-0 flex-1 truncate text-ink">{page.title}</span>
              <span className="text-ink-tertiary">{t(ACCESS_LABEL[page.access])}</span>
              <button type="button" disabled={busy === page.id} onClick={() => void revoke(page.id)}
                className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-danger hover:bg-danger/10 disabled:opacity-40">
                <XCircle size={13} />{t("pages.revoke")}
              </button>
            </li>
          ))}
        </ul>}
        {error && <SettingsTextRow tone="danger">{error}</SettingsTextRow>}
      </SettingsGroup>
    </div>
  );
}

/** Connect apps > Pages. The person's pages and the samples live on one
 * page of their own, opened from the account menu
 * (src/components/PublishedPagesPage.tsx): this tab only leads there, so the
 * same pages are never listed twice. An organization admin's list stays in
 * Settings > Organization (`personal` false draws it here too). */
export function PublishedPagesSettings({ personal = false }: { personal?: boolean }) {
  const state = useStoreFields("config");
  const dispatch = useStoreDispatch();
  const organization = usePerspicaxOrg() !== null;
  const admin = !personal && organization && (state.config?.viewer?.role === "admin" || state.config?.viewer?.role === "owner");
  return (
    <section data-settings-card="pages" className="flex min-w-0 flex-col gap-3">
      <SettingsIntro>{t("pages.apps.moved")}</SettingsIntro>
      <div>
        <button type="button" data-pages-open-page onClick={() => dispatch({ type: "showPublishedPages" })} className={PILL}>
          {t("pages.apps.openPage")}
        </button>
      </div>
      {admin && <OrganizationPages />}
    </section>
  );
}
