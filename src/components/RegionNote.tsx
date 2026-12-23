import { useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import { Maximize, Scan, ZoomIn, ZoomOut } from "lucide-react";
import { useDotsWorn } from "@/lib/dots-appearance";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { t } from "@/lib/i18n";
import { PDF_ZOOM_MAX, PDF_ZOOM_MIN, pdfZoomStep } from "@/lib/pdf-view";
import { framePoint, type Point } from "@/lib/screen-marks";
import { composeMessage, imageAttachmentFromFile } from "@/lib/composer-attachments";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import type { BrowserFrame } from "./BrowserViewport";
import { ViewerDialog } from "./ViewerDialog";

type Target = { botId: string; threadId: string };
type Source = Target & { title: string; file: boolean; tool?: string; url?: string; snapshot?: () => string };
type Selection = { start: Point; end: Point };
const pill = "rounded-full bg-ink px-4 py-2 text-sm font-medium text-raised";

export function BrowserRegionNote({ bot, frame, title, tool, url }: {
  bot: { id: string; threadId: string }; frame: BrowserFrame | null; title: string; tool?: string; url?: string;
}) {
  if (!useInterfaceLayout().regionNotes) return null;
  return <RegionButton file={false} tool={tool} url={url} title={title} botId={bot.id} threadId={bot.threadId}
    snapshot={frame?.data ? () => `data:image/${frame.format === "png" ? "png" : "jpeg"};base64,${frame.data}` : undefined} />;
}

type PdfProps = { root: RefObject<HTMLElement | null>; page: number; name: string; threadId: string };

export function PdfRegionNote(props: PdfProps) {
  return useInterfaceLayout().regionNotes ? <PageButton {...props} /> : null;
}

function PageButton({ root, page, name, threadId }: PdfProps) {
  const botId = useStoreSelector(state => state.bots.find(bot =>
    bot.threadId === threadId || bot.tasks?.some(task => task.threadId === threadId))?.id);
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const container = root.current;
    if (!container) return;
    const update = () => setCanvas(container.querySelector<HTMLCanvasElement>(`[data-pdf-page="${page}"] canvas[data-rendered]`));
    const observer = new MutationObserver(update);
    observer.observe(container, { subtree: true, attributes: true, attributeFilter: ["data-rendered"] });
    update();
    return () => observer.disconnect();
  }, [root, page]);
  if (!botId) return null;
  return <RegionButton file title={[name.trim(), t("pdf.pageLabel", { page })].filter(Boolean).join(" · ")} botId={botId} threadId={threadId}
    snapshot={canvas?.closest("[data-pdf-page]")?.getAttribute("data-pdf-page") === String(page) && canvas.dataset.rendered
      ? () => canvas.toDataURL() : undefined} />;
}

type Frozen = Omit<Source, "snapshot" | "tool"> & { src: string };

function RegionButton({ snapshot, tool, ...source }: Source) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [frozen, setFrozen] = useState<Frozen | null>(null);
  const [open, setOpen] = useState(false);
  const label = t(source.file ? "regionNote.file" : "regionNote.browser");
  return <>
    {snapshot && <button type="button" ref={trigger} title={label} aria-label={label}
      aria-haspopup="dialog" aria-expanded={open}
      className={tool ? tool + " shrink-0" : pill + " flex shrink-0 items-center gap-2"}
      onClick={() => {
        if (!frozen) setFrozen({ ...source, src: snapshot() });
        setOpen(true);
      }}>
      <Scan size={16} />{!tool && <span className="max-lg:hidden">{label}</span>}
    </button>}
    {frozen && <RegionEditor source={frozen} open={open} trigger={trigger.current}
      onClose={() => setOpen(false)} onDiscard={() => { setFrozen(null); setOpen(false); }} />}
  </>;
}

export function pixelBounds({ start, end }: Selection, width: number, height: number) {
  const x = Math.floor(Math.min(start.x, end.x) * width);
  const y = Math.floor(Math.min(start.y, end.y) * height);
  return { x, y, w: Math.ceil(Math.max(start.x, end.x) * width) - x, h: Math.ceil(Math.max(start.y, end.y) * height) - y };
}

