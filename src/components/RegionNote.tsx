import { useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import { FileText, Globe, Scan } from "lucide-react";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { t } from "@/lib/i18n";
import { framePoint, type Point } from "@/lib/screen-marks";
import { composeMessage, imageAttachmentFromFile } from "@/lib/composer-attachments";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import type { BrowserFrame } from "./BrowserViewport";
import { ViewerDialog } from "./ViewerDialog";

type Target = { botId: string; threadId: string };
type Source = Target & { title: string; file: boolean; snapshot?: () => string };
type Selection = { start: Point; end: Point };
const pill = "rounded-full bg-ink px-4 py-2 text-sm font-medium text-raised";

export function BrowserRegionNote({ bot, frame, title }: {
  bot: { id: string; threadId: string }; frame: BrowserFrame | null; title: string;
}) {
  if (!useInterfaceLayout().regionNotes) return null;
  return <RegionButton file={false} title={title} botId={bot.id} threadId={bot.threadId}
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
  return <RegionButton file title={name + " · " + t("pdf.pageLabel", { page })} botId={botId} threadId={threadId}
    snapshot={canvas?.closest("[data-pdf-page]")?.getAttribute("data-pdf-page") === String(page) && canvas.dataset.rendered
      ? () => canvas.toDataURL() : undefined} />;
}

type Frozen = Target & { src: string; title: string; file: boolean };

function RegionButton({ snapshot, ...source }: Source) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [frozen, setFrozen] = useState<Frozen | null>(null);
  const label = t(source.file ? "regionNote.file" : "regionNote.browser");
  return <>
    {snapshot && <button type="button" ref={trigger} title={label} aria-label={label}
      className={pill + " flex shrink-0 items-center gap-2"} onClick={() => setFrozen({ ...source, src: snapshot() })}>
      <Scan size={16} /><span className="max-lg:hidden">{label}</span>
    </button>}
    {frozen && <ViewerDialog title={frozen.title} onClose={() => setFrozen(null)} returnFocus={trigger.current}
      bodyClassName="overflow-auto bg-inset p-4 sm:p-8">
      <RegionEditor source={frozen} onSent={() => setFrozen(null)} />
    </ViewerDialog>}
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

function RegionEditor({ source, onSent }: { source: Frozen; onSent: () => void }) {
  const dispatch = useStoreDispatch();
  const image = useRef<HTMLImageElement>(null);
  const [selection, select] = useState<Selection | null>(null);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const Icon = source.file ? FileText : Globe;
  const label = t(source.file ? "regionNote.file" : "regionNote.browser");
  const valid = selection && selection.start.x !== selection.end.x && selection.start.y !== selection.end.y;
  const send = async () => {
    if (!selection || !valid || !image.current || !note.trim() || sending) return;
    setSending(true);
    setError("");
    try {
      const attachment = await imageAttachmentFromFile(await crop(image.current, selection));
      if (!attachment) throw new Error("image");
      dispatch({ type: "send", botId: source.botId, threadId: source.threadId,
        text: composeMessage(source.title + "\n" + note.trim(), [attachment]), onSent,
        onError: () => { setSending(false); setError(t("screenMarks.error.send")); return true; } });
    } catch {
      setSending(false);
      setError(t("screenMarks.error.image"));
    }
  };
  return <div className="mx-auto max-w-[760px] text-ink">
    <div className="mb-6 flex items-center gap-3">
      <Icon size={18} /><strong className="truncate">{source.title}</strong>
      {!sending && <button type="button" className={pill + " ml-auto flex shrink-0 items-center gap-2"}
        onClick={() => select(null)}><Scan size={16} />{label}</button>}
    </div>
    <div className="rounded-2xl bg-raised p-7 shadow-sm">
      <RegionImage src={source.src} image={image} selection={selection} select={select} locked={sending}
        onError={() => setError(t("screenMarks.error.image"))} />
    </div>
    <div className="mt-5 rounded-2xl bg-raised p-5 shadow-sm">
      <p role="status" className="mb-2 text-sm font-medium text-ink-secondary">
        {valid ? t("regionNote.selected") + " · " + source.title : t("regionNote.hint")}
      </p>
      {valid && <textarea className="block w-full resize-none bg-transparent" rows={2} value={note} readOnly={sending}
        aria-label={t("screenMarks.note")} placeholder={t("screenMarks.note")} onChange={event => setNote(event.target.value)} />}
      {error && <p role="alert" className="text-danger">{error}</p>}
      {sending ? <p role="status">{t("screenMarks.sending")}</p> : valid && note.trim() &&
        <button type="button" className={pill + " ml-auto mt-4 block"} onClick={() => void send()}>{t("screenMarks.send")}</button>}
    </div>
  </div>;
}

function RegionImage({ src, image, selection, select, locked, onError }: {
  src: string; image: RefObject<HTMLImageElement | null>; selection: Selection | null;
  select: (selection: Selection | null) => void; locked: boolean; onError: () => void;
}) {
  const drag = useRef<{ id: number; start: Point } | null>(null);
  const point = (e: PointerEvent) => framePoint(e.currentTarget.getBoundingClientRect(), e.clientX, e.clientY);
  const move = (e: PointerEvent) => {
    const end = point(e);
    if (drag.current?.id === e.pointerId && end && !locked) select({ start: drag.current.start, end });
  };
  const { start, end } = selection ?? {};
  return <div className="relative mx-auto w-fit max-w-full touch-none select-none cursor-crosshair"
    onPointerDown={e => {
      const start = point(e);
      if (!start || locked || !e.isPrimary || e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { id: e.pointerId, start };
      select(null);
    }}
    onPointerMove={move} onPointerUp={e => { move(e); drag.current = null; }}
    onPointerCancel={() => { drag.current = null; select(null); }}>
    <img ref={image} alt={t("screenMarks.overlay")} draggable={false} src={src} onError={onError}
      className="block max-h-[58dvh] max-w-full" />
    {start && end && <div className="pointer-events-none absolute rounded-xl ring-2 ring-focus outline outline-1 outline-offset-2 outline-raised" style={{
      left: Math.min(start.x, end.x) * 100 + "%", top: Math.min(start.y, end.y) * 100 + "%",
      width: Math.abs(start.x - end.x) * 100 + "%", height: Math.abs(start.y - end.y) * 100 + "%",
    }} />}
  </div>;
}
