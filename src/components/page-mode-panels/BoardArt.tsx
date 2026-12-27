import type { Point } from "../../../shared/board-art";
import { bounds, pathPoints, position, type Shapes } from "./board-geometry";
import type { Proposal } from "./use-board";

export function Stroke({ points, note }: { points: Point[]; note?: boolean }) {
  return <><polyline points={points.join(" ")} fill="none" stroke={note ? "#bc3825" : "#5541c8"}
    strokeWidth={note ? 5 : 9} strokeLinecap="round" strokeLinejoin="round" />
    {!note && points.length > 1 && [points[0]!,points.at(-1)!].map(([x,y],i) => <circle key={i} cx={x} cy={y} r={12} fill="white" stroke="#5541c8" strokeWidth={7}/>)}
  </>;
}

export function BoardArt({ shapes, ids, proposal }: { shapes: Shapes; ids?: string[]; proposal?: Proposal }) {
  return Object.entries(shapes).sort(([,a],[,b]) => Number(b.art?.type === "image") - Number(a.art?.type === "image")).map(([id,shape]) => {
    const { art } = shape;
    const [x,y] = position(shape, shapes);
    if (ids && art?.type !== "image" && !ids.includes(id)) return null;
    const points = proposal?.find(op => op.shapeId === id)?.points;
    return <g key={id} data-shape={id} transform={`translate(${x} ${y})`}>
      {art?.type === "image" ? <image width={704} height={art.height} href={art.src} /> :
        art?.type === "text" ? <text fontSize={26} fill={art.parent ? "#bc3825" : "currentColor"} fontStyle={art.parent ? "italic" : undefined} fontWeight={600}>{art.text}</text> :
        art?.type === "stroke" ? <Stroke points={points ?? art.points} note={!!art.parent} /> :
        <circle r={8} fill="currentColor" />}
    </g>;
  });
}

export function Preview({ shapes, ids, proposal, after }: { shapes: Shapes; ids: string[]; proposal: Proposal; after: boolean }) {
  const all = pathPoints(shapes, ids);
  for (const op of proposal) {
    const shape = shapes[op.shapeId]!;
    const [x,y] = position(shape, shapes);
    for (const [a,b] of op.points) all.push([x+a,y+b]);
  }
  const { x,y,width,height } = bounds(all, 35);
  const fit = Math.max(width, height*1.9);
  return <svg className="w-full rounded-xl bg-hover" style={{ aspectRatio: "1.9" }} viewBox={[x+(width-fit)/2,y+(height-fit/1.9)/2,fit,fit/1.9].join(" ")}>
    <BoardArt shapes={shapes} ids={ids} proposal={after ? proposal : undefined} />
  </svg>;
}
