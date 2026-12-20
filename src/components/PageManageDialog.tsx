// Manage, for one page of the person (the published pages page,
// src/components/PublishedPagesPage.tsx): a centred window drawn like every
// window of the app (DialogFrame), opened from a card's "⋯" (owner,
// M-20261206-024). Its header is a small live drawing of the page, its name
// and its state; then who can see it (the audience, Share), then its updates
// (the bot keeps it up to date, its versions), and at the bottom Delete on
// its own, Pin and Open. Where the desktop app can install an app on this
// computer (#6601), a group "This computer" holds Install on this computer or
// Uninstall (src/lib/installed-apps.ts). Share is the one Share popover
// (src/components/PageShare.tsx), over a dimmed layer of its own: from this
// window, or straight from a card's "⋯".
import { useEffect, useId, useRef, useState } from "react";
import { ChevronRight, Maximize2, MonitorDown, MonitorX, Pin, Share, Trash2 } from "lucide-react";

import { useModalDialog } from "@/hooks/use-modal-dialog";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { installApp, useBrowserInstall, useInstallState } from "@/lib/browser-app-install";
import type { LocaleKey } from "@/locales";
import { syncInstalledAppName } from "@/lib/installed-apps";
import { openPage } from "@/lib/open-page";
import { api } from "@/state/store";
import { useStoreFields } from "@/state/store-selector";
import { shareAudienceBody } from "../../shared/page-audience";
import type { PublishedPageSummary } from "../../shared/published-pages";
import { ACCESS_LABEL, pageErrorText, pageFrameAppearance, previewSrc, when } from "./page-controls";
import { refreshPageRead, usePagesSession } from "./pages-session";
import { PageSharePopover } from "./PageShare";
import { PageFrame, PageGlyph } from "./PageViewer";
import { PageDataRefreshRow, PagePreviewFrame } from "./PublishedPages";
import { DANGER_PILL, DialogFrame, DialogLayer, PILL, PillSelect, PRIMARY_PILL, SettingsGroup, SwitchRow } from "./SettingsPrimitives";

export type PageLook = { theme: "light" | "dark"; skin: string };

/** Where a computer keeps its installed apps: the Start menu on Windows
 * (#6604), Applications and Launchpad on macOS (#6601), the person's
 * applications folder on Linux (#6605). */
type HintPlace = "Windows" | "Mac" | "Linux";

/** The hint of one place: literal keys only, one per platform and state. */
const INSTALL_HINT: Record<HintPlace, { install: LocaleKey; installed: LocaleKey }> = {
  Windows: { install: "pages.installHintWindows", installed: "pages.installedHintWindows" },
  Mac: { install: "pages.installHintMac", installed: "pages.installedHintMac" },
  Linux: { install: "pages.installHintLinux", installed: "pages.installedHintLinux" },
};

/** The version a page shows first: the one online, else its latest. Pure. */
export function shownVersion(page: Pick<PublishedPageSummary, "currentVersion" | "versions">): number | null {
  return page.currentVersion ?? page.versions.at(-1)?.n ?? null;
}

/** The preview address of one version of a page: undefined while it loads,
 * null when there is none. */
export function usePagePreviewPath(pageId: string, version: number | null): string | null | undefined {
  const { previews } = usePagesSession();
  const key = `${pageId}:${version}`;
  const [loaded, setLoaded] = useState<{ previews: typeof previews; key: string; path: string | null }>();
  useEffect(() => {
    if (version === null) return;
    let live = true;
    const entry = previews.get(key) ?? {};
    previews.set(key, entry);
    refreshPageRead(entry, () => api<{ version: { previewPath: string } }>(`/api/pages/${encodeURIComponent(pageId)}/versions/${version}`)
      .then((answer) => answer.version.previewPath))
      .then((path) => { if (live) setLoaded({ previews, key, path }); })
      .catch(() => { if (live) setLoaded({ previews, key, path: null }); });
    return () => { live = false; };
  }, [previews, key, pageId, version]);
  if (version === null) return null;
  return loaded?.previews === previews && loaded.key === key ? loaded.path : previews.get(key)?.value;
}

