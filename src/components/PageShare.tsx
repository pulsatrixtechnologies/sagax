// Share a page (2026-10-28, the reference design's Share popover), the one
// place where a page's sharing is chosen, from the open page, the Library and
// Settings > Published pages:
//   - « Share "<title>" »;
//   - Add people or groups: the organization's people and teams (the
//     directory), invited by principal id or team id (POST /invite);
//   - who has access: the page's person (Owner), then those invited;
//   - General access: People you invite (private), Anyone in your
//     organization (org), Anyone with the link (link, only while the
//     organization's policy allows public links; switching to it asks a
//     second press);
//   - until when, Stop sharing, a newer version not shared yet;
//   - Copy link and Open in browser.
// A page not shared yet is shared by the person's own gesture here (choosing
// who can see it, adding someone, Copy link, Open in browser): the version on
// screen is published with the access chosen. Nothing else publishes it. The
// person shares their own page without an admin; the server checks every
// rule again (server/routes/published-pages.ts).
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ExternalLink, Globe, Link2, Loader2, Lock, Users, XCircle } from "lucide-react";

import { pageActionWords, versionCapabilities } from "@/lib/page-capabilities-line";
import { pageActionsAdded } from "../../shared/page-actions";
import { parsePageCapabilities, type PageCapabilities } from "../../shared/page-capabilities";
import { copyText } from "@/lib/copy-text";
import { t } from "@/lib/i18n";
import { usePerspicaxOrg } from "@/lib/perspicax-org";
import { api, useStore } from "@/state/store";
import type { PageAccess, PublishedPageSummary } from "../../shared/published-pages";
import { viewerActorId } from "@/lib/viewer";
import { needsLinkConfirm, pageReadingUrl, sharePlan, showBotLibraryChoice, withInvite, type ShareChange } from "@/lib/page-share-plan";
import { ExpirySelect, openReadingLink, pageErrorText } from "./page-controls";
import { useOrgDirectory } from "./GroupPeoplePicker";
import { ShareAvatar, ShareRecipientRows, ShareRecipientSearch } from "./ShareRecipients";

export { sharePlan, teamCandidates, withInvite, type ShareChange, type ShareStep } from "@/lib/page-share-plan";

const ACCESS_ROWS: Array<{ access: PageAccess; icon: typeof Lock; label: "pages.share.invited" | "pages.share.org" | "pages.access.link"; hint: "pages.share.invitedHint" | "pages.access.orgHint" | "pages.access.linkHint" }> = [
  { access: "private", icon: Lock, label: "pages.share.invited", hint: "pages.share.invitedHint" },
  { access: "org", icon: Users, label: "pages.share.org", hint: "pages.access.orgHint" },
  { access: "link", icon: Globe, label: "pages.access.link", hint: "pages.access.linkHint" },
];

