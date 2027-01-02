// Chips for what is attached to the next message, plus the window-wide
// file drop that creates them. A long paste collapses into a card of its
// first lines instead of flooding the composer; a file dropped anywhere
// on the window attaches by path.
import { MAIN_LEAF_ID } from "@/lib/split-view";
import { t } from "@/lib/i18n";
import { intakeWords, pasteWords } from "@/lib/intake-words";
import { useEffect, useRef, useState } from "react";
import { ClipboardPaste, File as FileIcon, FileArchive, Image as ImageIcon, LoaderCircle, MessageSquareText, X } from "lucide-react";
import { cn } from "@/lib/cn";
import {
  attachmentImageUrl,
  intakeFiles,
  pasteSummary,
  formatSize,
  type Attachment,
  type PasteAttachment,
  type FileAttachment,
} from "@/lib/composer-attachments";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { AttachmentPreviewDialog } from "./AttachmentPreview";
import { composerImagePreviews } from "@/lib/composer-image-preview";
import { AttachmentStrip } from "./AttachmentStrip";
import { ArchiveContents } from "./ArchiveContents";
import { CitationBadge } from "./CitationUI";
import type { CitationAttachment } from "@/lib/citations";

/** Electron 32 removed File.path — only the preload can name a file. */
export function pathForFile(file: File): string {
  return window.ogb?.getPathForFile?.(file) ?? "";
}

// The full-window drag overlay hides the underlying leaf from event.target.
function dropComposer(event: DragEvent) {
  const marker = "[data-drop-composer]";
  const surface = "[data-coding-status], [data-side-thread], [data-activity-conversation], [data-wizard-conversation], [data-split-leaf]";
  for (const hit of document.elementsFromPoint?.(event.clientX, event.clientY) ?? []) {
    if (hit.closest("[data-drop-veil]")) continue;
    const owner = hit.closest(surface);
    // A covered chat must not take a file when the foreground sheet has no composer.
    if (owner) return owner.querySelector(marker);
  }
  for (const leaf of document.querySelectorAll("[data-split-leaf]")) {
    const box = leaf.getBoundingClientRect();
    if (event.clientX >= box.left && event.clientX < box.right && event.clientY >= box.top && event.clientY < box.bottom) {
      return leaf.querySelector(marker);
    }
  }
  return document.querySelector(`[data-split-leaf="${MAIN_LEAF_ID}"] ${marker}`) ?? document.querySelector(marker);
}

