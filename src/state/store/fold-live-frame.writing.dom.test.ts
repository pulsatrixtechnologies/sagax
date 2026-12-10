// @vitest-environment happy-dom
// D-20261209-004: the writing.phases runtime event reaches the live bubble's
// store, and the turn's start and end take it away again.
import { describe, expect, it } from "vitest";

import { resetWritingLive, useWritingLive } from "@/lib/writing-live";
import type { ServerFrame } from "../../../shared/wire";
import { foldLiveFrame, type FoldLiveFrameCtx } from "./fold-live-frame";
import { initialState } from "./model";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ctx = (): FoldLiveFrameCtx => ({
  rawDispatch: () => {}, dispatch: () => {}, stateRef: { current: initialState },
  clearStream: () => {}, flushDeltas: () => {}, deltaBuffer: { push: () => {} },
  withTaskWrites: (bot) => bot, botPatchQueue: { overlayFor: () => ({}), cancel: () => {} },
  showThreadsRef: { current: false }, refreshInstancesPeripheral: () => {},
});
const runtime = (event: Record<string, unknown>) => ({ kind: "runtime", event: { eventId: "e", provider: "p", threadId: "th", createdAt: "", ...event } }) as unknown as ServerFrame;

describe("folding writing.phases", () => {
  it("keeps the phases until the turn ends", () => {
    resetWritingLive();
    const seen: Array<string | undefined> = [];
    function Probe() { seen.push(useWritingLive("th")?.phases.map((phase) => phase.state).join(",")); return null; }
    const host = document.createElement("div");
    const root = createRoot(host);
    act(() => root.render(createElement(Probe)));
    act(() => foldLiveFrame(runtime({ type: "writing.phases", phases: [{ label: "A", state: "active" }, { label: "B", state: "waiting" }] }), ctx()));
    expect(seen.at(-1)).toBe("active,waiting");
    act(() => foldLiveFrame(runtime({ type: "turn.completed", ok: true }), ctx()));
    expect(seen.at(-1)).toBeUndefined();
    act(() => foldLiveFrame(runtime({ type: "writing.phases", phases: [{ label: "A", state: "active" }, { label: "B", state: "waiting" }] }), ctx()));
    act(() => foldLiveFrame(runtime({ type: "turn.started" }), ctx()));
    expect(seen.at(-1)).toBeUndefined();
    act(() => root.unmount());
  });

  it.each([
    ["stopped by the person", { ok: false, stopReason: "interrupted" }],
    ["cancelled", { ok: false, stopReason: "cancelled" }],
    ["failed", { ok: false, stopReason: "error" }],
    ["failed with no reason given", { ok: false }],
  ])("clears the phases when the turn completes not ok: %s", (_name, ending) => {
    resetWritingLive();
    const seen: Array<string | undefined> = [];
    function Probe() { seen.push(useWritingLive("th")?.phases.map((phase) => phase.state).join(",")); return null; }
    const host = document.createElement("div");
    const root = createRoot(host);
    act(() => root.render(createElement(Probe)));
    act(() => foldLiveFrame(runtime({ type: "writing.phases", phases: [{ label: "A", state: "done", durationMs: 4000 }, { label: "B", state: "active" }] }), ctx()));
    expect(seen.at(-1)).toBe("done,active");
    // another conversation's turn ending leaves these alone
    act(() => foldLiveFrame(runtime({ type: "turn.completed", threadId: "th_other", ...ending }), ctx()));
    expect(seen.at(-1)).toBe("done,active");
    act(() => foldLiveFrame(runtime({ type: "turn.completed", ...ending }), ctx()));
    expect(seen.at(-1)).toBeUndefined();
    act(() => root.unmount());
  });
});
