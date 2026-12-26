import { EventEmitter } from "node:events";
import { expect, it, vi } from "vitest";
import { attachPiRpc } from "./pi-send-rpc.ts";
import type { PiPrepared } from "./pi-turn-ctx.ts";

vi.mock("../procs.ts", () => ({ killCliTree: vi.fn() }));

it("keeps the length signal from a local model at settlement", () => {
  const emit = vi.fn();
  const ctx = attachPiRpc({
    deps: { emit, base: () => ({}), active: new Map() },
    child: { stdin: new EventEmitter() }, standby: true, turn: {},
    pending: new Map(), askTimers: new Set(), assistantText: "First,",
    endStopReason: "length",
  } as unknown as PiPrepared);
  ctx.finishRun();
  expect(emit).toHaveBeenCalledWith(expect.objectContaining({ type: "turn.completed", answerFailure: "cut" }));
});