/** Renders pending attachments and their composer actions. */
export function ComposerAttachments({
  items,
  draftId,
  onAdd,
  onRemove,
  onChangeCitation,
  onDisplayInChatBox,
  allowImages = true,
  picturesUnread = null,
  notice,
  onNotice,
  onPendingChange,
  uploadImage,
  uploadFile,
  onRetry,
}: {
  items: Attachment[];
  /** The draft they belong to: another one's files appear without a move. */
  draftId?: string;
  onAdd: (attachments: Attachment[]) => void;
  onRemove: (id: string) => void;
  onChangeCitation: (citation: CitationAttachment) => void;
  onDisplayInChatBox: (attachment: PasteAttachment) => void;
  allowImages?: boolean;
  /** The model in use reads text only: the line said above an attached picture. */
  picturesUnread?: string | null;
  notice: string | null;
  onNotice: (notice: string | null) => void;
  onPendingChange?: (pending: boolean) => void;
  uploadImage: (file: File) => Promise<Attachment | null>;
  uploadFile?: (file: File, anyType?: boolean) => Promise<FileAttachment | null | "handled">;
  onRetry?: (id: string) => void;
}) {
  const moving = useInterfaceLayout().id === "claude";
  const [removed] = useState(() => new Set<string>());
  const remove = (id: string) => {
    removed.add(id);
    onRemove(id);
  };
  const [dragging, setDragging] = useState(false);
  // the message box under the pointer: a drop here would land in it
  const [taking, setTaking] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const imageQueue = composerImagePreviews(items);
  const preview = imageQueue.find((entry) => entry.id === previewId) ?? null;
  // dragenter/dragleave fire once per element crossed, so the overlay
  // tracks depth rather than the last event it happened to see
  const anchor = useRef<HTMLSpanElement>(null);
  const depth = useRef(0);
  const callbacks = useRef({ onAdd, onNotice, onPendingChange, allowImages, uploadImage, uploadFile });
  callbacks.current = { onAdd, onNotice, onPendingChange, allowImages, uploadImage, uploadFile };
  const pendingDrops = useRef(new Set<symbol>());

  useEffect(() => {
    const carriesFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files")
      || Array.from(e.dataTransfer?.items ?? []).some(item => item.kind === "file");

    const onEnter = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      depth.current += 1;
      setDragging(true);
    };
    const onLeave = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setDragging(false);
    };
    // without preventDefault the window navigates to the dropped file and
    // the app is simply gone
    const onOver = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      e.preventDefault();
      setTaking(dropComposer(e) === anchor.current);
    };
    const onDrop = async (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      depth.current = 0;
      setDragging(false);
      // A drop target inside the app took it (a bot's avatar): not an attachment.
      if (e.defaultPrevented) return;
      const owner = dropComposer(e);
      if (owner && owner !== anchor.current) return;
      e.preventDefault();
      if (!owner) return;
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (!files.length) {
        for (const item of Array.from(e.dataTransfer?.items ?? [])) {
          if (item.kind !== "file") continue;
          try {
            const file = item.getAsFile();
            if (file) files.push(file);
          } catch {
            // A browser may deny access to one item in a multi-file drop.
          }
        }
        if (!files.length) return callbacks.current.onNotice(t("step.attachFile.failed"));
      }
      // Same intake the attach button uses: a dropped file and a picked one
      // must not appear in a different order.
      const operation = Symbol("attachment-drop");
      pendingDrops.current.add(operation);
      callbacks.current.onPendingChange?.(true);
      try {
        const { attachments, notice: message } = await intakeFiles(files, {
          words: intakeWords(),
          allowImages: callbacks.current.allowImages,
          getPath: pathForFile,
          uploadImage: callbacks.current.uploadImage,
          uploadFile: callbacks.current.uploadFile,
        });
        if (attachments.length) callbacks.current.onAdd(attachments);
        if (message) callbacks.current.onNotice(message);
      } finally {
        if (pendingDrops.current.delete(operation)) callbacks.current.onPendingChange?.(false);
      }
    };

    window.addEventListener("dragenter", onEnter);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("dragover", onOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onEnter);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("drop", onDrop);
    };
  }, []);

  return (
    <>
      <span hidden ref={anchor} data-drop-composer="" data-drop-taking={dragging && taking ? "" : undefined} />
      {dragging && (
        <div data-drop-veil="" className="animate-card-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-10">
          <div className="rounded-2xl border-2 border-dashed border-accent/70 bg-panel/90 px-8 py-6 text-[14px] font-medium text-ink shadow-2xl">
            {t("composer.dropToAttach")}
          </div>
        </div>
      )}

      {notice && (
        <div className="mb-2 flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-[12px] text-warning">
          <span className="min-w-0 flex-1">{notice}</span>
          <button
            onClick={() => onNotice(null)}
            aria-label={t("chat.error.dismiss")}
            className="shrink-0 rounded p-0.5"
          >
            <X size={12} />
          </button>
        </div>
      )}

      {picturesUnread && items.some((item) => item.kind === "image") && (
        <div data-composer-picture-unread="" role="status" className="mb-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-[12px] text-warning">
          {picturesUnread}
        </div>
      )}

      <AttachmentStrip ids={items.map((item) => item.id)} draftId={draftId} motion={moving} removed={removed}>
        {items.map((a) =>
          a.kind === "citation" ? (
            <CitationBadge
              key={a.id}
              citation={a}
              onChange={onChangeCitation}
              onRemove={() => remove(a.id)}
            />
          ) : a.kind === "paste" ? (
            <Chip
              key={a.id}
              label="pasted"
              title={a.text.slice(0, 4000)}
              onRemove={() => remove(a.id)}
            >
              <div className="relative h-[76px] overflow-hidden">
                <pre className="whitespace-pre-wrap break-words font-mono text-[10.5px] leading-[1.45] text-ink-secondary">
                  {a.text.slice(0, 400)}
                </pre>
                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-b from-transparent to-raised" />
              </div>
              <div className="mt-1 text-[10.5px] text-ink-tertiary">{pasteSummary(a, pasteWords)}</div>
              <button
                type="button"
                onClick={() => onDisplayInChatBox(a)}
                className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-accent/25 bg-accent/5 px-2 py-1.5 text-[10.5px] font-medium text-accent-text transition-colors hover:border-accent/50 hover:bg-accent/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus/60"
                aria-label={t("composer.paste.displayAria")}
                title={t("composer.paste.display")}
              >
                <MessageSquareText size={12} aria-hidden="true" />
                <span>{t("composer.paste.display")}</span>
              </button>
            </Chip>
          ) : a.kind === "image" ? (
            <Chip key={a.id} label="image" title={a.name} onRemove={() => remove(a.id)}>
              <button
                type="button"
                onClick={() => {
                  if (attachmentImageUrl(a.path) || a.previewUrl) setPreviewId(a.id);
                }}
                disabled={!attachmentImageUrl(a.path) && !a.previewUrl}
                aria-busy={a.uploading || undefined}
                className="group/image relative flex h-[76px] w-full items-center justify-center overflow-hidden rounded-lg bg-inset focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:cursor-default"
                aria-label={t("attach.previewAria", { name: a.name })}
              >
                <ChipImage src={attachmentImageUrl(a.path) ?? a.previewUrl} alt={a.name} />
                {a.uploading && (
                  <span className="absolute bottom-1.5 right-1.5 flex size-6 items-center justify-center rounded-full bg-black/65 text-white shadow-sm">
                    <LoaderCircle size={14} className="animate-spin" aria-hidden="true" />
                  </span>
                )}
              </button>
              <div className="mt-1 truncate text-[10.5px] text-ink-tertiary">
                {a.uploading ? t("composer.upload.progress", { percent: a.uploadProgress ?? 0 }) : a.uploadError ? t("composer.upload.failed") : formatSize(a.size)}
              </div>
              <UploadState attachment={a} onRetry={onRetry} />
            </Chip>
          ) : a.archive ? (
            <Chip key={a.id} label="archive" title={a.name} onRemove={() => remove(a.id)}>
              <div className="flex min-h-[76px] flex-col justify-center gap-1">
                <div className="flex items-center gap-2">
                  <FileArchive size={16} className="shrink-0 text-ink-secondary" />
                  <div className="min-w-0">
                    <div className="truncate text-[12px] text-ink">{a.name}</div>
                    <div className="text-[10.5px] text-ink-tertiary">{formatSize(a.size)}</div>
                  </div>
                </div>
                <ArchiveContents summary={a.archive} />
              </div>
            </Chip>
          ) : (
            <Chip key={a.id} label="file" title={a.path} onRemove={() => remove(a.id)}>
              <div className="flex min-h-[76px] items-center gap-2">
                <FileIcon size={16} className="shrink-0 text-ink-secondary" />
                <div className="min-w-0">
                  <div className="truncate text-[12px] text-ink">{a.name}</div>
                  <div className="text-[10.5px] text-ink-tertiary">{a.uploading ? t("composer.upload.progress", { percent: a.uploadProgress ?? 0 }) : formatSize(a.size)}</div>
                  <UploadState attachment={a} onRetry={onRetry} />
                </div>
              </div>
            </Chip>
          ),
        )}
      </AttachmentStrip>
      {preview && (
        <AttachmentPreviewDialog
          key={preview.id}
          image={preview.image}
          images={imageQueue.length > 1 ? imageQueue.map((entry) => entry.image) : undefined}
          initialIndex={imageQueue.findIndex((entry) => entry.id === preview.id)}
          onClose={() => setPreviewId(null)}
        />
      )}
    </>
  );
}

