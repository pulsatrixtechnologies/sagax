import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Bot, ImagePlus, Move, Pencil, Redo2, Scan, Shapes, Type, Undo2, Users, ZoomIn, ZoomOut, type LucideIcon } from "lucide-react";
import { t } from "@/lib/i18n";
import type { Art } from "../../../shared/board-art";
import type { BoardOperation } from "../../../shared/board-operations";
import { useUiZoneProps } from "../ui-customize/UiCustomizeMode";
import { BoardItems } from "./BoardItems";
import { BoardReview } from "./BoardReview";
import { BoardCanvas, uid, type Tool } from "./BoardCanvas";
import { useBoard, type Proposal } from "./use-board";

async function readImage(file: File): Promise<Art> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  canvas.width = Math.min(bitmap.width,1408);
  canvas.height = Math.round(canvas.width*bitmap.height/bitmap.width);
  canvas.getContext("2d")!.drawImage(bitmap,0,0,canvas.width,canvas.height);
  bitmap.close();
  return { type: "image", name: file.name.replace(/\.[^.]+$/, ""), height: 704*canvas.height/canvas.width, src: canvas.toDataURL("image/webp",0.85) };
}

export function PageBoard({ pageId, title, close }: { pageId: string; title: string; close(): void }) {
  const board = useBoard(pageId);
  const { shapes, people, bot } = board;
  const [tool, setTool] = useState<Tool>("select");
  const [ids, select] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [request, setRequest] = useState("");
  const [proposal, setProposal] = useState<Proposal>();
  const [waiting, setWaiting] = useState(false);
  const [members, setMembers] = useState(false);
  const [zoom, setZoom] = useState(1);
  const input = useRef<HTMLInputElement>(null);
  const boardRoot = useRef<HTMLDivElement>(null);
  const [past, setPast] = useState<BoardOperation[]>([]);
  const [future, setFuture] = useState<BoardOperation[]>([]);
  const entries = Object.values(shapes);
  const image = entries.slice().reverse().find(s => s.art?.type === "image")?.art;
  const linked = entries.some(s => s.art?.type !== "image" && s.art?.parent);
  const empty = board.revision >= 0 && !entries.length && tool === "select";
  const stale = proposal?.some(op => shapes[op.shapeId]?.version !== op.baseVersion) ?? false;
  const moved = board.move?.ids?.some(id => ids.includes(id))
    ? people.find(person => person.id === board.move?.movedBy)?.name : undefined;
  const locked = waiting || !!proposal;
  const count = ids.length === 1 ? t("pages.board.one") : t("pages.board.many",{n:ids.length});
  const pick = () => input.current?.click();
  useEffect(() => {
    const previous = document.activeElement;
    boardRoot.current?.focus({ preventScroll: true });
    return () => { if (previous instanceof HTMLElement) previous.focus({ preventScroll: true }); };
  }, []);
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") { e.stopPropagation(); close(); }
    }
    window.addEventListener("keydown",escape,true);
    return () => window.removeEventListener("keydown",escape,true);
  },[close]);
  async function edit(op: BoardOperation, undo = false, redo = false) {
    const old = shapes[op.shapeId];
    const result = await board.save([op]);
    if (!result) return;
    const baseVersion = result.shapes[op.shapeId]?.version ?? 0;
    const id = uid(), shapeId = op.shapeId;
    const inverse: BoardOperation = op.kind === "create" ? { id, shapeId, kind: "delete", baseVersion }
      : op.kind === "move" ? { ...op, id, baseVersion, dx: -op.dx, dy: -op.dy }
      : { id, shapeId: uid(), kind: "create", baseVersion: 0, x: old!.x, y: old!.y, art: old!.art };
    // Local undo advances a shape version too. Keep subsequent undo steps
    // tied to that version so another editor's intervening change still wins.
    const advance = (step: BoardOperation): BoardOperation => {
      if (step.kind === "create") {
        const art = step.art;
        if (inverse.kind === "create" && art && art.type !== "image" && art.parent === shapeId) {
          return { ...step, art: { ...art, parent: inverse.shapeId } };
        }
        return step;
      }
      if (step.shapeId !== shapeId) return step;
      return { ...step, shapeId: inverse.shapeId, baseVersion: baseVersion || 1 };
    };
    setPast(list => undo ? list.slice(0,-1).map(advance) : [...list.map(advance),inverse]);
    setFuture(list => undo ? [...list.map(advance),inverse] : redo ? list.slice(0,-1).map(advance) : []);
    select([]);
  }
  function create(art: Art,x: number,y: number) {
    void edit({ id:uid(), shapeId:uid(), baseVersion:0, kind:"create", art,x,y });
  }
  async function ask() {
    setWaiting(true);
    try { setProposal((await board.ask(ids,request)).operations); }
    catch { board.setFailed(true); }
    finally { setWaiting(false); }
  }
  function reject() { setProposal(undefined); select([]); setTool("select"); }
  async function accept() {
    if (!proposal || stale || waiting) return;
    setWaiting(true);
    if (await board.save(proposal,ids)) {
      setPast(list => list.filter(step => !ids.includes(step.shapeId)));
      setFuture([]);
      reject();
      setRequest("");
    }
    setWaiting(false);
  }
  function choose(next: Tool) { setTool(next); select([]); }
  const icon = (Icon: LucideIcon, label: string, click: () => void, active?: boolean) =>
    <button className="ui-icon-button size-11 shrink-0 rounded-lg aria-pressed:bg-[#2464bf] aria-pressed:text-white"
      title={label} aria-label={label} aria-pressed={active} onClick={click}><Icon size={19}/></button>;
  const add = <button className="ui-button ui-button-primary" onClick={pick}><ImagePlus size={16}/>{t("pages.board.image")}</button>;
  return createPortal(<div {...useUiZoneProps("drawing")} ref={boardRoot} tabIndex={-1} data-page-board="" role="region" aria-label={t("pages.board.open")}
    className="fixed inset-0 z-[100] flex outline-none flex-col bg-app text-[13px] text-ink">
    <header className="relative flex h-14 shrink-0 items-center gap-3 border-b border-pane-edge px-3 sm:h-[60px]">
      <BoardItems items={{
        back: icon(ArrowLeft,t("breadcrumb.back"),close),
        title: <h1 className="min-w-0 flex-1 truncate text-base font-semibold">{title}</h1>,
        people: !!people.length && <span className="max-w-[23%] truncate"><span className="mr-2 inline-block size-2.5 rounded-full bg-[#2fad87]"/>{people.map(p=>p.name).join(", ")}</span>,
        bot: bot && <span className="flex max-w-[24%] items-center gap-2"><Bot size={17}/><span className="truncate">{bot}</span></span>,
        members: icon(Users,t("pages.board.people"),()=>setMembers(!members)),
      }}/>
      {members && <div className="absolute top-full right-3 z-10 max-h-48 overflow-auto rounded-xl bg-raised p-3 shadow-lg">
        <strong>{t("pages.board.people")}</strong>{people.map(p=><p key={p.id}>{p.name}</p>)}{bot && <p>{bot}</p>}
      </div>}
    </header>
    <input ref={input} type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={async e=>{
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file) return;
      try {
        const art = await readImage(file);
        if (art.type === "image") { create(art,0,(480-art.height)/2); choose("select"); }
      } catch { board.setFailed(true); }
    }}/>
    <div className="flex min-h-0 flex-1 max-sm:flex-col">
      <main className="relative flex min-h-0 min-w-0 flex-1 flex-col items-center justify-center-safe gap-3 overflow-auto p-5"
        style={{backgroundImage:"radial-gradient(color-mix(in srgb,var(--color-ink) 14%,transparent) 1px,transparent 1px)",backgroundSize:"21px 21px"}}>
        {board.failed && <div role="alert" className="absolute top-2 z-10 rounded-xl bg-raised p-3">
          <BoardItems items={{error:t("pages.board.error"),retry:<button className="ui-button" onClick={board.retry}>{t("pages.panel.retry")}</button>}}/>
        </div>}
        {empty ? <section className="flex flex-col items-center gap-3 rounded-xl border border-pane-edge bg-raised p-8 text-center">
          <BoardItems items={{empty:<><Pencil size={20}/><strong>{t("pages.board.empty")}</strong></>,hint:<p className="max-w-60 text-ink-secondary">{t("pages.board.hint")}</p>}}/>
          <div className="flex flex-wrap justify-center gap-2">
            <BoardItems items={{draw:<button className="ui-button" onClick={()=>choose("draw")}><Pencil size={16}/>{t("screenMarks.tool.pen")}</button>, image:add}}/>
          </div>
        </section> : board.revision >= 0 && <>
          <BoardItems items={{tools:<div inert={locked} className="flex max-w-full shrink-0 items-center gap-0.5 overflow-x-auto rounded-xl border border-pane-edge bg-raised p-1 shadow-md max-sm:max-w-[282px] max-sm:[scrollbar-width:none] sm:absolute sm:top-5">
            <BoardItems items={{
              select:icon(Scan,t("sidebar.select.start"),()=>choose("select"),tool==="select"),
              draw:icon(Pencil,t("screenMarks.tool.pen"),()=>choose("draw"),tool==="draw"),
              shape:icon(Shapes,t("pages.board.shape"),()=>choose("shape"),tool==="shape"),
              text:icon(Type,t("approval.fact.text"),()=>choose("text"),tool==="text"),
              image:icon(ImagePlus,t("pages.board.image"),pick),
              undo:!!past.length && icon(Undo2,t("common.undo"),()=>void edit(past.at(-1)!,true)),
              redo:!!future.length && icon(Redo2,t("pages.board.redo"),()=>void edit(future.at(-1)!,false,true)),
              move:icon(Move,t("memoryManager.move"),()=>choose("move"),tool==="move"),
            }}/>
          </div>}}/>
          {tool==="text" && <BoardItems items={{text:<input className="rounded-lg bg-raised p-2" placeholder={t("approval.fact.text")} maxLength={500} value={text} onChange={e=>setText(e.target.value)}/>}}/>}
          <section className="flex w-full max-w-[704px] flex-col gap-2 sm:mt-16" style={{maxWidth:ids.length && !proposal ? "min(704px, max(300px, calc((100dvh - 385px)*1.466)))" : "min(704px, max(300px, calc((100dvh - 260px)*1.466)))"}}>
            <BoardItems items={{
              caption:image?.type==="image" && <p className="flex items-center gap-1 truncate text-ink-secondary"><ImagePlus size={16}/>{image.name}{linked && " · "+t("pages.board.linked")}</p>,
              canvas:<BoardCanvas {...{board,tool,ids,zoom,select,create,edit,text,locked}}/>,
            }}/>
            <div className="flex items-center justify-between">
              <BoardItems items={{
                selection:!!ids.length && <span className="flex items-center gap-2"><Scan size={15}/>{count}</span>,
                annotate:image && <button className={locked ? "ui-button ml-auto max-sm:hidden" : "ui-button ml-auto"} aria-pressed={tool==="annotate"} onClick={()=>{ if (!waiting) { reject(); choose("annotate"); } }}><Pencil size={15}/>{t("pages.board.annotate")}</button>,
              }}/>
            </div>
          </section>
          {ids.length>0 && !proposal && bot && <div className="flex w-full max-w-[704px] flex-wrap justify-center gap-2">
            <BoardItems items={{
              request:<textarea className="field-sizing-content min-h-14 max-h-36 w-full rounded-xl border border-pane-edge bg-raised p-2" aria-label={t("pages.board.request")} placeholder={t("pages.board.request")} value={request} disabled={waiting} onChange={e=>setRequest(e.target.value)}/>,
              ask:<button disabled={waiting||!request.trim()} className="ui-button ui-button-primary" onClick={ask}><Bot size={16}/>{t("pages.board.ask",{name:bot})}</button>,
            }}/>
          </div>}
          <BoardItems items={{zoom:<div className="absolute bottom-3 left-3 flex items-center max-sm:hidden">
            <BoardItems items={{out:icon(ZoomOut,t("canvas.zoomOut"),()=>setZoom(Math.max(.25,zoom-.25))),
              scale:<button onClick={()=>setZoom(1)}>{Math.round(zoom*100)} %</button>,
              in:icon(ZoomIn,t("canvas.zoomIn"),()=>setZoom(Math.min(4,zoom+.25)))}}/>
          </div>}}/>
        </>}
      </main>
      {proposal && <BoardReview {...{shapes,proposal,request,stale,accept,reject,moved}} name={bot ?? t("pages.board.bot")}/>}
    </div>
  </div>,document.body);
}