/** A page's state in one word, and whether it is online. Pure. */
export function pageStatus(page: Pick<PublishedPageSummary, "status" | "expired">): { label: string; online: boolean } {
  if (page.status === "published") return page.expired ? { label: t("pages.status.expired"), online: false } : { label: t("pages.status.published"), online: true };
  return { label: page.status === "revoked" ? t("pages.status.revoked") : t("pages.status.draft"), online: false };
}

const ROW = "px-3.5 py-2";
const LINK = "rounded text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-40";

/** The Share popover on a layer of its own, centred over the app. It closes
 * itself on Escape and on a press outside it. */
export function PageShareLayer({ page, linkOff, onChange, onClose }: { page: PublishedPageSummary; linkOff: boolean; onChange(page: PublishedPageSummary): void; onClose(): void }) {
  const holder = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    holder.current?.querySelector<HTMLElement>("input:not([disabled]):not(.sr-only), button:not([disabled])")?.focus({ preventScroll: true });
    return () => previous?.focus({ preventScroll: true });
  }, []);
  return (
    <DialogLayer>
      <div ref={holder} data-page-share-layer={page.id} className="flex max-h-full min-w-0 flex-col overflow-y-auto rounded-2xl">
        <PageSharePopover page={page} version={shownVersion(page) ?? 1} linkOff={linkOff} onChange={onChange} onClose={onClose} />
      </div>
    </DialogLayer>
  );
}

/** The person's audience. Rooms and groups are the ones already in the
 * app. An empty list is said as empty. Nothing is invented. */