export function PageSharePopover({ page, version, linkOff, onChange, onClose, className }: {
  page: PublishedPageSummary;
  /** The version on screen: the one a first share publishes. */
  version: number;
  /** The organization turned public links off. */
  linkOff: boolean;
  onChange(page: PublishedPageSummary): void;
  onClose(): void;
  className?: string;
}) {
  const { state } = useStore();
  const organization = usePerspicaxOrg() !== null;
  const directory = useOrgDirectory(organization);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pendingLink, setPendingLink] = useState(false);
  const [copied, setCopied] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const [review, setReview] = useState<{ version: number; pageId: string; fingerprint?: string; caps: PageCapabilities | null; previous?: PageCapabilities | null }>();
  const [pendingPublish, setPendingPublish] = useState<ShareChange | null>(null);
  const activeReview = review?.version === version && review.pageId === page.id ? review : undefined;
  const actions = activeReview?.caps?.actions ?? [];
  const added = pageActionsAdded(actions, activeReview?.previous?.actions ?? []);
  const needsConsent = actions.length > 0 && (page.status !== "published" || added.length > 0);
  useEffect(() => {
    let live = true;
    const current = page.currentVersion;
    Promise.all([
      api<{ capabilities?: unknown; actionFingerprint?: string }>(`/api/pages/${encodeURIComponent(page.id)}/capabilities?version=${version}`),
      current !== null && current !== version ? versionCapabilities(page.id, current, (path) => api(path)) : Promise.resolve(undefined),
    ]).then(([answer, previous]) => {
      if (live) setReview({ version, pageId: page.id, caps: parsePageCapabilities(answer.capabilities), previous, fingerprint: answer.actionFingerprint });
    }).catch(() => {
      if (live) setReview({ version, pageId: page.id, caps: null });
    });
    return () => { live = false; };
  }, [page.id, page.currentVersion, version]);

  useEffect(() => {
    const onPointer = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && !ref.current?.contains(target) && !target.closest("[data-page-share]")) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [onClose]);

  const run = async (change: ShareChange, consent = false): Promise<PublishedPageSummary | null> => {
    const steps = sharePlan(page, version, change);
    if (!steps.length) return page;
    if (needsConsent && !consent && steps.some((step) => step.path === "/publish")) {
      setPendingPublish(change);
      return null;
    }
    setPendingPublish(null);
    setBusy(true);
    setError("");
    let next: PublishedPageSummary | null = null;
    try {
      for (const step of steps) {
        const answer = await api<{ page: PublishedPageSummary }>(`/api/pages/${encodeURIComponent(page.id)}${step.path}`, { method: step.method, body: JSON.stringify(step.path === "/publish" && consent && activeReview?.fingerprint ? { ...step.body, actionFingerprint: activeReview.fingerprint } : step.body) });
        next = answer.page;
      }
      if (next) onChange(next);
      return next;
    } catch (cause) {
      setError(pageErrorText(cause));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const invites = page.invites ?? { people: [], teams: [] };
  const viewerId = state.config?.viewer?.principalId ?? null;
  const botChoice = showBotLibraryChoice({ page, org: organization, viewerId: viewerActorId(state.config), bot: state.bots.find((candidate) => candidate.id === page.botId) });
  const people = useMemo(() => new Map((directory?.people ?? []).map((person) => [person.principalId.toLowerCase(), person])), [directory]);
  const shared = page.status === "published";
  const access = shared ? page.access : "private";

  const invite = (entry: { kind: "person" | "team"; id: string }, add: boolean) => {
    void run({ kind: "invites", invites: withInvite(invites, entry, add) });
  };
  const choose = (next: PageAccess) => {
    if (next === access && shared) return;
    if (needsLinkConfirm(shared ? page.access : "private", next) && !pendingLink) return setPendingLink(true);
    setPendingLink(false);
    void run({ kind: "access", access: next });
  };
  const withLink = async (use: (url: string) => void) => {
    const next = await run({ kind: "link" });
    // the page's reading link only, never the app's address
    const link = pageReadingUrl(next?.url);
    if (link) use(link);
  };
  const ownerName = (viewerId && people.get(viewerId.toLowerCase())?.name) || state.config?.profile?.name?.trim() || t("pages.share.you");

  return (
    <div ref={ref} role="dialog" aria-label={t("pages.share.title", { title: page.title })} data-page-share-popover={page.id}
      className={`w-[min(400px,calc(100vw-24px))] rounded-2xl border border-hairline/50 bg-elevated p-4 text-ink shadow-2xl ${className ?? ""}`}>
      <div className="mb-3 flex items-start gap-2">
        <h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold">{t("pages.share.title", { title: page.title || t("pages.untitled") })}</h2>
        {busy && <Loader2 size={14} className="mt-1 animate-spin text-ink-secondary" />}
      </div>

      {actions.length > 0 && (
        <section aria-label={t("pages.actions.scope")} data-page-action-scope className="mb-3 rounded-lg border border-hairline/50 px-3 py-2 text-[12px]">
          <p className="font-medium">{t("pages.actions.scope")}</p>
          <ul className="mt-1 list-disc space-y-1 break-words pl-4 text-ink-secondary">
            {actions.map((action) => <li key={action.name}>{pageActionWords(action)}{page.currentVersion !== null && page.currentVersion !== version && added.includes(action) ? ` · ${t("pages.actions.added")}` : ""}</li>)}
          </ul>
          {needsConsent && <p className="mt-2 text-ink-secondary">{t("pages.actions.consent")}</p>}
          {pendingPublish && (
            <div className="mt-2 flex gap-2">
              <button type="button" className="rounded-lg bg-accent px-2.5 py-1 font-medium text-accent-ink" onClick={() => void run(pendingPublish, true)}>{t("pages.publishThis")}</button>
              <button type="button" className="rounded-lg px-2.5 py-1 text-ink-secondary hover:bg-hover" onClick={() => setPendingPublish(null)}>{t("pages.cancel")}</button>
            </div>
          )}
          {!shared && !pendingPublish && (
            <button type="button" disabled={busy} data-page-publish-private className="mt-2 rounded-lg bg-accent px-2.5 py-1 font-medium text-accent-ink" onClick={() => void run({ kind: "access", access: "private" }, true)}>{t("pages.actions.publishPrivate")}</button>
          )}
        </section>
      )}

      {organization && (
        <ShareRecipientSearch directory={directory} value={invites} viewerId={viewerId} disabled={busy} className="mb-3"
          label={t("pages.share.add")} teamLine={(count) => t("pages.share.group", { count: String(count) })}
          onAdd={(entry) => invite(entry, true)} inputProps={{ "data-page-share-search": "" }}
          inputClassName="w-full rounded-xl border border-hairline/50 bg-inset px-3 py-2 text-[13px] placeholder:text-ink-tertiary focus:border-accent/60 focus:outline-none"
          menuClassName="rounded-xl border border-hairline/50" />
      )}

      <ul aria-label={t("pages.share.people")} className="mb-3 flex flex-col gap-1.5">
        <li className="flex items-center gap-2.5">
          <ShareAvatar name={ownerName} {...(viewerId && people.get(viewerId.toLowerCase())?.avatarUrl ? { url: people.get(viewerId.toLowerCase())!.avatarUrl! } : {})} />
          <span className="min-w-0 flex-1 truncate text-[13px]">{ownerName}</span>
          <span className="text-[12px] text-ink-secondary">{t("pages.share.owner")}</span>
        </li>
        <ShareRecipientRows directory={directory} value={invites} disabled={busy} unknownTeam={t("pages.share.someGroup")} rowAttribute="data-page-invite"
          onRemove={(entry) => invite(entry, false)} />
      </ul>

      <fieldset className="mb-3" disabled={busy}>
        <legend className="mb-1.5 text-[12px] font-medium text-ink-secondary">{t("pages.share.general")}</legend>
        <div className="flex flex-col gap-0.5">
          {ACCESS_ROWS.map((row) => {
            const off = row.access === "link" && linkOff && page.access !== "link";
            const Icon = row.icon;
            // a page not shared yet reads as "People you invite" until a gesture shares it
            const checked = access === row.access;
            return (
              <label key={row.access} className={`flex items-start gap-2.5 rounded-lg px-2 py-1.5 ${off ? "cursor-not-allowed opacity-50" : "cursor-pointer hover:bg-hover"}`}>
                <input type="radio" name={`page-access-${page.id}`} value={row.access} checked={checked} disabled={off} onChange={() => choose(row.access)} className="sr-only" />
                <span className={`mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full ${checked ? "bg-accent text-accent-ink" : "bg-raised text-ink-secondary"}`}><Icon size={13} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px]">{organization || row.access !== "private" ? t(row.label) : t("pages.access.private")}</span>
                  <span className="block text-[11.5px] text-ink-tertiary">{off ? t("pages.linkOff") : organization || row.access !== "private" ? t(row.hint) : t("pages.access.privateHint")}</span>
                </span>
                {checked && <Check size={14} className="mt-1.5 text-accent" aria-hidden="true" />}
              </label>
            );
          })}
        </div>
        {pendingLink && (
          <div role="alert" className="mt-2 flex flex-col gap-2 rounded-lg bg-warning/10 p-2 text-[12px]">
            <span className="text-warning">{t("pages.confirmLinkChange")}</span>
            <span className="flex gap-2">
              <button type="button" className="rounded-lg bg-accent px-2.5 py-1 font-medium text-accent-ink" onClick={() => choose("link")}>{t("pages.publishConfirm")}</button>
              <button type="button" className="rounded-lg px-2.5 py-1 text-ink-secondary hover:bg-hover" onClick={() => setPendingLink(false)}>{t("pages.cancel")}</button>
            </span>
          </div>
        )}
        {linkOff && page.access === "link" && shared && <p className="mt-1.5 text-[12px] text-warning">{t("pages.linkOffActive")}</p>}
      </fieldset>

      {botChoice && <fieldset className="mb-3" disabled={busy} data-page-bot-scope="">
        <legend className="mb-1.5 text-[12px] font-medium text-ink-secondary">{t("pages.share.bot.legend")}</legend>
        <div className="flex flex-col gap-0.5">
          {([false, true] as const).map((value) => {
            const checked = (page.botShared === true) === value;
            return (
              <label key={String(value)} className="flex cursor-pointer items-start gap-2.5 rounded-lg px-2 py-1.5 hover:bg-hover">
                <input type="radio" name={`page-bot-scope-${page.id}`} value={value ? "shared" : "personal"} checked={checked} onChange={() => void run({ kind: "bot", shared: value })} className="sr-only" />
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px]">{value ? t("pages.share.bot.shared") : t("pages.share.bot.personal")}</span>
                  <span className="block text-[11.5px] text-ink-tertiary">{value ? t("pages.share.bot.sharedHint") : t("pages.share.bot.personalHint")}</span>
                </span>
                {checked && <Check size={14} className="mt-1.5 text-accent" aria-hidden="true" />}
              </label>
            );
          })}
        </div>
      </fieldset>}

      {/* the page's readable address (#6380): every person, a solo server included */}
      <div className="mb-3" data-page-share-slug="">
        <label className="mb-1 block text-[12px] font-medium text-ink-secondary" htmlFor={`page-slug-${page.id}`}>{t("pages.share.slug.label")}</label>
        <div className="flex items-center gap-1.5">
          <input
            id={`page-slug-${page.id}`}
            data-page-share-slug-input=""
            defaultValue={page.slug ?? ""}
            placeholder={t("pages.share.slug.placeholder")}
            disabled={busy}
            spellCheck={false}
            onBlur={(event) => {
              const typed = event.target.value.trim();
              if (typed === (page.slug ?? "")) return;
              void run({ kind: "slug", slug: typed || null });
            }}
            onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
            className="min-w-0 flex-1 rounded-xl border border-hairline/50 bg-inset px-3 py-2 text-[13px] placeholder:text-ink-tertiary focus:border-accent/60 focus:outline-none"
          />
          <button type="button" data-page-share-slug-save disabled={busy}
            className="shrink-0 rounded-xl border border-hairline/60 bg-raised px-2.5 py-2 text-[12px] font-medium hover:bg-raised-hover disabled:opacity-40"
            onClick={(event) => {
              const typed = (event.currentTarget.previousElementSibling as HTMLInputElement | null)?.value.trim() ?? "";
              void run({ kind: "slug", slug: typed || null });
            }}>
            {t("pages.share.slug.save")}
          </button>
        </div>
        <p className="mt-1 text-[11.5px] text-ink-tertiary">{t("pages.share.slug.hint")}</p>
      </div>

      {!shared && <p className="mb-3 text-[12px] text-ink-secondary">{t("pages.share.notShared", { n: String(version) })}</p>}
      {shared && (
        <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px]">
          <ExpirySelect value={-1} disabled={busy} onChange={(hours) => void run({ kind: "expiry", hours })} />
          {page.currentVersion !== version && (
            <button type="button" disabled={busy} className="text-accent hover:underline disabled:opacity-40" onClick={() => void run({ kind: "version" })}>
              {t("pages.share.newVersion", { n: String(version) })}
            </button>
          )}
          <button type="button" data-page-unpublish disabled={busy} className="inline-flex items-center gap-1 text-danger hover:underline disabled:opacity-40" onClick={() => void run({ kind: "stop" })}>
            <XCircle size={12} />{t("pages.unpublish")}
          </button>
          {page.reachable === false && <span className="text-warning">{t("pages.localOnly")}</span>}
        </div>
      )}

      {shared && page.url && <p data-page-share-url className="mb-2 truncate text-[11.5px] text-ink-tertiary" title={page.url}>{page.url}</p>}
      {error && <p role="alert" className="mb-2 text-[12px] text-danger">{error}</p>}

      <div className="flex items-center gap-2">
        <button type="button" data-page-copy-link disabled={busy}
          onClick={() => void withLink((url) => void copyText(url).then((result) => { setCopied(result === "copied"); if (result === "copied") setTimeout(() => setCopied(false), 1600); }))}
          className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full border border-hairline/60 bg-raised px-3 text-[13px] font-medium hover:bg-raised-hover disabled:opacity-40">
          {copied ? <Check size={14} className="text-success" /> : <Link2 size={14} />}{copied ? t("pages.share.copied") : t("pages.share.copy")}
        </button>
        <button type="button" data-page-open-browser disabled={busy} onClick={() => void withLink(openReadingLink)}
          className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full bg-ink px-3 text-[13px] font-medium text-app hover:opacity-90 disabled:opacity-40">
          <ExternalLink size={14} />{t("pages.share.browser")}
        </button>
      </div>
    </div>
  );
}