/** An attached image: a still ground until its first pixels, which fade in
 * once, then a light wash over it under the pointer. The uploaded copy that
 * replaces the local one does not fade again. */
function ChipImage({ src, alt }: { src: string | undefined; alt: string }) {
  const [drawn, setDrawn] = useState(false);
  const show = () => setDrawn(true);
  return (
    <>
      <img
        // an image already decoded says so before React listens
        ref={(node) => { if (node?.complete && node.naturalWidth > 0) show(); }}
        src={src}
        alt={alt}
        loading="eager"
        fetchPriority="high"
        onLoad={show}
        onError={show}
        data-chip-image={drawn ? "drawn" : "loading"}
        className={cn("max-h-[76px] max-w-full object-contain transition-opacity duration-ui ease-out-quint", !drawn && "opacity-0")}
      />
      <span aria-hidden="true" data-chip-image-wash="" className="pointer-events-none absolute inset-0 bg-white opacity-0 transition-opacity duration-micro ease-out-quint group-hover/image:opacity-[0.04]" />
    </>
  );
}

function UploadState({ attachment, onRetry }: { attachment: FileAttachment | Extract<Attachment, { kind: "image" }>; onRetry?: (id: string) => void }) {
  const failure = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (attachment.uploadError) failure.current?.scrollIntoView?.({ block: "nearest" });
  }, [attachment.uploadError]);
  if (attachment.uploading) return <progress className="mt-1 h-1 w-full accent-accent" max={100} value={attachment.uploadProgress ?? 0} aria-label={t("composer.upload.progress", { percent: attachment.uploadProgress ?? 0 })} />;
  if (!attachment.uploadError) return null;
  const reason = attachment.uploadError === "empty file" ? t("pageSync.empty") : attachment.uploadError;
  return <div ref={failure} className="mt-1 text-[10.5px] text-ink-secondary" role="status">
    <span className="line-clamp-2" title={reason}>{reason}</span>
    <button type="button" className="mt-1 rounded px-1 py-1 text-accent-text underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus/60" onClick={() => onRetry?.(attachment.id)}>{t("composer.upload.retry")}</button>
  </div>;
}

