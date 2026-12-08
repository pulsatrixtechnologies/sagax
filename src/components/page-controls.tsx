// The controls a published page's card, its Settings row and its full-page
// viewer share (src/components/PublishedPages.tsx, PageViewer.tsx): who can
// see it, its expiry, its link, the organization's switch for public links.
import { useEffect, useState } from "react";
import { Check, Copy, ExternalLink, Globe, Lock, Users } from "lucide-react";

import { copyText } from "@/lib/copy-text";
import { pageReadingUrl } from "@/lib/page-share-plan";

export { expiryFromHours, needsLinkConfirm, pageReadingUrl } from "@/lib/page-share-plan";
import { t, activeLocale } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { api, ApiError } from "@/state/store";
import { PillSelect } from "./SettingsPrimitives";
import { readableError } from "@/lib/plain-error";
import {
  DEFAULT_PAGES_POLICY,
  PAGE_ACCESS,
  PAGE_EXPIRY_CHOICES,
  PAGE_THUMBNAIL_SUFFIX,
  type PageAccess,
  type PagesPolicy,
  type PublishedPageSummary,
} from "../../shared/published-pages";

export const ACCESS_LABEL: Record<PageAccess, LocaleKey> = {
  private: "pages.access.private",
  org: "pages.access.org",
  link: "pages.access.link",
};
const ACCESS_HINT: Record<PageAccess, LocaleKey> = {
  private: "pages.access.privateHint",
  org: "pages.access.orgHint",
  link: "pages.access.linkHint",
};
const ACCESS_ICON = { private: Lock, org: Users, link: Globe } as const;

function expiryLabel(hours: number): string {
  if (hours === 0) return t("pages.expiry.never");
  if (hours === 24) return t("pages.expiry.day");
  if (hours === 7 * 24) return t("pages.expiry.week");
  return t("pages.expiry.month");
}

export function when(at: number): string {
  return new Date(at).toLocaleString(activeLocale(), { dateStyle: "medium", timeStyle: "short" });
}

/** Save a text file in the person's Downloads, by the browser (the open
 * page's Download, PageViewer.tsx). */
export function saveFile(name: string, text: string, type = "text/html") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** A page's reading link, in the system browser (the desktop app sends a
 * window.open of another page out: electron/main.mjs). Never a surface of
 * the app: opening a page inside the app is openPage (src/lib/open-page.ts). */
export function openReadingLink(url: string) {
  const link = pageReadingUrl(url);
  if (link) window.open(link, "_blank", "noopener,noreferrer");
}

/** Only this server's own preview wrapper path is ever framed, with the
 * annotation flag and the app's own look at most (2026-10-28: no banner
 * inside the app, the app's theme and the person's skin tokens with it, the
 * place to keep). `skin` is encodeSkinTokens' value. Pure. */
/** The style a frame is asked to draw. Absent on an older page means the application. */
export function pageFrameAppearance(page: { appearance?: string } | null | undefined): "application" | "own" {
  return page?.appearance === "own" ? "own" : "application";
}

export function previewSrc(path: string, options: { annotate?: boolean; bare?: boolean; thumbnail?: boolean; theme?: "light" | "dark"; skin?: string; y?: number; appearance?: "application" | "own" } = {}): string | null {
  if (!/^\/pages\/preview\/[A-Za-z0-9_-]{8,40}\/\d{1,4}$/.test(path)) return null;
  const query: string[] = [];
  if (options.annotate) query.push("annotate=1");
  if (options.bare) query.push("bare=1");
  if (options.theme === "light" || options.theme === "dark") {
    query.push(`theme=${options.theme}`);
    if (options.skin && /^[A-Za-z0-9_-]{1,4096}$/.test(options.skin)) query.push(`skin=${options.skin}`);
  }
  if (options.y !== undefined && Number.isSafeInteger(options.y) && options.y >= 0 && options.y <= 10_000_000) query.push(`y=${options.y}`);
  if (options.appearance === "application" || options.appearance === "own") query.push(`appearance=${options.appearance}`);
  const address = options.thumbnail ? `${path}${PAGE_THUMBNAIL_SUFFIX}` : path;
  return query.length ? `${address}?${query.join("&")}` : address;
}

/** The page (or the version asked) is gone: deleted, or never this
 * person's. The server answers 404 with code not_found / no_version. Pure. */
