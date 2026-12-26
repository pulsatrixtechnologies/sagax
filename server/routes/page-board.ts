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
  if (method === "GET") {
    const read = deps.boards.read(pageId);
    return read.ok ? json(res, 200, boardView(read.board)) : json(res, read.status, { error: read.error, code: read.code });
  }
  if (req.headers[BOT_ACT_ROUTE_HEADER] !== undefined) return json(res, 403, { error: "A bot changes only the shapes the person selected.", code: "selection_only" });
  const body = await readBody(req) as Record<string, unknown> | null;
  // an editor removed while the body was arriving changes nothing
  if (!mayEdit()) return missing();
  const operations = parseBoardOperations(body?.operations);
  if (!operations) return json(res, 400, { error: "Send { operations: [{ id, kind: create, move or delete, shapeId, baseVersion, x and y, or dx and dy }] }.", code: "bad_body" });
  const result = deps.boards.edit(pageId, operations);
  if (!result.ok) return json(res, result.status, { error: result.error, code: result.code });
  if (result.changed) deps.live?.boardChanged(pageId);
  return json(res, 200, { ...boardView(result.board), statuses: result.statuses });
}