function AudienceRow({ page, busy, onPending }: { page: PublishedPageSummary; busy: boolean; onPending(body: { audience: string; id?: string } | null): void }) {
  const state = useStoreFields("groups");
  const mark = page.audience?.kind === "room" || page.audience?.kind === "group" ? `${page.audience.kind}:${page.audience.id}` : "person";
  const [kind, setKind] = useState(page.audience?.kind ?? "person");
  const [id, setId] = useState(page.audience?.kind === "room" || page.audience?.kind === "group" ? page.audience.id : "");
  useEffect(() => {
    if (page.audience?.kind === "room" || page.audience?.kind === "group") {
      setKind(page.audience.kind);
      setId(page.audience.id);
    } else {
      setKind("person");
      setId("");
    }
  }, [mark]);
  const places = state.groups;
  const body = shareAudienceBody(kind, id);
  const known = places.some((group) => group.id === id);
  // the one Share button applies a changed audience before it opens the sharing window
  const selected = kind === "person" ? "person" : `${kind}:${id}`;
  const pending = body && selected !== mark ? body : null;
  useEffect(() => { onPending(pending); }, [pending?.audience, pending?.id]);
  return (
    <div data-page-manage-audience className={ROW}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 text-[13px] leading-[18px] text-ink">
        <span className="mr-auto">{t("pages.audience")}</span>
        <PillSelect
          ariaLabel={t("pages.audience")}
          value={kind}
          disabled={busy}
          onChange={(next) => { setKind(next); if (next === "person") setId(""); }}
          options={[
            { value: "person", label: t("pages.audience.person") },
            { value: "room", label: t("pages.audience.room") },
            { value: "group", label: t("pages.audience.group") },
          ]}
        />
        {kind !== "person" && (
          <select aria-label={t("pages.audience.pick")} disabled={busy || places.length === 0} value={id} onChange={(event) => setId(event.target.value)}
            className="h-[30px] max-w-44 rounded-full border-[0.5px] border-border bg-hover px-2.5 text-[13px] text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-50">
            <option value="">{places.length === 0 ? t("pages.audience.none") : t("pages.audience.pick")}</option>
            {places.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
            {!known && id ? <option value={id}>{id}</option> : null}
          </select>
        )}
      </div>
      {kind === "person" && <p className="mt-1 text-[12px] leading-[17px] text-ink-secondary">{t("pages.audience.personHint")}</p>}
    </div>
  );
}

/** Everything a person does with one of their pages, in one window.
 * `initial` "delete" opens it on the delete question. */
export function PageManageDialog({ page, look, linkOff, initial, onChange, onRemoved, onClose }: {
  page: PublishedPageSummary;
  look: PageLook;
  linkOff: boolean;
  initial?: "delete";
  onChange(page: PublishedPageSummary): void;
  onRemoved(id: string): void;
  onClose(): void;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [previewing, setPreviewing] = useState<number | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(initial === "delete");
  const [sharing, setSharing] = useState(false);
  const pendingAudience = useRef<{ audience: string; id?: string } | null>(null);
  // on this computer (#6601 desktop, #6606 the browser): shown only where it
  // can work
  const browser = useBrowserInstall();
  const { where: canInstall, installed: installedHere } = useInstallState(page.id);
  const platform = typeof window !== "undefined" ? window.ogb?.platform : undefined;
  const place: HintPlace = platform === "win32" ? "Windows" : platform === "linux" ? "Linux" : "Mac";
  const installHint = installedHere ? INSTALL_HINT[place].installed : INSTALL_HINT[place].install;
  // A rename while the app is installed rewrites its entry's name and letter (#6603).
  useEffect(() => { if (installedHere) void syncInstalledAppName({ appId: page.id, title: page.title }); }, [installedHere, page.id, page.title]);
  useModalDialog(dialogRef, onClose, { popoversOwnEscape: true });
  // the delete question takes the focus on its harmless answer
  useEffect(() => { if (confirmDelete) cancelRef.current?.focus({ preventScroll: true }); }, [confirmDelete]);

  const call = async (path: string, init: RequestInit) => {
    setBusy(true);
    setError("");
    try {
      const answer = await api<{ page?: PublishedPageSummary }>(`/api/pages/${encodeURIComponent(page.id)}${path}`, init);
      if (answer.page) onChange(answer.page);
      else onRemoved(page.id);
    } catch (cause) {
      setError(pageErrorText(cause));
    } finally {
      setBusy(false);
    }
  };
  const published = page.status === "published";
  const status = pageStatus(page);
  const appearance = pageFrameAppearance(page);
  const path = usePagePreviewPath(page.id, shownVersion(page));
  const src = path ? previewSrc(path, { bare: true, ...look, appearance }) : null;
  const invited = (page.invites?.people.length ?? 0) + (page.invites?.teams.length ?? 0) > 0;
  const install = async (on: boolean) => {
    setBusy(true);
    setError("");
    const failed = await installApp(page.id, page.title, on, browser.install);
    if (failed) setError(t("pages.installFailed"));
    setBusy(false);
  };
  const open = () => {
    void openPage({ pageId: page.id, botId: page.botId, threadId: page.threadId, title: page.title }, "window");
    onClose();
  };

  const footer = confirmDelete ? (
    <div data-page-manage-confirm role="group" aria-label={t("pages.deleteConfirm")} className="flex w-full flex-wrap items-center justify-end gap-2">
      <p className="w-full text-[13px] leading-[18px] text-ink">{t("pages.deleteConfirm")}</p>
      <button ref={cancelRef} type="button" onClick={() => setConfirmDelete(false)} className={PILL}>{t("pages.cancel")}</button>
      <button type="button" data-page-manage-delete-confirm disabled={busy} onClick={() => void call("", { method: "DELETE" })} className={cn(DANGER_PILL, "min-h-[44px] md:min-h-0")}>{t("pages.delete")}</button>
    </div>
  ) : (
    <div className="flex w-full flex-wrap items-center justify-end gap-2">
      <button type="button" data-page-manage-delete onClick={() => setConfirmDelete(true)}
        className={cn(PILL, "mr-auto bg-transparent text-danger hover:bg-danger/10")}>
        <Trash2 size={13} aria-hidden="true" />{t("pages.delete")}
      </button>
      <button type="button" data-page-manage-pin aria-pressed={page.pinned === true} disabled={busy} onClick={() => void call("", { method: "PATCH", body: JSON.stringify({ pinned: page.pinned !== true }) })} className={PILL}>
        <Pin size={13} aria-hidden="true" className={page.pinned ? "fill-current" : undefined} />{page.pinned ? t("pages.unpin") : t("pages.pin")}
      </button>
      <button type="button" data-page-open title={t("pages.openWindow")} onClick={open} className={PRIMARY_PILL}>
        <Maximize2 size={13} aria-hidden="true" />{t("pages.open")}
      </button>
    </div>
  );

  return (
    <>
      <DialogLayer onBackdropMouseDown={() => { if (!busy) onClose(); }}>
        <DialogFrame
          frameRef={dialogRef}
          titleId={titleId}
          title={<span data-page-manage-title className="line-clamp-2 break-words">{page.title || t("pages.untitled")}</span>}
          subtitle={(
            <span data-page-manage-status={page.status} className={cn("mt-1 inline-flex h-5 items-center gap-1.5 rounded-full px-2 text-[11.5px] leading-none", status.online ? "bg-success/15 text-success" : "bg-raised text-ink-secondary")}>
              <span aria-hidden="true" className={cn("size-1.5 rounded-full", status.online ? "bg-success" : "bg-ink-tertiary")} />{status.label}
            </span>
          )}
          leading={(
            <span data-page-manage-thumb aria-hidden="true" className="relative flex h-[50px] w-20 items-center justify-center overflow-hidden rounded-lg border-[0.5px] border-border bg-card">
              {src
                ? <PageFrame src={src} theme={look.theme} thumbnail className="pointer-events-none absolute left-0 top-0 h-[1600%] w-[1600%] origin-top-left scale-[0.0625]" />
                : <PageGlyph size={24} />}
            </span>
          )}
          width="md"
          closeLabel={t("common.close")}
          onClose={onClose}
          frameProps={{ "data-page-manage": page.id }}
          footer={footer}
          footerDivider
        >
          <SettingsGroup title={t("pages.style")} groupId="pages.manage.style">
            <div data-page-manage-appearance className={ROW}>
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 text-[13px] leading-[18px] text-ink">
                <span className="mr-auto">{t("pages.style")}</span>
                <PillSelect
                  ariaLabel={t("pages.style")}
                  value={appearance}
                  disabled={busy}
                  onChange={(next) => { if (next !== appearance) void call("", { method: "PATCH", body: JSON.stringify({ appearance: next }) }); }}
                  options={[
                    { value: "application", label: t("pages.style.application") },
                    { value: "own", label: t("pages.style.own") },
                  ]}
                />
              </div>
              <p className="mt-1 text-[12px] leading-[17px] text-ink-secondary">{t(appearance === "own" ? "pages.style.ownHint" : "pages.style.applicationHint")}</p>
            </div>
          </SettingsGroup>
          {/* A page kept to its conversation has no audience and no sharing. */}
          {!page.conversationOnly && <SettingsGroup title={t("pages.whoCanSee")} groupId="pages.manage.audience">
            <AudienceRow page={page} busy={busy} onPending={(body) => { pendingAudience.current = body; }} />
            <div className={cn(ROW, "flex min-w-0 flex-wrap items-center gap-2 text-[13px] leading-[18px]")}>
              <span data-page-manage-access className="mr-auto min-w-0 text-ink">
                {published ? t("pages.card.published", { access: page.access === "private" && invited ? t("pages.share.invited") : t(ACCESS_LABEL[page.access]) }) : null}
              </span>
              <button type="button" data-page-share aria-expanded={sharing} aria-haspopup="dialog" disabled={busy}
                onClick={() => {
                  const body = pendingAudience.current;
                  if (body && !sharing) void call("/share", { method: "POST", body: JSON.stringify(body) });
                  setSharing((shown) => !shown);
                }} className={PILL}>
                <Share size={13} aria-hidden="true" />{t("pages.shareMenu")}
              </button>
            </div>
          </SettingsGroup>}
          <SettingsGroup title={t("pages.apps.updates")} groupId="pages.manage.updates">
            {!page.conversationOnly && <>
              <p className={cn(ROW, "pb-0.5 text-[12px] leading-[17px] text-ink-secondary")}>{t("pages.coedit")}</p>
              <div className={ROW}>
                <SwitchRow label={t("pages.keepUpdated")} description={t("pages.keepUpdatedHint")} checked={page.keepUpdated === true} disabled={busy}
                  onChange={(next) => void call("", { method: "PATCH", body: JSON.stringify({ keepUpdated: next }) })} />
              </div>
              <div className={ROW}>
                <PageDataRefreshRow page={page} busy={busy} onRefresh={(seconds) => void call("", { method: "PATCH", body: JSON.stringify({ dataRefresh: seconds === null ? null : { intervalSeconds: seconds } }) })} />
              </div>
            </>}
            <details data-page-manage-versions className={cn(ROW, "group text-[13px] leading-[18px]")}>
              <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 [&::-webkit-details-marker]:hidden">
                <ChevronRight size={14} aria-hidden="true" className="-ml-0.5 text-ink-tertiary transition-transform group-open:rotate-90 motion-reduce:transition-none" />
                <span className="mr-auto">{t("pages.versions", { count: String(page.versions.length) })}</span>
                <span data-page-manage-updated className="text-[12px] text-ink-secondary">
                  {t("pages.updated", { when: when(page.updatedAt) })}
                  {page.expiresAt !== null && ` · ${t("pages.expiresOn", { when: when(page.expiresAt) })}`}
                </span>
              </summary>
              <ul className="mt-2 flex flex-col gap-2 text-[12px]">
                {page.versions.slice().reverse().map((version) => (
                  <li key={version.n} className="flex flex-col gap-1.5">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="text-ink">{t("pages.versionN", { n: String(version.n) })}</span>
                      <span className="text-ink-secondary">{when(version.createdAt)}</span>
                      {page.currentVersion === version.n && <span className="text-success">{t("pages.status.published")}</span>}
                      {version.state === "declined" && <span className="text-ink-secondary">{t("pages.status.declined")}</span>}
                      <button type="button" onClick={() => setPreviewing(previewing === version.n ? null : version.n)} className={cn(LINK, "ml-auto")}>
                        {previewing === version.n ? t("pages.hidePreview") : t("pages.preview")}
                      </button>
                      {published && page.currentVersion !== version.n && version.state !== "declined" && (
                        <button type="button" disabled={busy} onClick={() => void call("/publish", { method: "POST", body: JSON.stringify({ version: version.n, access: page.access, expiresAt: page.expiresAt !== null && page.expiresAt > Date.now() ? page.expiresAt : null }) })}
                          className={LINK}>{t("pages.publishThis")}</button>
                      )}
                    </div>
                    {previewing === version.n && <PagePreviewFrame pageId={page.id} version={version.n} title={version.title} />}
                  </li>
                ))}
              </ul>
            </details>
          </SettingsGroup>
          {canInstall && <SettingsGroup title={t("pages.thisComputer")} groupId="pages.manage.computer">
            <div data-page-manage-install className={cn(ROW, "flex min-w-0 flex-wrap items-center gap-2 text-[13px] leading-[18px]")}>
              <p className="min-w-0 flex-1 basis-56 text-[12px] leading-[17px] text-ink-secondary">{t(installHint)}</p>
              <button type="button" data-page-manage-install-toggle={installedHere ? "uninstall" : "install"} disabled={busy} onClick={() => void install(!installedHere)} className={cn(PILL, "ml-auto shrink-0")}>
                {installedHere ? <MonitorX size={13} aria-hidden="true" /> : <MonitorDown size={13} aria-hidden="true" />}{t(installedHere ? "pages.uninstall" : "pages.install")}
              </button>
            </div>
          </SettingsGroup>}
          {error && <p role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-[12px] text-danger">{error}</p>}
        </DialogFrame>
      </DialogLayer>
      {sharing && <PageShareLayer page={page} linkOff={linkOff} onChange={onChange} onClose={() => setSharing(false)} />}
    </>
  );
}
