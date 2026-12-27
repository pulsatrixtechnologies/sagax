import type { Art, Point } from "./board-art.ts";
type Position = { x: number; y: number };
export type BoardShape = Position & { art?: Art; version: number };

export type BoardOperation = { id: string; shapeId: string } & (
  | ({ kind: "create"; baseVersion: 0; art?: Art } & Position)
  | { kind: "reshape"; baseVersion: number; points: Point[] }
  | { kind: "move"; baseVersion: number; dx: number; dy: number }
  | { kind: "delete"; baseVersion: number }
);

export interface BoardState {
  revision: number;
  // A null entry reserves a deleted shape's identity across reloads.
  shapes: Record<string, BoardShape | null>;
  applied: Record<string, BoardOperation>;
}

function sameOperation(a: BoardOperation, b: BoardOperation): boolean {
  if (a.shapeId !== b.shapeId || a.baseVersion !== b.baseVersion) return false;
  switch (a.kind) {
    case "create": return b.kind === "create" && a.x === b.x && a.y === b.y && JSON.stringify(a.art) === JSON.stringify(b.art);
    case "reshape": return b.kind === "reshape" && JSON.stringify(a.points) === JSON.stringify(b.points);
    case "move": return b.kind === "move" && a.dx === b.dx && a.dy === b.dy;
    case "delete": return b.kind === "delete";
  }
}

type OperationResult = {
  status: "applied" | "duplicate" | "conflict";
  board: BoardState;
};

/** Only the target shape must still match. The board revision counts accepted edits. */
export function applyBoardOperation(board: BoardState, op: BoardOperation): OperationResult {
  return apply(board, op, board);
}

/** Apply edits in order. A retry or conflict leaves later independent edits eligible. */
export function applyBoardOperations(initial: BoardState, operations: readonly BoardOperation[]) {
  let board = initial;
  const statuses = operations.map((op) => {
    const result = apply(board, op, initial);
    board = result.board;
    return result.status;
  });
  return { board, statuses };
}

function apply(board: BoardState, op: BoardOperation, initial: BoardState): OperationResult {
  const { id, shapeId } = op;
  if (Object.hasOwn(board.applied, id)) {
    return { status: sameOperation(board.applied[id]!, op) ? "duplicate" : "conflict", board };
  }

  const current = Object.hasOwn(board.shapes, shapeId) ? board.shapes[shapeId] : undefined;
  let next: BoardShape | null;
  if (op.kind === "create") {
    if (current !== undefined) return { status: "conflict", board };
    next = { version: 1, x: op.x, y: op.y, ...(op.art && { art: op.art }) };
  } else {
    if (!current || current.version !== op.baseVersion) return { status: "conflict", board };
    if (op.kind === "reshape") {
      if (current.art?.type !== "stroke") return { status: "conflict", board };
      next = { ...current, version: current.version + 1, art: { ...current.art, points: op.points } };
    } else next = op.kind === "delete" ? null : {
      ...current,
      version: current.version + 1,
      x: current.x + op.dx,
      y: current.y + op.dy,
    };
  }

  // Copy on the first accepted edit only. Later edits own both tables.
  if (board === initial) {
    board = { revision: board.revision, shapes: { ...board.shapes }, applied: { ...board.applied } };
  }
  // Preserve computed-property semantics even for IDs such as "__proto__".
  Object.defineProperty(board.shapes, shapeId, { value: next, writable: true, enumerable: true, configurable: true });
  Object.defineProperty(board.applied, id, { value: { ...op }, writable: true, enumerable: true, configurable: true });
  board.revision++;
  return { status: "applied", board };
}
