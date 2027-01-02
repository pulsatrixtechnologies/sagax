import { validArt, validPoints } from "../../shared/board-art.ts";
// The drawing several people and a bot share on one Page: the operations of
// shared/board-operations.ts, kept on disk and applied one request at a time.
//
// One file per Page, published-pages/<pageId>/board.json (0600), beside its
// versions and its live text: a deleted Page takes it along, and a backup
// leaves it out with the Page. Its bytes count in the Page's room (bytes()).
//
// Each operation names the version of the one shape it changes, so edits of
// different shapes both stay, and an edit of a shape changed or deleted
// meanwhile is a conflict. A deleted shape keeps its place in the file: a late
// edit, or a create with the same id, never brings it back.
//
// Read, apply and write run without an await, so two requests never
// interleave. A file that cannot be read refuses every edit and stays as it is.
import { existsSync, mkdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { applyBoardOperations, type BoardOperation, type BoardState } from "../../shared/board-operations.ts";
import { PAGE_STORE_DOC_ID } from "../../shared/page-capabilities.ts";
import { writeFileAtomic } from "../atomic.ts";
import { readAtRestTextSync } from "../encryption/content-at-rest.ts";
import type { PageLive } from "./page-live.ts";
import type { PageError, PageRecord } from "./page-record-types.ts";
import type { PublishedPages } from "./published-pages.ts";

/** What became of one operation. "outside": it named a shape the person had
 * not selected for the bot. */
export type BoardEditStatus = "applied" | "duplicate" | "conflict" | "outside";
export type BoardEdit = { ok: true; board: BoardState; statuses: BoardEditStatus[]; changed: boolean };

const PAGE_ID = /^[A-Za-z0-9_-]{8,40}$/;
const MISSING: PageError = { ok: false, status: 404, code: "not_found", error: "This page does not exist." };
const UNREADABLE: PageError = { ok: false, status: 409, code: "board_unreadable", error: "The drawing could not be read. Nothing was changed." };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isId = (value: unknown): value is string => typeof value === "string" && PAGE_STORE_DOC_ID.test(value);
/** Past the safe range a move could add up to a number JSON cannot keep. */
const isCoordinate = (value: unknown): value is number => typeof value === "number" && Math.abs(value) <= Number.MAX_SAFE_INTEGER;

function parseOperation(value: unknown): BoardOperation | null {
  if (!isRecord(value) || !isId(value.id) || !isId(value.shapeId)) return null;
  const { id, shapeId, kind, baseVersion } = value;
  if (kind === "create") {
    const art = value.art;
    if (art !== undefined && !validArt(art)) return null;
    return baseVersion === 0 && isCoordinate(value.x) && isCoordinate(value.y) ? { id, shapeId, kind, baseVersion, x: value.x, y: value.y, ...(art && { art }) } : null;
  }
  if (typeof baseVersion !== "number" || !Number.isSafeInteger(baseVersion) || baseVersion < 1) return null;
  if (kind === "reshape" && validPoints(value.points)) return { id, shapeId, kind, baseVersion, points: value.points };
  if (kind === "delete") return { id, shapeId, kind, baseVersion };
  return kind === "move" && isCoordinate(value.dx) && isCoordinate(value.dy) ? { id, shapeId, kind, baseVersion, dx: value.dx, dy: value.dy } : null;
}

/** The operations of a request, or null when one of them is not one. Pure. */
export function parseBoardOperations(value: unknown): BoardOperation[] | null {
  if (!Array.isArray(value)) return null;
  const operations = value.map(parseOperation);
  return operations.every((operation) => operation !== null) ? operations : null;
}

/** The drawing as an editor reads it: the shapes still on it. Pure. */
export function boardView(board: BoardState) {
  return { revision: board.revision, shapes: Object.fromEntries(Object.entries(board.shapes).filter(([, shape]) => shape !== null)) };
}

export class PageBoards {
  private readonly root: string;
  private readonly pages: Pick<PublishedPages, "get" | "room">;

  private readonly live: PageLive | undefined;

  /** `root`: the folder of the Pages' contents (published-pages). */
  constructor(root: string, pages: Pick<PublishedPages, "get" | "room">, live?: PageLive) {
    this.live = live;
    this.root = root;
    this.pages = pages;
  }

  private file(pageId: string): string {
    return join(this.root, pageId, "board.json");
  }

  bytes(pageId: string): number {
    return PAGE_ID.test(pageId) ? statSync(this.file(pageId), { throwIfNoEntry: false })?.size ?? 0 : 0;
  }

  /** The drawing, empty while nobody drew on the Page. */
  read(pageId: string): { ok: true; board: BoardState } | PageError {
    if (!PAGE_ID.test(pageId) || !this.pages.get(pageId)) return MISSING;
    if (!existsSync(this.file(pageId))) return { ok: true, board: { revision: 0, shapes: {}, applied: {} } };
    try {
      const board: unknown = JSON.parse(readAtRestTextSync(this.file(pageId)));
      if (isRecord(board) && typeof board.revision === "number" && isRecord(board.shapes) && isRecord(board.applied)) return { ok: true, board: board as unknown as BoardState };
    } catch { /* refused below: never an empty drawing in its place */ }
    return UNREADABLE;
  }

  /** A person's edits, in order. The right to edit is the caller's check. */
  edit(pageId: string, operations: readonly BoardOperation[], actor?: string): BoardEdit | PageError {
    const page = this.pages.get(pageId);
    const current = this.read(pageId);
    if (!page || !current.ok) return current.ok ? MISSING : current;
    const { board, statuses } = applyBoardOperations(current.board, operations);
    const changed = board !== current.board;
    const refused = changed ? this.save(page, board) : null;
    if (refused) return refused;
    if (changed && this.live) {
      const ids = operations.filter((op, i) => op.kind === "move" && statuses[i] === "applied").map(op => op.shapeId);
      this.live.boardChanged(page, actor && ids.length ? { movedBy: actor, ids } : undefined);
    }
    return { ok: true, board, statuses, changed };
  }

  /** A bot's edits, held to the shapes the person selected when they asked:
   * any other shape, a new one included, stays as it is. `selection` comes
   * from the person's request, never from the bot. */
  editSelection(pageId: string, selection: readonly string[], operations: readonly BoardOperation[], actor?: string): BoardEdit | PageError {
    const selected = new Set(selection);
    const insideOps = operations.filter(operation => selected.has(operation.shapeId));
    const current = this.read(pageId);
    if (!current.ok) return current;
    // A review is one decision. A stale stroke invalidates the whole preview.
    if (insideOps.some(op => op.kind === "create") || applyBoardOperations(current.board, insideOps).statuses.includes("conflict")) {
      return { ...current, changed: false, statuses: operations.map(op => selected.has(op.shapeId) ? "conflict" : "outside") };
    }
    const result = this.edit(pageId, insideOps, actor);
    if (!result.ok) return result;
    const inside = result.statuses.values();
    return { ...result, statuses: operations.map((operation) => selected.has(operation.shapeId) ? inside.next().value! : "outside") };
  }

  private save(page: PageRecord, board: BoardState): PageError | null {
    const json = JSON.stringify(board);
    const full = this.pages.room({ pageId: page.id, botId: page.botId, bytes: Buffer.byteLength(json) - this.bytes(page.id),
      ...(page.ownerId ? { ownerId: page.ownerId } : {}) });
    if (full) return full;
    mkdirSync(join(this.root, page.id), { recursive: true, mode: 0o700 });
    writeFileAtomic(this.file(page.id), json, { mode: 0o600 });
    return null;
  }
}
