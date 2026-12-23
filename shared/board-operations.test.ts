import { describe, expect, it } from "vitest";

import { applyBoardOperation, applyBoardOperations, type BoardState } from "./board-operations.ts";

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

it("moves 200 shapes without copying the entire drawing for every move", () => {
  const initial: BoardState = { revision: 0, shapes: {}, applied: {} };
  const moves = Array.from({ length: 200 }, (_, i) => {
    const shapeId = String(i);
    initial.shapes[shapeId] = { version: 1, x: i, y: 0 };
    return { ...right, shapeId, id: `move-${i}` };
  });
  const { board, statuses } = applyBoardOperations(initial, moves);
  expect(statuses).toEqual(Array(200).fill("applied"));
  expect(board.revision).toBe(200);
  for (const { shapeId } of moves) {
    expect(board.shapes[shapeId]).toEqual({ version: 2, x: Number(shapeId) + 4, y: 0 });
    expect(initial.shapes[shapeId]).toEqual({ version: 1, x: Number(shapeId), y: 0 });
  }
  expect(initial.applied).toEqual({});
  expect(applyBoardOperations(board, moves).board).toBe(board);
});

it("matches sequential edits across retries, conflicts and deletions", () => {
  const initial = drawing();
  const edits = [
    right, right, { ...right, id: "stale" }, up,
    { kind: "delete", baseVersion: 2, shapeId: "box", id: "remove" },
    { kind: "create", baseVersion: 0, shapeId: "__proto__", id: "__proto__", x: 1, y: 2 },
  ] as const;
  const batch = applyBoardOperations(initial, edits);
  expect(batch.statuses).toEqual(["applied", "duplicate", "conflict", "applied", "applied", "applied"]);
  expect(batch.board).toEqual(edits.reduce((board, op) => applyBoardOperation(board, op).board, initial));
  // A "__proto__" id must land as an own property and stay deduplicated, not hijack the prototype.
  expect(Object.hasOwn(batch.board.shapes, "__proto__")).toBe(true);
  expect(applyBoardOperation(batch.board, edits[5]).status).toBe("duplicate");
  expect(initial).toEqual(drawing());
});
