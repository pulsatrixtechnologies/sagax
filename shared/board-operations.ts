type Position = { x: number; y: number };
type BoardShape = Position & { version: number };

export type BoardOperation = { id: string; shapeId: string } & (
  | ({ kind: "create"; baseVersion: 0 } & Position)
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
    case "create": return b.kind === "create" && a.x === b.x && a.y === b.y;
    case "move": return b.kind === "move" && a.dx === b.dx && a.dy === b.dy;
    case "delete": return b.kind === "delete";
  }
}

/** Only the target shape must still match. The board revision counts accepted edits. */
export function applyBoardOperation(board: BoardState, op: BoardOperation): {
  status: "applied" | "duplicate" | "conflict";
  board: BoardState;
} {
  const { id, shapeId } = op;
  if (Object.hasOwn(board.applied, id)) {
    return { status: sameOperation(board.applied[id]!, op) ? "duplicate" : "conflict", board };
  }

  const current = Object.hasOwn(board.shapes, shapeId) ? board.shapes[shapeId] : undefined;
  let next: BoardShape | null;
  if (op.kind === "create") {
    if (current !== undefined) return { status: "conflict", board };
    next = { version: 1, x: op.x, y: op.y };
  } else {
    if (!current || current.version !== op.baseVersion) return { status: "conflict", board };
    next = op.kind === "delete" ? null : {
      ...current,
      version: current.version + 1,
      x: current.x + op.dx,
      y: current.y + op.dy,
    };
  }

  return {
    status: "applied",
    board: {
      revision: board.revision + 1,
      shapes: { ...board.shapes, [shapeId]: next },
      applied: { ...board.applied, [id]: { ...op } },
    },
  };
}