async function crop(image: HTMLImageElement, selection: Selection) {
  const { x, y, w, h } = pixelBounds(selection, image.naturalWidth, image.naturalHeight);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("canvas");
  context.drawImage(image, x, y, w, h, 0, 0, w, h);
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("crop");
  return new File([blob], "region.png", { type: "image/png" });
}

function RegionEditor({ source, open, trigger, onClose, onDiscard }: {
  source: Frozen; open: boolean; trigger: HTMLElement | null; onClose: () => void; onDiscard: () => void;
}) {
  const busy = useStoreSelector(state => state.bots.find(bot => bot.id === source.botId)?.busy);
  const dispatch = useStoreDispatch();
  const image = useRef<HTMLImageElement>(null);
  const dotsPdf = useDotsWorn() && source.file;
  const [zoom, setZoom] = useState(1);
  const [selection, select] = useState<Selection | null>(null);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const upload = useRef<AbortController | null>(null);
  // A masked browser or a different page unmounts this editor.
  useEffect(() => () => upload.current?.abort(), []);
  const field = useRef<HTMLTextAreaElement>(null);
  const valid = selection && selection.start.x !== selection.end.x && selection.start.y !== selection.end.y;
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    if (open && valid && !dragging) field.current?.focus({ preventScroll: true });
  }, [open, valid, dragging]);
  // Keep the exact frame with a draft until its page changes or delivery succeeds.
  if (!open) return null;
  const send = async () => {
    if (!selection || !valid || !image.current || !note.trim() || sending) return;
    const controller = new AbortController();
    upload.current = controller;
    const { signal } = controller;
    setSending(true);
    setError("");
    let failure: "regionNote.error.image" | "regionNote.error.upload" = "regionNote.error.image";
    try {
      const file = await crop(image.current, selection);
      signal.throwIfAborted();
      failure = "regionNote.error.upload";
      const attachment = await imageAttachmentFromFile(file, undefined, { signal });
      signal.throwIfAborted();
      if (!attachment) throw new Error("image");
      const context = [source.title, source.url !== source.title && source.url].filter(Boolean).join("\n");
      dispatch({ type: "send", botId: source.botId, threadId: source.threadId,
        ...(busy ? { busyMode: "steer" as const } : {}),
        text: composeMessage(context + "\n" + note.trim(), [attachment]), onSent: onDiscard,
        onError: () => { setSending(false); setError(t("regionNote.error.send")); return true; } });
    } catch (cause) {
      if (signal.aborted) return;
      setSending(false);
      setError(t((cause as { status?: number })?.status === 413 ? "regionNote.error.large" : failure));
    }
  };
  return <ViewerDialog title={source.title} returnFocus={trigger}
    onClose={() => { setDragging(false); if (note || sending) onClose(); else onDiscard(); }}
    actions={<>
      {dotsPdf && <>
        <button type="button" className="table-action" disabled={zoom === PDF_ZOOM_MIN}
          aria-label={t("viewer.zoomOut")} title={t("viewer.zoomOut")} onClick={() => setZoom(pdfZoomStep(zoom, -1))}><ZoomOut size={15} /></button>
        <span className="text-xs tabular-nums">{Math.round(zoom * 100)}%</span>
        <button type="button" className="table-action" disabled={zoom === PDF_ZOOM_MAX}
          aria-label={t("viewer.zoomIn")} title={t("viewer.zoomIn")} onClick={() => setZoom(pdfZoomStep(zoom, 1))}><ZoomIn size={15} /></button>
        <button type="button" className="table-action" aria-label={t("viewer.fit")} title={t("viewer.fit")}
          onClick={() => setZoom(1)}><Maximize size={15} /></button>
      </>}
      <button type="button" disabled={sending} className={pill}
        onClick={() => {
          setError("");
          select(valid ? null : { start: { x: 0, y: 0 }, end: { x: 1, y: 1 } });
        }}>{t(valid ? "regionNote.restart" : "regionNote.whole")}</button>
    </>}
    bodyClassName="overflow-auto bg-inset p-4">
    <div className="mx-auto flex h-full max-w-[760px] flex-col gap-4 text-ink">
      <div className={`min-h-24 flex-1 rounded-2xl bg-raised p-4 shadow-sm [container-type:size]${dotsPdf ? " flex overflow-auto" : ""}`}>
        <RegionImage zoom={dotsPdf ? zoom : undefined} src={source.src} image={image} selection={selection} select={select} setDragging={setDragging} locked={sending}
          onError={() => setError(t("regionNote.error.image"))} />
      </div>
      <div className="min-h-44 shrink-0 rounded-2xl bg-raised p-5 shadow-sm">
        <p role="status" className="mb-2 truncate text-sm font-medium text-ink-secondary">
          {valid ? t("regionNote.selected") + (dotsPdf ? "" : " · " + source.title) : t("regionNote.hint")}
        </p>
        {valid && <textarea ref={field} onKeyDown={event => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.stopPropagation();
            void send();
          }
        }} className="block w-full resize-none bg-transparent" rows={2} value={note} readOnly={sending}
          aria-label={t("screenMarks.note")} placeholder={t("screenMarks.note")} onChange={event => setNote(event.target.value)} />}
        {error && <p role="alert" className="text-danger">{error}</p>}
        {sending ? <p role="status">{t("screenMarks.sending")}</p> : valid && note.trim() &&
          <button type="button" className={pill + " ml-auto mt-4 block"} onClick={() => void send()}>{t("screenMarks.send")}</button>}
      </div>
    </div>
  </ViewerDialog>;
}

