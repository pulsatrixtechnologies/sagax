// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { Proposal } from "./use-board";
import { useBoard } from "./use-board";

const api = vi.hoisted(() => vi.fn());
vi.mock("@/state/store", () => ({ api }));

it.each(["open", "online", "retry"])("resends the original selection once on %s after a lost reply", async recovery => {
  const streams: EventTarget[] = [];
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("EventSource", class extends EventTarget {
    constructor() { super(); streams.push(this); }
    close() {}
  });
  const root = createRoot(document.createElement("div"));
  let board!: ReturnType<typeof useBoard>;
  function Harness() { board = useBoard("drawing"); return null; }
  const writes: string[] = [];
  api.mockReset().mockRejectedValueOnce(new TypeError("offline")).mockImplementation(async (_, init) => {
    if (!init.body) return { revision: 1, shapes: {} };
    writes.push(init.body);
    if (writes.length === 1) throw new TypeError("offline");
    return { revision: 3, shapes: {}, statuses: ["duplicate"] };
  });
  try {
    await act(async () => root.render(createElement(Harness)));
    const operations: Proposal = [{ kind: "reshape", id: "op", shapeId: "line", baseVersion: 1, points: [[0,0],[1,1]] }];
    await act(async () => {
      void board.save(operations, ["line"]);
    });
    expect(board.failed).toBe(true);
    await act(async () => {
      if (recovery === "retry") board.retry();
      else {
        const target = recovery === "open" ? streams.at(-1)! : window;
        target.dispatchEvent(new Event(recovery));
        target.dispatchEvent(new Event(recovery));
      }
    });
    const body = JSON.stringify({ operations, selection: ["line"] });
    expect(writes).toEqual([body, body]);
    expect(board.revision).toBe(3);
    expect(board.failed).toBe(false);
    // A lost create reply can come back after a collaborator moved the
    // shape. Do not arm Undo to delete the collaborator's newer version.
    api.mockResolvedValueOnce({ revision: 5, shapes: { box: { version: 2, x: 4, y: 0 } }, statuses: ["duplicate"] });
    await act(async () => {
      expect(await board.save([{ kind: "create", id: "draw", shapeId: "box", baseVersion: 0, x: 0, y: 0 }])).toBeNull();
    });
    expect(board.shapes.box?.version).toBe(2);
    api.mockRejectedValueOnce(Object.assign(new Error("revoked"), { status: 404 }));
    await act(async () => { expect(await board.save(operations, ["line"])).toBeNull(); });
    await act(async () => { streams.at(-1)!.dispatchEvent(new Event("open")); });
    expect(writes).toHaveLength(2);
    expect(board.failed).toBe(true);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
