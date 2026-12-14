// The writing session of one Page (GET /api/pages/:id/session).
//
// The socket rides the same upgrade gate as the other signed-in sockets:
// the request is authenticated before it reaches here. Who may write is
// pageMayEdit, the same door as the editor's save. Anyone else gets the
// same 404 as a missing Page, and no byte of the document. The Page's
// person, and nobody else, may DELETE the live files when the log cannot
// be read.
//
// Frames: a text welcome ({ type, id, name, writers }), then binary Yjs
// updates. A caret is { type: "caret", anchor, head } or anchor null. The
// name on a caret is the display name the reader's bar already resolves.
// The client does not choose it. Two connections of one person are two
// carets with that same name.
import type { IncomingMessage } from "node:http";
import type { Socket } from "node:net";
import { WebSocketServer, type WebSocket } from "ws";

import { isSameOrigin } from "../auth/request-auth.ts";
import { pageMayEdit, pageOwnedBy } from "../pages/published-page-access.ts";
import type { PageSessionJoin } from "../pages/page-session.ts";
import { PAGE_LIMITS } from "../../shared/published-pages.ts";
import type { PublishedPageRouteDeps } from "./published-page-types.ts";
import { pageViewerOf } from "./published-page-extras.ts";
import { PASS, type RouteContext } from "./table.ts";

export const PAGE_SESSION_ROUTE = /^\/api\/pages\/([\w-]+)\/session$/;

function matchPageSession(method: string, path: string) {
  if (method !== "GET" && method !== "DELETE") return null;
  return PAGE_SESSION_ROUTE.exec(path);
}

export function isPageSessionPath(path: string): boolean {
  return matchPageSession("GET", path) !== null;
}


type Upgrade = { socket: Socket; head: Buffer; release(): void };
let upgradeOf: (req: IncomingMessage) => Upgrade | undefined = () => undefined;

/** The desktop viewer holds the pending upgrade. Bound once the viewer exists. */
export function bindPageSessionUpgrade(lookup: (req: IncomingMessage) => Upgrade | undefined): void {
  upgradeOf = lookup;
}

const sockets = new WebSocketServer({
  noServer: true,
  perMessageDeflate: false,
  maxPayload: PAGE_LIMITS.contentBytes + 64 * 1024,
});

function writerName(deps: PublishedPageRouteDeps, principalId: string | undefined): string {
  const name = deps.personName?.(principalId ?? "owner") ?? "";
  return name.replace(/[\r\n]/g, " ").trim().slice(0, 120);
}

function handshake(req: IncomingMessage): { key: string } | { status: number; error: string } {
  if (!isSameOrigin(req)) return { status: 403, error: "forbidden" };
  const key = req.headers["sec-websocket-key"];
  if (req.headers.upgrade?.toLowerCase() !== "websocket" || req.headers["sec-websocket-version"] !== "13"
    || typeof key !== "string" || !/^[A-Za-z0-9+/]{22}==$/.test(key)) {
    return { status: 400, error: "Invalid WebSocket handshake" };
  }
  return { key };
}

function serve(ws: WebSocket, joined: PageSessionJoin): void {
  let left = false;
  const leave = () => {
    if (left) return;
    left = true;
    void joined.leave();
  };
  joined.listen({
    update: (update) => { if (ws.readyState === ws.OPEN) ws.send(update); },
    writers: (writers) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type: "writers", writers })); },
    error: (error) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type: "error", code: error.code, error: error.error })); },
    close: () => { try { ws.close(); } catch { /* already closed */ } },
  });
  ws.on("message", (data, isBinary) => {
    const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
    if (isBinary) {
      void joined.push(new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength));
      return;
    }
    let parsed: unknown;
    try { parsed = JSON.parse(buffer.toString("utf8")); } catch { return; }
    if (!parsed || typeof parsed !== "object") return;
    const body = parsed as { type?: unknown; anchor?: unknown; head?: unknown };
    if (body.type !== "caret") return;
    if (body.anchor === null) {
      void joined.move(null);
      return;
    }
    if (typeof body.anchor === "number" && typeof body.head === "number") void joined.move({ anchor: body.anchor, head: body.head });
  });
  ws.on("close", leave);
  ws.on("error", leave);
  ws.send(JSON.stringify({ type: "welcome", id: joined.id, name: joined.name, writers: joined.writers }));
  ws.send(joined.state);
}

export async function handlePageSession(
  deps: PublishedPageRouteDeps,
  ctx: Pick<RouteContext, "req" | "res" | "method" | "auth" | "json">,
  path: string,
): Promise<typeof PASS | void> {
  const match = matchPageSession(ctx.method, path);
  if (!match || !deps.sessions) return PASS;
  const { req, res, auth, json } = ctx;
  const page = deps.pages.get(match[1]!);
  const viewer = pageViewerOf(deps, auth);
  const owned = Boolean(page && pageOwnedBy(page, viewer));
  const mayEdit = Boolean(page && pageMayEdit(page, viewer));
  if (!page || !mayEdit || (page.conversationOnly && deps.ownerActive?.(page) === false)) {
    return json(res, 404, { error: "This page does not exist.", code: "not_found" });
  }
  if (ctx.method === "DELETE") {
    if (!owned) return json(res, 404, { error: "This page does not exist.", code: "not_found" });
    const cleared = await deps.sessions.clear(page.id);
    return cleared.ok ? json(res, 200, { ok: true }) : json(res, cleared.status, { error: cleared.error, code: cleared.code });
  }
  const upgrade = upgradeOf(req);
  if (!upgrade) return json(res, 426, { error: "WebSocket upgrade required" });
  const shake = handshake(req);
  if ("status" in shake) return json(res, shake.status, { error: shake.error });
  const by = viewer.principalId;
  // the connection carries the same reader the door above read: a removal
  // of that person closes their connections, whoever they are signed in as
  const joined = await deps.sessions.join(page.id, { name: writerName(deps, by), ...(by ? { by } : {}), viewer });
  if (!joined.ok) return json(res, joined.status, { error: joined.error, code: joined.code });
  try {
    const { socket, head } = upgrade;
    upgrade.release();
    res.detachSocket(socket);
    sockets.handleUpgrade(req, socket, head, (ws) => serve(ws, joined.joined));
  } catch {
    await joined.joined.leave();
    if (!res.headersSent) json(res, 500, { error: "The session could not be opened.", code: "live_persist" });
  }
}
