// A compact message-level gallery. Image pixels keep the existing attachment
// path validation; local files and videos only load after an explicit action
// through the server's exact-message file authorization.
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { fromMarkdown } from "mdast-util-from-markdown";
import { Check, ChevronDown, ChevronUp, Download, FileText, Film, LoaderCircle, Music, Play, RotateCcw, X } from "lucide-react";
import { attachmentBasename, bufferedPreviewMaxBytes as fileMaxBytes, soloAttachmentCeilings, VIDEO_MAX_BYTES, type TranscriptFileAttachment, type TranscriptImageAttachment } from "@/lib/composer-attachments";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { isVoiceNoteName } from "@/lib/voice-note";
import { windowsPathDestinations } from "../../shared/markdown-windows-paths";
import { localFilePath } from "./ChatMarkdown";
import { VoiceNoteBubble } from "./VoiceNoteBubble";
import {
  AttachedFileChip,
  AttachmentPreviewDialog,
  AttachmentThumbnail,
  previewImage,
  requestMessageFile,
  requestMessageFileLocation,
  safeDownloadFilename,
  useLocalFileSave,
  type MessageAttachmentContext,
  type PreviewImage,
} from "./AttachmentPreview";
import type { AttachmentDelivery } from "../../shared/attachment-delivery";
import { AttachmentDeliveryChip } from "./AttachmentDeliveryChip";
import { MemeImage } from "./MemeImage";
import { foldMoreLabel } from "./ShowMoreFold";

export interface GalleryFile extends TranscriptFileAttachment {
  /** The file came from a rendered Markdown link rather than a user upload. */
  linked?: boolean;
  /** The message that carried this file, when one card groups several. */
  message?: MessageAttachmentContext;
}

type MarkdownNode = {
  type: string;
  url?: string;
  identifier?: string;
  children?: MarkdownNode[];
};

