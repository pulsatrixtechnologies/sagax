import { describe, expect, it } from "vitest";

import { applyBoardOperation, type BoardState } from "./board-operations.ts";

function drawing(): BoardState {
  const empty: BoardState = { revision: 0, shapes: {}, applied: {} };
  const box = applyBoardOperation(empty, {
    id: "first", kind: "create", shapeId: "box", baseVersion: 0, x: 10, y: 20,
  });
  return applyBoardOperation(box.board, {
    id: "second", kind: "create", shapeId: "arrow", baseVersion: 0, x: 0, y: 5,
  }).board;
}

const right = { id: "editor-1", kind: "move", shapeId: "box", baseVersion: 1, dx: 4, dy: 0 } as const;
const up = { id: "editor-2", kind: "move", shapeId: "arrow", baseVersion: 1, dx: 0, dy: -3 } as const;

describe("board operations", () => {
  it("keeps both independent moves in either order and ignores retries after reload", () => {
    for (const [first, second] of [[right, up], [up, right]] as const) {
      const initial = drawing();
      const once = applyBoardOperation(initial, first);
      const twice = applyBoardOperation(once.board, second);
      expect([once.status, twice.status]).toEqual(["applied", "applied"]);
      expect(initial).toEqual(drawing());
      const restored: BoardState = JSON.parse(JSON.stringify(twice.board));
      expect(restored.revision).toBe(4);
      expect(restored.shapes).toEqual({
        box: { version: 2, x: 14, y: 20 },
        arrow: { version: 2, x: 0, y: 2 },
      });
      expect(applyBoardOperation(restored, first)).toEqual({ status: "duplicate", board: restored });
    }
  });

  it("reports a competing move on the same version as a conflict", () => {
    const { board } = applyBoardOperation(drawing(), right);
    expect(applyBoardOperation(board, { ...right, id: "other", dx: 8 })).toEqual({ status: "conflict", board });
    expect(applyBoardOperation(board, { ...right, dx: 8 })).toEqual({ status: "conflict", board });
  });

  it("keeps a deletion when the assistant replies late", () => {
    const removed = applyBoardOperation(drawing(), { kind: "delete", id: "remove", shapeId: "box", baseVersion: 1 });
    expect(removed.status).toBe("applied");
    const board: BoardState = JSON.parse(JSON.stringify(removed.board));
    expect(board.shapes.box).toBeNull();
    expect(applyBoardOperation(board, { ...right, id: "assistant" })).toEqual({ status: "conflict", board });
    expect(applyBoardOperation(board, {
      kind: "create", id: "late", shapeId: "box", baseVersion: 0, x: 10, y: 20,
    })).toEqual({ status: "conflict", board });
  });
});
