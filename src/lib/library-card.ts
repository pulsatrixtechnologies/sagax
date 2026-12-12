// Kind, short age and date for a Library row and its hover card.
import type { ThreadFile } from "@/lib/chat-files";
import { compactAge } from "@/lib/code-runs";
import { dateFieldLocale, t } from "@/lib/i18n";
import { fileGlyphKind } from "@/lib/library-glyph";
import { pageFrameAppearance, previewSrc } from "@/components/page-controls";
import { PAGE_PREVIEW_PREFIX, type PublishedPageSummary } from "../../shared/published-pages";

export type LibraryKind = "image" | "pdf" | "page" | "file" | "document" | "code" | "archive" | "video" | "audio";

const KIND_FROM_GLYPH: Record<string, LibraryKind> = {
  thumbnail: "image",
  image: "image",
  pdf: "pdf",
  document: "document",
  archive: "archive",
  video: "video",
  audio: "audio",
  code: "code",
  other: "file",
};

export function libraryFileKind(file: Pick<ThreadFile, "name" | "mime" | "available">): LibraryKind {
  return KIND_FROM_GLYPH[fileGlyphKind(file)] ?? "file";
}

export function libraryKindLabel(kind: LibraryKind): string {
  return t(`botPanel.library.kind.${kind}`);
}

/** Short age on the row: "2 h", "3 d", "3 j". Uses the existing compact units. */
export function libraryAge(at: number, now: number): string {
  const age = compactAge(at, now);
  if (age.unit === "now") return t("code.age.now");
  return t(`code.age.${age.unit}`, { n: String(age.n) });
}

/** Weekday, day, month and time for the hover card. French dates use fr-CA. */
export function libraryWhen(at: number): string {
  const locale = dateFieldLocale();
  const date = new Date(at);
  const day = new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short" }).format(date);
  const time = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(date);
  return `${day}, ${time}`;
}

/** The version a card previews: the one online, else a version that is not
 * only a proposal, else the last one kept. */
export function libraryPageVersion(page: Pick<PublishedPageSummary, "currentVersion" | "versions">): number | null {
  if (page.currentVersion != null) return page.currentVersion;
  const ready = [...page.versions].reverse().find((version) => version.state !== "proposed");
  return ready?.n ?? page.versions.at(-1)?.n ?? null;
}

export function libraryPagePreviewSrc(page: Pick<PublishedPageSummary, "id" | "currentVersion" | "versions" | "appearance">): string | null {
  const version = libraryPageVersion(page);
  if (version === null) return null;
  return previewSrc(`${PAGE_PREVIEW_PREFIX}${page.id}/${version}`, {
    thumbnail: true,
    appearance: pageFrameAppearance(page),
  });
}

export type LibraryBylineBot = { id: string; name: string };

export function libraryFileSourceLabel(source: ThreadFile["source"]): string {
  return source === "upload" ? t("botPanel.library.source.upload") : t(`botPanel.files.source.${source}`);
}

export function libraryFileByline(
  file: Pick<ThreadFile, "source" | "botId">,
  ctx: { cardBot: LibraryBylineBot | null; bots: readonly LibraryBylineBot[] },
): { name: string; botId: string | null } {
  // The file list gives the source, but does not identify who uploaded it.
  if (file.source === "upload") return { name: libraryFileSourceLabel(file.source), botId: null };
  const listed = file.botId ? ctx.bots.find((bot) => bot.id === file.botId) : undefined;
  const bot = listed ?? (ctx.cardBot && (!file.botId || ctx.cardBot.id === file.botId) ? ctx.cardBot : null);
  if (bot) return { name: bot.name, botId: bot.id };
  return { name: libraryFileSourceLabel(file.source), botId: null };
}

/** A shared page names the person who shared it, with no mascot. */
export function libraryPageByline(
  page: { botId?: string; sharedBy?: string },
  ctx: { cardBot: LibraryBylineBot | null; bots: readonly LibraryBylineBot[] },
): { name: string; botId: string | null } {
  const shared = page.sharedBy?.trim();
  if (shared) return { name: shared, botId: null };
  const listed = page.botId ? ctx.bots.find((bot) => bot.id === page.botId) : undefined;
  const bot = listed ?? (ctx.cardBot && (!page.botId || ctx.cardBot.id === page.botId) ? ctx.cardBot : null);
  if (bot) return { name: bot.name, botId: bot.id };
  return { name: "", botId: null };
}