const CHIP_WORDS = {
  pasted: "composer.chip.pasted",
  image: "composer.chip.image",
  archive: "composer.chip.archive",
  file: "composer.chip.file",
} as const;

function Chip({
  children,
  label,
  title,
  onRemove,
}: {
  children: React.ReactNode;
  label: keyof typeof CHIP_WORDS;
  title: string;
  onRemove: () => void;
}) {
  const Icon = label === "pasted" ? ClipboardPaste : label === "image" ? ImageIcon : label === "archive" ? FileArchive : FileIcon;
  return (
    <div
      title={title}
      className={cn(
        "group relative w-[172px] rounded-xl border border-hairline/40 bg-raised px-2.5 py-2",
        "transition-colors hover:border-hairline",
      )}
    >
      {children}
      <div className="mt-1 flex items-center gap-1">
        <Icon size={11} className="text-ink-tertiary" />
        <span className="rounded border border-hairline/60 px-1 py-px text-[9.5px] font-medium tracking-wide text-ink-secondary">
          {t(CHIP_WORDS[label])}
        </span>
      </div>
      {/* hover reveals it, but so must focus: `hidden` would take the only
          way to drop a chip out of reach of the keyboard */}
      <button
        onClick={onRemove}
        aria-label={t(label === "pasted" ? "composer.chip.removePaste" : "composer.chip.removeFile")}
        className="absolute -right-1.5 -top-1.5 flex size-5 items-center justify-center rounded-full border border-hairline/60 bg-panel text-ink-secondary opacity-0 ui-press hover:text-ink focus-visible:opacity-100 group-hover:opacity-100 touch:opacity-100"
      >
        <X size={11} />
      </button>
    </div>
  );
}
