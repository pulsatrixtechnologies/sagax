import { useState, type PointerEvent } from "react";
import { MousePointer2 } from "lucide-react";
import type { Point, Art } from "../../../shared/board-art";
import type { BoardOperation } from "../../../shared/board-operations";
import type { useBoard } from "./use-board";
import { bounds, enclosed, pathPoints, position } from "./board-geometry";
import { BoardArt, Stroke } from "./BoardArt";

export type Tool = "select" | "draw" | "move" | "shape" | "text" | "annotate";
type Drag = { start: Point; points: Point[]; target?: string; version?: number; parent?: string };
export const uid = () => crypto.randomUUID();

export function BoardCanvas({ board, tool, ids, zoom, select, create, edit, text, locked }: {
  board: ReturnType<typeof useBoard>; tool: Tool; ids: string[]; zoom: number;
  select(ids: string[]): void; create(art: Art, x: number, y: number): void;
  edit(op: BoardOperation): void; text: string; locked: boolean;
}) {
  const [drag, setDrag] = useState<Drag>();
  const [pan, setPan] = useState<Point>([0,0]);
  const { shapes } = board;
  function location(e: PointerEvent<SVGSVGElement>): Point {
    const p = new DOMPoint(e.clientX,e.clientY).matrixTransform(e.currentTarget.getScreenCTM()!.inverse());
    return [Math.round(p.x),Math.round(p.y)];
  }
  function down(e: PointerEvent<SVGSVGElement>) {
    if (locked || !e.isPrimary || e.button !== 0) return;
    const start = location(e);
    const target = (e.target as Element).closest("[data-shape]")?.getAttribute("data-shape") ?? undefined;
    const parent = Object.keys(shapes).reverse().find(id => {
      const { art, x, y } = shapes[id]!;
      return art?.type === "image" && start[0]>=x && start[0]<=x+704 && start[1]>=y && start[1]<=y+art.height;
    });
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ start, points: [start], target, parent, version: target ? shapes[target]?.version : undefined });
  }
  function move(e: PointerEvent<SVGSVGElement>) {
    if (!e.isPrimary) return;
    const p = location(e);
    board.point(p);
    if (!drag) return;
    const free = tool === "draw" || tool === "annotate";
    setDrag({ ...drag, points: free ? [...drag.points.slice(0,4095),p] : [drag.start,p] });
  }
  function up(e: PointerEvent<SVGSVGElement>) {
    if (!drag || !e.isPrimary) return;
    setDrag(undefined);
    const { start, target, version, parent } = drag;
    const end = location(e);
    const dx = end[0]-start[0], dy = end[1]-start[1];
    if (tool === "move") {
      if (target && version) edit({ id: uid(), shapeId: target, baseVersion: version, kind: "move", dx, dy });
      else setPan(([x,y]) => [x-dx,y-dy]);
    } else if (tool === "select") {
      if (target && shapes[target]?.art?.type === "stroke" && Math.hypot(dx,dy)<6) {
        select(e.shiftKey ? [...new Set([...ids,target])] : [target]);
      } else select(enclosed(shapes,start,end));
    } else if (tool === "text") {
      const image = parent ? shapes[parent] : undefined;
      if (text.trim()) create({ type: "text", text, parent }, start[0]-(image?.x ?? 0), start[1]-(image?.y ?? 0));
    } else {
      const image = tool === "annotate" && parent ? shapes[parent] : undefined;
      if (tool === "annotate" && !image) return;
      const points: Point[] = tool === "shape" ? [[0,0],[dx,0],[dx,dy],[0,dy],[0,0]]
        : [...drag.points.slice(0,4095),end].map(([x,y]) => [x-start[0],y-start[1]]);
      create({ type: "stroke", points, ...(image && { parent }) }, start[0]-(image?.x ?? 0), start[1]-(image?.y ?? 0));
    }
  }
  const selected = drag && tool === "select" ? drag.points : pathPoints(shapes,ids);
  const box = selected.length ? bounds(selected,drag ? 0 : 30) : null;
  const last = drag?.points.at(-1);
  const view = [pan[0]+352*(1-1/zoom),pan[1]+240*(1-1/zoom),704/zoom,480/zoom];
  const moving = drag?.target && shapes[drag.target];
  const offset = moving && last && drag ? position(moving,shapes) : null;
  return <svg data-board-canvas="" className="block aspect-[704/480] w-full touch-none select-none rounded-2xl"
    style={{ cursor: tool === "move" ? "grab" : "crosshair" }} viewBox={view.join(" ")}
    onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDrag(undefined)}>
    <BoardArt shapes={shapes} />
    <g pointerEvents="none">
      {drag && (tool === "draw" || tool === "annotate") && <Stroke points={drag.points} note={tool === "annotate"} />}
      {drag && tool === "shape" && <rect {...bounds(drag.points)} fill="none" stroke="#5541c8" strokeWidth={9} />}
      {drag && last && tool === "move" && offset && <circle cx={offset[0]+last[0]-drag.start[0]} cy={offset[1]+last[1]-drag.start[1]} r={8} fill="currentColor" />}
      {box && <g fill="white" stroke="#1264cf" strokeWidth={2.5}>
        <rect {...box} fill="none" strokeDasharray="9 5" />
        {[0,1].flatMap(i => [0,1].map(j => <rect key={i*2+j} x={box.x+i*box.width-6} y={box.y+j*box.height-6} width={12} height={12} />))}
      </g>}
      {board.people.map(person => {
        const p = board.pointers[person.id];
        return p && <g key={person.id} transform={`translate(${p[0]} ${p[1]})`}>
          <MousePointer2 size={38} fill="#106853" color="white" />
          <rect x={24} y={28} rx={14} width={100} height={40} fill="#106853" />
          <text x={74} y={55} textAnchor="middle" fill="white" fontSize={23}>{person.name.slice(0,8)}</text>
        </g>;
      })}
    </g>
  </svg>;
}
