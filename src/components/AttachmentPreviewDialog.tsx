import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, Download, ExternalLink, ImageOff, LoaderCircle, RotateCcw, X, ZoomIn, ZoomOut } from "lucide-react";
import { cn } from "@/lib/cn";
import { OutsideImage } from "./OutsideImage";
import { contentReferrerPolicy } from "@/lib/content-referrer";
import { t } from "@/lib/i18n";
import { canonicalDownloadFilename } from "@/lib/message-file";
import { CopyImageButton } from "./CopyImageButton";
import { MAX_ZOOM, MIN_ZOOM, previewKeyAction, steppedZoom, wrappedImageIndex } from "./preview-controls";
import type { PreviewImage } from "./preview-image";

export function AttachmentPreviewDialog({
  image,
  images,
  initialIndex = 0,
  onClose,
  workPreview,
}: {
  image: PreviewImage;
  images?: PreviewImage[];
  initialIndex?: number;
  onClose: () => void;
  /** Set only for the finished-work preview, whose touch-target rule reads
      the state off the dialog (#10180). */
  workPreview?: "image";
}) {
  const items = images?.length ? images : [image];
  const [index, setIndex] = useState(() => Math.min(Math.max(initialIndex, 0), items.length - 1));
  const current = items[index] ?? image;
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  const [loadedSources, setLoadedSources] = useState<Set<string>>(() => new Set());
  const [failedSource, setFailedSource] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  useLayoutEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  const applyZoom = useCallback((next: number | ((value: number) => number)) => {
    setZoom((value) => {
      const resolved = typeof next === "function" ? next(value) : next;
      if (resolved === 1) setPan({ x: 0, y: 0 });
      return resolved;
    });
  }, []);

  const navigate = useCallback((step: -1 | 1) => {
    setIndex((value) => wrappedImageIndex(value, step, items.length));
    setFailedSource(null);
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [items.length]);

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      const action = previewKeyAction(event.key, items.length);
      // Cmd/Ctrl with + - or 0 is the window zoom. Leave that chord alone.
      const windowZoom = (event.metaKey || event.ctrlKey)
        && (action === "zoom-in" || action === "zoom-out" || action === "zoom-reset");
      if (action && !windowZoom) {
        event.preventDefault();
        event.stopPropagation();
        if (action === "close") closeRef.current();
        else if (action === "zoom-in") applyZoom((value) => steppedZoom(value, 1));
        else if (action === "zoom-out") applyZoom((value) => steppedZoom(value, -1));
        else if (action === "zoom-reset") applyZoom(1);
        else navigate(action === "previous" ? -1 : 1);
        return;
      }
      if (event.key !== "Tab") return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusable = [...dialog.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
      )];
      if (focusable.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === dialog || document.activeElement === first)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      previousFocus?.focus();
    };
  }, [items.length, navigate, applyZoom]);

  const loaded = loadedSources.has(current.src);
  const failed = failedSource === current.src;
  const retry = () => {
    setFailedSource(null);
    setLoadedSources((sources) => {
      const next = new Set(sources);
      next.delete(current.src);
      return next;
    });
    setAttempt((value) => value + 1);
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-3 backdrop-blur-sm sm:p-6"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div
        ref={dialogRef}
        role="dialog"
        data-work-preview={workPreview}
        aria-modal="true"
        aria-label={t("attach.previewAria", { name: current.name })}
        tabIndex={-1}
        className="animate-pop-in flex h-full max-h-[900px] w-full max-w-[1200px] flex-col overflow-hidden rounded-2xl border border-white/15 bg-black/70 shadow-2xl outline-none"
      >
        <header className="flex shrink-0 items-center justify-between gap-4 border-b border-white/10 bg-black/45 px-4 py-3">
          <div className="min-w-0">
            <div className="truncate text-[13px] font-medium text-white">{current.name}</div>
            <div className="text-[10.5px] text-white/50">
              {items.length > 1
                ? t("attach.position", { index: index + 1, count: items.length })
                : t("attach.imagePreview")}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {!current.media && <>
              <button
                type="button"
                onClick={() => applyZoom((value) => steppedZoom(value, -1))}
                disabled={zoom <= MIN_ZOOM}
                className="flex size-9 items-center justify-center rounded-lg text-white/65 hover:bg-white/10 hover:text-white disabled:opacity-35 disabled:hover:bg-transparent"
                aria-label={t("attach.zoomOut")}
                title={t("attach.zoomOut")}
              >
                <ZoomOut size={17} />
              </button>
              <button
                type="button"
                onClick={() => applyZoom(1)}
                className="min-w-12 rounded-lg px-1.5 py-1 text-[11.5px] tabular-nums text-white/65 hover:bg-white/10 hover:text-white"
                aria-label={t("attach.zoomReset")}
                title={t("attach.zoomReset")}
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                onClick={() => applyZoom((value) => steppedZoom(value, 1))}
                disabled={zoom >= MAX_ZOOM}
                className="flex size-9 items-center justify-center rounded-lg text-white/65 hover:bg-white/10 hover:text-white disabled:opacity-35 disabled:hover:bg-transparent"
                aria-label={t("attach.zoomIn")}
                title={t("attach.zoomIn")}
              >
                <ZoomIn size={17} />
              </button>
            </>}
            {!current.media && <CopyImageButton key={current.src} src={current.src} name={current.name} />}
            {current.downloadUrl && (
              <a
                href={current.downloadUrl}
                download={current.downloadName ?? canonicalDownloadFilename({
                  fallback: current.name,
                  source: current.downloadUrl,
                })}
                className="flex size-9 items-center justify-center rounded-lg text-white/65 hover:bg-white/10 hover:text-white"
                aria-label={t("attach.downloadAria", { name: current.name })}
                title={t("attach.download")}
              >
                <Download size={17} />
              </a>
            )}
            {current.openUrl && (
              <a
                href={current.openUrl}
                target="_blank"
                rel="noreferrer"
                className="flex size-9 items-center justify-center rounded-lg text-white/65 hover:bg-white/10 hover:text-white"
                aria-label={t("attach.openOriginalAria", { name: current.name })}
                title={t("attach.openOriginal")}
              >
                <ExternalLink size={17} />
              </a>
            )}
            <button
              onClick={onClose}
              className="flex size-9 items-center justify-center rounded-lg text-white/65 hover:bg-white/10 hover:text-white"
              aria-label={t("attach.close")}
            >
              <X size={19} />
            </button>
          </div>
        </header>
        <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-4 [container-type:size] sm:p-8">
          {current.media === "video" || current.media === "audio" ? (
            <div className="relative flex min-h-[160px] w-full items-center justify-center">
              {failed ? (
                <div className="flex flex-col items-center gap-3 text-center text-white/70" role="alert">
                  <p className="text-[13px]">{t(current.media === "video" ? "attach.videoUnavailable" : "attach.audioUnavailable")}</p>
                  {current.downloadUrl && (
                    <a href={current.downloadUrl} download={current.downloadName ?? current.name} className="flex items-center gap-2 rounded-lg border border-white/20 px-3 py-2 text-[13px] text-white hover:bg-white/10">
                      <Download size={15} aria-hidden="true" /> {t("attach.download")}
                    </a>
                  )}
                </div>
              ) : current.media === "video" ? (
                <video
                  key={current.src}
                  src={current.src}
                  controls
                  playsInline
                  preload="metadata"
                  className="max-h-[75vh] max-w-full rounded-lg"
                  aria-label={current.name}
                  onLoadedMetadata={() => setLoadedSources((sources) => new Set(sources).add(current.src))}
                  onCanPlay={() => setLoadedSources((sources) => new Set(sources).add(current.src))}
                  onError={() => setFailedSource(current.src)}
                />
              ) : (
                <audio
                  key={current.src}
                  src={current.src}
                  controls
                  preload="metadata"
                  className="w-full max-w-md"
                  aria-label={current.name}
                  onLoadedMetadata={() => setLoadedSources((sources) => new Set(sources).add(current.src))}
                  onCanPlay={() => setLoadedSources((sources) => new Set(sources).add(current.src))}
                  onError={() => setFailedSource(current.src)}
                />
              )}
              {!loaded && !failed && (
                <span role="status" className="pointer-events-none absolute flex items-center gap-2 rounded-full bg-black/70 px-3 py-2 text-[13px] text-white/75">
                  <LoaderCircle size={16} className="animate-spin motion-reduce:animate-none" /> {t("botPanel.files.previewLoading")}
                </span>
              )}
            </div>
          ) : <>
            {!loaded && !failed && (
              <div className="absolute inset-4 flex animate-pulse items-center justify-center rounded-xl bg-white/[0.055] sm:inset-8" role="status">
                <span className="flex items-center gap-2 text-[13px] text-white/55">
                  <LoaderCircle size={17} className="animate-spin" /> {t("attach.imageLoading")}
                </span>
              </div>
            )}
            {failed ? (
              <div className="flex flex-col items-center gap-3 text-white/60" role="alert">
                <ImageOff size={34} />
                <span className="text-[13px]">{t("attachment.imageFailed")}</span>
                <button
                  type="button"
                  onClick={retry}
                  className="flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 text-[12px] text-white hover:bg-white/15"
                >
                  <RotateCcw size={13} /> {t("chat.retry")}
                </button>
              </div>
            ) : (
              <OutsideImage
                sizing="contain"
                key={`${current.src}:${attempt}`}
                src={current.src}
                referrerPolicy={contentReferrerPolicy(current.src)}
                alt={current.name}
                draggable={false}
                onLoad={() => setLoadedSources((sources) => new Set(sources).add(current.src))}
                onError={() => setFailedSource(current.src)}
                onDoubleClick={() => applyZoom((value) => (value > 1 ? 1 : 2))}
                onWheel={(event) => {
                  if (!event.ctrlKey && !event.metaKey) return;
                  event.preventDefault();
                  applyZoom((value) => steppedZoom(value, event.deltaY < 0 ? 1 : -1));
                }}
                onPointerDown={(event) => {
                  if (zoom <= 1) return;
                  event.currentTarget.setPointerCapture?.(event.pointerId);
                  drag.current = { x: event.clientX, y: event.clientY, panX: pan.x, panY: pan.y };
                }}
                onPointerMove={(event) => {
                  const start = drag.current;
                  if (!start) return;
                  setPan({ x: start.panX + (event.clientX - start.x) / zoom, y: start.panY + (event.clientY - start.y) / zoom });
                }}
                onPointerUp={() => { drag.current = null; }}
                onPointerCancel={() => { drag.current = null; }}
                style={zoom !== 1 ? { transform: `scale(${zoom}) translate(${pan.x}px, ${pan.y}px)` } : undefined}
                className={cn(
                  "block max-h-full max-w-full rounded-lg object-contain shadow-2xl transition-[opacity,transform] duration-micro motion-reduce:transition-none",
                  zoom > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in",
                  loaded ? "opacity-100" : "opacity-0",
                )}
              />
            )}
            {items.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={() => navigate(-1)}
                  aria-label={t("attach.previous")}
                  className="absolute left-2 top-1/2 flex size-10 -translate-y-1/2 items-center justify-center rounded-full bg-black/55 text-white/80 backdrop-blur-sm hover:bg-black/75 hover:text-white sm:left-4"
                >
                  <ChevronLeft size={21} />
                </button>
                <button
                  type="button"
                  onClick={() => navigate(1)}
                  aria-label={t("attach.next")}
                  className="absolute right-2 top-1/2 flex size-10 -translate-y-1/2 items-center justify-center rounded-full bg-black/55 text-white/80 backdrop-blur-sm hover:bg-black/75 hover:text-white sm:right-4"
                >
                  <ChevronRight size={21} />
                </button>
              </>
            )}
          </>}
        </div>
      </div>
    </div>,
    document.body,
  );
}