export function fileIdentity(path: string): string {
  // This is only presentation deduplication, never an authorization check.
  // localFilePath has already decoded file:// once, including literal #/?
  // characters in filenames. Only raw Markdown paths have suffixes to strip.
  if (/^file:\/\//i.test(path)) return localFilePath(path) ?? path;
  try { return decodeURIComponent(path.split(/[?#]/, 1)[0]!); }
  catch { return path; }
}

/** Path of a gallery image entry (string path or transcript image object). */
export function imagePathOf(image: string | TranscriptImageAttachment): string {
  return typeof image === "string" ? image : image.path;
}

/** Real Markdown links only: prose, examples, images, and remote URLs don't
 * turn into host file cards. The server independently validates every click. */
export function collectMessageFiles(text: string, existingPaths: readonly string[] = []): GalleryFile[] {
  const tree: MarkdownNode = fromMarkdown(text, { mdastExtensions: [windowsPathDestinations] });
  const definitions = new Map<string, string>();
  const links: MarkdownNode[] = [];
  const pending = [tree];
  while (pending.length) {
    const node = pending.pop()!;
    if (node.type === "definition" && node.identifier && node.url && !definitions.has(node.identifier)) {
      definitions.set(node.identifier, node.url);
    } else if (node.type === "link" || node.type === "linkReference") {
      // Linked images already have a thumbnail in the Markdown renderer.
      if (!node.children?.some((child) => child.type === "image" || child.type === "imageReference")) links.push(node);
    }
    if (node.children) pending.push(...[...node.children].reverse());
  }
  const seen = new Set(existingPaths.map(fileIdentity));
  return links.flatMap((node) => {
    const href = node.url ?? (node.identifier ? definitions.get(node.identifier) : undefined);
    const path = localFilePath(href);
    if (!path || !href) return [];
    const identity = fileIdentity(href);
    if (seen.has(identity)) return [];
    seen.add(identity);
    // Send the authored spelling, not the decoded display path: the server
    // owns the one decode at its authorization/file-opening boundary.
    return [{ path: href, name: safeDownloadFilename(attachmentBasename(identity)), linked: true }];
  });
}

export function isVideoAttachment(path: string): boolean {
  return /\.(?:mp4|m4v|webm|mov)$/i.test(fileIdentity(path));
}

export function isAudioAttachment(path: string): boolean {
  return /\.(?:mp3|m4a|aac|wav|ogg|oga|opus|flac)$/i.test(fileIdentity(path));
}

export function isPdfAttachment(path: string): boolean {
  return /\.pdf$/i.test(fileIdentity(path));
}

export type MessageFileKind = "image" | "video" | "audio" | "pdf" | "file";

/** Every file one message carries or hands over, in display order: stored
 * attachments (uploads, generated images, attach_file results) first, then
 * files a bot linked in its Markdown. Presentation only: each file is still
 * authorized by the server when it is opened or saved. Shared with the
 * per-chat Files view so both list the same things. */
export function listMessageFiles(input: {
  text?: string;
  attachments?: readonly MessageAttachmentEntry[];
  /** User turns never turn their own Markdown links into files. */
  includeLinks?: boolean;
}): Array<{ path: string; name: string; kind: MessageFileKind; linked: boolean }> {
  const attached = splitMessageAttachments(input.attachments);
  const imagePaths = attached.images.map(imagePathOf);
  const linked = input.includeLinks === false || !input.text
    ? []
    : collectMessageFiles(input.text, [...imagePaths, ...attached.files.map((file) => file.path)]);
  const classify = (path: string): MessageFileKind =>
    isVideoAttachment(path) ? "video" : isAudioAttachment(path) ? "audio" : isPdfAttachment(path) ? "pdf" : "file";
  return [
    ...attached.images.map((image) => {
      const path = imagePathOf(image);
      const name = typeof image === "string" ? attachmentBasename(path) : (image.name || attachmentBasename(path));
      return { path, name, kind: "image" as const, linked: false };
    }),
    ...attached.files.map((file) => ({ path: file.path, name: file.name, kind: classify(file.path), linked: false })),
    ...linked.map((file) => ({ path: file.path, name: file.name, kind: classify(file.path), linked: true })),
  ];
}

type MessageAttachmentEntry = {
  path: string;
  kind?: string;
  name?: string;
  /** #2121: meme meta on a bot-posted image attachment. */
  meme?: {
    provider?: string;
    attribution?: string;
    caption?: string;
  };
};
const NO_GENERATED_ATTACHMENTS: readonly MessageAttachmentEntry[] = [];

/** A bot message's stored attachments as the gallery wants them: image paths
 * (with optional meme attribution), plus documents, audio and video attached
 * with attach_file as private files (authorized by the message itself). */
export function splitMessageAttachments(attachments: readonly MessageAttachmentEntry[] = NO_GENERATED_ATTACHMENTS): {
  images: Array<string | TranscriptImageAttachment>;
  files: GalleryFile[];
} {
  const images: Array<string | TranscriptImageAttachment> = [];
  const files: GalleryFile[] = [];
  for (const attachment of attachments) {
    if (attachment.kind === "file") files.push({ path: attachment.path, name: attachment.name || attachmentBasename(attachment.path), private: true });
    else if (attachment.kind === "image" || attachment.kind === undefined) {
      const attribution = attachment.meme?.attribution?.trim();
      if (attribution) {
        images.push({
          path: attachment.path,
          name: attachment.name || attachmentBasename(attachment.path),
          private: true,
          memeAttribution: attribution,
          ...(attachment.meme?.provider ? { memeProvider: attachment.meme.provider } : {}),
          ...(attachment.meme?.caption ? { memeCaption: attachment.meme.caption } : {}),
        });
      } else if (attachment.name) {
        images.push({ path: attachment.path, name: attachment.name, private: true });
      } else {
        images.push(attachment.path);
      }
    }
  }
  return { images, files };
}

/** One gallery for the files a bot sent as separate messages of one reply.
 * Each file keeps the message that carried it, so the file route stays exact. */
export function groupedAttachmentPack(
  messages: readonly { id: string; attachments?: readonly MessageAttachmentEntry[] }[],
  threadId: string,
): { images: Array<string | TranscriptImageAttachment>; files: GalleryFile[] } {
  const images: Array<string | TranscriptImageAttachment> = [];
  const files: GalleryFile[] = [];
  for (const message of messages) {
    const split = splitMessageAttachments(message.attachments);
    const context = { threadId, messageId: message.id };
    images.push(...split.images);
    for (const file of split.files) files.push({ ...file, message: context });
  }
  return { images, files };
}

/** What goes in the group under a bot reply that has text, and which
 * delivered files its inline links stand for. A local file the text already
 * links is not repeated as a chip: the inline link is the download. When that
 * link names a file the bot also delivered with attach_file, the link saves
 * the delivered copy (`delivered`), which the message itself authorizes.
 * Linked video and audio keep their player in the group. */
export function replyAttachmentGroup(text: string, attachments: readonly MessageAttachmentEntry[] = NO_GENERATED_ATTACHMENTS): {
  images: Array<string | TranscriptImageAttachment>;
  files: GalleryFile[];
  delivered: Record<string, string>;
} {
  const attached = splitMessageAttachments(attachments);
  const links = collectMessageFiles(text);
  const linkedNames = new Set(links.map((link) => link.name));
  const delivered: Record<string, string> = {};
  const files: GalleryFile[] = [];
  const deliveredNames = new Map<string, number>();
  for (const file of attached.files) deliveredNames.set(file.name, (deliveredNames.get(file.name) ?? 0) + 1);
  for (const file of attached.files) {
    // two deliveries with one name stay chips: a link can't say which it means
    if (linkedNames.has(file.name) && deliveredNames.get(file.name) === 1) delivered[file.name] = file.path;
    else files.push(file);
  }
  const taken = new Set([...attached.images.map(imagePathOf), ...attached.files.map((file) => file.path)].map(fileIdentity));
  for (const link of links) {
    if (Object.hasOwn(delivered, link.name) || taken.has(fileIdentity(link.path))) continue;
    if (isVideoAttachment(link.path) || isAudioAttachment(link.path)) files.push(link);
  }
  return { images: attached.images, files, delivered };
}

/** Group/room rows can share the gallery without parsing every old message
 * on unrelated state updates. Preserve the message's original attachment array. */
export function MessageAttachmentGallery({ text, attachments = NO_GENERATED_ATTACHMENTS, message, delivery, eager, className }: {
  text: string;
  attachments?: readonly MessageAttachmentEntry[];
  message: MessageAttachmentContext;
  delivery?: AttachmentDelivery;
  eager?: boolean;
  className?: string;
}) {
  const attached = useMemo(() => splitMessageAttachments(attachments), [attachments]);
  const files = useMemo(
    () => [...attached.files, ...collectMessageFiles(text, [...attached.images.map(imagePathOf), ...attached.files.map((file) => file.path)])],
    [text, attached],
  );
  return <AttachmentGallery images={attached.images} files={files} message={message} delivery={delivery} beneath={Boolean(delivery && files.length && !attached.images.length)} eager={eager} className={className} />;
}

export type MessageVideoSource =
  | { kind: "stream"; src: string }
  | { kind: "blob"; blob: Blob };

/** A server-provided MIME is required as well as the filename hint. Current
 * servers return an opaque GET that <video> streams with byte ranges. The
 * bounded Blob branch is compatibility for an older paired server only. */
export async function loadMessageVideo(
  file: GalleryFile,
  message: MessageAttachmentContext,
  signal: AbortSignal,
): Promise<MessageVideoSource> {
  try {
    const location = await requestMessageFileLocation(file.path, message, signal);
    const mime = location.mime.split(";", 1)[0]?.trim().toLowerCase();
    if (!mime || !["video/mp4", "video/webm", "video/quicktime", "video/x-m4v"].includes(mime) || location.bytes > VIDEO_MAX_BYTES) {
      throw new Error(t("attach.videoUnavailable"));
    }
    return { kind: "stream", src: location.previewUrl };
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code !== "streaming_location_unavailable") throw error;
  }
  const response = await requestMessageFile(file.path, message, signal);
  const mime = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (!mime || !["video/mp4", "video/webm", "video/quicktime", "video/x-m4v"].includes(mime)) {
    await response.body?.cancel();
    throw new Error(t("attach.videoUnavailable"));
  }
  const declared = Number(response.headers.get("content-length"));
  if (declared > fileMaxBytes()) {
    await response.body?.cancel();
    throw new Error(t(soloAttachmentCeilings() ? "attach.fileTooLargeSolo" : "attach.fileTooLarge"));
  }
  // Keep this bounded even if a reverse proxy omits Content-Length.
  const reader = response.body?.getReader();
  if (!reader) throw new Error(t("attach.videoUnavailable"));
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  try {
    for (;;) {
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > fileMaxBytes()) throw new Error(t(soloAttachmentCeilings() ? "attach.fileTooLargeSolo" : "attach.fileTooLarge"));
      chunks.push(new Uint8Array(value));
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  return { kind: "blob", blob: new Blob(chunks, { type: mime }) };
}

function VideoAttachment({ file, message }: { file: GalleryFile; message: MessageAttachmentContext }) {
  const [preview, setPreview] = useState<{ src: string; owned: boolean } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const playButton = useRef<HTMLButtonElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (preview) videoRef.current?.focus();
    return () => { if (preview?.owned) URL.revokeObjectURL(preview.src); };
  }, [preview]);

  const load = async () => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError("");
    setPreview(null);
    try {
      const source = await loadMessageVideo(file, message, controller.signal);
      if (!controller.signal.aborted) {
        setPreview(source.kind === "stream"
          ? { src: source.src, owned: false }
          : { src: URL.createObjectURL(source.blob), owned: true });
      }
    } catch (reason) {
      if (!controller.signal.aborted) {
        setLoading(false);
        setError(reason instanceof Error ? reason.message : t("attach.videoUnavailable"));
      }
    } finally {
      if (request.current === controller) request.current = null;
    }
  };
  const close = () => {
    request.current?.abort();
    request.current = null;
    setLoading(false);
    setPreview(null);
    setError("");
    // The button is hidden while the preview is mounted.
    requestAnimationFrame(() => playButton.current?.focus());
  };

  return (
    <div className="min-w-0 overflow-hidden rounded-xl border border-hairline/40 bg-inset/40">
      <div className="relative flex aspect-[4/3] items-center justify-center bg-inset">
        {preview && !error ? (
          <video
            ref={videoRef}
            src={preview.src}
            tabIndex={0}
            controls
            playsInline
            preload="metadata"
            aria-label={t("attach.previewVideo", { name: file.name })}
            className="max-h-full max-w-full"
            onLoadedMetadata={() => setLoading(false)}
            onCanPlay={() => setLoading(false)}
            onWaiting={() => setLoading(true)}
            onPlaying={() => setLoading(false)}
            onError={() => {
              setLoading(false);
              setPreview(null);
              setError(t("attach.videoUnavailable"));
            }}
          />
        ) : (
          <button
            ref={playButton}
            type="button"
            disabled={loading}
            onClick={() => void load()}
            aria-label={t("attach.previewVideo", { name: file.name })}
            className="flex size-full flex-col items-center justify-center gap-2 p-3 text-center text-ink-secondary transition-colors hover:bg-raised/60 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60 disabled:cursor-wait disabled:hover:bg-transparent"
          >
            {loading ? <LoaderCircle size={24} className="animate-spin" /> : <Play size={24} />}
            <span className="text-[12px]">{loading ? t("attach.videoLoading") : error ? t("chat.retry") : t("attach.loadVideo")}</span>
            {!error && !loading && <span className="text-[10.5px]">{t("attach.videoHint")}</span>}
          </button>
        )}
        {preview && loading && !error && (
          <span role="status" className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25 text-white">
            <LoaderCircle size={24} className="animate-spin motion-reduce:animate-none" />
            <span className="sr-only">{t("attach.videoLoading")}</span>
          </span>
        )}
        {(preview || loading || error) && (
          <button type="button" aria-label={t("attach.closeVideo")} onClick={close} className="absolute right-2 top-2 flex size-7 items-center justify-center rounded-full bg-panel/90 text-ink-secondary hover:bg-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60">
            <X size={14} />
          </button>
        )}
        {!preview && !loading && <Film size={13} className="pointer-events-none absolute left-2 top-2 text-ink-secondary/50" />}
      </div>
      {error && <p role="alert" className="px-3 py-2 text-[11px] text-danger">{error}</p>}
      <AttachedFileChip file={file} linked={file.linked} message={message} className="max-w-none rounded-none border-0 border-t border-hairline/30 bg-transparent" />
    </div>
  );
}

const AUDIO_MIMES = ["audio/mpeg", "audio/mp4", "audio/x-m4a", "audio/aac", "audio/wav", "audio/x-wav", "audio/wave", "audio/ogg", "audio/opus", "audio/flac", "audio/x-flac"];

/** Same rule as video: the server must say it is audio, and the read is bounded
 * even when a proxy drops Content-Length. */
export async function loadMessageAudio(
  file: GalleryFile,
  message: MessageAttachmentContext,
  signal: AbortSignal,
): Promise<Blob> {
  const response = await requestMessageFile(file.path, message, signal);
  const mime = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (!mime || !AUDIO_MIMES.includes(mime)) {
    await response.body?.cancel();
    throw new Error(t("attach.audioUnavailable"));
  }
  const declared = Number(response.headers.get("content-length"));
  if (declared > fileMaxBytes()) {
    await response.body?.cancel();
    throw new Error(t(soloAttachmentCeilings() ? "attach.fileTooLargeSolo" : "attach.fileTooLarge"));
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error(t("attach.audioUnavailable"));
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  try {
    for (;;) {
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > fileMaxBytes()) throw new Error(t(soloAttachmentCeilings() ? "attach.fileTooLargeSolo" : "attach.fileTooLarge"));
      chunks.push(new Uint8Array(value));
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  return new Blob(chunks, { type: mime });
}

/** A clip is a name and a play button; the bytes load, and play, on that click. */
function AudioAttachment({ file, message }: { file: GalleryFile; message: MessageAttachmentContext }) {
  const [src, setSrc] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => () => { if (src) URL.revokeObjectURL(src); }, [src]);

  const load = async () => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError("");
    try {
      const blob = await loadMessageAudio(file, message, controller.signal);
      if (!controller.signal.aborted) setSrc(URL.createObjectURL(blob));
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : t("attach.audioUnavailable"));
    } finally {
      if (!controller.signal.aborted) setLoading(false);
      if (request.current === controller) request.current = null;
    }
  };

  // A voice note the person recorded (lib/voice-note.ts): the voice note
  // player, with its speed, once the clip is loaded.
  if (isVoiceNoteName(file.name)) {
    if (src && !error) {
      return (
        <div className="w-72 max-w-full text-left" data-voice-note-attachment="">
          <VoiceNoteBubble attachment={{ kind: "audio", path: file.path, mime: "audio/wav" }} src={src} words={file.words} autoPlay />
        </div>
      );
    }
    return (
      <div className="flex w-72 max-w-full flex-col gap-1.5 rounded-xl bg-inset/60 px-3 py-2 text-left" data-voice-note-attachment="">
        <div className="flex items-center gap-3">
          <button type="button" disabled={loading} onClick={() => void load()} aria-label={t("chat.voiceNote.play")} title={t("chat.voiceNote.play")}
            className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent text-accent-ink transition-opacity hover:opacity-90 disabled:cursor-wait disabled:opacity-60">
            {loading ? <LoaderCircle size={13} className="animate-spin" /> : <Play size={13} className="translate-x-px fill-current" />}
          </button>
          <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-ink">{t("chat.voiceNote.label")}</span>
        </div>
        {error && <p role="alert" className="text-[11px] text-danger">{error}</p>}
      </div>
    );
  }

  return (
    <div className="inline-flex w-72 max-w-full flex-col gap-1.5 rounded-2xl border border-hairline/30 bg-inset/60 px-3 py-2.5 text-left">
      <div className="flex items-center gap-2">
        {src ? <Music size={14} className="shrink-0 text-accent" aria-hidden="true" />
          : (
            <button type="button" disabled={loading} onClick={() => void load()} aria-label={t("attach.previewAudio", { name: file.name })}
              className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent/15 text-accent transition-colors hover:bg-accent/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:cursor-wait">
              {loading ? <LoaderCircle size={14} className="animate-spin" /> : <Play size={13} fill="currentColor" />}
            </button>
          )}
        <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-ink" title={file.name}>{file.name}</span>
        {src && <a href={src} download={file.name} aria-label={t("attach.saveAria", { name: file.name })} title={t("attach.saveAria", { name: file.name })}
          className="shrink-0 rounded-lg p-1 text-ink-secondary hover:bg-raised hover:text-ink"><Download size={14} /></a>}
      </div>
      {src && !error && <audio src={src} controls autoPlay preload="metadata" aria-label={t("attach.previewAudio", { name: file.name })} onError={() => { setSrc(null); setError(t("attach.audioUnavailable")); }} className="h-9 w-full" />}
      {error && <p role="alert" className="text-[11px] text-danger">{error}</p>}
    </div>
  );
}

const PdfViewer = lazy(() => import("./PdfViewer"));

/** A PDF is a document card: its name and its kind. A click opens it in the
 * app's own viewer (pdf.js: pages, zoom, search); the download button saves
 * a copy to open in the person's own reader. */
function PdfAttachment({ file, message, compact = false }: { file: GalleryFile; message: MessageAttachmentContext; compact?: boolean }) {
  const save = useLocalFileSave(file.path, file.name, message);
  const [viewer, setViewer] = useState<HTMLElement | null>(null);
  return (
    <div className={cn("flex max-w-full items-stretch overflow-hidden", compact ? "h-7 max-w-64 rounded-full bg-ink/[0.06]" : "w-72 rounded-xl border border-hairline/30 bg-inset/60")}>
      <button
        type="button"
        onClick={(event) => setViewer(event.currentTarget)}
        aria-label={t("pdf.preview", { name: file.name })}
        title={t("pdf.preview", { name: file.name })}
        className={cn("flex min-w-0 flex-1 items-center text-left transition-colors hover:bg-raised/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60 motion-reduce:transition-none", compact ? "gap-1.5 px-2.5" : "gap-3 p-2.5")}
      >
        {compact ? <FileText size={14} className="shrink-0 text-danger" aria-hidden="true" /> : <span className="relative flex h-12 w-10 shrink-0 flex-col items-center justify-center rounded-md border border-hairline/40 bg-panel text-danger">
          <FileText size={18} aria-hidden="true" />
          <span className="mt-0.5 text-[8.5px] font-bold tracking-wider">PDF</span>
        </span>}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[12.5px] font-medium text-ink">{file.name}</span>
          <span role={save.state === "failed" ? "alert" : undefined} className={cn(compact ? "sr-only" : "block text-[11px]", save.state === "failed" ? "text-danger" : "text-ink-secondary")}>
            {save.state === "failed" ? save.reason : save.state === "saving" ? t("attach.downloading") : save.state === "saved" ? t("attach.downloaded") : t("attach.pdfDocument")}
          </span>
        </span>
      </button>
      <button
        type="button"
        onClick={() => void save.save()}
        disabled={save.state === "saving"}
        aria-label={t(save.state === "failed" ? "attach.retrySaveAria" : "attach.saveAria", { name: file.name })}
        title={save.state === "saved" && save.savedTo ? t("attach.savedTo", { path: save.savedTo }) : t("attach.pdfOpen", { name: file.name })}
        className={cn("flex shrink-0 items-center justify-center border-s border-hairline/30 text-ink-secondary transition-colors hover:bg-raised/60 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60 disabled:cursor-wait motion-reduce:transition-none", compact ? "w-7" : "w-10")}
      >
        {save.state === "saving" ? <LoaderCircle size={14} className="animate-spin" />
          : save.state === "saved" ? <Check size={14} className="text-success" />
            : save.state === "failed" ? <RotateCcw size={14} className="text-danger" />
              : <Download size={14} />}
      </button>
      {viewer && (
        <Suspense fallback={null}>
          <PdfViewer path={file.path} name={file.name} message={message} returnFocus={viewer} onClose={() => setViewer(null)} />
        </Suspense>
      )}
    </div>
  );
}

type GalleryItem = { key: string } & (
  | { kind: "image"; image: PreviewImage; memeAttribution?: string; memeCaption?: string }
  | { kind: "video" | "audio" | "pdf" | "file"; file: GalleryFile }
);

/** How many slots a message's first set of pictures takes: the reference's
 * first set (#4205). When more follow, the last slot is the "+N more" tile,
 * so the set and its tile stay on one row; the rest opens in place. */
export const ATTACHMENT_FIRST_SET = 4;

/** The "+N more" tile's shape, and the height a row of pictures keeps to. */
const TILE_RATIO = 4 / 3;
const ROW_HEIGHT_PX = 96;
const ROW_GAP_PX = 8;
/** One slot of that row; smaller corners on a phone, where a tall picture is
 * narrow and round ones would draw it as a pill. */
const EVEN_SLOT = "h-auto w-full rounded-lg sm:rounded-2xl";

/** Columns as wide as their pictures: one height for the whole row, narrowing
 * with the bubble, never taller than the usual thumbnail. */
function evenRowStyle(shapes: readonly number[]): CSSProperties {
  // a panorama or a long screenshot does not take the others' room
  const shares = shapes.map((shape) => Math.min(2.5, Math.max(0.45, shape)));
  const sum = shares.reduce((total, share) => total + share, 0);
  return {
    gridTemplateColumns: shares.map((share) => `minmax(0, ${share.toFixed(3)}fr)`).join(" "),
    // its own width, so a short caption does not make the bubble, and the pictures, small
    width: Math.round(sum * ROW_HEIGHT_PX + (shares.length - 1) * ROW_GAP_PX),
    maxWidth: "100%",
    alignItems: "center",
  };
}

/** How many pills a list of plain files under a reply shows before "+N more". */
const BENEATH_FILES_LIMIT = 6;

/** The "+N more" tile closing a message's first set of pictures, the size of
 * a picture beside it; it opens the rest in place (the gallery's own show
 * more, #4205). */
function MoreTile({ count, onClick, className }: { count: number; onClick: () => void; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={false}
      aria-label={foldMoreLabel(count)}
      className={cn("flex aspect-[4/3] min-w-0 items-center justify-center rounded-2xl bg-inset px-2 text-[13px] font-semibold text-ink-secondary transition-colors hover:bg-ink/[0.06] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus", className)}
    >
      {t("attach.moreCount", { count })}
    </button>
  );
}

export function AttachmentGallery({ images = [], files = [], message, delivery, eager = false, beneath = false, align = "start", className }: {
  images?: Array<string | TranscriptImageAttachment>;
  files?: GalleryFile[];
  message?: MessageAttachmentContext;
  delivery?: AttachmentDelivery;
  eager?: boolean;
  /** The compact group under a reply's text: image thumbnails and file
   * pills in wrapping rows, then "+N more". */
  beneath?: boolean;
  /** beneath only: "end" lines the group up on the right, for the person's
   * own message (#2954: their photo is a compact thumbnail, not a bubble). */
  align?: "start" | "end";
  className?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const [selected, setSelected] = useState<PreviewImage | null>(null);
  const [ratios, setRatios] = useState<Record<string, number>>({});
  const items = useMemo(() => {
    const seen = new Set<string>();
    const result: GalleryItem[] = [];
    for (const reference of images) {
      const path = typeof reference === "string" ? reference : reference.path;
      const key = fileIdentity(path);
      if (seen.has(key)) continue;
      seen.add(key);
      const meta = typeof reference === "string" ? null : reference;
      const image = typeof reference === "string" || reference.private
        ? previewImage(path, typeof reference === "string" ? undefined : reference.name)
        : null;
      if (image) {
        result.push({
          key,
          kind: "image",
          image,
          ...(meta?.memeAttribution ? { memeAttribution: meta.memeAttribution } : {}),
          ...(meta?.memeCaption ? { memeCaption: meta.memeCaption } : {}),
        });
      } else {
        result.push({ key, kind: "file", file: typeof reference === "string" ? { path, name: attachmentBasename(path) } : reference });
      }
    }
    for (const file of files) {
      const key = fileIdentity(file.path);
      if (seen.has(key)) continue;
      seen.add(key);
      const trusted = Boolean(message && (file.private || file.linked));
      result.push({
        key,
        kind: trusted && isVideoAttachment(file.path) ? "video"
          : trusted && isAudioAttachment(file.path) ? "audio"
            : trusted && isPdfAttachment(file.path) ? "pdf"
              : "file",
        file,
      });
    }
    return result;
  }, [images, files, message]);
  if (delivery && delivery.status !== "ready") return <AttachmentDeliveryChip key={message?.messageId} message={message} delivery={delivery} />;
  if (!items.length) return null;
  const pictured = items.some((item) => item.kind === "image" || item.kind === "video");
  const limit = beneath && !pictured ? BENEATH_FILES_LIMIT : ATTACHMENT_FIRST_SET;
  // With pictures and more to come, the "+N more" tile closes the pictures'
  // row. When the set's last slot is a picture, the tile takes that slot, so
  // the row never grows a fifth slot that wraps onto a line of its own.
  const tileKinds = beneath ? ["image"] : ["image", "video"];
  const tiled = items.length > limit && items.slice(0, limit).some((item) => tileKinds.includes(item.kind));
  const visible = tiled && tileKinds.includes(items[limit - 1]!.kind) ? limit - 1 : limit;
  const shown = expanded ? items : items.slice(0, visible);
  // Only the first set may load at once (the newest message asks for it
  // eagerly); every picture past it loads when it comes on screen (#4205).
  const firstSet = new Set(items.slice(0, visible).map((item) => item.key));
  const hidden = items.length - visible;
  const moreTile = !expanded && tiled;
  const showMore = () => setExpanded(true);
  const media = shown.filter((item) => item.kind === "image" || item.kind === "video");
  const documents = shown.filter((item) => item.kind === "file" || item.kind === "audio" || item.kind === "pdf");
  const previews = items.flatMap((item) => item.kind === "image" ? [item.image] : []);
  const label = items.length === 1 ? t("attach.gallerySingle") : t("attach.galleryCount", { count: items.length });
  const dialog = selected && previews.some((image) => image.src === selected.src) && (
    <AttachmentPreviewDialog image={selected} images={previews} initialIndex={previews.findIndex((image) => image.src === selected.src)} onClose={() => setSelected(null)} />
  );

  if (beneath) {
    const thumbs = shown.filter((item) => item.kind === "image");
    const videos = shown.filter((item) => item.kind === "video");
    // a PDF under a reply is a compact pill like any other file
    const rest = shown.filter((item) => item.kind === "file" || item.kind === "audio" || item.kind === "pdf");
    // the "+N more" is a tile closing the pictures' row when there are any,
    // else the chip at the end of the files: one control, never both. With the
    // tile, the row is one line of equal slots that narrow with the bubble.
    // Each slot is as wide as its picture is, so the row is one height and every
    // picture shows whole with no band around it (#10174, #8108).
    const shapes = thumbs.map((item) => ratios[item.key]);
    const evenRow = moreTile && shapes.every((shape) => shape !== undefined) ? evenRowStyle([...shapes, TILE_RATIO]) : undefined;
    const slot = evenRow ? EVEN_SLOT : moreTile ? "h-24 w-full" : "h-24 w-auto max-w-full";
    return (
      <section aria-label={label} className={cn("mt-2.5 flex max-w-full flex-col gap-2 text-start whitespace-normal", align === "end" ? "items-end" : "items-start", className)}>
        {thumbs.length > 0 && (
          <div
            className={cn(moreTile ? "grid max-w-full gap-2" : "flex max-w-full flex-wrap gap-2", align === "end" && "justify-end")}
            style={moreTile ? evenRow ?? { gridTemplateColumns: `repeat(${thumbs.length + 1}, minmax(0, 8rem))` } : undefined}
          >
            {thumbs.map((item) => item.kind === "image" && (
              <div key={item.key} className="min-w-0" title={item.image.name}>
                {item.memeAttribution ? (
                  <MemeImage
                    src={item.image.src}
                    alt={item.image.name}
                    attribution={item.memeAttribution}
                    caption={item.memeCaption}
                    onClick={() => setSelected(item.image)}
                  />
                ) : (
                  <AttachmentThumbnail key={item.image.src} image={item.image} eager={eager && firstSet.has(item.key)} onRatio={(ratio) => setRatios((known) => (known[item.key] === ratio ? known : { ...known, [item.key]: ratio }))} onPreview={() => setSelected(item.image)} className={cn("rounded-2xl border-0", slot)} />
                )}
              </div>
            ))}
            {moreTile && <MoreTile count={hidden} onClick={showMore} className={evenRow ? EVEN_SLOT : "h-24 w-full"} />}
          </div>
        )}
        {videos.length > 0 && message && (
          <div className={cn("grid w-[min(34rem,70vw)] max-w-full gap-2", videos.length === 1 ? "grid-cols-1" : "grid-cols-2")}>
            {videos.map((item) => item.kind === "video" && (
              <VideoAttachment key={`${message.threadId}:${message.messageId}:${item.key}`} file={item.file} message={item.file.message ?? message} />
            ))}
          </div>
        )}
        {(rest.length > 0 || (hidden > 0 && !moreTile)) && (
          <div className={cn("flex max-w-full flex-wrap items-start gap-1.5", align === "end" && "justify-end")}>
            {rest.map((item) => item.kind === "audio" && message
              ? <AudioAttachment key={`${message.threadId}:${message.messageId}:${item.key}`} file={item.file} message={item.file.message ?? message} />
              : item.kind === "pdf" && message && delivery?.status === "ready"
                ? <PdfAttachment key={item.key} file={item.file} message={item.file.message ?? message} compact />
                : (item.kind === "file" || item.kind === "pdf") && <AttachedFileChip key={item.key} file={item.file} linked={item.file.linked} message={item.file.message ?? message} compact />)}
            {hidden > 0 && !moreTile && (
              <button type="button" onClick={() => setExpanded(!expanded)} aria-expanded={expanded} className="inline-flex h-7 items-center rounded-full px-2.5 text-[13px] leading-none text-ink-secondary transition-colors hover:bg-ink/[0.06] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
                {expanded ? t("attach.showLess") : t("attach.moreCount", { count: hidden })}
              </button>
            )}
          </div>
        )}
        {dialog}
      </section>
    );
  }

  return (
    <section aria-label={label} className={cn("mb-1.5 w-[min(34rem,70vw)] max-w-full space-y-1.5 text-left whitespace-normal", className)}>
      {media.length > 0 && (
        <div className={cn("grid gap-2", media.length === 1 && !moreTile ? "grid-cols-1" : "grid-cols-2")}>
          {media.map((item) => item.kind === "image" ? (
            <div key={item.key} className="min-w-0" title={item.image.name}>
              {item.memeAttribution ? (
                <MemeImage
                  src={item.image.src}
                  alt={item.image.name}
                  attribution={item.memeAttribution}
                  caption={item.memeCaption}
                  onClick={() => setSelected(item.image)}
                />
              ) : (
                // one picture (a generated or edited image, #2954) shows large;
                // several share the grid at the usual height
                <AttachmentThumbnail key={item.image.src} image={item.image} eager={eager && firstSet.has(item.key)} onPreview={() => setSelected(item.image)} className={cn("rounded-2xl border-0 bg-transparent", media.length === 1 && !moreTile ? "max-h-[26rem]" : "max-h-72")} />
              )}
            </div>
          ) : item.kind === "video" && message ? (
            <VideoAttachment key={`${message.threadId}:${message.messageId}:${item.key}`} file={item.file} message={item.file.message ?? message} />
          ) : null)}
          {moreTile && <MoreTile count={hidden} onClick={showMore} className="max-h-72 w-full" />}
        </div>
      )}
      {documents.length > 0 && (
        <div className="flex flex-col items-start gap-1.5">
          {documents.map((item) => item.kind === "audio" && message
            ? <AudioAttachment key={`${message.threadId}:${message.messageId}:${item.key}`} file={item.file} message={item.file.message ?? message} />
            : item.kind === "pdf" && message
              ? <PdfAttachment key={`${message.threadId}:${message.messageId}:${item.key}`} file={item.file} message={item.file.message ?? message} />
              : (item.kind === "file" || item.kind === "pdf") && <AttachedFileChip key={item.key} file={item.file} linked={item.file.linked} message={item.file.message ?? message} className="max-w-none rounded-xl border-hairline/25 bg-transparent" />)}
        </div>
      )}
      {hidden > 0 && !moreTile && (
        <button type="button" onClick={() => setExpanded(!expanded)} aria-expanded={expanded} className="flex min-h-8 items-center gap-1 rounded-lg px-1 py-1 text-[11px] text-ink-secondary transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60">
          {expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          {expanded ? t("attach.showLess") : foldMoreLabel(hidden)}
        </button>
      )}
      {dialog}
    </section>
  );
}