function RegionImage({ zoom, src, image, selection, select, setDragging, locked, onError }: {
  zoom?: number; src: string; image: RefObject<HTMLImageElement | null>; selection: Selection | null;
  select: (selection: Selection | null) => void; setDragging: (value: boolean) => void; locked: boolean; onError: () => void;
}) {
  const [aspect, setAspect] = useState(1);
  const drag = useRef<{ id: number; start: Point } | null>(null);
  const point = (e: PointerEvent) => framePoint(e.currentTarget.getBoundingClientRect(), e.clientX, e.clientY);
  const move = (e: PointerEvent) => {
    const end = point(e);
    if (drag.current?.id === e.pointerId && end && !locked) select({ start: drag.current.start, end });
  };
  const { start, end } = selection ?? {};
  return <div className={`relative w-fit touch-none select-none cursor-crosshair ${zoom ? "m-auto shrink-0" : "mx-auto top-1/2 -translate-y-1/2 max-w-full"}`}
    onPointerDown={e => {
      const start = point(e);
      if (!start || locked || !e.isPrimary || e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragging(true);
      drag.current = { id: e.pointerId, start };
      select(null);
    }}
    onPointerMove={move} onPointerUp={e => { if (drag.current?.id !== e.pointerId) return; move(e); drag.current = null; setDragging(false); }}
    onPointerCancel={() => { drag.current = null; setDragging(false); select(null); }}>
    <img ref={image} alt={t("regionNote.hint")} draggable={false} src={src} onError={onError}
      onLoad={({ currentTarget }) => setAspect(currentTarget.naturalWidth / currentTarget.naturalHeight)}
      className={zoom ? "block max-w-none shadow-sm ring-1 ring-hairline" : "block max-h-[100cqh] max-w-full"}
      style={zoom ? { width: `min(${100 * zoom}cqw, ${100 * aspect * zoom}cqh)` } : undefined} />
    {start && end && <div className="pointer-events-none absolute rounded-xl ring-2 ring-focus outline outline-1 outline-offset-2 outline-raised" style={{
      left: Math.min(start.x, end.x) * 100 + "%", top: Math.min(start.y, end.y) * 100 + "%",
      width: Math.abs(start.x - end.x) * 100 + "%", height: Math.abs(start.y - end.y) * 100 + "%",
    }} />}
  </div>;
}
