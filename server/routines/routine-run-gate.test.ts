import { describe, expect, it, vi } from "vitest";
import { createRunGate } from "./routine-run-gate.ts";

describe("createRunGate", () => {
  it("holds a run while prepare works, then lets it through once", async () => {
    let finish!: (reason: string | null) => void;
    let settled = 0;
    const gate = createRunGate<{ id: string; slow?: true }>(
      (run) => (run.slow ? new Promise((resolve) => { finish = resolve; }) : null),
      () => { settled++; },
    );
    expect(gate.hold({ id: "a" })).toBe(false);
    expect(gate.hold({ id: "b", slow: true })).toBe(true);
    expect(gate.hold({ id: "b", slow: true })).toBe(true);
    expect(gate.waiting("b")).toBe(true);
    finish(null);
    await vi.waitFor(() => expect(settled).toBe(1));
    expect(gate.hold({ id: "b", slow: true })).toBe(false);
    expect(gate.waiting("b")).toBe(false);
  });

  it("returns why a run cannot start, once", async () => {
    let settled = 0;
    const gate = createRunGate<{ id: string }>(
      () => Promise.reject(new Error("lookup failed")),
      () => { settled++; },
    );
    expect(gate.hold({ id: "x" })).toBe(true);
    await vi.waitFor(() => expect(settled).toBe(1));
    // reject becomes null via catch(() => null)
    expect(gate.hold({ id: "x" })).toBe(false);
  });

  it("aborts cancelled holds on sweep and forgets their stale reason", async () => {
    const signals = new Map<string, AbortSignal>();
    const finish = new Map<string, (reason: string | null) => void>();
    let settled = 0;
    const gate = createRunGate<{ id: string }>(
      (run, signal) => {
        signals.set(run.id, signal);
        return new Promise((resolve) => finish.set(run.id, resolve));
      },
      () => { settled++; },
    );
    expect(gate.hold({ id: "cancelled" })).toBe(true);
    expect(gate.hold({ id: "waiting" })).toBe(true);
    gate.sweep((id) => id === "waiting");
    expect(signals.get("cancelled")?.aborted).toBe(true);
    expect(signals.get("waiting")?.aborted).toBe(false);
    expect(gate.waiting("cancelled")).toBe(false);
    finish.get("cancelled")!("its computer did not answer");
    await Promise.resolve();
    expect(settled).toBe(0);
    expect(gate.hold({ id: "cancelled" })).toBe(true);
  });
});
