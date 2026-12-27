import { randomUUID } from "node:crypto";
import { validPoints } from "../../shared/board-art.ts";
// The drawing people share on one Page (server/pages/page-board.ts).
//
//   GET    /api/pages/:id/board   { revision, shapes }
//   POST   /api/pages/:id/board   { operations } applied in order: the drawing
//                                 after them, and one status per operation
//
// Who may edit the Page (pageMayEdit, as for its source and its writing
// session) reads and changes its drawing; anyone else gets the 404 of a
// missing Page. An accepted edit tells every open editor to read it again
// (event board of GET /api/pages/:id/live).
//
// These edits reach every shape, so they are a person's: a bot acting for
// them reads the drawing here, and changes only the shapes they selected
// (PageBoards.editSelection).
import { BOT_ACT_ROUTE_HEADER } from "../../shared/agent-tool-headers.ts";
import { boardView, parseBoardOperations } from "../pages/page-board.ts";
import { pageMayEdit } from "../pages/published-page-access.ts";
import { pageViewerOf, type ExtrasContext } from "./published-page-extras.ts";
import type { PublishedPageRouteDeps } from "./published-page-types.ts";
import { PASS } from "./table.ts";

export async function handlePageBoard(deps: PublishedPageRouteDeps, ctx: ExtrasContext, path: string): Promise<typeof PASS | void> {
  const { req, res, method, auth, json, readBody } = ctx;
  const match = (method === "GET" && /^\/api\/pages\/([\w-]+)\/board$/.exec(path))
    || (method === "POST" && /^\/api\/pages\/([\w-]+)\/board$/.exec(path));
  if (!match || !deps.boards) return PASS;
  const pageId = match[1]!;
  const mayEdit = () => {
    const page = deps.pages.get(pageId);
    return Boolean(page && pageMayEdit(page, pageViewerOf(deps, auth)) && deps.ownerActive?.(page) !== false);
  };
  const missing = () => json(res, 404, { error: "This page does not exist.", code: "not_found" });
  if (!mayEdit()) return missing();
  const viewer = pageViewerOf(deps, auth);
  const me = viewer.principalId ?? "local";
  const room = "board:" + pageId;
  if (method === "GET" && req.headers.accept === "text/event-stream" && deps.live) {
    const name = deps.names?.([me])[me] ?? "";
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", "x-accel-buffering": "no" });
    const leave = deps.live.join(room, { id: me, name }, res);
    if (!leave) { res.end(); return; }
    req.on("close", leave);
    res.on("close", leave);
    return;
  }
  if (method === "GET") {
    const read = deps.boards.read(pageId);
    return read.ok ? json(res, 200, req.url?.includes("?editor=1")
      ? { ...boardView(read.board), me, bot: deps.boardBot?.(viewer)?.name } : boardView(read.board)) : json(res, read.status, { error: read.error, code: read.code });
  }
  if (req.headers[BOT_ACT_ROUTE_HEADER] !== undefined) return json(res, 403, { error: "A bot changes only the shapes the person selected.", code: "selection_only" });
  const body = await readBody(req) as Record<string, unknown> | null;
  // an editor removed while the body was arriving changes nothing
  if (!mayEdit()) return missing();
  if (validPoints(body?.cursor) && body.cursor.length === 1) {
    deps.live?.point(room, me, body.cursor[0]!);
    return json(res, 200, { ok: true });
  }
  const selection = Array.isArray(body?.selection) && body.selection.every(id => typeof id === "string")
    ? [...new Set<string>(body.selection)] : undefined;
  if (body?.selection !== undefined && !selection) return json(res, 400, { error: "Invalid selection." });
  if (typeof body?.request === "string") {
    const read = deps.boards.read(pageId);
    if (!read.ok) return json(res, read.status, { error: read.error });
    const shapes = selection?.map(id => read.board.shapes[id]);
    const points = shapes?.map(shape => shape?.art?.type === "stroke" ? shape.art.points : null);
    if (!selection?.length || !shapes || !points || points.includes(null) || !body.request.trim()) {
      return json(res, 409, { error: "Select existing strokes." });
    }
    const bot = deps.boardBot?.(viewer);
    if (!bot) return json(res, 503, { error: "No bot available." });
    try {
      const answer = await bot.ask([
        "Edit the following polylines. Return only a JSON array of polylines in the same order.",
        "Each polyline is an array of local [x,y] pixel pairs, y increases down. Keep endpoints unless asked.",
        JSON.stringify(points), body.request,
      ].join("\n"));
      if (!mayEdit()) return missing();
      const lines: unknown = JSON.parse(answer.trim().replace(/^```(?:json)?|```$/g, ""));
      if (Array.isArray(lines) && lines.length === selection.length && lines.every(validPoints)) {
        return json(res, 200, { operations: selection.map((shapeId, i) => ({
          id: randomUUID(), kind: "reshape", shapeId, baseVersion: shapes[i]!.version, points: lines[i],
        })) });
      }
    } catch { /* A failed preview never edits the drawing. */ }
    return json(res, 502, { error: "No valid drawing proposal." });
  }
  const operations = parseBoardOperations(body?.operations);
  if (!operations) return json(res, 400, { error: "Send { operations: [{ id, kind: create, move or delete, shapeId, baseVersion, x and y, or dx and dy }] }.", code: "bad_body" });
  const result = selection ? deps.boards.editSelection(pageId, selection, operations) : deps.boards.edit(pageId, operations);
  if (!result.ok) return json(res, result.status, { error: result.error, code: result.code });
  if (result.changed) {
    deps.live?.boardChanged(pageId);
    const ids = operations.filter((op,i) => op.kind === "move" && result.statuses[i] === "applied").map(op => op.shapeId);
    deps.live?.boardChanged(room, ids.length ? { movedBy: me, ids } : undefined);
  }
  return json(res, 200, { ...boardView(result.board), statuses: result.statuses });
}
