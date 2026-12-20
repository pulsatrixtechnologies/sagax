// Same-origin attachment previews plus the reusable image viewer used by
// Markdown. Transcript paths are resolved through attachmentImageUrl; model
// text never gets to turn an arbitrary local path into a browser request.
import { contentReferrerPolicy, externalImageHost, isExternalImageSource } from "@/lib/content-referrer";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { lazyScreen } from "./lazy-screen";
import {
  Check,
  Download,
  FileText,
  FolderOpen,
  ImageOff,
  LoaderCircle,
  Maximize2,
  RotateCcw,
} from "lucide-react";

import {
  attachmentBasename,
  attachmentImageUrl,
  isArchiveName,
  type TranscriptFileAttachment,
  type TranscriptImageAttachment,
} from "@/lib/composer-attachments";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { ArchiveContents, useArchiveManifest } from "./ArchiveContents";
import { useConversationGallery } from "./conversation-gallery-context";
import { isInlineRasterDataUrl } from "@/lib/rich-blocks";
import { TableFileButton } from "./TableFilePreview";
import { ImageLoading } from "./ImageLoading";
import { revealLabel } from "@/lib/chat-files";
import { useOnScreen } from "@/lib/on-screen";
import { desktopOpensPath } from "../../shared/local-path";

import {
  canonicalDownloadFilename,
  messageImagePreviewUrl,
  saveFailureText,
  useLocalFileSave,
  type MessageAttachmentContext,
  type MessageFolderListing,
} from "@/lib/message-file";
export {
  contentDispositionFilename,
  canonicalDownloadFilename,
  messageImagePreviewUrl,
  requestMessageFile,
  requestMessageFileLocation,
  safeDownloadFilename,
  saveFailureText,
  startMessageFileDownload,
  useLocalFileSave,
  type MessageAttachmentContext,
  type MessageFileLocation,
  type MessageFolderListing,
} from "@/lib/message-file";

export type { PreviewImage } from "./preview-image";
import type { PreviewImage } from "./preview-image";


export function previewImage(path: string, name = attachmentBasename(path)): PreviewImage | null {
  const src = attachmentImageUrl(path);
  if (!src) return null;
  return {
    src,
    name,
    downloadUrl: src,
    downloadName: canonicalDownloadFilename({ fallback: name, source: path }),
  };
}

export { wrappedImageIndex, previewKeyAction, steppedZoom, MIN_ZOOM, MAX_ZOOM, type PreviewKeyAction } from "./preview-controls";

export function imageGalleryLayout(count: number): string {
  if (count <= 1) return "w-[min(32rem,70vw)] grid-cols-1";
  if (count === 2) return "w-[min(36rem,70vw)] grid-cols-2";
  return "w-[min(38rem,70vw)] grid-cols-2 sm:grid-cols-3";
}


export { isExternalImageSource };

/** An <img> learns only that it failed. A message image outside the
 * conversation's folders is refused on every try, so the route is asked once
 * more for its reason, which the tile then says instead of offering a retry. */
export async function messageImageOutsideWorkspace(src: string): Promise<boolean> {
  try {
    const response = await fetch(src, { cache: "no-store" });
    if (response.ok) {
      await response.body?.cancel();
      return false;
    }
    const body = await response.json().catch(() => null) as { code?: unknown } | null;
    return body?.code === "outside_workspace";
  } catch {
    return false;
  }
}


function folderFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 102.4) / 10} KB`;
  return `${Math.round(bytes / (1024 * 102.4)) / 10} MB`;
}

function MessageFolderFile({ folderPath, name, bytes, message }: {
  folderPath: string;
  name: string;
  bytes: number;
  message: MessageAttachmentContext;
}) {
  const save = useLocalFileSave(folderPath, name, message, name);
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-1.5">
      <button
        type="button"
        onClick={() => void save.save()}
        disabled={save.state === "saving"}
        aria-label={t("attach.saveAria", { name })}
        className="inline-flex min-h-8 min-w-0 items-center gap-1 break-all text-start text-accent underline decoration-accent/40 hover:decoration-accent disabled:cursor-wait"
      >
        {save.state === "saving" ? (
          <LoaderCircle size={12} className="shrink-0 animate-spin" aria-hidden="true" />
        ) : save.state === "saved" ? (
          <Check size={12} className="shrink-0 text-success" aria-hidden="true" />
        ) : (
          <FileText size={12} className="shrink-0" aria-hidden="true" />
        )}
        {name}
      </button>
      <span className="text-ink-secondary">{folderFileSize(bytes)}</span>
      {save.state === "failed" && <span role="alert" className="text-danger">{save.reason}</span>}
    </li>
  );
}

/** The files directly inside a folder a bot linked; each one saves like a file link. */
export function MessageFolderFiles({ folderPath, listing, message }: {
  folderPath: string;
  listing: MessageFolderListing;
  message: MessageAttachmentContext;
}) {
  return (
    <span dir="ltr" className="block w-full text-[12px] [unicode-bidi:isolate]">
      {listing.entries.length === 0 ? (
        <span className="text-ink-secondary">{t("attach.folderEmpty")}</span>
      ) : (
        <ul aria-label={t("attach.folderFilesAria", { name: listing.name })} className="flex flex-col gap-0.5 ps-1">
          {listing.entries.map((entry) => (
            <MessageFolderFile key={entry.name} folderPath={folderPath} name={entry.name} bytes={entry.bytes} message={message} />
          ))}
        </ul>
      )}
      {listing.truncated && <span className="text-ink-secondary">{t("attach.folderTruncated")}</span>}
    </span>
  );
}

// A file outside the conversation's workspace is never served, but the local
// desktop app can ask its own file manager to show where it is. A paired
// remote client or a browser is not on the computer holding the file, so it
// shows the path as selectable text instead. Only the paths main takes are
// offered (desktopOpensPath, `~/…` included). Shared by the inline bot link and
// its attachment chip; the caller sets the text size.
/** The local file manager bridge; none for a paired remote client or a browser. */
export function revealBridge(): NonNullable<Window["ogb"]>["revealInFolder"] {
  const ogb = typeof window === "undefined" ? undefined : window.ogb;
  return ogb?.remoteClient?.active ? undefined : ogb?.revealInFolder;
}

export function canRevealLocalPath(filePath: string): boolean {
  return Boolean(revealBridge() && desktopOpensPath(filePath));
}

const fileActionClass = "inline-flex items-center gap-1 text-accent underline decoration-accent/40 hover:decoration-accent";

export function OutsideWorkspaceFile({ filePath, cited = false }: { filePath: string; cited?: boolean }) {
  const [problem, setProblem] = useState("");
  const reveal = revealBridge();
  const copy = cited && reveal && desktopOpensPath(filePath) ? window.ogb?.citedFileCopy : undefined;
  const [available, setAvailable] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!copy) return;
    let active = true;
    const check = async () => {
      const result = await copy(filePath, false).catch(() => "failed");
      if (active) setAvailable(result === "available");
    };
    void check();
    window.addEventListener("focus", check);
    return () => { active = false; window.removeEventListener("focus", check); };
  }, [copy, filePath]);

  const saveCopy = async () => {
    if (!copy || saving) return;
    setSaving(true);
    setProblem("");
    const result = await copy(filePath, true).catch(() => "failed");
    setSaving(false);
    if (result === "missing") {
      setAvailable(false);
      setProblem(t("fileLink.missing"));
    } else if (result === "failed") setProblem(t("attach.saveFailed"));
  };
  if (!reveal || !desktopOpensPath(filePath)) {
    return (
      <code title={t("attach.outsideWorkspacePath")} className="select-all break-all text-ink">
        {filePath}
      </code>
    );
  }
  const show = async () => {
    setProblem("");
    try {
      const result = await reveal(filePath);
      if (result === "missing") {
        setAvailable(false);
        setProblem(t("attach.revealMissing"));
      } else if (result !== "shown") setProblem(t("attach.revealFailed"));
    } catch {
      setProblem(t("attach.revealFailed"));
    }
  };
  return (
    <>
      <button
        type="button"
        onClick={() => void show()}
        title={filePath}
        className={fileActionClass}
      >
        <FolderOpen size={12} className="shrink-0" aria-hidden="true" />
        {revealLabel()}
      </button>
      {available && copy && (
        <button type="button" className={fileActionClass} disabled={saving}
          aria-label={t("pdf.saveCopy", { name: attachmentBasename(filePath) })}
          onClick={() => void saveCopy()}>
          <Download size={12} className="shrink-0" aria-hidden="true" />
          {t("chatMarkdown.saveCopy")}
        </button>
      )}
      {problem && <span role="status" className="text-ink-secondary">{problem}</span>}
    </>
  );
}

export const AttachmentPreviewDialog = lazyScreen("AttachmentPreviewDialog",
  async () => (await import("./AttachmentPreviewDialog")).AttachmentPreviewDialog);

/** How long a picture on screen may stay loading before its tile shows the
 * broken state with Retry (#4205): the last fallback, so no tile spins for
 * ever. On the desktop app the bundled-UI handler (electron/bundled-ui.cjs)
 * is never told that the page dropped a request, so it bounds each
 * attachment read itself: no response head by its deadline, it aborts the
 * upstream request and answers 504, and the tile fails at once. This timer
 * covers the rest (a browser, a response that stalls mid-body). A picture
 * that is only slow lands here too. */
export const THUMBNAIL_LOAD_DEADLINE_MS = 20_000;

export function AttachmentThumbnail({
  image,
  onPreview,
  className,
  eager = false,
  explainRefusal = false,
}: {
  image: PreviewImage;
  onPreview: () => void;
  className?: string;
  eager?: boolean;
  /** A message image: when it fails, ask why (messageImageOutsideWorkspace). */
  explainRefusal?: boolean;
}) {
  // Every caller keys this component by src. Resetting in an effect races a
  // cached/blob image's onLoad: it can become ready before the effect runs,
  // then be put back into a permanent loading state.
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  const [outsideWorkspace, setOutsideWorkspace] = useState(false);
  // Until the pixels are known the tile is 4:3; then it takes the picture's own
  // shape and the image is always shown whole (object-contain, never cropped).
  const [ratio, setRatio] = useState<number | null>(null);
  // Inside a transcript the conversation-wide lightbox takes the click, so
  // next/previous reach every picture in the thread; elsewhere the caller's
  // own viewer opens.
  const gallery = useConversationGallery();
  const galleryId = useId();
  const frameRef = useRef<HTMLSpanElement>(null);
  const { src, name, downloadUrl, downloadName, openUrl } = image;
  useEffect(() => {
    if (!gallery || !src) return;
    return gallery.register(galleryId, { element: frameRef.current, image: { src, name, downloadUrl, downloadName, openUrl } });
  }, [gallery, galleryId, src, name, downloadUrl, downloadName, openUrl]);
  const preview = () => {
    if (!gallery?.open(galleryId)) onPreview();
  };
  // The deadline runs only once the tile has been on screen (or was asked
  // for at once): a lazy picture below the fold has not started loading.
  const onScreen = useOnScreen(frameRef);
  const [shown, setShown] = useState(eager);
  if (onScreen && !shown) setShown(true);
  useEffect(() => {
    if (!shown || state !== "loading") return;
    // failing shows the broken state with Retry instead of a spinner
    const timer = setTimeout(() => setState("failed"), THUMBNAIL_LOAD_DEADLINE_MS);
    return () => clearTimeout(timer);
  }, [shown, state, attempt]);

  return (
    <span
      ref={frameRef}
      style={ratio ? { aspectRatio: String(ratio) } : undefined}
      className={cn("group/image relative block aspect-[4/3] min-w-0 overflow-hidden rounded-xl border border-hairline/40 bg-inset", className)}
    >
      {state === "loading" && <ImageLoading name={image.name} className="absolute inset-0 bg-raised/65" />}
      {state === "failed" ? (
        <span className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-3 text-center text-ink-secondary" role="alert">
          <ImageOff size={22} />
          {outsideWorkspace ? (
            <span className="max-w-full text-[11.5px]">{t("attach.imageOutsideWorkspace")}</span>
          ) : (
            <span className="max-w-full truncate text-[11.5px]">{t("attach.imageUnavailable")}</span>
          )}
          {!outsideWorkspace && <span
            role="button"
            tabIndex={0}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setState("loading");
              setAttempt((value) => value + 1);
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter" && event.key !== " ") return;
              event.preventDefault();
              event.stopPropagation();
              setState("loading");
              setAttempt((value) => value + 1);
            }}
            className="flex items-center gap-1 rounded-md border border-hairline/50 bg-panel px-2 py-1 text-[11px] text-ink hover:bg-raised"
            aria-label={t("attach.retryAria", { name: image.name })}
          >
            <RotateCcw size={11} /> {t("chat.retry")}
          </span>}
        </span>
      ) : (
        <span
          role="button"
          tabIndex={state === "ready" ? 0 : -1}
          aria-disabled={state !== "ready"}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (state === "ready") preview();
          }}
          onKeyDown={(event) => {
            if (state === "ready" && (event.key === "Enter" || event.key === " ")) {
              event.preventDefault();
              preview();
            }
          }}
          className="absolute inset-0 block size-full cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60 aria-disabled:cursor-default"
          aria-label={t("attach.previewImageAria", { name: image.name })}
          title={t("attach.previewAria", { name: image.name })}
        >
          <img
            key={`${image.src}:${attempt}`}
            src={image.src}
            referrerPolicy={contentReferrerPolicy(image.src)}
            alt={image.name}
            loading={eager ? "eager" : "lazy"}
            fetchPriority={eager ? "high" : undefined}
            onLoad={(event) => {
              const { naturalWidth, naturalHeight } = event.currentTarget;
              if (naturalWidth > 0 && naturalHeight > 0) setRatio(naturalWidth / naturalHeight);
              setState("ready");
            }}
            onError={() => {
              setState("failed");
              if (explainRefusal) void messageImageOutsideWorkspace(image.src).then(setOutsideWorkspace);
            }}
            className={cn(
              "block size-full object-contain transition duration-ui group-hover/image:scale-[1.015]",
              state === "ready" ? "opacity-100" : "opacity-0",
            )}
          />
          <span className="absolute right-2 top-2 flex size-7 items-center justify-center rounded-full bg-black/55 text-white opacity-0 backdrop-blur-sm transition-opacity group-hover/image:opacity-100 group-focus-within/image:opacity-100">
            <Maximize2 size={13} />
          </span>
        </span>
      )}
    </span>
  );
}

export function AttachedImageGallery({
  paths,
  className,
  eager = false,
}: {
  paths: Array<string | TranscriptImageAttachment>;
  className?: string;
  eager?: boolean;
}) {
  const images = useMemo(() => paths.flatMap((reference) => {
    if (typeof reference !== "string" && !reference.private) return [];
    const path = typeof reference === "string" ? reference : reference.path;
    const name = typeof reference === "string" ? undefined : reference.name;
    const image = previewImage(path, name);
    return image ? [image] : [];
  }), [paths]);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  if (images.length === 0) return null;
  return (
    <>
      <div className={cn("mb-2 grid max-w-full gap-2", imageGalleryLayout(images.length), className)}>
        {images.map((image, index) => (
          <AttachmentThumbnail key={`${image.src}:${index}`} image={image} onPreview={() => setSelectedIndex(index)} eager={eager} />
        ))}
      </div>
      {selectedIndex !== null && images[selectedIndex] && (
        <AttachmentPreviewDialog
          image={images[selectedIndex]}
          images={images}
          initialIndex={selectedIndex}
          onClose={() => setSelectedIndex(null)}
        />
      )}
    </>
  );
}

/** A Markdown image keeps its remote source, but receives the same stable
 * loading/error surface and full-screen viewer as an attached image. */
export function MarkdownImagePreview({
  src,
  name,
  openUrl,
  message,
  filePath,
  sourceOffset,
}: {
  src: string;
  name: string;
  openUrl?: string;
  message?: MessageAttachmentContext;
  filePath?: string;
  sourceOffset?: number;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLSpanElement>(null);
  const threadId = message?.threadId;
  const messageId = message?.messageId;
  const localSourceOffset = typeof sourceOffset === "number" && Number.isSafeInteger(sourceOffset) && sourceOffset >= 0
    ? sourceOffset
    : null;
  const localMessageImage = Boolean(
    filePath && threadId && messageId && localSourceOffset !== null,
  );
  const localImageKey = localMessageImage ? `${threadId}\u0000${messageId}\u0000${localSourceOffset}` : null;
  const [visibleLocalImageKey, setVisibleLocalImageKey] = useState<string | null>(null);
  const external = !filePath && isExternalImageSource(src);
  const [approvedExternalSource, setApprovedExternalSource] = useState<string | null>(null);

  useEffect(() => {
    if (!localImageKey) return;
    const element = containerRef.current;
    if (!element || typeof IntersectionObserver === "undefined") {
      setVisibleLocalImageKey(localImageKey);
      return;
    }
    setVisibleLocalImageKey(null);
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      setVisibleLocalImageKey(localImageKey);
      observer.disconnect();
    }, { rootMargin: "320px 0px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [localImageKey]);

  const shouldLoadLocalImage = localMessageImage && (visibleLocalImageKey === localImageKey || open);
  const externalAllowed = !external || approvedExternalSource === src;
  const host = externalAllowed ? null : externalImageHost(src);
  const visibleSource = externalAllowed
    ? localMessageImage
      ? shouldLoadLocalImage && filePath && threadId && messageId && localSourceOffset !== null
        ? messageImagePreviewUrl({ threadId, messageId }, localSourceOffset)
        : null
      : src
    : null;
  const image: PreviewImage = {
    src: visibleSource ?? "",
    name,
    openUrl,
    // a local image downloads through its message capability; an inline
    // data image is already in memory, so it downloads as itself
    downloadUrl: localMessageImage ? visibleSource ?? undefined : isInlineRasterDataUrl(src) ? src : undefined,
    downloadName: localMessageImage
      ? canonicalDownloadFilename({ fallback: name, source: filePath })
      : isInlineRasterDataUrl(src)
        ? canonicalDownloadFilename({ fallback: name, mime: /^data:([^;,]+)/.exec(src)?.[1] })
        : undefined,
  };
  return (
    <>
      <span ref={containerRef} className="my-2 block w-[min(36rem,70vw)] max-w-full">
        {external && !externalAllowed ? (
          <span className="flex aspect-[4/3] max-h-96 flex-col items-center justify-center gap-2 rounded-xl border border-hairline/40 bg-inset px-4 text-center text-[12px] text-ink-secondary">
            <ImageOff size={20} />
            <span>{t("attach.externalHidden")}</span>
            {host && <bdi className="max-w-full break-all text-ink-tertiary">{host}</bdi>}
            <button type="button" className="rounded-md border border-hairline/50 bg-panel px-2.5 py-1 text-ink hover:bg-raised" onClick={(event) => { event.preventDefault(); event.stopPropagation(); setApprovedExternalSource(src); }}>{t("attach.loadImage")}</button>
          </span>
        ) : filePath && (!threadId || !messageId || localSourceOffset === null) ? (
          <span className="flex aspect-[4/3] max-h-96 items-center justify-center gap-2 rounded-xl border border-hairline/40 bg-inset text-[12px] text-ink-secondary" role="alert">
            <ImageOff size={17} /> {t("attach.oldImage")}
          </span>
        ) : visibleSource ? (
          <AttachmentThumbnail key={image.src} image={image} onPreview={() => setOpen(true)} className="max-h-96" eager explainRefusal={localMessageImage} />
        ) : (
          <ImageLoading name={name} className="aspect-[4/3] max-h-96 rounded-xl border border-hairline/40 bg-inset" />
        )}
        {openUrl && (
          <a href={openUrl} target="_blank" rel="noreferrer" className="mt-1 inline-flex text-[11px] text-accent hover:underline">
            {t("attachment.openOriginal")}
          </a>
        )}
      </span>
      {open && visibleSource && <AttachmentPreviewDialog image={image} onClose={() => setOpen(false)} />}
    </>
  );
}

export function AttachedFileChip({ file, message, linked = false, compact = false, className }: {
  file: TranscriptFileAttachment;
  message?: MessageAttachmentContext;
  /** A rendered bot-authored Markdown link, still checked by the server on click. */
  linked?: boolean;
  /** One 28px pill (icon, name, download) for the group under a reply. */
  compact?: boolean;
  className?: string;
}) {
  const save = useLocalFileSave(file.path, file.name, message);
  const failed = save.state === "failed";
  const retryable = failed && !save.outsideWorkspace;
  if (compact) return <CompactFileChip file={file} message={message} linked={linked} save={save} className={className} />;
  if (!message || (!file.private && !linked)) {
    return (
      <div title={t("attach.legacyFile", { name: file.name })} className={cn("flex max-w-[280px] items-center gap-2 overflow-hidden rounded-lg border border-hairline/40 bg-inset/70 px-2.5 py-2 text-[12px] text-ink-secondary", className)}>
        <FileText size={14} className="shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-ink">{file.name}</span>
        <span className="text-[10.5px]">{t("attach.unavailable")}</span>
      </div>
    );
  }
  return (
    <div
      title={save.state === "saved" && save.savedTo ? t("attach.savedTo", { path: save.savedTo }) : file.name}
      className={cn("max-w-[280px] overflow-hidden rounded-lg border border-hairline/40 bg-inset/70 text-[12px] text-ink-secondary", className)}
    >
      <div className="flex items-center pe-1">
        <button
          type="button"
          onClick={() => void save.save()}
          disabled={save.state === "saving"}
          aria-label={
            retryable
              ? t("attach.retrySaveAria", { name: file.name })
              : t("attach.saveAria", { name: file.name })
          }
          className="flex min-h-10 min-w-0 flex-1 items-center gap-2 px-2.5 py-2 text-left transition-colors hover:bg-raised/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60 disabled:cursor-wait disabled:hover:bg-transparent"
        >
          <FileText size={14} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate text-ink">{file.name}</span>
          {save.state === "saving" ? (
            <LoaderCircle size={13} className="shrink-0 animate-spin" />
          ) : save.state === "saved" ? (
            <Check size={13} className="shrink-0 text-success" />
          ) : failed ? (
            retryable && <RotateCcw size={13} className="shrink-0 text-ink-tertiary" />
          ) : (
            <Download size={13} className="shrink-0" />
          )}
        </button>
        <TableFileButton path={file.path} name={file.name} message={message} />
      </div>
      {save.state !== "idle" && (
        <div
          role="status"
          className={cn(
            "border-t border-hairline/30 px-2.5 py-1.5 text-[10.5px]",
            save.state === "saved" ? "text-success" : "text-ink-secondary",
          )}
        >
          {save.state === "saving"
            ? t("attach.downloading")
            : save.state === "saved"
              ? t("attach.downloaded")
              : saveFailureText(save)}
          {failed && save.outsideWorkspace && (
            <div className="mt-1 flex flex-wrap items-center gap-x-1.5">
              <OutsideWorkspaceFile filePath={file.path} />
            </div>
          )}
        </div>
      )}
      {file.private && isArchiveName(file.name) && <TranscriptArchive path={file.path} />}
    </div>
  );
}

/** An attached archive's count and list, from the server's manifest. */
function TranscriptArchive({ path }: { path: string }) {
  const summary = useArchiveManifest(path);
  if (!summary) return null;
  return <ArchiveContents summary={summary} className="border-t border-hairline/30 px-2.5 py-1.5" />;
}

const FILE_CHIP = "inline-flex h-7 max-w-[16rem] items-center rounded-full bg-ink/[0.06] text-[13px] leading-none text-ink-secondary";

function CompactFileChip({ file, message, linked, save, className }: {
  file: TranscriptFileAttachment;
  message?: MessageAttachmentContext;
  linked: boolean;
  save: ReturnType<typeof useLocalFileSave>;
  className?: string;
}) {
  const failed = save.state === "failed";
  const retryable = failed && !save.outsideWorkspace;
  // a file name in any script keeps its own direction inside the pill
  const name = <span dir="auto" className="min-w-0 truncate text-ink [unicode-bidi:isolate]">{file.name}</span>;
  if (!message || (!file.private && !linked)) {
    return (
      <span title={t("attach.legacyFile", { name: file.name })} className={cn(FILE_CHIP, "gap-1.5 px-2.5", className)}>
        <FileText size={14} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
        {name}
        <span className="shrink-0 text-[11.5px]">{t("attach.unavailable")}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex max-w-full flex-col items-start gap-1">
      <span
        title={save.state === "saved" && save.savedTo ? t("attach.savedTo", { path: save.savedTo }) : file.name}
        className={cn(FILE_CHIP, "file-chip pe-0.5", className)}
      >
        <button
          type="button"
          onClick={() => void save.save()}
          disabled={save.state === "saving"}
          aria-label={retryable ? t("attach.retrySaveAria", { name: file.name }) : t("attach.saveAria", { name: file.name })}
          className="inline-flex h-7 min-w-0 items-center gap-1.5 rounded-full ps-2.5 pe-2 transition-colors hover:bg-ink/[0.06] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-wait"
        >
          <FileText size={14} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
          {name}
          {save.state === "saving" ? (
            <LoaderCircle size={13} className="shrink-0 animate-spin" aria-hidden="true" />
          ) : save.state === "saved" ? (
            <Check size={13} className="shrink-0 text-success" aria-hidden="true" />
          ) : failed ? (
            retryable && <RotateCcw size={13} className="shrink-0 text-ink-tertiary" aria-hidden="true" />
          ) : (
            <Download size={13} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
          )}
        </button>
        <TableFileButton path={file.path} name={file.name} message={message} />
      </span>
      {save.state !== "idle" && save.state !== "saved" && (
        <span role="status" className="px-2.5 text-[11.5px] text-ink-secondary">
          {save.state === "saving" ? t("attach.downloading") : saveFailureText(save)}
          {failed && save.outsideWorkspace && (
            <span className="ms-1.5 inline-flex flex-wrap items-center gap-x-1.5"><OutsideWorkspaceFile filePath={file.path} /></span>
          )}
        </span>
      )}
      {save.state === "saved" && <span role="status" className="sr-only">{t("attach.downloaded")}</span>}
      {file.private && isArchiveName(file.name) && <TranscriptArchive path={file.path} />}
    </span>
  );
}

/** Transcript file paths stay inert until the person explicitly asks the
 * desktop shell to validate and save a copy. */
export function AttachedFileChips({ files, className, message }: { files: TranscriptFileAttachment[]; className?: string; message?: MessageAttachmentContext }) {
  if (files.length === 0) return null;
  return (
    <div className={cn("mb-2 flex max-w-full flex-wrap justify-end gap-1.5", className)}>
      {files.map((file, index) => (
        <AttachedFileChip key={`${file.path}:${index}`} file={file} message={message} />
      ))}
    </div>
  );
}