export function pageGone(cause: unknown): boolean {
  if (!(cause instanceof ApiError) || cause.status !== 404) return false;
  const code = cause.body?.code;
  return code === undefined || code === "not_found" || code === "no_version";
}

/** A refusal in words: a closed public-link switch proposes My organization. */
export function pageErrorText(cause: unknown): string {
  if (cause instanceof ApiError && cause.body?.code === "link_sharing_off") return t("pages.linkOffError");
  return readableError(cause);
}

/** The organization's switch for public links, as this person reads it. */
export function usePagesPolicy(): PagesPolicy {
  const [policy, setPolicy] = useState<PagesPolicy>(DEFAULT_PAGES_POLICY);
  useEffect(() => {
    let live = true;
    api<PagesPolicy>("/api/pages/policy")
      .then((answer) => { if (live && typeof answer?.linkSharing === "boolean") setPolicy({ ...DEFAULT_PAGES_POLICY, ...answer }); })
      .catch(() => { /* an older server: no switch, links allowed */ });
    return () => { live = false; };
  }, []);
  return policy;
}

export function AccessPicker({ value, onChange, name, disabled, linkOff }: {
  value: PageAccess;
  onChange(access: PageAccess): void;
  name: string;
  disabled?: boolean;
  /** The organization turned public links off. */
  linkOff?: boolean;
}) {
  return (
    <fieldset className="space-y-1" disabled={disabled}>
      <legend className="mb-1 text-[12px] font-medium text-ink">{t("pages.whoCanSee")}</legend>
      {PAGE_ACCESS.map((access) => {
        const Icon = ACCESS_ICON[access];
        const off = access === "link" && linkOff === true;
        return (
          <label key={access} className={`flex items-start gap-2 rounded-md px-1.5 py-1 text-[12.5px] ${off ? "cursor-not-allowed opacity-50" : "cursor-pointer hover:bg-raised/50"}`}>
            <input type="radio" name={name} value={access} checked={value === access} disabled={off} onChange={() => onChange(access)} className="mt-0.5" />
            <Icon size={13} aria-hidden="true" className="mt-0.5 text-ink-secondary" />
            <span>
              <span className="text-ink">{t(ACCESS_LABEL[access])}</span>
              <span className="block text-[11.5px] text-ink-tertiary">{off ? t("pages.linkOff") : t(ACCESS_HINT[access])}</span>
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}

export function ExpirySelect({ value, onChange, disabled }: { value: number; onChange(hours: number): void; disabled?: boolean }) {
  return (
    <div className="flex items-center gap-1 text-[12.5px] text-ink">
      <span>{t("pages.expiry.label")}</span>
      <PillSelect
        ariaLabel={t("pages.expiry.label")}
        value={String(value)}
        disabled={disabled}
        onChange={(next) => onChange(Number(next))}
        options={[
          ...(value < 0 ? [{ value: "-1", label: t("pages.expiry.change"), disabled: true }] : []),
          ...PAGE_EXPIRY_CHOICES.map((hours) => ({ value: String(hours), label: expiryLabel(hours) })),
        ]}
      />
    </div>
  );
}

export function LinkRow({ page }: { page: PublishedPageSummary }) {
  const [copied, setCopied] = useState(false);
  if (!page.url) return null;
  const label = page.access === "link" ? t("pages.copyPublicLink") : t("pages.copyLink");
  return (
    <div className="flex items-center gap-2 rounded-lg bg-raised/45 px-2.5 py-1.5 text-[12px]">
      <span className="min-w-0 flex-1 truncate text-ink" title={page.url}>{page.url}</span>
      <button type="button" aria-label={label} title={label} onClick={() => void copyText(page.url!).then((result) => setCopied(result === "copied"))}
        className="rounded p-1 text-ink-secondary hover:bg-hover hover:text-ink">
        {copied ? <Check size={13} className="text-success" /> : <Copy size={13} />}
      </button>
      <button type="button" aria-label={t("pages.open")} title={t("pages.open")} onClick={() => openReadingLink(page.url!)}
        className="rounded p-1 text-ink-secondary hover:bg-hover hover:text-ink">
        <ExternalLink size={13} />
      </button>
      {page.reachable === false && <span className="text-warning">{t("pages.localOnly")}</span>}
    </div>
  );
}
